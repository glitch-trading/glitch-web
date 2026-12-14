import { makeTrigger, readTrigger, triggerLabel, triggerProblem, type Trigger } from "./strategy-trigger.ts"
import { riskCode, riskLabel, riskNames, riskProblem, readRisks, type Risk } from "./strategy-risk.ts"
import { actions, defaultSource, indicatorHelpers, modeNames, modes, sourceFromLines, sourceLines, sourceProblem, type MarketSource, type Mode } from "./strategy-settings.ts"
import { contextProblems } from "./strategy-context.ts"
import { statement, statements } from "./advanced-nodes.ts"
import { pythonToBlocks } from "./python-blocks.ts"

export const FIELDS = ["open", "high", "low", "close"] as const
export const INDICATORS = ["highest", "lowest", "mean", "change", "rsi", "wma", "deviation"] as const
export const COMPARATORS = [">", "<", ">=", "<="] as const
export const SIDES = ["long", "short"] as const
export const MAX_BARS = 10_000

export type Field = typeof FIELDS[number]
export type Indicator = typeof INDICATORS[number]
export type Comparator = typeof COMPARATORS[number]
export type Side = typeof SIDES[number]

export type BlockData =
  | Trigger
  | MarketSource
  | Risk
  | { kind: "action"; mode: Mode }
  | { kind: "python"; source: string }
  | { kind: "price"; field: Field; ago: number }
  | { kind: "indicator"; fn: Indicator; field: Field; bars: number }
  | { kind: "number"; value: string }
  | { kind: "compare"; op: Comparator }
  | { kind: "all" }
  | { kind: "any" }
  | { kind: "not" }
  | { kind: "choose" }
  | { kind: "signal"; side: Side }

export type BlockKind = BlockData["kind"]
export type Slot = "a" | "b" | "input" | "inputs" | "trigger" | "test" | "yes" | "no"
export type Port = "number" | "boolean"

export interface BlockNode { id: string; position: { x: number; y: number }; data: BlockData }
export interface BlockEdge { id: string; source: string; target: string; targetHandle: Slot }
export interface BlockGraph { nodes: BlockNode[]; edges: BlockEdge[] }

type Value = Extract<BlockData, { kind: "price" | "indicator" | "number" }>
type Condition =
  | { kind: "compare"; op: Comparator; a: Value; b: Value }
  | { kind: "all" | "any"; items: Condition[] }
  | { kind: "not"; item: Condition }
  | { kind: "choose"; test: Condition; yes: Condition; no: Condition }

interface Program { trigger?: Trigger; risks?: Risk[]; source?: MarketSource; mode?: Mode; statements?: string[]; long: Condition | null; short: Condition | null }

interface GraphErrors { errors: string[]; nodeErrors: ReadonlyMap<string, string> }
export interface CodeSpan { from: number; to: number }
export type CompileResult = { ok: true; ranges: ReadonlyMap<string, CodeSpan>; source: string; rules: string[] } | ({ ok: false } & GraphErrors)
export type ParseResult = { ok: true; graph: BlockGraph } | { ok: false; line: number | null; message: string }

const NUMBER = /^-?\d+(\.\d+)?$/

export function slots(data: BlockData): { handle: Slot; accepts: Port; many: boolean }[] {
  switch (data.kind) {
    case "source":
    case "trigger":
    case "risk":
    case "action":
    case "python":
    case "price":
    case "indicator":
    case "number": return []
    case "compare": return [{ handle: "a", accepts: "number", many: false }, { handle: "b", accepts: "number", many: false }]
    case "all":
    case "any": return [{ handle: "inputs", accepts: "boolean", many: true }]
    case "not": return [{ handle: "input", accepts: "boolean", many: false }]
    case "choose": return [
      { handle: "test", accepts: "boolean", many: false },
      { handle: "yes", accepts: "boolean", many: false },
      { handle: "no", accepts: "boolean", many: false },
    ]
    case "signal": return [{ handle: "trigger", accepts: "boolean", many: false }]
    default: return unreachable(data)
  }
}

export function output(data: BlockData): Port | null {
  switch (data.kind) {
    case "price":
    case "indicator":
    case "number": return "number"
    case "compare":
    case "all":
    case "any":
    case "choose":
    case "not": return "boolean"
    case "source":
    case "trigger":
    case "risk":
    case "action":
    case "python":
    case "signal": return null
    default: return unreachable(data)
  }
}

