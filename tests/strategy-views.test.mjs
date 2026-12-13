import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"

test("backtests stay disabled on the catalog and direct links while recorded runs remain accessible", async () => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" })
  try {
    const { StrategiesPage } = await vite.ssrLoadModule("/src/strategies-page.tsx")
    const { StudyPage } = await vite.ssrLoadModule("/src/study-page.tsx")
    const { Features } = await vite.ssrLoadModule("/src/lib/availability.ts")
    function render(component, id, query) {
      return renderToStaticMarkup(createElement(Features, { value: { strategies: "ready", lab: "ready" } },
        createElement(component, { id, params: new URLSearchParams(query) })))
    }
    const catalog = render(StrategiesPage, null, "")
    assert.match(catalog, /href="\/strategies\?view=runs"/)
    assert.doesNotMatch(catalog, /href="[^"]*view=backtests"/)
    for (const html of [render(StrategiesPage, null, "view=backtests"),
      render(StrategiesPage, "demo", "tab=backtests"), render(StudyPage, "42", "tab=backtests")]) {
      assert.match(html, /role="status"[^>]*><span>Backtests<\/span><span[^>]*>Coming soon/)
      assert.doesNotMatch(html, /Run backtest|Configure backtest/)
    }
  } finally {
    await vite.close()
  }
})
