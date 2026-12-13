import { contextNames, contextProblems, mathMembers, strategyBuiltins } from "./lib/strategy-context.ts"
import { FLAT_SOURCE } from "./lib/strategy-blocks.ts"
import { completeFromList, ifNotIn, snippetCompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete"
import { localCompletionSource, pythonLanguage } from "@codemirror/lang-python"
import type { Diagnostic } from "@codemirror/lint"
import type { EditorState } from "@codemirror/state"

export const STRATEGY_API = {
  Batch: {
    asset: ["str | None", "Asset identifier for this run."],
    venue: ["str | None", "Venue identifier for this run."],
    candles: ["Sequence[Candle]", "Matching observations through the current event."],
    funding: ["Sequence[Funding]", "Funding events available in this evaluation."],
    validate_closes: ["() -> None", "Raise ValueError if any close is nonpositive or nonfinite."],
  },
  Candle: {
    start_ms: ["int", "Inclusive candle start, UTC milliseconds."],
    end_ms: ["int", "Exclusive candle end, UTC milliseconds."],
    open: ["Decimal", "First price of the candle."],
    high: ["Decimal", "Highest price of the candle."],
    low: ["Decimal", "Lowest price of the candle."],
    close: ["Decimal", "Last price of the candle."],
  },
  Funding: {
    time_ms: ["int", "UTC milliseconds of the funding event."],
    rate: ["Decimal", "Funding rate as a decimal fraction."],
  },
} as const

const globals: Completion[] = [
  ...["event", "history", "state", "position", "trigger", "target", "risk", "i", "candle", "candles"].map(label => ({ label, detail: "Event context" })),
  { label: "batch", detail: "Batch", info: "Read-only candles and funding." },
  { label: "params", detail: "dict[str, JSONValue] | None", info: "User-supplied JSON parameters." },
  { label: "array", detail: "array(typecode, initializer=())", info: "Preloaded. Typed numeric array." },
  ...contextNames.filter(name => name !== "array").map(label => ({ label, detail: "Strategy context" })),
  snippetCompletion(FLAT_SOURCE, {
    label: "strategy", detail: "Strategy skeleton", type: "keyword",
  }),
]

function members(type: keyof typeof STRATEGY_API): Completion[] {
  return Object.entries(STRATEGY_API[type]).map(([label, [detail, info]]) => ({
    label, detail, info, type: detail.startsWith("(") ? "method" : "property",
  }))
}

const batchMembers = completeFromList(members("Batch"))
const eventMembers = completeFromList(["kind", "detail", "price", "size", "time_ns", "order_id", "bid", "ask", "open", "close", "high", "low"].map(label => ({ label })))
const candleMembers = completeFromList(members("Candle"))
const fundingMembers = completeFromList(members("Funding"))
const mathOptions = completeFromList(mathMembers.map(label => ({ label })))
const globalOptions = completeFromList(globals)

const importPrefix = /^\s*(?:from|import)\s+\w*$/

function linePrefix(context: CompletionContext) {
  const { text, from } = context.state.doc.lineAt(context.pos)
  return text.slice(0, context.pos - from)
}

export const strategyCompletion = ifNotIn(["String", "FormatString", "Comment"], (context: CompletionContext) => {
  const prefix = linePrefix(context)
  if (importPrefix.test(prefix)) return null
  if (/\bmath\.\w*$/.test(prefix)) return mathOptions(context)
  if (/\bbatch\.candles\[[^\]\n]+\]\.\w*$/.test(prefix)) return candleMembers(context)
  if (/\bbatch\.funding\[[^\]\n]+\]\.\w*$/.test(prefix)) return fundingMembers(context)
  if (/\bbatch\.\w*$/.test(prefix)) return batchMembers(context)
  const member = /\b(\w+)\.\w*$/.exec(prefix)
  if (member?.[1] === "event") return eventMembers(context)
  if (member?.[1] === "candle") return candleMembers(context)
  if (member?.[1] === "funding") return fundingMembers(context)
  if (/\.\w*$/.test(prefix)) return null
  return globalOptions(context)
})

const keywords = completeFromList([...strategyBuiltins, ..."and as assert break class continue def elif else except False for if in is lambda match case None not or pass raise return True try while".split(" ")])

export const strategyCompletions = [
  strategyCompletion,
  (context: CompletionContext) => importPrefix.test(linePrefix(context)) ? null : localCompletionSource(context),
  ifNotIn(["String", "FormatString", "Comment"], (context: CompletionContext) =>
    importPrefix.test(linePrefix(context)) || /\.\w*$/.test(linePrefix(context)) ? null : keywords(context)),
]

export function syntaxDiagnostics(state: EditorState): Diagnostic[] {
  const diagnostics: Diagnostic[] = contextProblems(state.doc.toString()).map(problem => ({ ...problem, severity: "error" }))
  pythonLanguage.parser.parse(state.doc.toString()).iterate({
    enter({ type, from, to }) {
      if (type.isError) diagnostics.push({ from, to, severity: "error", message: "Incomplete or invalid Python syntax." })
    },
  })
  return diagnostics
}