export const comparisonNames: Record<Comparator, string> = {
  ">": "Above", "<": "Below", ">=": "At or above", "<=": "At or below",
}

export function label(data: BlockData): string {
  switch (data.kind) {
    case "source": return "Market source"
    case "trigger": return triggerLabel(data)
    case "risk": return riskLabel(data)
    case "action": return modeNames[data.mode]
    case "python": return data.source.split("\n")[0]
    case "price": return data.ago === 0 ? `current ${data.field}` : `${data.field} ${data.ago} ${data.ago === 1 ? "bar" : "bars"} ago`
    case "indicator": return data.fn === "change"
      ? `% change of ${data.field} over ${data.bars} bars`
      : `${data.bars}-bar ${data.fn === "mean" ? "average" : data.fn} ${data.field}`
    case "number": return data.value
    case "compare": return comparisonNames[data.op]
    case "all": return "all true"
    case "any": return "any true"
    case "not": return "Reverse condition"
    case "choose": return "If / else"
    case "signal": return data.side === "long" ? "Long" : "Short"
    default: return unreachable(data)
  }
}

export function dataProblem(data: BlockData): string | null {
  switch (data.kind) {
    case "source": return sourceProblem(data)
    case "trigger": return triggerProblem(data)
    case "risk": return riskProblem(data)
    case "action": return modes.includes(data.mode) ? null : "Choose a listed target direction."
    case "python":
      if (/^(?:long|short) = /.test(data.source)) return "Set long and short with Long and Short blocks, or assign them inside an if, for or while body."
      return contextProblems(data.source, false)[0]?.message ?? (statement(data.source) ? null : "Enter one Python statement, including its indented body.")
    case "price":
      if (!FIELDS.includes(data.field)) return `unknown field ${String(data.field)}; use ${FIELDS.join(", ")}`
      return bounded(data.ago, 0) ? null : `bars ago must be a whole number from 0 to ${MAX_BARS}`
    case "indicator":
      if (!INDICATORS.includes(data.fn)) return `unknown indicator ${String(data.fn)}; use ${INDICATORS.join(", ")}`
      if (!FIELDS.includes(data.field)) return `unknown field ${String(data.field)}; use ${FIELDS.join(", ")}`
      return bounded(data.bars, 1, maxBars(data.fn)) ? null : `bars must be a whole number from 1 to ${maxBars(data.fn)}`
    case "number": return NUMBER.test(data.value) ? null : "number must be a plain decimal such as 0.02 or -1"
    case "compare": return COMPARATORS.includes(data.op) ? null : `unknown comparison; use ${COMPARATORS.join(" ")}`
    case "all":
    case "any":
    case "choose":
    case "not": return null
    case "signal": return SIDES.includes(data.side) ? null : "signal side must be long or short"
    default: return unreachable(data)
  }
}

export function maxBars(fn: Indicator) {
  return fn === "rsi" ? MAX_BARS - 1 : MAX_BARS
}

function bounded(value: number, min: number, max = MAX_BARS) {
  return Number.isSafeInteger(value) && value >= min && value <= max
}

function unreachable(value: never): never {
  throw new Error(`Unhandled block ${JSON.stringify(value)}`)
}

const title = (node: BlockNode) => `${node.data.kind} block ${node.id}`

export function compileGraph(graph: BlockGraph): CompileResult {
  const origins = new Map<Condition | Value, string>()
  const program = graphToProgram(graph, origins)
  if ("errors" in program) return { ok: false, ...program }
  const source = programToPython(program)
  return { ok: true, source, rules: tradingRules(program), ranges: blockRanges(graph, program, source, origins) }
}

