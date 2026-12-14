import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"
import { FLAT_SOURCE, parsePython } from "../src/lib/strategy-blocks.ts"

test("the block inspector announces graph errors and exposes them as a list", async () => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" })
  try {
    const { BlockEditor } = await vite.ssrLoadModule("/src/block-editor.tsx")
    const parsed = parsePython(FLAT_SOURCE)
    assert.ok(parsed.ok)
    const props = { readOnly: false, onChange() {}, onIssues() {}, onOpen() {} }
    const invalid = {
      ...parsed.graph,
      nodes: [...parsed.graph.nodes, { id: "unconnected", position: { x: 0, y: 0 }, data: { kind: "signal", side: "long" } }],
    }

    const rejected = renderToStaticMarkup(createElement(BlockEditor, { ...props, graph: invalid }))
    assert.match(rejected, /role="alert"[^>]*><ul[^>]*><li>[^<]*connection on input trigger/)
    const recovered = renderToStaticMarkup(createElement(BlockEditor, { ...props, graph: parsed.graph }))
    assert.doesNotMatch(recovered, /role="alert"/)
    assert.match(recovered, /Stay flat until you add a rule/)
  } finally {
    await vite.close()
  }
})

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

test("the block inspector offers only compatible connection choices", async () => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" })
  try {
    const { BlockInputs } = await vite.ssrLoadModule("/src/block-editor.tsx")
    const nodes = [
      { id: "group", data: { kind: "all" } },
      { id: "rule", data: { kind: "compare", op: ">" } },
      { id: "other", data: { kind: "not" } },
      { id: "value", data: { kind: "number", value: "12" } },
    ]
    const graph = { nodes, edges: [{ id: "e1", source: "rule", target: "group", targetHandle: "inputs" }] }
    function render(target, readOnly = false) {
      return renderToStaticMarkup(createElement(BlockInputs, { graph, target, readOnly, connect() {}, disconnect() {} }))
    }

    const multiple = render("group")
    assert.match(multiple, /<label[^>]*>Edit inputs<\/label>/)
    assert.match(multiple, /<option value="rule">Disconnect /)
    assert.match(multiple, /<option value="other">Connect /)
    assert.doesNotMatch(multiple, /<option value="(?:group|value)">/)
    assert.equal((render("rule").match(/<option value="value">/g) ?? []).length, 2)
    assert.match(render("group", true), /<select[^>]* disabled/)

    graph.nodes = [nodes[0], nodes[3]]
    graph.edges = []
    const unavailable = render("group")
    assert.match(unavailable, /<select[^>]*disabled[^>]*aria-describedby="block-group-connection-inputs-hint"/)
    assert.match(unavailable, /id="block-group-connection-inputs-hint"[^>]*>Add a condition block/)
  } finally {
    await vite.close()
  }
})

test("the market source picker filters feeds and excludes IDs already selected", async () => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: "custom" })
  try {
    const { MarketSourcePicker } = await vite.ssrLoadModule("/src/block-editor.tsx")
    const venue = { id: "venue-a", name: "Venue A", symbol: "ETH/USD", instrument: "ETH-USD" }
    const pairs = [
      { base: "ETH", quote: "USD", label: "ETH/USD", venues: [venue] },
      { base: "BTC", quote: "USD", label: "BTC/USD", venues: [{ ...venue, id: "venue-b", name: "Venue B", symbol: "BTC/USD", instrument: "BTC-USD" }] },
    ]
    function render(assets, venues, query) {
      return renderToStaticMarkup(createElement(MarketSourcePicker, {
        pairs, block: { kind: "source", assets, venues }, id: "feed", query, onSearch() {}, update() {},
      }))
    }
    const choices = render("", "", " eth Venue A ")
    assert.match(choices, /<label for="feed-search"[^>]*>Search market feeds<\/label>/)
    assert.match(choices, /<option value="ETH">/)
    assert.match(choices, /<option value="venue-a">/)
    assert.doesNotMatch(choices, /<option value="(?:BTC|venue-b)">/)
    const selected = render("eth", "VENUE-A", "ETH")
    assert.doesNotMatch(selected, /<option value="(?:ETH|venue-a)">/)
    assert.match(selected, /<select id="feed-add-assets"[^>]*disabled/)
    assert.match(render("", "", "ETH Venue B"), /role="status"[^>]*>No matching feeds/)
  } finally {
    await vite.close()
  }
})
