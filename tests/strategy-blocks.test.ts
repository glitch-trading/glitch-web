import { eventKinds, makeTrigger, readTrigger, triggerProblem } from "../src/lib/strategy-trigger.ts"
import { advancedNodes, statementDependencies } from "../src/lib/advanced-nodes.ts"
import { tradingCards } from "../src/lib/trading-card.ts"
import { execFileSync } from "node:child_process"
import { allTemplates } from "../src/lib/strategy-templates.ts"
import { strategyProblem } from "../src/lib/strategy-context.ts"
import { blocksToPython, changeBlocks, pythonToBlocks } from "../src/lib/python-blocks.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { applyTradingRule, type TradingRule, compileGraph, MAX_BARS, parsePython, STARTER_SOURCE, type BlockData, type BlockEdge, type BlockGraph, type Slot } from "../src/lib/strategy-blocks.ts"

function graph(nodes: Record<string, BlockData>, edges: [string, string, Slot][]): BlockGraph {
  nodes = { ...nodes, requiredSource: { kind: "source", assets: "", venues: "" }, requiredAction: { kind: "action", mode: "both" }, requiredTrigger: makeTrigger("candle") }
  return {
    nodes: Object.entries(nodes).map(([id, data]) => ({ id, position: { x: 0, y: 0 }, data })),
    edges: edges.map(([source, target, targetHandle], index): BlockEdge => ({ id: `e${index}`, source, target, targetHandle })),
  }
}

function compiled(input: BlockGraph) {
  const result = compileGraph(input)
  assert.ok(result.ok, JSON.stringify(result))
  return result.source
}

function parsed(source: string) {
  const result = parsePython(source)
  assert.ok(result.ok, JSON.stringify(result))
  return result.graph
}

function rejected(input: BlockGraph, pattern: RegExp) {
  const result = compileGraph(input)
  assert.equal(result.ok, false)
  if (!result.ok) assert.ok(result.errors.some(error => pattern.test(error)), result.errors.join("\n"))
}

const close: BlockData = { kind: "price", field: "close", ago: 0 }

test("code to blocks to code is the identity for every block kind", () => {
  const source = compiled(graph({
    long: { kind: "signal", side: "long" },
    short: { kind: "signal", side: "short" },
    and: { kind: "all" }, or: { kind: "any" }, not: { kind: "not" },
    breakout: { kind: "compare", op: ">" }, close1: close, high: { kind: "indicator", fn: "highest", field: "high", bars: 24 },
    trend: { kind: "compare", op: ">=" }, mean: { kind: "indicator", fn: "mean", field: "close", bars: 48 }, lag: { kind: "price", field: "open", ago: 3 },
    drop: { kind: "compare", op: "<" }, change: { kind: "indicator", fn: "change", field: "close", bars: 6 }, limit: { kind: "number", value: "-0.05" },
    low: { kind: "compare", op: "<=" }, close2: close, min: { kind: "indicator", fn: "lowest", field: "low", bars: 12 },
  }, [
    ["and", "long", "trigger"], ["breakout", "and", "inputs"], ["or", "and", "inputs"],
    ["close1", "breakout", "a"], ["high", "breakout", "b"],
    ["trend", "or", "inputs"], ["not", "or", "inputs"], ["mean", "trend", "a"], ["lag", "trend", "b"],
    ["drop", "not", "input"], ["change", "drop", "a"], ["limit", "drop", "b"],
    ["low", "short", "trigger"], ["close2", "low", "a"], ["min", "low", "b"],
  ]))
  assert.match(source, /^trigger\("candle", "1h", 48\)$/m)
  assert.match(source, /long = candle\.close > max\(bar\.high for bar in candles\[i - 24:i\]\) and \(sum\(bar\.close for bar in candles\[i - 48:i\]\) \/ 48 >= candles\[i - 3\]\.open or not \(candle\.close - candles\[i - 6\]\.close\) \/ candles\[i - 6\]\.close < Decimal\("-0\.05"\)\)$/m)
  assert.equal(compiled(parsed(source)), source)
})

