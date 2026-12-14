import assert from "node:assert/strict"
import test from "node:test"
import { planEdit, readStrategyDraft, writeStrategyDraft } from "../src/lib/strategy-draft.ts"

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