function graphToProgram(graph: BlockGraph, origins?: Map<Condition | Value, string>): Program | GraphErrors {
  const errors = new Set<string>()
  const nodeErrors = new Map<string, string>()
  function report(message: string, ...ids: string[]) {
    errors.add(message)
    for (const id of ids) if (!nodeErrors.has(id)) nodeErrors.set(id, message)
  }
  const nodes = new Map<string, BlockNode>()
  for (const node of graph.nodes) {
    if (nodes.has(node.id)) report(`Duplicate block id ${node.id}.`, node.id)
    nodes.set(node.id, node)
    const problem = dataProblem(node.data)
    if (problem) report(problem, node.id)
  }

  const inputs = new Map<string, Map<Slot, string[]>>()
  for (const edge of graph.edges) {
    const source = nodes.get(edge.source)
    const target = nodes.get(edge.target)
    if (!source || !target) { report(`Connection ${edge.id} points at a missing block.`, edge.source, edge.target); continue }
    const slot = slots(target.data).find(({ handle }) => handle === edge.targetHandle)
    if (!slot) { report(`${title(target)} has no input named ${edge.targetHandle}.`, target.id); continue }
    if (output(source.data) !== slot.accepts) {
      report(`${title(target)} input ${slot.handle} needs a ${slot.accepts}, but ${title(source)} gives ${output(source.data) ?? "nothing"}.`, target.id, source.id)
      continue
    }
    const bySlot = inputs.get(target.id) ?? new Map<Slot, string[]>()
    bySlot.set(slot.handle, [...bySlot.get(slot.handle) ?? [], source.id])
    inputs.set(target.id, bySlot)
  }

  const triggers = graph.nodes.filter(node => node.data.kind === "trigger")
  if (triggers.length !== 1) report("Every strategy needs exactly one Trigger.", ...triggers.map(node => node.id))
  const trigger = triggers[0]?.data
  const sources = graph.nodes.filter(node => node.data.kind === "source")
  const actions = graph.nodes.filter(node => node.data.kind === "action")
  if (sources.length !== 1) report("Every strategy needs exactly one Source.", ...sources.map(node => node.id))
  if (actions.length !== 1) report("Every strategy needs exactly one Action.", ...actions.map(node => node.id))
  const source = sources[0]?.data
  const action = actions[0]?.data
  const risks: Risk[] = []
  const riskIds = new Map<string, string>()
  for (const { id, data } of graph.nodes) {
    if (data.kind !== "risk") continue
    const duplicate = riskIds.get(data.control)
    if (duplicate) report("Use one " + riskNames[data.control] + " block.", duplicate, id)
    riskIds.set(data.control, id)
    risks.push(data)
  }
  const reached = new Set<string>()
  const visiting = new Set<string>()
  function connected(node: BlockNode, handle: Slot): BlockNode[] {
    return (inputs.get(node.id)?.get(handle) ?? []).map(id => nodes.get(id)).filter(item => item !== undefined)
  }
  function one(node: BlockNode, handle: Slot): BlockNode | null {
    const found = connected(node, handle)
    if (found.length !== 1) {
      report(`${title(node)} needs exactly one connection on input ${handle}; it has ${found.length}.`, node.id)
      return null
    }
    return found[0]
  }
  function value(node: BlockNode): Value | null {
    reached.add(node.id)
    const data = node.data
    if (data.kind !== "price" && data.kind !== "indicator" && data.kind !== "number") return null
    const item = { ...data }
    origins?.set(item, node.id)
    return item
  }
  function condition(node: BlockNode): Condition | null {
    const result = readCondition(node)
    if (result) origins?.set(result, node.id)
    return result
  }
  function readCondition(node: BlockNode): Condition | null {
    if (visiting.has(node.id)) {
      const path = [...visiting]
      report(`${title(node)} is part of a loop. Blocks must flow one way into a signal.`, ...path.slice(path.indexOf(node.id)))
      return null
    }
    visiting.add(node.id)
    reached.add(node.id)
    try {
      const data = node.data
      switch (data.kind) {
        case "compare": {
          const a = one(node, "a"), b = one(node, "b")
          const left = a && value(a), right = b && value(b)
          return left && right ? { kind: "compare", op: data.op, a: left, b: right } : null
        }
        case "all":
        case "any": {
          const found = connected(node, "inputs")
          if (found.length < 2) { report(`${title(node)} needs at least two inputs; it has ${found.length}.`, node.id); return null }
          const items = found.map(condition)
          return items.every(item => item !== null) ? { kind: data.kind, items } : null
        }
        case "choose": {
          const test = one(node, "test"), yes = one(node, "yes"), no = one(node, "no")
          const when = test && condition(test), left = yes && condition(yes), right = no && condition(no)
          return when && left && right ? { kind: "choose", test: when, yes: left, no: right } : null
        }
        case "not": {
          const input = one(node, "input")
          const item = input && condition(input)
          return item ? { kind: "not", item } : null
        }
        default: return null
      }
    } finally {
      visiting.delete(node.id)
    }
  }

  const sides: Record<Side, Condition | null> = { long: null, short: null }
  for (const side of SIDES) {
    const signals = graph.nodes.filter(node => node.data.kind === "signal" && node.data.side === side)
    if (signals.length > 1) report(`Use one ${side} signal block; found ${signals.length}.`, ...signals.map(node => node.id))
    const signal = signals[0]
    if (!signal) continue
    reached.add(signal.id)
    const trigger = one(signal, "trigger")
    sides[side] = trigger && condition(trigger)
  }
  for (const node of graph.nodes) {
    if (!["python", "source", "trigger", "action", "risk"].includes(node.data.kind) && !reached.has(node.id)) report(`${title(node)} is not connected to a signal.`, node.id)
  }
  const statements = graph.nodes.flatMap(node => node.data.kind === "python" ? [node.data.source.trimEnd()] : [])
  if (errors.size || trigger?.kind !== "trigger" || source?.kind !== "source" || action?.kind !== "action") return { errors: [...errors], nodeErrors }
  return { source, trigger, risks, mode: action.mode, statements, ...sides }
}

