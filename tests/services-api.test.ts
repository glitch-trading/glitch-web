import assert from "node:assert/strict"
import test from "node:test"
import { canSave, createServicesClient, docsOrigin, parseServiceList, saveGate, specHref } from "../src/lib/services-api.ts"

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

const service = {
  id: "ethereum-rpc", name: "Ethereum RPC", group: "Chain", protocol: "rpc",
  default_endpoint: "https://eth-mainnet.example.com/…", endpoint: "https://eth-mainnet.example.com/…",
  custom: false, editable: true, status: "live", applies: "restart", spec: "ethereum-rpc", note: null,
}
const list = { services: [service], spec: "reference/service-compatibility" }

test("parses the service list and rejects unknown fields", () => {
  assert.deepEqual(parseServiceList(list), list)
  assert.throws(() => parseServiceList({ ...list, mock: true }), /invalid service list/)
})

test("rejects an unknown protocol", () => {
  assert.throws(() => parseServiceList({ ...list, services: [{ ...service, protocol: "grpc" }] }), /invalid service list/)
})

test("rejects an unknown applies value", () => {
  assert.throws(() => parseServiceList({ ...list, services: [{ ...service, applies: "never" }] }), /invalid service list/)
})

test("rejects a service with a missing field", () => {
  const { note: _, ...missing } = service
  assert.throws(() => parseServiceList({ ...list, services: [missing] }), /invalid service list/)
})

test("rejects duplicate service IDs", () => {
  assert.throws(() => parseServiceList({ ...list, services: [service, service] }), /duplicate service IDs/)
})

test("links the spec page and a service's section of it", () => {
  assert.equal(specHref(list.spec), `${docsOrigin}/reference/service-compatibility.html`)
  assert.equal(specHref(list.spec, "hyperliquid-ws"), `${docsOrigin}/reference/service-compatibility.html#hyperliquid-ws`)
  assert.throws(() => specHref("../evil"), /Invalid compatibility spec link/)
})

test("ws and rpc save only after a passing test of the exact input", () => {
  for (const protocol of ["ws", "rpc"] as const) {
    assert.equal(saveGate(protocol, "wss://a.example", null, false).kind, "test-required")
    assert.equal(canSave(saveGate(protocol, " wss://a.example ", { endpoint: "wss://a.example", ok: true }, false)), true)
    assert.equal(saveGate(protocol, "wss://b.example", { endpoint: "wss://a.example", ok: true }, false).kind, "test-required")
  }
})

test("a failed test needs Save anyway before saving", () => {
  const failed = { endpoint: "wss://a.example", ok: false }
  assert.deepEqual(saveGate("ws", "wss://a.example", failed, false), { kind: "override-required", confirmed: false })
  assert.equal(canSave(saveGate("ws", "wss://a.example", failed, false)), false)
  assert.equal(canSave(saveGate("ws", "wss://a.example", failed, true)), true)
})

test("rest and socket endpoints save without a test, and an empty input never saves", () => {
  assert.equal(canSave(saveGate("rest", "https://a.example", null, false)), true)
  assert.equal(canSave(saveGate("socket", "/run/node.sock", null, false)), true)
  assert.equal(saveGate("rest", "  ", null, true).kind, "empty")
})

test("writes send JSON to the service path and surface the server's error", async () => {
  const calls: [string, RequestInit | undefined][] = []
  const client = createServicesClient(async (input, init) => {
    calls.push([String(input), init])
    if (init?.method === "DELETE") return json({ error: "service is read-only" }, 409)
    if (String(input).endsWith("/check")) return json({ ok: false, checks: [{ name: "chain id", ok: false, detail: "expected 1, got 5" }] })
    return json({ service: { ...service, custom: true } })
  })
  assert.equal((await client.save("ethereum-rpc", "https://rpc.example")).custom, true)
  assert.equal((await client.check("ethereum-rpc", "https://rpc.example")).ok, false)
  await assert.rejects(client.reset("ethereum-rpc"), /service is read-only/)
  assert.deepEqual(calls[0], ["/api/services/ethereum-rpc", {
    redirect: "error", cache: "no-store", method: "PUT",
    headers: { "Content-Type": "application/json" }, body: '{"endpoint":"https://rpc.example"}',
  }])
  assert.equal(calls[1][0], "/api/services/ethereum-rpc/check")
  await assert.rejects(client.save("../x", "https://rpc.example"), /Invalid service ID/)
  assert.equal(calls.length, 3)
})

test("rejects a malformed check result", async () => {
  const client = createServicesClient(async () => json({ ok: true, checks: [{ name: "handshake", ok: "yes", detail: "" }] }))
  await assert.rejects(client.check("ethereum-rpc", "https://rpc.example"), /invalid check result/)
})
