import { resolve, sep } from "node:path"
import { expect, test } from "@playwright/test"
import type { PortfolioSnapshot } from "../../src/lib/portfolio"

const base = "https://example.net"
const dist = resolve("dist")
const asOf = "2026-12-01T12:00:00Z"

const healthy: PortfolioSnapshot = {
	mode: "paper", revision: 1, asOf, currency: "USD", halted: false, incomplete: [],
	accounts: ["paper-a", "paper-b"], strategies: ["spread", "carry"],
	totals: { available: 500, reserved: 80, gross: 350, net: -50, margin: 60, fees: -2, funding: -1, realized: 12, unrealized: -8 },
	allocation: [{ instrument: "ALPHA", gross: 350, net: -50 }],
	groups: [],
}

const partial: PortfolioSnapshot = {
	...healthy,
	revision: 2,
	incomplete: ["FX unavailable for BETA.", "Conversion input delayed."],
	totals: { ...healthy.totals, unrealized: null },
	allocation: [...healthy.allocation, { instrument: "BETA", gross: null, net: null }],
	groups: [{ id: "group-42", strategy: "spread", status: "Partially filled", legs: [{
		id: "leg-b", instrument: "BETA", provider: "Paper venue B", account: "paper-b",
		unit: "BETA", priceUnit: "EUR", target: 10, confirmed: 4, remaining: 6, price: 20,
		priceBasis: "Confirmed fill average", status: "Partial fill", inputAt: "2026-12-01T11:59:30Z",
		settlement: "Delivery pending", unbalanced: true,
		events: [{ id: "fill-4", at: asOf, kind: "Partial fill 4", order: "order-7", quantity: 4, price: 20 }],
	}] }],
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
	test(`portfolio evidence and reconnect at ${viewport.width}px`, async ({ page }) => {
		test.setTimeout(45_000)
		let state: PortfolioSnapshot | number = healthy
		const mutations: string[] = []
		await page.setViewportSize(viewport)
		await page.route(`${base}/**`, async route => {
			const path = new URL(route.request().url()).pathname
			const file = resolve(dist, path.startsWith("/assets/") ? `.${path}` : "index.html")
			if (!file.startsWith(dist + sep)) return route.abort()
			return route.fulfill({ path: file })
		})
		await page.route("**/api/**", async route => {
			const request = route.request()
			const url = new URL(request.url())
			if (request.method() !== "GET") mutations.push(request.method())
			if (url.pathname !== "/api/v1/portfolio") return route.fulfill({ status: 404 })
			if (typeof state === "number") return route.fulfill({ status: state })
			const totals = url.searchParams.get("account") === "paper-b" ? { ...state.totals, gross: 200, net: -200 } : state.totals
			return route.fulfill({ json: { ...state, totals } })
		})
		await page.goto(`${base}/portfolio`)
		await expect(page.getByText("No halt reported")).toBeVisible()
		await expect(page.getByText("No position groups in this view.")).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("healthy.png") })

		state = partial
		await expect(page.getByText(/Unbalanced/)).toBeVisible()
		await expect(page.getByText("FX unavailable for BETA.")).toBeVisible()
		await page.getByRole("combobox", { name: "Account", exact: true }).selectOption("paper-b")
		await expect(page.getByRole("table", { name: /Gross versus net exposure/ }).getByText("-200 USD", { exact: true })).toBeVisible()
		await expect(page.getByRole("definition").filter({ hasText: /^-200 USD$/ })).toBeVisible()
		const link = page.getByRole("link", { name: "BETA · Paper venue B" })
		await link.focus()
		await page.keyboard.press("Enter")
		const drawer = page.getByRole("dialog", { name: "BETA" })
		await expect(drawer.getByText("Partial fill 4", { exact: true })).toBeVisible()
		await expect(drawer.getByText("Event fill-4")).toBeVisible()
		await expect(drawer.getByText("Order order-7")).toBeVisible()
		await expect(drawer.getByText("6 BETA", { exact: true })).toBeVisible()
		const fill = drawer.getByRole("link", { name: "Event fill-4" })
		await fill.focus()
		await page.keyboard.press("Enter")
		await expect(page).toHaveURL(/&event=fill-4$/)
		await expect(fill).toHaveAttribute("aria-current", "true")
		await page.screenshot({ path: test.info().outputPath("partial.png") })
		await page.reload()
		await expect(fill).toBeFocused()
		await expect(drawer.getByText("Order order-7")).toBeVisible()
		state = 503
		await expect(drawer.getByRole("alert")).toContainText("Stale evidence.")
		await expect(fill).toHaveAttribute("aria-current", "true")
		state = { ...partial, revision: 3, halted: true }
		await expect(drawer.getByRole("alert")).toHaveCount(0)
		await expect(fill).toHaveAttribute("aria-current", "true")
		await page.keyboard.press("Escape")
		await expect(drawer).toBeHidden()

		await expect(page.getByText("Paper portfolio halted", { exact: true })).toBeVisible()
		await expect(page.getByText("Paper operator commands are unavailable.")).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("halted.png") })
		state = 503
		await expect(page.getByText("Stale portfolio data")).toBeVisible()
		await expect(page.getByText(/Unbalanced/)).toBeVisible()
		await page.screenshot({ path: test.info().outputPath("stale.png") })
		state = partial
		await expect(page.getByText(/revision is behind/)).toBeVisible()
		await expect(page.getByText("Paper portfolio halted (last known)")).toBeVisible()
		state = { ...partial, revision: 4 }
		await expect(page.getByText("No halt reported", { exact: true })).toBeVisible()
		await expect(page.getByText("Stale portfolio data")).toBeHidden()

		state = 403
		await expect(page.getByText(/Portfolio access denied/)).toBeVisible()
		await expect(page.getByText(/Unbalanced/)).toBeHidden()
		state = partial
		await page.getByRole("link", { name: "BETA · Paper venue B" }).click()
		await expect(drawer).toBeVisible()
		await page.goto(`${base}/portfolio?group=group-42&leg=leg-b&event=missing`)
		await expect(drawer.getByText("Event missing is unavailable in this snapshot.")).toBeVisible()
		await expect(fill).not.toHaveAttribute("aria-current", "true")
		await page.goto(`${base}/portfolio?event=fill-4`)
		await expect(page.getByRole("alert").getByText("Invalid portfolio link")).toBeVisible()
		await expect(drawer).toHaveCount(0)
		expect(mutations).toEqual([])
	})
}
