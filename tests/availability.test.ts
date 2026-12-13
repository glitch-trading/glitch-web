import assert from "node:assert/strict"
import test from "node:test"
import { checkFeature, featureFor, statusFor, type Endpoint } from "../src/lib/availability.ts"

const probe = (feature: Endpoint, response: Response) =>
  checkFeature(feature, new AbortController().signal, async () => response)

test("a Lab-only host opens the catalog and available evidence without exposing editing", async () => {
  const features = {
    ...await probe("strategies", new Response(null, { status: 404 })),
    ...await probe("lab", Response.json({ runs: [], series_quality: false, maker_competition: true })),
  }
  assert.equal(statusFor("/studies", features), "ready")
  assert.equal(statusFor("/strategies/demo?tab=editor", features), "soon")
  assert.equal(statusFor("/run/42", features), "ready")
  assert.equal(statusFor("/maker-competition", features), "ready")
  assert.equal(statusFor("/data/quality", features), "soon")
})

test("missing integrations also block deep links without disabling their working siblings", async () => {
  const features = {
    ...await probe("containers", new Response(null, { status: 404 })),
    ...await probe("services", Response.json({ services: [] })),
    ...await probe("companies", Response.json({ enabled: false, companies: [] })),
    ...await probe("news", Response.json({ sources: [] })),
    ...await probe("markets", Response.json({ status: "not_supported", markets: [] })),
  }
  assert.equal(statusFor("/containers/worker/terminal", features), "soon")
  assert.equal(statusFor("/services", features), "ready")
  assert.equal(statusFor("/markets/companies/bitcoin", features), "soon")
  assert.equal(statusFor("/markets/news/add", features), "ready")
  assert.equal(statusFor("/markets", features), "ready")
  assert.equal(features.candles, "offline")
})

test("archive-only catalogs keep market browsing available without offering live candles", async () => {
  const venue = { id: "hl", symbol: "BTC", kind: "clob", instrument: "spot", native_quote_currency: "USD", archives: ["btc"] }
  const pair = { pair: "BTC-USD", base: "BTC", quote: "USD", venues: [venue] }
  const catalog = await probe("markets", Response.json({ status: "not_supported", markets: [pair] }))
  assert.equal(statusFor("/markets/BTC-USD/hl", catalog), "ready")
  assert.equal(statusFor("/data/markets/BTC-USD", catalog), "ready")
  assert.equal(catalog.candles, "offline")
  assert.ok(catalog.marketLinks?.has("/markets/BTC-USD/hl"))
  assert.ok(!catalog.marketLinks?.has("/markets/BTC-USD/missing"))
  const live = await probe("markets", Response.json({ markets: [{ ...pair, venues: [{ ...venue, live: true }] }] }))
  assert.equal(live.candles, "ready")
})

test("missing routes, malformed data and temporary outages have distinct recovery paths", async () => {
  const fallback = new Response("<html></html>", { headers: { "content-type": "text/html" } })
  assert.equal((await probe("markets", new Response(null, { status: 404 }))).markets, "offline")
  assert.equal((await probe("markets", Response.json({ markets: "invalid" }))).markets, "offline")
  assert.equal((await probe("lab", fallback)).compare, "soon")
  assert.equal((await probe("lab", new Response(null, { status: 503 }))).quality, "offline")
  assert.equal((await probe("strategies", Response.json({ error: true }))).strategies, "offline")
  assert.equal((await probe("terminal", Response.json({ configured: false, url: null }))).terminal, "soon")
  assert.equal(statusFor("/data/jobs", {}), "checking")
})

test("the palette rejects landing aliases, unknown pages and malformed paths", () => {
  for (const path of ["/", "/index.html?x=1", "//example.org", "/bad", "/data/jobs/typo", "/markets/news/typo",
    "/data/feeds/%2f", "/strategies/abc#extra", "/\\example.org", "/containers/app/bad"]) {
    assert.equal(featureFor(path), undefined, path)
  }
})
