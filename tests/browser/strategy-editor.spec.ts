import { resolve, sep } from "node:path"
import { expect, test } from "@playwright/test"
import { FLAT_SOURCE } from "../../src/lib/strategy-blocks"

const base = "https://example.net"
const dist = resolve("dist")
const version = "1".padStart(64, "0")
const riskLine = 'risk("stop_loss", 2)\n'
const source = FLAT_SOURCE.replace("target =", riskLine + "target =")

for (const width of [375, 768, 1440]) {
	test(`keeps the selected control through Split View edits at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 })
		await page.route(`${base}/**`, async route => {
			const path = new URL(route.request().url()).pathname
			const file = resolve(dist, path.startsWith("/assets/") ? `.${path}` : "index.html")
			if (!file.startsWith(dist + sep)) return route.abort()
			return route.fulfill({ path: file })
		})
		await page.route("**/api/**", async route => {
			const path = new URL(route.request().url()).pathname
			const strategy = { id: "demo", name: "Strategy demo", version, read_only: false }
			if (path === "/api/strategies") return route.fulfill({ json: { strategies: [strategy] } })
			if (path === "/api/strategies/demo") return route.fulfill({
				json: { ...strategy, versions: [version], source },
			})
			return route.fulfill({ status: 404 })
		})

		await page.goto(`${base}/strategies/demo?tab=editor`)
		const block = page.locator('.react-flow__node[data-id="stop_loss"]')
		await block.press("Enter")
		const limit = page.getByLabel("Stop loss (%)", { exact: true })
		await expect(limit).toHaveValue("2")
		await page.getByRole("button", { name: "Split View" }).click()
		const python = page.getByLabel("Python source", { exact: true })
		await python.fill(source.replace(riskLine, 'risk("stop_loss", \n'))
		await expect(page.getByRole("region", { name: "Logic diagram" })).toBeVisible()
		await expect(python).toBeFocused()
		await python.fill(source.replace(riskLine, 'risk("stop_loss", 3)\n'))
		await expect(limit).toHaveValue("3")
		await expect(python).toBeFocused()
		await limit.scrollIntoViewIfNeeded()
		await expect(limit).toBeInViewport()
		await page.screenshot({ path: test.info().outputPath("selection-retained.png") })

		await python.fill(FLAT_SOURCE)
		await expect(page.getByText("Select a block to edit its settings and connections.")).toBeVisible()
		await python.fill(source)
		await expect(limit).toHaveCount(0)
		await expect(python).toBeFocused()
		await page.screenshot({ path: test.info().outputPath("selection-cleared.png") })
	})
}