const prec = (condition: Condition) => condition.kind === "any" ? 1 : condition.kind === "all" ? 2 : condition.kind === "not" ? 3 : 4

function conditionText(condition: Condition, min: number): string {
  let text: string
  switch (condition.kind) {
    case "compare": text = `${valueText(condition.a)} ${condition.op} ${valueText(condition.b)}`; break
    case "all": text = condition.items.map(item => conditionText(item, 2)).join(" and "); break
    case "any": text = condition.items.map(item => conditionText(item, 1)).join(" or "); break
    case "choose": text = `(${conditionText(condition.yes, 0)} if ${conditionText(condition.test, 0)} else ${conditionText(condition.no, 0)})`; break
    case "not": text = `not ${conditionText(condition.item, 3)}`; break
    default: return unreachable(condition)
  }
  return prec(condition) < min ? `(${text})` : text
}

function price(field: Field, ago: number) {
  return ago === 0 ? `candle.${field}` : `candles[i - ${ago}].${field}`
}

function valueText(value: Value): string {
  switch (value.kind) {
    case "price": return price(value.field, value.ago)
    case "number": return `Decimal("${value.value}")`
    case "indicator": {
      const bars = value.bars + (value.fn === "rsi" ? 1 : 0)
      const window = `bar.${value.field} for bar in candles[i - ${bars}:i]`
      switch (value.fn) {
        case "rsi":
        case "wma":
        case "deviation": return `${value.fn}(${window})`
        case "highest": return `max(${window})`
        case "lowest": return `min(${window})`
        case "mean": return `sum(${window}) / ${value.bars}`
        case "change": return `(candle.${value.field} - ${price(value.field, value.bars)}) / ${price(value.field, value.bars)}`
        default: return unreachable(value.fn)
      }
    }
    default: return unreachable(value)
  }
}

function eventText(text: string, trigger: Trigger | undefined) {
  return !trigger || trigger.event === "candle" ? text : text.replaceAll("candle.", "event.")
    .replaceAll("candles[", "history[").replaceAll(".close", ".price")
}

