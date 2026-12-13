import { triggerNames } from "./strategy-trigger.ts"
import { riskNames } from "./strategy-risk.ts"
import { modeNames } from "./strategy-settings.ts"
import { statement } from "./advanced-nodes.ts"
import type { StrategyCard } from "../strategy-node-card"
import { label, slots, type BlockData, type BlockGraph, type Slot } from "./strategy-blocks.ts"

const indicators = {
  wma: ["wma", "Weighted avg"],
  rsi: ["rsi", "RSI"],
  deviation: ["std_dev", "Std. deviation"],
  highest: ["rolling_max", "Highest"],
  lowest: ["rolling_min", "Lowest"],
  mean: ["moving_avg", "Average"],
  change: ["pct_change", "% change in"],
}
const comparisons = { ">": "gt", "<": "lt", ">=": "gte", "<=": "lte" }
export const portNames: Record<Slot, string> = {
  a: "input", b: "ref", test: "test", yes: "yes", no: "no", inputs: "inputs", input: "input", trigger: "trigger",
}

function windowSize(count: number) {
  return Number.isFinite(count) ? count + " events" : "—"
}

export function tradingCard(block: BlockData, inputs: Partial<Record<Slot, string>> = {}): StrategyCard {
  const rows: StrategyCard["rows"] = slots(block).map(({ handle }) => ({
    key: portNames[handle], value: inputs[handle] ?? "Connect", tone: inputs[handle] ? "default" : "amber",
  }))
  switch (block.kind) {
    case "trigger": return {
      kind: "trigger", fn: block.event, title: triggerNames[block.event],
      rows: [{ key: block.event === "cron" ? "UTC" : block.event === "interval" ? "ms" : "match",
        value: block.value || "Set value", tone: "cyan" }],
    }
    case "source": return {
      kind: "source", fn: "market", title: "Market data",
      rows: [{ key: "assets", value: block.assets || "Any asset", tone: "cyan" },
        { key: "venues", value: block.venues || "Any venue", tone: "magenta" }],
    }
    case "risk": return {
      kind: "risk", fn: block.control, title: riskNames[block.control],
      rows: [
        { key: "limit", value: block.limit + (block.control === "max_hold" ? "h" : "%"), tone: "amber" },
        { key: "on trigger", value: "Exit to flat" },
      ],
    }
    case "action": return {
      kind: "action", fn: "target", title: "Set target",
      rows: [{ key: "mode", value: modeNames[block.mode], tone: "accent" },
        { key: "otherwise", value: "Flat", tone: "amber" }],
    }
    case "python": {
      const node = statement(block.source)
      const part = node?.parts[0]
      const title = part ? block.source.slice(part.from, part.to) : "Check statement"
      if (node?.kind === "Function") return {
        kind: "indicator", heading: "Logic", fn: node.kind, title, rows: [
          { key: "inputs", value: node.inputs.join(", ") || "None", tone: "cyan" },
          { key: "outputs", value: node.outputs.join(", ") || "None", tone: "accent" },
        ],
      }
      if (node?.kind === "Class") {
        const methods = part?.children.filter(child => child.kind === "Function").flatMap(child => child.parts[0].writes)
        return { kind: "source", heading: "Logic", fn: "Class", title, rows: [{ key: "methods", value: methods?.join(", ") || "None", tone: "cyan" }] }
      }
      const reads = new Set(node?.parts.flatMap(item => item.reads))
      const writes = new Set(node?.parts.flatMap(item => item.writes))
      if (reads.size) rows.push({ key: "reads", value: [...reads].join(", "), tone: "cyan" })
      if (writes.size) rows.push({ key: "writes", value: [...writes].join(", "), tone: "magenta" })
      return { heading: "Logic", kind: part?.children.length ? "condition" : "source", fn: node?.kind ?? "Python", title, rows }
    }
    case "price": return {
      kind: "price", fn: "asset.price", title: "Market price",
      rows: [
        { key: "offset", value: block.ago === 0 ? "current" : windowSize(block.ago) + " ago", tone: "cyan" },
        { key: "field", value: block.field, tone: "magenta" },
      ],
    }
    case "number": return {
      kind: "value", fn: "constant", title: "Fixed value",
      rows: [{ key: "value", value: block.value || "—", tone: Number(block.value) < 0 ? "danger" : "amber" }],
    }
    case "indicator": {
      const [fn, name] = indicators[block.fn]
      return {
        kind: "indicator", fn, title: name + " " + block.field,
        rows: [{ key: "input", value: block.field }, { key: "window", value: windowSize(block.bars), tone: "amber" }],
      }
    }
    case "compare": return { kind: "condition", fn: comparisons[block.op], title: label(block), rows }
    case "choose": return { kind: "condition", fn: "if_else", title: label(block), rows }
    case "all":
    case "any":
    case "not": return { kind: "condition", fn: block.kind, title: label(block), rows }
    case "signal": return {
      kind: "signal", fn: block.side, title: label(block) + " signal",
      rows: [...rows, { key: "side", value: block.side, tone: block.side === "long" ? "accent" : "danger" }],
    }
    default: { const unknown: never = block; throw new Error("Unknown block " + unknown) }
  }
}

function reference(block: BlockData) {
  if (block.kind === "indicator") return windowSize(block.bars) + " " + indicators[block.fn][1].toLowerCase() + " " + block.field
  if (block.kind === "price") return block.field + (block.ago ? " " + windowSize(block.ago) + " ago" : "")
  return label(block)
}

export function tradingCards(graph: BlockGraph) {
  const sources = new Map(graph.nodes.map(node => [node.id, reference(node.data)]))
  const connections = new Map<string, Partial<Record<Slot, string>>>()
  for (const { source, target, targetHandle } of graph.edges) {
    const value = sources.get(source)
    if (!value) continue
    const inputs = connections.get(target) ?? {}
    const existing = inputs[targetHandle]
    inputs[targetHandle] = existing ? existing + ", " + value : value
    connections.set(target, inputs)
  }
  return new Map(graph.nodes.map(node => [node.id, tradingCard(node.data, connections.get(node.id) ?? {})]))
}
