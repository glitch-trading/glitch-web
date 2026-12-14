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

const withBody = (body: string, head = 'trigger("candle", "1h")') => `${head}\n${body}\ntarget = 0\n`

test("the editor accepts Exception in a strategy handler", () => {
  const source = withBody("try:\n    raise Exception('invalid value')\nexcept Exception:\n    pass")
  assert.equal(strategyProblem(source), undefined)
  assert.deepEqual(syntaxDiagnostics(state(source)), [])
})

test("the strategy check mirrors the sandbox allowlists", () => {
  assert.equal(strategyProblem(withBody("state['n'] = len(state)\nx = state.get('n')\nvalues = deque()\nvalues.append(candle.close)")), undefined)
  assert.equal(strategyProblem(withBody("class Model:\n    def run(self):\n        return 1\nx = Model().run()\ny = [state.get(k) for k in state.keys()]")), undefined)
  assert.equal(strategyProblem(withBody("def f(value, scale=1):\n    return value * scale\nx = sorted([1], key=len)\ny = f(1, scale=2)")), undefined)
  const rejected = [
    "x = 1\ndel x", "x = pow(2, 3)", "x = format(1)", "x = repr(1)", "x = chr(1)", "x = hash(1)", "x = id(1)",
    "x = divmod(1, 2)", "x = super()", "x = candle.volume", "x = candle.opening", "x = BaseException", "x = print",
    "state.count = 1", "state.total += 1", "a, state.count = 1, 2", "for state.count in [1]:\n    pass", "x = [1 for state.count in [1]]",
    "class Model(object):\n    pass", "try:\n    pass\nexcept* ValueError:\n    pass", "match x:\n    case P(a=1):\n        pass",
    "type Alias = int", "def f[T]():\n    pass", "with x as y:\n    pass", "x = candle._private",
  ]
  for (const body of rejected) assert.notEqual(strategyProblem(withBody(body)), undefined, body)
})

test("the strategy check mirrors the engine declarations", () => {
  const head = (...risks: string[]) => ['trigger("candle", "1h")', ...risks].join("\n")
  assert.equal(strategyProblem(withBody("", head('risk("stop_loss", 5)', 'risk("take_profit", 0.5)', 'risk("max_hold", 24)'))), undefined)
  for (const risks of [
    ['risk("stop_loss", 500)'], ['risk("stop_loss", 0)'], ['risk("stop_loss", 1.005)'], ['risk("max_hold", 1.5)'], ['risk("max_hold", 24.0)'],
    ['risk("max_hold", 10001)'], ['risk("unknown", 5)'], ['risk("stop_loss", 5)', 'risk("stop_loss", 6)'], ['risk("stop_loss", limit=5)'],
    ['risk("stop_loss")'], ['risk("stop_loss", -5)'], ['risk(5, "stop_loss")'],
  ]) assert.notEqual(strategyProblem(withBody("", head(...risks))), undefined, risks.join("\n"))
  assert.notEqual(strategyProblem(withBody('x = risk("stop_loss", 5)')), undefined)
  assert.notEqual(strategyProblem(withBody('value = 1\nrisk("stop_loss", 5)')), undefined)
  assert.notEqual(strategyProblem(withBody('if x:\n    risk("stop_loss", 5)')), undefined)
  assert.notEqual(strategyProblem(withBody("x = 1\n" + "#".repeat(65536))), undefined)
  assert.equal(strategyProblem(withBody("#".repeat(65000))), undefined)
})