function blockRanges(graph: BlockGraph, program: Program, source: string, origins: Map<Condition | Value, string>) {
  const ranges = new Map<string, CodeSpan>()
  function expression(item: Condition | Value, offset: number): number {
    const text = item.kind === "price" || item.kind === "number" || item.kind === "indicator"
      ? valueText(item) : conditionText(item, 0)
    const emitted = eventText(text, program.trigger)
    const from = source.indexOf(emitted, offset)
    const to = from + emitted.length
    const id = origins.get(item)
    if (id && !ranges.has(id)) ranges.set(id, { from, to })
    let next = from
    const children = item.kind === "compare" ? [item.a, item.b]
      : item.kind === "choose" ? [item.yes, item.test, item.no]
      : item.kind === "not" ? [item.item]
      : item.kind === "all" || item.kind === "any" ? item.items : []
    for (const child of children) next = expression(child, next)
    return to
  }
  const lineEnd = (from: number) => source.indexOf("\n", from)
  const decisionStart = source.lastIndexOf("\ntarget = ") + 1
  let statementStart = decisionStart - (program.statements ?? []).reduce((sum, item) => sum + item.length + 1, 0)
  for (const { id, data } of graph.nodes) {
    if (data.kind === "signal") {
      const prefix = data.side + " = "
      const from = source.indexOf("\n" + prefix) + 1
      ranges.set(id, { from, to: lineEnd(from) })
      const condition = program[data.side]
      if (condition) expression(condition, from + prefix.length)
    } else if (data.kind === "source") {
      const guards = sourceLines(data)
      const from = guards.length ? source.indexOf(guards[0]) : 0
      ranges.set(id, { from, to: guards.length ? from + guards.join("\n").length : lineEnd(0) })
    } else if (data.kind === "trigger") {
      ranges.set(id, { from: 0, to: lineEnd(0) })
    } else if (data.kind === "risk") {
      const from = source.indexOf('risk("' + data.control + '"')
      ranges.set(id, { from, to: lineEnd(from) })
    } else if (data.kind === "action") {
      const from = decisionStart
      ranges.set(id, { from, to: lineEnd(from) })
    } else if (data.kind === "python") {
      const from = statementStart
      const to = from + data.source.trimEnd().length
      ranges.set(id, { from, to })
      statementStart = to + 1
    }
  }
  return ranges
}

function lookback(condition: Condition | null): number {
  if (!condition) return 0
  switch (condition.kind) {
    case "compare": return Math.max(...[condition.a, condition.b].map(value =>
      value.kind === "price" ? value.ago : value.kind === "indicator" ? value.bars + (value.fn === "rsi" ? 1 : 0) : 0))
    case "all":
    case "any": return Math.max(...condition.items.map(lookback))
    case "choose": return Math.max(lookback(condition.test), lookback(condition.yes), lookback(condition.no))
    case "not": return lookback(condition.item)
    default: return unreachable(condition)
  }
}

function programToPython(program: Program): string {
  const trigger = program.trigger ?? makeTrigger("candle")
  const long = program.long ? eventText(conditionText(program.long, 0), trigger) : ""
  const short = program.short ? eventText(conditionText(program.short, 0), trigger) : ""
  const warmup = Math.max(lookback(program.long), lookback(program.short))
  return [
    'trigger("' + trigger.event + '", "' + trigger.value + '"' + (warmup ? ", " + warmup : "") + ")",
    ...riskCode(program.risks ?? []),
    ...sourceLines(program.source ?? defaultSource),
    ...indicatorHelpers([long, short]),
    ...(long ? ["long = " + long] : []),
    ...(short ? ["short = " + short] : []),
    ...(program.statements ?? []),
    "target = " + actions[program.mode ?? "both"],
    "",
  ].join("\n")
}

type Token = { type: "name" | "int" | "string" | "op"; text: string }

class ParseFailure extends Error {}

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  const pattern = /\s*(?:([A-Za-z_]\w*)|(\d+)|"([^"\\]*)"|(>=|<=|[-()[\].:,/<>]))/y
  let index = 0
  while (index < text.length) {
    if (/^\s*$/.test(text.slice(index))) break
    pattern.lastIndex = index
    const match = pattern.exec(text)
    if (!match) throw new ParseFailure(`unexpected text "${text.slice(index).trim().slice(0, 20)}"`)
    if (match[1] !== undefined) tokens.push({ type: "name", text: match[1] })
    else if (match[2] !== undefined) tokens.push({ type: "int", text: match[2] })
    else if (match[3] !== undefined) tokens.push({ type: "string", text: match[3] })
    else tokens.push({ type: "op", text: match[4] })
    index = pattern.lastIndex
  }
  return tokens
}

