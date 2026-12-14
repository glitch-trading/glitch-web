import assert from "node:assert/strict"
import { test } from "node:test"
import { createPaperClient, previewMatches } from "../src/lib/live-paper.ts"
import { createPaperRunner, settings } from "./fixtures/paper-runner.ts"

test("fixture rejects extra settings keys and live start", async () => {
	const { request } = createPaperRunner()
	for (const key of ["instrument", "market", "venue"]) {
		assert.equal((await request("PUT", { ...settings, revision: "1", [key]: "override" })).status, 400)
	}
	assert.equal((await request("POST", { preview_ref: "missing", mode: "live" }, "/start")).status, 400)
	assert.deepEqual(await (await request("GET")).json().then(state => state.settings), settings)
})

test("version changes reject stale starts and retries reuse the pinned session", async () => {
	const { request, saveVersion } = createPaperRunner()
	const preview = async () => (await request("POST", { mode: "paper" }, "/preview")).json()
	const start = (preview_ref: string) => request("POST", { preview_ref, mode: "paper" }, "/start")
	const stale = await preview()
	saveVersion()
	assert.equal((await start(stale.ref)).status, 409)
	assert.equal((await (await request("GET")).json()).active, null)
	const current = await preview()
	const attempts = await Promise.all([start(current.ref), start(current.ref)])
	const [first, second] = await Promise.all(attempts.map(result => result.json()))
	assert.deepEqual(second, first)
	assert.equal(first.version, current.version)
	await request("PUT", { ...settings, revision: "1", paper_capital: "2000" })
	saveVersion()
	const state = await (await request("GET")).json()
	assert.equal(state.settings.paper_capital, "2000")
	assert.equal(state.active.version, first.version)
	assert.notEqual(state.version, state.active.version)
	assert.equal((await request("POST", { session_id: first.id }, "/stop")).status, 200)
	assert.equal((await (await request("GET")).json()).active, null)
})

test("the paper client sends only the preview reference and paper mode on start", async () => {
	const fixture = createPaperRunner()
	const client = createPaperClient("demo", async (input, init) => {
		const path = String(input).replace("/api/strategies/demo/paper", "")
		const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
		if (path === "/start") assert.deepEqual(Object.keys(body as object).sort(), ["mode", "preview_ref"])
		return fixture.request(init?.method ?? "GET", body, path)
	})
	const preview = await client.preview()
	assert.ok(previewMatches(await client.state(), preview))
	fixture.saveVersion()
	assert.ok(!previewMatches(await client.state(), preview))
	await assert.rejects(client.start(preview.ref), { status: 409 })
	assert.equal((await client.state()).active, null)
})

test("expired and blocked previews create no session and preserve available sibling details", async () => {
	let now = 0
	const { request, blockLeg } = createPaperRunner(() => now)
	const query = async () => (await request("POST", { mode: "paper" }, "/preview")).json()
	const start = (preview_ref: string) => request("POST", { preview_ref, mode: "paper" }, "/start")
	const ready = await query()
	now = ready.expires_at
	assert.equal((await start(ready.ref)).status, 410)
	blockLeg()
	const blocked = await query()
	assert.equal((await start(blocked.ref)).status, 422)
	const [valid, invalid] = blocked.groups[0].legs
	assert.equal(valid.quantity.amount, "5 ALPHA")
	assert.equal(invalid.quantity, null)
	assert.deepEqual(invalid.blockers.map((item: { message: string }) => item.message), [
		"Adapter disabled", "Account missing", "Order book stale", "Outcome unresolved", "Operation unsupported",
	])
	assert.equal((await (await request("GET")).json()).active, null)
})