test("the starter opens as blocks and missing signals compile flat", () => {
  assert.equal(compiled(parsed(STARTER_SOURCE)), STARTER_SOURCE)
  const flat = compiled(graph({}, []))
  assert.doesNotMatch(flat, /long = False|short = False|signals =|for i, candle/)
  assert.doesNotMatch(flat, /if i </)
  assert.deepEqual(parsed(flat).nodes.map(node => node.data.kind), ["trigger", "source", "action"])
})

test("rejects graphs that cannot become one signal expression", () => {
  rejected(graph({ long: { kind: "signal", side: "long" } }, []), /needs exactly one connection on input trigger/)
  rejected(graph({ long: { kind: "signal", side: "long" }, x: close }, [["x", "long", "trigger"]]), /needs a boolean, but price block x gives number/)
  rejected(graph({ long: { kind: "signal", side: "long" }, a: { kind: "not" }, b: { kind: "not" } },
    [["a", "long", "trigger"], ["b", "a", "input"], ["a", "b", "input"]]), /part of a loop/)
  rejected(graph({ x: close }, []), /price block x is not connected to a signal/)
  rejected(graph({ a: { kind: "signal", side: "long" }, b: { kind: "signal", side: "long" } }, []), /one long signal block; found 2/)
  rejected(graph({ long: { kind: "signal", side: "long" }, and: { kind: "all" }, c: { kind: "compare", op: ">" }, x: close, y: close },
    [["and", "long", "trigger"], ["c", "and", "inputs"], ["x", "c", "a"], ["y", "c", "b"]]), /at least two inputs; it has 1/)
  rejected(graph({ x: { kind: "indicator", fn: "mean", field: "close", bars: 0 } }, []), /bars must be a whole number from 1/)
  rejected(graph({ x: { kind: "number", value: "1e3" } }, []), /plain decimal/)
  rejected(graph({ x: close }, [["x", "missing", "a"]]), /missing block/)
  assert.equal(parsePython("class class:\n    pass").ok, false)
})

test("rejects Python the blocks cannot represent and names the line", () => {
  const notBlocks = parsePython("from array import array\n\nclass Flat:\n    def signal(self, batch, params):\n        return array(\"b\", [0] * len(batch.candles))\n")
  assert.deepEqual(notBlocks.ok ? null : notBlocks.line, null)

  const extra = parsePython(STARTER_SOURCE + "signals[0] = 1")
  assert.equal(extra.ok ? null : extra.line, 5)

  const warmup = parsePython(STARTER_SOURCE.replace("24)", "30)"))
  assert.equal(warmup.ok ? null : warmup.line, 1)

  const mean = parsePython(STARTER_SOURCE.replace("max(bar.high for bar in candles[i - 24:i])", "sum(bar.high for bar in candles[i - 24:i]) / 12"))
  assert.match(mean.ok ? "" : mean.message, /^Line 2: a mean must divide by its window length/)

  const unknown = parsePython(STARTER_SOURCE.replace("candle.close >", "candle.volume >"))
  assert.match(unknown.ok ? "" : unknown.message, /^Line 2: expected a candle field/)

  const regrouped = parsePython(STARTER_SOURCE.replace(/long = (.+)$/m, "long = ($1)"))
  assert.equal(regrouped.ok ? null : regrouped.line, 2)
})

const rule: TradingRule = { field: "close", op: ">", reference: "mean", bars: 2, side: "long", combine: "replace" }

test("the rule form creates complete dependencies, combines conditions and preserves the opposite side", () => {
  const starter = parsed(STARTER_SOURCE)
  const updated = applyTradingRule(starter, rule)
  assert.equal(compiled(starter), STARTER_SOURCE)
  const result = compileGraph(updated)
  assert.ok(result.ok)
  assert.match(result.rules[0], /close.*above.*2-bar average/)
  assert.match(result.rules[1], /short.*below.*24-bar lowest/)
  assert.equal(compiled(parsed(result.source)), result.source)
  const both = applyTradingRule(updated, { ...rule, combine: "all", reference: "highest" })
  assert.match(compiled(both), / and candle.close > max/)
  const either = applyTradingRule(both, { ...rule, combine: "any", reference: "previous" })
  assert.equal(compiled(parsed(compiled(either))), compiled(either))
  assert.throws(() => applyTradingRule(updated, { ...rule, bars: 0 }))
  assert.throws(() => applyTradingRule(updated, { ...rule, reference: "unknown" as TradingRule["reference"] }))
  assert.throws(() => applyTradingRule(graph({ x: close }, []), rule))
})