function parseCondition(text: string): Condition | null {
  if (text === "False") return null
  const tokens = tokenize(text)
  let at = 0
  const peek = () => tokens[at]?.text
  function expect(text: string) {
    if (tokens[at]?.text !== text) throw new ParseFailure(`expected "${text}" but found ${tokens[at] ? `"${tokens[at].text}"` : "the end of the line"}`)
    at += 1
  }
  function int(min: number, max = MAX_BARS) {
    const token = tokens[at]
    const value = token?.type === "int" ? Number(token.text) : NaN
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new ParseFailure(`expected a whole number from ${min} to ${max}`)
    at += 1
    return value
  }
  function field(): Field {
    const name = tokens[at]?.text
    const found = FIELDS.find(item => item === name)
    if (!found) throw new ParseFailure(`expected a candle field (${FIELDS.join(", ")})`)
    at += 1
    return found
  }
  function lagged(): { field: Field; ago: number } {
    if (peek() === "candle") { expect("candle"); expect("."); return { field: field(), ago: 0 } }
    expect("candles"); expect("["); expect("i"); expect("-")
    const ago = int(1)
    expect("]"); expect(".")
    return { field: field(), ago }
  }
  function window(): { field: Field; bars: number } {
    expect("("); expect("bar"); expect(".")
    const name = field()
    expect("for"); expect("bar"); expect("in"); expect("candles"); expect("["); expect("i"); expect("-")
    const bars = int(1)
    expect(":"); expect("i"); expect("]"); expect(")")
    return { field: name, bars }
  }
  function value(): Value {
    const head = peek()
    if (head === "candle" || head === "candles") return { kind: "price", ...lagged() }
    if (head === "max" || head === "min") {
      at += 1
      return { kind: "indicator", fn: head === "max" ? "highest" : "lowest", ...window() }
    }
    if (head === "rsi" || head === "deviation" || head === "wma") {
      at += 1
      const { bars, field } = window()
      if (head === "rsi" && bars < 2) throw new ParseFailure("RSI needs at least two prices")
      return { kind: "indicator", fn: head, field, bars: bars - (head === "rsi" ? 1 : 0) }
    }
    if (head === "sum") {
      at += 1
      const found = window()
      expect("/")
      if (int(1) !== found.bars) throw new ParseFailure("a mean must divide by its window length")
      return { kind: "indicator", fn: "mean", ...found }
    }
    if (head === "Decimal") {
      expect("Decimal"); expect("(")
      const token = tokens[at]
      if (token?.type !== "string" || !NUMBER.test(token.text)) throw new ParseFailure("Decimal needs a plain decimal string such as \"0.02\"")
      at += 1
      expect(")")
      return { kind: "number", value: token.text }
    }
    if (head === "(") {
      expect("(")
      const now = lagged()
      expect("-")
      const base = lagged()
      expect(")")
      if (now.ago !== 0 || base.ago === 0 || base.field !== now.field) throw new ParseFailure("a % change compares the current bar with the same field N bars ago")
      expect("/")
      const divisor = lagged()
      if (divisor.field !== base.field || divisor.ago !== base.ago) throw new ParseFailure("a % change divides by the same past value")
      return { kind: "indicator", fn: "change", field: now.field, bars: base.ago }
    }
    throw new ParseFailure(`expected a price, indicator or Decimal number but found ${head ? `"${head}"` : "the end of the line"}`)
  }
  function compare(): Condition {
    const a = value()
    const op = COMPARATORS.find(item => item === peek())
    if (!op) throw new ParseFailure(`expected one of ${COMPARATORS.join(" ")}`)
    at += 1
    return { kind: "compare", op, a, b: value() }
  }
  function unary(): Condition {
    if (peek() === "not") { at += 1; return { kind: "not", item: unary() } }
    if (peek() === "(") {
      const start = at
      try { return compare() } catch (error) {
        if (!(error instanceof ParseFailure)) throw error
        at = start
      }
      expect("(")
      const inner = any()
      if (peek() === "if") {
        expect("if")
        const test = any()
        expect("else")
        const no = any()
        expect(")")
        return { kind: "choose", test, yes: inner, no }
      }
      expect(")")
      return inner
    }
    return compare()
  }
  function chain(kind: "all" | "any", word: string, next: () => Condition): Condition {
    const items = [next()]
    while (peek() === word) { at += 1; items.push(next()) }
    return items.length === 1 ? items[0] : { kind, items }
  }
  const all = () => chain("all", "and", unary)
  const any = () => chain("any", "or", all)
  const result = any()
  if (at !== tokens.length) throw new ParseFailure(`unexpected "${tokens[at].text}" after the condition`)
  return result
}

const lines = (source: string) => source.replace(/\r\n?/g, "\n").replace(/\s+$/, "").split("\n").map(line => line.trimEnd())

