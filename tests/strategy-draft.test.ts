import assert from "node:assert/strict"
import test from "node:test"
import { createStrategiesClient } from "../src/lib/strategies-api.ts"
import { discardMatchingDraft, previousDrafts, saveStrategyDraft, planEdit, readStrategyDraft, writeStrategyDraft } from "../src/lib/strategy-draft.ts"

test("recovers a draft only for its strategy and saved base version", () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  writeStrategyDraft(storage, "abc", "v1", "", "saved")
  assert.equal(readStrategyDraft(storage, "abc", "v1"), "")
  assert.equal(readStrategyDraft(storage, "abc", "v2"), null)
  assert.equal(readStrategyDraft(storage, "def", "v1"), null)
  writeStrategyDraft(storage, "abc", "v1", "saved", "saved")
  assert.equal(readStrategyDraft(storage, "abc", "v1"), null)
})

test("reports a storage failure so the editor can warn about draft loss", () => {
  const failure = new Error("storage blocked")
  const storage = {
    setItem: () => { throw failure },
    removeItem: () => { throw failure },
  }
  assert.throws(() => writeStrategyDraft(storage, "abc", "v1", "draft", "saved"), failure)
})

test("a replacement always rebuilds the blocks, even when the code is unchanged", () => {
  assert.deepEqual(planEdit("saved", "saved", true), { refresh: true, edit: false })
  assert.deepEqual(planEdit("saved", "saved", false), { refresh: false, edit: false })
  assert.deepEqual(planEdit("draft", "saved", true), { refresh: true, edit: true })
  assert.deepEqual(planEdit("draft", "saved", false), { refresh: true, edit: true })
})

test("editor uses the opened revision, advances on save and preserves a rejected draft across reload", async () => {
  const items = new Map<string, string>()
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value) },
    removeItem: (key: string) => { items.delete(key) },
  }
  const v1 = "1".repeat(64)
  const v2 = "2".repeat(64)
  const v3 = "3".repeat(64)
  const opened = { id: "example", name: "Example", source: "first", version: v1, versions: [v1], read_only: false }
  const saved = { ...opened, version: v2, versions: [v2, v1], source: "second" }
  const requests: unknown[] = []
  const api = createStrategiesClient(async (_, request) => {
    requests.push(JSON.parse(String(request?.body)))
    return requests.length === 1 ? Response.json(saved) : Response.json({ error: "changed" }, { status: 409 })
  })
  writeStrategyDraft(storage, opened.id, v1, "second", "first")
  const { updated } = await saveStrategyDraft(api, opened, "second", () => storage)
  assert.equal(readStrategyDraft(storage, opened.id, v1), null)
  writeStrategyDraft(storage, opened.id, v2, "local", updated.source)
  for (let i = 0; i < 2; i++) {
    await assert.rejects(saveStrategyDraft(api, updated, "local", () => storage), /changed/)
    assert.deepEqual(updated, saved)
    assert.equal(readStrategyDraft(storage, opened.id, v2), "local")
  }
  assert.deepEqual(requests, [
    { source: "second", expected_version: v1 },
    { source: "local", expected_version: v2 },
    { source: "local", expected_version: v2 },
  ])
  const reopened = { ...saved, version: v3, versions: [v3, v2, v1], source: "remote" }
  assert.equal(readStrategyDraft(storage, opened.id, v3), null)
  writeStrategyDraft(storage, opened.id, v3, "current draft", reopened.source)
  assert.deepEqual(previousDrafts(storage, reopened), [{ version: v2, source: "local" }])
  writeStrategyDraft(storage, opened.id, v2, "newer edit", updated.source)
  discardMatchingDraft(storage, opened.id, v2, "local")
  assert.equal(readStrategyDraft(storage, opened.id, v2), "newer edit")
})