test("the advanced condition selects one of two inputs and round trips through Python", () => {
  const nodes: Record<string, BlockData> = {
    action: { kind: "signal", side: "long" }, branch: { kind: "choose" }, price: close,
    zero: { kind: "number", value: "0" }, high: { kind: "number", value: "10" },
    test: { kind: "compare", op: ">" }, yes: { kind: "compare", op: ">" }, no: { kind: "compare", op: "<" },
  }
  const edges: [string, string, Slot][] = [
    ["branch", "action", "trigger"], ["price", "test", "a"], ["zero", "test", "b"],
    ["price", "yes", "a"], ["high", "yes", "b"], ["price", "no", "a"], ["zero", "no", "b"],
    ["test", "branch", "test"], ["yes", "branch", "yes"], ["no", "branch", "no"],
  ]
  const source = compiled(graph(nodes, edges))
  assert.match(source, /long = .* if .* else /)
  assert.equal(compiled(parsed(source)), source)
  rejected(graph(nodes, edges.slice(0, -1)), /input no/)
})

test("class methods are not strategy entry points", () => {
  assert.equal(parsePython("class Demo:\n    def signal(self, batch, params):\n        return []").ok, false)
})

const dispatchCandles = `
import ast
for source in json.load(sys.stdin):
    tree = ast.parse(source)
    declaration = tree.body.pop(0).value
    assert declaration.func.id == "trigger"
    warmup = declaration.args[2].value if len(declaration.args) == 3 else 0
    code = compile(tree, "<strategy>", "exec")
    targets = []
    for i, candle in enumerate(batch.candles):
        if i < warmup:
            targets.append(0)
            continue
        scope = dict(Decimal=Decimal, batch=batch, i=i, candle=candle, candles=batch.candles[:i+1], long=False, short=False)
        exec(code, scope)
        assert type(scope["target"]) is int and scope["target"] in (-1, 0, 1)
        targets.append(scope["target"])
    results.append(targets)
`

test("all templates and generated rules execute directly with one signed signal per candle", () => {
  const long = applyTradingRule(graph({}, []), rule)
  const both = applyTradingRule(long, { ...rule, side: "short", op: "<" })
  const mixed = graph({
    value: { kind: "python", source: "price = candle.close" },
    filter: { kind: "python", source: "if price > 2:\n    long = False" },
  }, [])
  const sources = [...Object.values(allTemplates), compiled(both), compiled({ ...both, nodes: [...both.nodes, ...mixed.nodes.filter(node => node.data.kind === "python")] })]
  for (const source of sources) {
    assert.equal(compiled(parsed(source)), source)
    assert.equal(strategyProblem(source), undefined, source)
    assert.ok(warmupOf(source) <= MAX_BARS)
  }
  const results = execFileSync("python3", ["-I", "-c", `
import json, sys
from array import array
from decimal import Decimal
from types import SimpleNamespace

batch = SimpleNamespace(candles=[SimpleNamespace(close=Decimal(n), high=Decimal(n), low=Decimal(n)) for n in [1,2,4,1]], validate_closes=lambda: None)
results = []
${dispatchCandles}
print(json.dumps(results))
`], { input: JSON.stringify(sources), encoding: "utf8", timeout: 5000 })
  assert.deepEqual(JSON.parse(results), [[0, 0, 0, 0], [0, 1, 1, 0], [0, 0, 0, 0], [0, 0, 1, -1], [0, 0, 0, -1]])
})

test("trading cards follow connected inputs, window edits and disconnected ports", () => {
  const input = graph({
    price: { kind: "price", field: "close", ago: 0 },
    high: { kind: "indicator", fn: "highest", field: "high", bars: 24 },
    above: { kind: "compare", op: ">" },
    long: { kind: "signal", side: "long" },
  }, [["price", "above", "a"], ["high", "above", "b"], ["above", "long", "trigger"]])
  const cards = tradingCards(input)
  assert.equal(cards.get("high")?.fn, "rolling_max")
  assert.deepEqual(cards.get("above")?.rows.map(row => row.value), ["close", "24 events highest high"])
  assert.equal(cards.get("long")?.rows[0].value, "Above")
  input.nodes[1].data = { kind: "indicator", fn: "mean", field: "close", bars: 3 }
  input.edges.shift()
  const edited = tradingCards(input)
  assert.equal(edited.get("high")?.rows[1].value, "3 events")
  assert.deepEqual(edited.get("above")?.rows.map(row => row.value), ["Connect", "3 events average close"])
  assert.equal(compileGraph(input).ok, false)
})