export function parsePython(source: string): ParseResult {
  const text = lines(source)
  const trigger = readTrigger(text[0])
  if (!trigger) return { ok: false, line: null, message: "Check the trigger and market filters." }
  const parsed = pythonToBlocks(source)
  if (!parsed.ok) return parsed
  const headers = parsed.blocks.map(({ from, to }) => ({
    from, text: source.slice(from, to).split(/\r\n?|\n/, 1)[0].trimEnd(),
  }))
  const declarations = headers.map(header => header.text)
  const market = sourceFromLines(declarations)
  if (!market) return { ok: false, line: null, message: "Check the trigger and market filters." }
  const program: Program = { trigger, source: market, long: null, short: null, risks: readRisks(declarations) }
  if (program.risks?.some(riskProblem)) return { ok: false, message: "Invalid risk limit.", line: null }
  for (const side of SIDES) {
    const prefix = side + " = "
    const header = headers.find(({ text }) => text.startsWith(prefix))
    if (!header) continue
    try {
      const input = header.text.slice(prefix.length).replaceAll("event.", "candle.").replaceAll("history[", "candles[").replaceAll(".price", ".close")
      program[side] = parseCondition(input)
    } catch (error) {
      if (!(error instanceof ParseFailure)) throw error
      const line = source.slice(0, header.from).split(/\r\n?|\n/).length
      return { ok: false, line, message: "Line " + line + ": " + error.message + "." }
    }
  }
  program.mode = modes.find(mode => text.at(-1) === "target = " + actions[mode]) ?? "both"
  const generated = programToPython(program)
  const base = lines(generated)
  const start = base.length - 1
  if (text.length > base.length) {
    const custom = source.split(/\r\n?|\n/).slice(start, text.length - 1).join("\n")
    program.statements = statements(custom)
  }
  const canonical = program.statements?.length ? programToPython(program) : generated
  const expected = lines(canonical)
  const differs = Array.from({ length: Math.max(expected.length, text.length) }, (_, index) => index)
    .find(index => expected[index] !== text[index])
  if (differs !== undefined) {
    return {
      ok: false, line: differs + 1,
      message: `Line ${differs + 1} differs from the block form. Expected: ${expected[differs]?.trim() || "(no line)"}`,
    }
  }
  if (source !== canonical) {
    const original = source.split("\n")
    const formatted = canonical.split("\n")
    const index = original.findIndex((line, index) => line !== formatted[index])
    const line = index < 0 ? original.length : index + 1
    return { ok: false, line, message: `Line ${line} would be reformatted by the signal blocks.` }
  }
  const graph = programToGraph(program)
  const checked = graphToProgram(graph)
  if ("errors" in checked) return { ok: false, line: null, message: checked.errors.join(" ") }
  return { ok: true, graph }
}

export const COLUMN = 272
export const ROW = 164

function programToGraph(program: Program): BlockGraph {
  const nodes: BlockNode[] = []
  const edges: BlockEdge[] = []
  let row = 0
  function add(data: BlockData, depth: number, inputs: [BlockNode, Slot][] = []): BlockNode {
    const y = inputs.length ? (inputs[0][0].position.y + inputs[inputs.length - 1][0].position.y) / 2 : row++ * ROW
    const node = { id: `n${nodes.length + 1}`, position: { x: -depth * COLUMN, y }, data }
    nodes.push(node)
    for (const [source, targetHandle] of inputs) {
      edges.push({ id: `e${edges.length + 1}`, source: source.id, target: node.id, targetHandle })
    }
    return node
  }
  function condition(item: Condition, depth: number): BlockNode {
    switch (item.kind) {
      case "compare": return add({ kind: "compare", op: item.op }, depth, [
        [add(item.a, depth + 1), "a"], [add(item.b, depth + 1), "b"],
      ])
      case "all":
      case "any": return add({ kind: item.kind }, depth, item.items.map(child => [condition(child, depth + 1), "inputs"]))
      case "choose": return add({ kind: "choose" }, depth, [
        [condition(item.test, depth + 1), "test"],
        [condition(item.yes, depth + 1), "yes"],
        [condition(item.no, depth + 1), "no"],
      ])
      case "not": return add({ kind: "not" }, depth, [[condition(item.item, depth + 1), "input"]])
      default: return unreachable(item)
    }
  }
  for (const side of SIDES) {
    const rule = program[side]
    if (rule) add({ kind: "signal", side }, 0, [[condition(rule, 1), "trigger"]])
  }
  const shift = Math.max(0, ...nodes.map(node => -node.position.x))
  for (const node of nodes) node.position.x += shift
  const center = Math.max(0, row - 1) * ROW / 2
  const right = Math.max(0, ...nodes.map(node => node.position.x)) + COLUMN
  nodes.push({ id: "trigger", data: program.trigger ?? makeTrigger("candle"), position: { x: -COLUMN, y: center } })
  nodes.push({ id: "source", data: program.source ?? { ...defaultSource }, position: { x: -2 * COLUMN, y: center } })
  nodes.push({ id: "action", data: { kind: "action", mode: program.mode ?? "both" }, position: { x: right, y: center } })
  for (const [index, data] of (program.risks ?? []).entries()) {
    nodes.push({ id: data.control, data, position: { x: right - COLUMN, y: (row + index) * ROW } })
  }
  row += program.risks?.length ?? 0
  for (const [index, source] of (program.statements ?? []).entries()) {
    nodes.push({ id: "n" + (nodes.length + 1), data: { kind: "python", source },
      position: { x: (index % 3) * COLUMN, y: (row + Math.floor(index / 3)) * ROW } })
  }
  return { nodes, edges }
}

