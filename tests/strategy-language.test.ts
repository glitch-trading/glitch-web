import { strategyProblem } from "../src/lib/strategy-context.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { CompletionContext } from "@codemirror/autocomplete"
import { python } from "@codemirror/lang-python"
import { EditorState } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { saveStrategyKey, strategyActionKey } from "../src/strategy-keymap.ts"
import { strategyCompletion, syntaxDiagnostics } from "../src/strategy-language.ts"

function state(doc: string) {
  return EditorState.create({ doc, extensions: [python()] })
}

function labels(doc: string) {
  return strategyCompletion(new CompletionContext(state(doc), doc.length, true))?.options.map(option => option.label)
}

test("suggests strategy inputs, constructor and skeleton", () => {
  for (const name of ["batch", "params", "array", "strategy", "Decimal", "math", "Batch", "deque"]) assert.ok(labels("")?.includes(name))
  assert.deepEqual(labels("batch."), ["asset", "venue", "candles", "funding", "validate_closes"])
  assert.deepEqual(labels("batch.candles[i]."), ["start_ms", "end_ms", "open", "high", "low", "close"])
  assert.deepEqual(labels("batch.funding[0]."), ["time_ms", "rate"])
  assert.equal(labels("from "), undefined)
  assert.ok(labels("math.")?.includes("sqrt"))
  assert.ok(!labels("import ")?.includes("socket"))
  assert.equal(labels("# batch."), undefined)
  assert.equal(labels("unknown."), undefined)
})

test("reports syntax errors and clears them after a correction", () => {
  assert.ok(syntaxDiagnostics(state("def run(:\n    pass\n")).length > 0)
  assert.deepEqual(syntaxDiagnostics(state("def run(batch, params):\n    return batch.candles\n")), [])
})

test("the editor save shortcut runs only when saving is available", () => {
  let saves = 0
  let save: (() => void) | undefined = () => { saves++ }
  const key = saveStrategyKey(() => save)
  const editable = { state: state("") } as EditorView
  const readOnly = { state: EditorState.create({ extensions: EditorState.readOnly.of(true) }) } as EditorView
  assert.equal(key.key, "Mod-s")
  assert.equal(key.run?.(editable), true)
  assert.equal(key.run?.(readOnly), false)
  save = undefined
  assert.equal(key.run?.(editable), false)
  assert.equal(saves, 1)
})

test("the palette and backtest shortcuts consume the key only with an available action", () => {
  let opened = 0
  let action: (() => void) | undefined = () => { opened++ }
  const view = { state: state("") } as EditorView
  for (const key of ["Mod-Shift-p", "Mod-Enter"]) {
    const binding = strategyActionKey(key, () => action)
    assert.equal(binding.key, key)
    assert.equal(binding.run?.(view), true)
  }
  action = undefined
  assert.equal(strategyActionKey("Mod-Enter", () => action).run?.(view), false)
  assert.equal(opened, 2)
})

test("strategy diagnostics flag imports and runtime access without matching strings or candle fields", () => {
  for (const source of ["import os", "from math import sqrt", "if True:\n    import sys", "loader = __import__", "eval('1')", "open('data')", "batch.__class__"]) {
    assert.ok(syntaxDiagnostics(state(source)).length, source)
  }
  assert.deepEqual(syntaxDiagnostics(state("x = 'import os'\n# import math\ny = candle.open + Decimal('1')")), [])
})

test("scripts need one valid trigger and a target", () => {
  const header = 'trigger("cron", "0 9 * * 1-5")\n'
  assert.equal(strategyProblem(header + "class Helper: pass\ntarget = 0"), undefined)
  assert.match(strategyProblem(header + "pass") ?? "", /target/)
  assert.match(strategyProblem("target = 1") ?? "", /trigger/)
  assert.match(strategyProblem(header + header + "target = 0") ?? "", /trigger/)
  assert.match(strategyProblem('trigger("cron", "90 9 * * *")\ntarget = 1') ?? "", /trigger/)
  assert.match(strategyProblem("import math\n" + header) ?? "", /Imports/)
})