test("advanced nodes stay on the trading canvas after editing rules and reopening Python", () => {
  const nodes = advancedNodes.map(({ source }, index) => ({
    id: "code" + index, position: { x: 0, y: 0 }, data: { kind: "python" as const, source },
  }))
  const added = applyTradingRule({ nodes: [...nodes, ...graph({}, []).nodes], edges: [] }, rule)
  const source = compiled(added)
  const reopened = parsed(source)
  assert.equal(compiled(reopened), source)
  assert.deepEqual(reopened.nodes.filter(node => node.data.kind === "python").map(node => node.data), nodes.map(node => node.data))
  assert.ok(reopened.nodes.some(node => node.data.kind === "signal"))
  rejected(graph({ bad: { kind: "python", source: "if long:" } }, []), /statement/)
  rejected(graph({ bad: { kind: "python", source: "x = 1\ny = 2" } }, []), /statement/)
})

test("only values read by an advanced node get dependency arrows", () => {
  const mixed = graph({
    long: { kind: "signal", side: "long" },
    first: { kind: "python", source: "x = candle.close" },
    other: { kind: "python", source: "y = candle.high" },
    check: { kind: "python", source: "if long and x > 10:\n    long = False" },
  }, [])
  assert.deepEqual(statementDependencies(mixed), [
    { source: "requiredSource", target: "requiredTrigger", label: "feed" },
    { source: "requiredTrigger", target: "first", label: "candle" },
    { source: "requiredTrigger", target: "other", label: "candle" },
    { source: "long", target: "check", label: "long" },
    { source: "first", target: "check", label: "x" },
    { source: "check", target: "requiredAction", label: "" },
  ])
})

