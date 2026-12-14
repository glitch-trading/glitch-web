import { resolve, sep } from "node:path"
import { expect, test } from "@playwright/test"
import { partial } from "../fixtures/portfolio"
import { createPaperRunner } from "../fixtures/paper-runner"
import { FLAT_SOURCE } from "../../src/lib/strategy-blocks"

const base = "https://example.net"
const dist = resolve("dist")

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
	test(`paper runner session lifecycle at ${viewport.width}px`, async ({ page }) => {
		const fixture = createPaperRunner()
		let changeVersionOnStart = true
		let failNextPreview = false
		let failStrategy = false
		let holdStateChecks = false
		const reconnect = Promise.withResolvers<void>()
		const background = Promise.withResolvers<void>()
		let heldChecks = 0
		await page.setViewportSize(viewport)
		await page.clock.install()
		await page.route(`${base}/**`, async route => {
			const path = new URL(route.request().url()).pathname
			const file = resolve(dist, path.startsWith("/assets/") ? `.${path}` : "index.html")
			if (!file.startsWith(dist + sep)) return route.abort()
			return route.fulfill({ path: file })
		})
		await page.route("**/api/**", async route => {
			const request = route.request()
			const path = new URL(request.url()).pathname
			const prefix = "/api/strategies/demo/paper"
			const version = (await (await fixture.request("GET")).json()).version
			const strategy = { id: "demo", name: "Paper demo", version, read_only: false }
			if (path === "/api/strategies") return route.fulfill({ json: { strategies: [strategy] } })
			if (path === "/api/v1/portfolio" && request.method() === "GET") {
				return route.fulfill({ json: { ...partial, halted: true } })
			}
			if (path === "/api/strategies/demo") return failStrategy ? route.fulfill({ status: 503 }) : route.fulfill({
				json: { ...strategy, versions: [version], source: FLAT_SOURCE },
			})
			if (!path.startsWith(prefix)) return route.fulfill({ status: 404 })
			if (path === prefix && request.method() === "GET" && holdStateChecks) {
				await (++heldChecks === 1 ? reconnect.promise : background.promise)
			}
			if (path === prefix + "/preview" && failNextPreview) {
				failNextPreview = false
				return route.fulfill({ status: 503, json: {} })
			}
			if (path === prefix + "/start" && changeVersionOnStart) {
				changeVersionOnStart = false
				fixture.saveVersion()
			}
			const response = await fixture.request(request.method(), request.postDataJSON() ?? undefined, path.slice(prefix.length))
			return route.fulfill({ status: response.status, json: await response.json() })
		})
		await page.goto(new URL("/strategies/demo?tab=paper", base).href)
		await expect(page.getByText("No active paper session.")).toBeVisible()
		await page.getByLabel("Paper capital", { exact: true }).fill("1500")
		await page.getByRole("button", { name: "Save settings" }).click()
		await expect(page.getByText("Runner settings saved.")).toBeVisible()
		await page.getByRole("button", { name: "Preview saved plan" }).click()
		await expect(page.getByText("Preview ready")).toBeVisible()
		await expect(page.getByText("Indicative estimate")).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("ready.png") })
		const start = page.getByRole("button", { name: "Start paper session" })
		holdStateChecks = true
		fixture.saveVersion()
		const checking = page.waitForRequest(request => request.url().endsWith("/paper") && request.method() === "GET")
		await page.evaluate(() => window.dispatchEvent(new Event("online")))
		await checking
		try {
			await expect(start).toBeDisabled({ timeout: 2000 })
			await expect(page.getByText("Checking saved runner state…")).toBeVisible()
			await start.scrollIntoViewIfNeeded()
			await page.screenshot({ path: test.info().outputPath("reconnecting.png") })
			await page.clock.runFor(5000)
			reconnect.resolve()
			await expect(page.getByText("Preview is out of date. Refresh it before starting.")).toBeVisible()
		} finally {
			holdStateChecks = false
			reconnect.resolve()
			background.resolve()
		}
		await expect(start).toBeDisabled()
		await expect(page.getByText("No active paper session.")).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("stale-on-reconnect.png") })
		await page.getByRole("button", { name: "Preview saved plan" }).click()
		await expect(start).toBeEnabled()
		const rejected = page.waitForResponse(response => response.url().endsWith("/paper/start") && response.status() === 409)
		await start.click()
		await rejected
		await expect(page.getByRole("alert").filter({ hasText: "Start was rejected. Review the refreshed preview" })).toBeVisible()
		await expect(page.getByRole("status").filter({ hasText: /Preview refreshed.*saved strategy version/ })).toBeVisible()
		await expect(page.getByText("No active paper session.")).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("rejected.png") })
		changeVersionOnStart = true
		failNextPreview = true
		await start.click()
		await expect(page.getByRole("alert").filter({ hasText: "Start was rejected and the preview could not refresh." })).toBeVisible()
		await expect(start).toHaveCount(0)
		await expect(page.getByText("No active paper session.")).toBeVisible()
		await page.getByRole("button", { name: "Preview saved plan" }).click()
		await start.click()
		await expect(page.getByText("Paper session started.")).toBeVisible()
		const running = page.getByText(/^Running version/).locator("code")
		const pinned = await running.innerText()
		fixture.saveVersion()
		await page.getByLabel("Paper capital", { exact: true }).fill("2000")
		await page.getByRole("button", { name: "Save settings" }).click()
		await expect(page.getByText("Runner settings saved.")).toBeVisible()
		await page.reload()
		await expect(running).toHaveText(pinned)
		await expect(page.getByText(/^Saved version/).locator("code")).not.toHaveText(pinned)
		await expect(page.getByLabel("Paper capital", { exact: true })).toHaveValue("2000")
		const portfolio = page.getByRole("link", { name: "Open paper portfolio" })
		const openPortfolio = page.getByRole("button", { name: "Portfolio", exact: true })
		const openStrategies = page.getByRole("button", { name: "Strategies", exact: true })
		await portfolio.click()
		await expect(page.getByText("Paper portfolio halted", { exact: true })).toBeVisible()
		await expect(page.getByText(/Unbalanced.*4 BETA confirmed/)).toBeVisible()
		await openStrategies.click()
		await page.getByRole("button", { name: "Stop paper session" }).click()
		await expect(page.getByText("Paper session stopped.")).toBeVisible()
		fixture.blockLeg()
		await page.getByRole("button", { name: "Preview saved plan" }).click()
		await expect(start).toBeDisabled()
		const blockedLeg = page.getByText("BETA · Paper venue B").locator("..")
		for (const message of ["Adapter disabled", "Account missing", "Order book stale", "Outcome unresolved", "Operation unsupported"]) {
			await expect(blockedLeg.getByText(message, { exact: false })).toBeVisible()
		}
		await expect(page.getByText("5 ALPHA")).toBeVisible()
		await expect(blockedLeg.getByRole("link").first()).toHaveAttribute("href", /tab=editor&block=action&version=/)
		await blockedLeg.getByRole("link").first().scrollIntoViewIfNeeded()
		await page.screenshot({ path: test.info().outputPath("blocked.png") })
		await blockedLeg.getByRole("link").first().click()
		await expect(page.locator('.react-flow__node.selected[data-id="action"]')).toBeVisible()
		await expect(page.getByRole("button", { name: "Save version" })).toHaveCount(0)
		await page.getByRole("region", { name: "Paper demo · builder", exact: true }).getByRole("button", { name: "Close", exact: true }).click()
		await openPortfolio.click()
		await page.getByRole("link", { name: "BETA · Paper venue B" }).click()
		const fill = page.getByRole("link", { name: "Event fill-4" })
		await fill.click()
		await expect(fill).toHaveAttribute("aria-current", "true")
		await expect(page.getByText("Order order-7")).toBeVisible()
		await page.reload()
		await expect(fill).toHaveAttribute("aria-current", "true")
		await page.keyboard.press("Escape")
		await openStrategies.click()
		await expect(portfolio).toBeVisible()
		failStrategy = true
		await page.reload()
		await expect(page.getByRole("button", { name: "Retry strategy" })).toBeVisible()
		await portfolio.click()
		await expect(page.getByText("Paper portfolio halted", { exact: true })).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("halt-after-strategy-failure.png") })
	})
}