export const STARTER_SOURCE = programToPython({
  long: { kind: "compare", op: ">", a: { kind: "price", field: "close", ago: 0 }, b: { kind: "indicator", fn: "highest", field: "high", bars: 24 } },
  short: { kind: "compare", op: "<", a: { kind: "price", field: "close", ago: 0 }, b: { kind: "indicator", fn: "lowest", field: "low", bars: 24 } },
})

export const references = ["mean", "highest", "lowest", "wma", "previous"] as const
export type Reference = typeof references[number]
export interface TradingRule {
  side: Side
  field: Field
  op: Comparator
  reference: Reference
  bars: number
  combine: "replace" | "all" | "any"
}

export function applyTradingRule(graph: BlockGraph, rule: TradingRule): BlockGraph {
  if (!SIDES.includes(rule.side) || !FIELDS.includes(rule.field) || !COMPARATORS.includes(rule.op)
    || !references.includes(rule.reference) || !["replace", "all", "any"].includes(rule.combine)) {
    throw new Error("Choose a listed position, price, comparison and reference.")
  }
  if (!bounded(rule.bars, 1)) throw new Error(`Choose a whole number of candles from 1 to ${MAX_BARS}.`)
  const program = graphToProgram(graph)
  if ("errors" in program) throw new Error("Finish connecting the existing blocks before adding a rule.")
  const previous = program[rule.side]
  const field = rule.reference === "highest" ? "high" : rule.reference === "lowest" ? "low" : rule.field
  const next: Condition = {
    kind: "compare", op: rule.op, a: { kind: "price", field: rule.field, ago: 0 },
    b: rule.reference === "previous" ? { kind: "price", field, ago: rule.bars }
      : { kind: "indicator", fn: rule.reference, field, bars: rule.bars },
  }
  program[rule.side] = previous && rule.combine !== "replace" ? { kind: rule.combine, items: [previous, next] } : next
  return programToGraph(program)
}

function describe(condition: Condition): string {
  switch (condition.kind) {
    case "compare": {
      const reference = condition.b.kind === "number" ? label(condition.b) : "the " + label(condition.b)
      return `${label(condition.a)} is ${comparisonNames[condition.op].toLowerCase()} ${reference}`
    }
    case "all":
    case "any": return `(${condition.items.map(describe).join(condition.kind === "all" ? " and " : " or ")})`
    case "not": return `the opposite of (${describe(condition.item)})`
    case "choose": return `if ${describe(condition.test)}, use ${describe(condition.yes)}, otherwise use ${describe(condition.no)}`
    default: return unreachable(condition)
  }
}

function tradingRules(program: Program): string[] {
  return SIDES.flatMap(side => {
    const condition = program[side]
    return condition ? [`Signal ${side} when ${describe(condition)}.`] : []
  }).concat((program.risks ?? []).map(riskLabel))
}

export const FLAT_SOURCE = programToPython({ long: null, short: null })
export const MOMENTUM_SOURCE = programToPython({
  long: { kind: "compare", op: ">", a: { kind: "price", field: "close", ago: 0 }, b: { kind: "price", field: "close", ago: 1 } },
  short: null,
})