test("starters use the preloaded context and advanced cards reject imports", () => {
  for (const source of Object.values(allTemplates)) {
    assert.match(source, /^trigger\(/)
    assert.doesNotMatch(source, /\b(import|class|self|run)\b/)
  }
  assert.equal(parsePython("from array import array\nfrom decimal import Decimal\n\n\n" + STARTER_SOURCE).ok, false)
  rejected(graph({ second: { kind: "python", source: 'trigger("quote", "any")' } }, []), /required Trigger/)
  rejected(graph({ blocked: { kind: "python", source: "if long:\n    import os" } }, []), /Imports are disabled/)
})

test("source, trigger and action are unique and required even without signals", () => {
  const input = graph({}, [])
  for (const node of input.nodes) {
    rejected({ ...input, nodes: input.nodes.filter(item => item !== node) }, /exactly one/)
    rejected({ ...input, nodes: [...input.nodes, { ...node, id: "extra" }] }, /exactly one/)
  }
  input.nodes[0].data = { kind: "source", assets: "BTC,btc", venues: "" }
  rejected(input, /unique assets/)
  input.nodes[0].data = { kind: "source", assets: "BTC", venues: 'any"]' }
  rejected(input, /unique venues/)
})

test("market filters and target modes survive adding rules and reopening the draft", () => {
  for (const mode of ["both", "positive", "negative", "flat"] as const) {
    const input = graph({}, [])
    input.nodes[0].data = { kind: "source", assets: "BTC, ETH", venues: "hyperliquid, coinbase" }
    input.nodes[1].data = { kind: "action", mode }
    const source = compiled(applyTradingRule(input, rule))
    const result = parsed(source)
    assert.deepEqual(result.nodes.filter(node => ["source", "action"].includes(node.data.kind)).map(node => node.data),
      input.nodes.filter(node => node.data.kind !== "trigger").map(node => node.data))
    assert.equal(compiled(result), source)
  }
})

test("rolling indicators use prior candles and execute in generated Python", () => {
  const inputs = (["rsi", "wma", "deviation"] as const).map((fn, index) => {
    const source = compiled(graph({
      measure: { kind: "indicator", fn, bars: 2, field: "close" },
      threshold: { kind: "number", value: ["60", "3", "0.75"][index] },
      compare: { kind: "compare", op: ">" }, long: { kind: "signal", side: "long" },
    }, [["measure", "compare", "a"], ["threshold", "compare", "b"], ["compare", "long", "trigger"]]))
    assert.equal(compiled(parsed(source)), source)
    assert.equal(strategyProblem(source), undefined, source)
    return source
  })
  const result = execFileSync("python3", ["-I", "-c", `
from types import SimpleNamespace
from decimal import Decimal
from array import array
import json, sys
batch = SimpleNamespace(candles=[SimpleNamespace(close=Decimal(v)) for v in [1,2,4,1,1]], validate_closes=lambda: None)
results = []
${dispatchCandles}
print(json.dumps(results))
`], { input: JSON.stringify(inputs), encoding: "utf8", timeout: 5000 })
  assert.deepEqual(JSON.parse(result), [[0, 0, 0, 1, 0], [0, 0, 0, 1, 0], [0, 0, 0, 1, 1]])
})

test("the compiler identifies only affected cards and clears errors when repaired", () => {
  const input = graph({ long: { kind: "signal", side: "long" }, check: { kind: "not" }, price: close },
    [["check", "long", "trigger"]])
  const invalid = compileGraph(input)
  assert.ok(!invalid.ok)
  assert.deepEqual([...invalid.nodeErrors.keys()].sort(), ["check", "price"])
  assert.match(invalid.nodeErrors.get("check") ?? "", /connection/)
  const corrected = graph({ long: { kind: "signal", side: "long" }, check: { kind: "not" }, test: { kind: "compare", op: ">" },
    price: close, amount: { kind: "number", value: "2" } },
  [["check", "long", "trigger"], ["test", "check", "input"], ["price", "test", "a"], ["amount", "test", "b"]])
  assert.ok(compileGraph(corrected).ok)
})

test("a cycle marks each participating card", () => {
  const result = compileGraph(graph({ long: { kind: "signal", side: "long" }, a: { kind: "not" }, b: { kind: "not" } },
    [["a", "long", "trigger"], ["b", "a", "input"], ["a", "b", "input"]]))
  assert.ok(!result.ok)
  assert.deepEqual([...result.nodeErrors.keys()].sort(), ["a", "b"])
})

test("risk blocks declare engine limits, round trip and reject invalid limits", () => {
  const stop = { kind: "risk", control: "stop_loss", limit: 2.5 } as const
  const profit = { kind: "risk", control: "take_profit", limit: 5 } as const
  const hold = { kind: "risk", control: "max_hold", limit: 2 } as const
  const inputs = [ [stop], [profit], [hold], [stop, profit, hold] ].map(risks => {
    const input = graph({
      buy: { kind: "python", source: "if params[i] == 1:\n    long = True" },
      sell: { kind: "python", source: "if params[i] == -1:\n    short = True" },
      ...Object.fromEntries(risks.map(risk => [risk.control, risk])),
    }, [])
    const source = compiled(input)
    assert.equal(compiled(parsed(source)), source)
    assert.equal(strategyProblem(source), undefined, source)
    assert.equal(statementDependencies(input).filter(edge => edge.label === "limit").length, risks.length)
    return source
  })
  assert.match(inputs[0], /risk\("stop_loss", 2.5\)/)
  assert.match(inputs[1], /risk\("take_profit", 5\)/)
  assert.match(inputs[2], /risk\("max_hold", 2\)/)
  assert.equal(inputs[3].match(/^risk\(/gm)?.length, 3)
  rejected(graph({ stop, duplicate: stop }, []), /Use one/)
  rejected(graph({ invalid: { ...profit, limit: 0 } }, []), /0.01/)
  rejected(graph({ invalid: { ...hold, limit: 1.5 } }, []), /whole hours/)
})

test("code spans distinguish repeated prices, nested rules and duplicate statements", () => {
  const input = parsed(STARTER_SOURCE)
  const extra = graph({
    risk: { kind: "risk", control: "stop_loss", limit: 2.5 },
    first: { kind: "python", source: "value = candle.close" },
    second: { kind: "python", source: "value = candle.close" },
    helper: { kind: "python", source: "def double(value):\n    return value * 2" },
  }, [])
  input.nodes.push(...extra.nodes.filter(node => node.data.kind === "python" || node.data.kind === "risk"))
  const result = compileGraph(input)
  if (!result.ok) assert.fail(result.errors.join(", "))
  const { source, ranges } = result
  function span(id: string) {
    const range = ranges.get(id)
    assert.ok(range && range.from >= 0 && range.to > range.from && range.to <= source.length)
    return range
  }
  function text(id: string) {
    const { from, to } = span(id)
    return source.slice(from, to)
  }
  for (const node of input.nodes) span(node.id)
  const prices = input.nodes.filter(node => node.data.kind === "price")
  assert.deepEqual(prices.map(node => text(node.id)), ["candle.close", "candle.close"])
  assert.ok(span(prices[0].id).from < span(prices[1].id).from)
  assert.ok(span("first").to < span("second").from)
  assert.equal(text("first"), text("second"))
  assert.equal(text("helper"), "def double(value):\n    return value * 2")
  assert.equal(text("risk"), 'risk("stop_loss", 2.5)')
  assert.match(text("action"), /^target = /)
  assert.match(text("trigger"), /^trigger\(/)
  assert.deepEqual(input.nodes.filter(node => node.data.kind === "indicator").map(node => text(node.id)),
    ["max(bar.high for bar in candles[i - 24:i])", "min(bar.low for bar in candles[i - 24:i])"])
})

test("each required trigger round trips with its own settings and warmup", () => {
  for (const event of eventKinds) {
    const input = parsed(STARTER_SOURCE)
    const node = input.nodes.find(item => item.data.kind === "trigger")
    assert.ok(node)
    node.data = makeTrigger(event)
    const source = compiled(input)
    assert.ok(source.startsWith('trigger("' + event + '", "' + node.data.value + '", 24)'))
    assert.equal(compiled(parsed(source)), source)
    if (event !== "candle") assert.match(source, /event.price/)
    node.data = { ...makeTrigger(event), value: "bad" }
    const result = compileGraph(input)
    assert.ok(!result.ok && result.nodeErrors.has(node.id))
  }
})

function warmupOf(source: string) {
  const match = /^trigger\("[a-z]+", "[^"]+"(?:, (\d+))?\)$/m.exec(source)
  assert.ok(match, source)
  return Number(match[1] ?? 0)
}

test("emitted trigger warmup never exceeds the engine bound for any indicator window", () => {
  for (const fn of ["highest", "lowest", "mean", "change", "rsi", "wma", "deviation"] as const) {
    const bars = fn === "rsi" ? MAX_BARS - 1 : MAX_BARS
    const input = graph({
      long: { kind: "signal", side: "long" }, c: { kind: "compare", op: ">" },
      x: { kind: "indicator", fn, field: "close", bars }, y: close,
    }, [["c", "long", "trigger"], ["x", "c", "a"], ["y", "c", "b"]])
    const source = compiled(input)
    assert.equal(warmupOf(source), MAX_BARS)
    assert.equal(compiled(parsed(source)), source)
    rejected({ ...input, nodes: input.nodes.map(node => node.id === "x" ? { ...node, data: { kind: "indicator", fn, field: "close", bars: bars + 1 } } : node) },
      new RegExp(`from 1 to ${bars}\\b`))
  }
  const ago = graph({
    long: { kind: "signal", side: "long" }, c: { kind: "compare", op: ">" }, x: { kind: "price", field: "open", ago: MAX_BARS }, y: close,
  }, [["c", "long", "trigger"], ["x", "c", "a"], ["y", "c", "b"]])
  assert.equal(warmupOf(compiled(ago)), MAX_BARS)
  const window = `rsi(bar.close for bar in candles[i - ${MAX_BARS + 1}:i])`
  assert.equal(parsePython(compiled(ago).replace("candles[i - 10000].open", window)).ok, false)
})

test("Python nodes cannot assign the signal lines that reopen as signal blocks", () => {
  for (const source of ["long = True", 'long = state.get("armed", False)', "short = candle.close < candle.open"]) {
    rejected(graph({ python: { kind: "python", source } }, []), /Long and Short blocks/)
  }
  const nested = graph({ python: { kind: "python", source: 'if state.get("armed"):\n    long = False' } }, [])
  assert.equal(compiled(parsed(compiled(nested))), compiled(nested))
  const signals = graph({
    long: { kind: "signal", side: "long" }, c: { kind: "compare", op: ">" }, x: close, y: close, python: { kind: "python", source: "short = True" },
  }, [["c", "long", "trigger"], ["x", "c", "a"], ["y", "c", "b"]])
  rejected(signals, /Long and Short blocks/)
})

test("cron settings accept only single-spaced fields from the engine charset", () => {
  const cron = (value: string) => triggerProblem({ kind: "trigger", event: "cron", value })
  assert.equal(cron("0 9 * * 1-5"), null)
  for (const value of ["0\t9 * * 1-5", "0 9 * * 1-5\n", "0 9\n* * 1-5", " 0 9 * * 1-5", "0 9 * * 1-5 ", "0  9 * * 1-5", "0 9 * * 1-5\u00a0", "0 9 * * MON"]) {
    assert.notEqual(cron(value), null, JSON.stringify(value))
  }
  assert.equal(readTrigger('trigger("cron", "0 9\t* * 1-5")'), null)
})

test("custom Python preserves significant whitespace in both signal block round trips", () => {
  const note = 'note = """keep  \n  \nthis"""'
  const source = STARTER_SOURCE.replace(/^target = /m, note + "\ntarget = ")
  const projected = parsed(source)
  const custom = projected.nodes.find(node => node.data.kind === "python")
  assert.ok(custom)
  assert.deepEqual(custom.data, { kind: "python", source: note })
  assert.equal(compiled(projected), source)
  const updated = compileGraph(applyTradingRule(projected, rule))
  assert.ok(updated.ok)
  assert.notEqual(updated.source, source)
  const span = updated.ranges.get(custom.id)
  assert.ok(span)
  assert.equal(updated.source.slice(span.from, span.to), note)

  const generated = compiled(graph({ python: { kind: "python", source: note } }, []))
  assert.equal(compiled(parsed(generated)), generated)
})

test("rejects a scalar projection that would strip trailing spaces after a statement", () => {
  const source = STARTER_SOURCE.replace(/^target = /m, 'note = "keep"  \ntarget = ')
  const result = parsePython(source)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.message, /Line 4/)
  const logic = pythonToBlocks(source)
  assert.ok(logic.ok)
  assert.equal(blocksToPython(logic), source)
  const edited = changeBlocks(logic, { action: "append" }, ["size = 2"])
  assert.ok(edited.ok)
  assert.equal(edited.source, source + "size = 2\n")
})

test("code with a rejected custom statement stays outside the signal graph", () => {
  const source = STARTER_SOURCE.replace(/^target = /m, "score = state.secret\ntarget = ")
  const result = parsePython(source)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.message, /public data fields/)

  const logic = pythonToBlocks(source)
  assert.ok(logic.ok)
  assert.equal(blocksToPython(logic), source)

  const corrected = source.replace("state.secret", 'state["score"]')
  assert.equal(compiled(parsed(corrected)), corrected)
})

test("declaration-like lines inside Python strings round trip as custom code", () => {
  const note = [
    'note = """',
    "long = True",
    'risk("stop_loss", 2)',
    'if batch.venue not in ["example-venue"]:',
    '"""',
  ].join("\n")
  const source = compiled(graph({ python: { kind: "python", source: note } }, []))
  assert.equal(compiled(parsed(source)), source)
})

test("malformed Python cannot project a partial signal graph", () => {
  const source = STARTER_SOURCE.replace(/^target = /m, "note = )\ntarget = ")
  const result = parsePython(source)
  assert.ok(!result.ok)
  assert.equal(result.line, 4)
  assert.match(result.message, /Python syntax/)
})

test("custom Python blocks reject actual directive calls", () => {
  for (const source of ['trigger("candle", "1h")', 'if long:\n    risk("stop_loss", 2)']) {
    rejected(graph({ python: { kind: "python", source } }, []), /Use the required Trigger or a Risk control/)
  }
})
