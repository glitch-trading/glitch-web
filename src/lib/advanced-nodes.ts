import type { BlockGraph } from "./strategy-blocks.ts"
import { pythonToBlocks, type LogicBlock } from "./python-blocks.ts"

export const advancedNodes = [
  { name: "Assign", source: "value = candle.close" },
  { name: "If", source: "if long:\n    pass" },
  { name: "If / else", source: "if long:\n    pass\nelse:\n    pass" },
  { name: "For", source: "for price in (candle.high, candle.low):\n    pass" },
  { name: "While", source: "while long:\n    break" },
  { name: "Function", source: "def calculate(value):\n    return value" },
  { name: "Class", source: "class Model:\n    pass" },
  { name: "Call", source: "abs(candle.close)" },
  { name: "Try / except", source: "try:\n    pass\nexcept ValueError:\n    raise" },
  { name: "Match", source: "match long:\n    case True:\n        pass" },
  { name: "Custom code", source: "pass" },
]

export function statements(source: string) {
  const parsed = pythonToBlocks(source)
  if (!parsed.ok) return []
  return parsed.blocks.map(block => source.slice(block.from, block.to))
}

export function statement(source: string): LogicBlock | undefined {
  const parsed = pythonToBlocks(source)
  if (!parsed.ok || parsed.blocks.length !== 1 || source.trim() !== source.slice(parsed.blocks[0].from, parsed.blocks[0].to)) return
  return parsed.blocks[0]
}

export function statementDependencies(graph: BlockGraph) {
  const producers = new Map<string, string>()
  for (const { id, data } of graph.nodes) if (data.kind === "signal") producers.set(data.side, id)
  const trigger = graph.nodes.find(node => node.data.kind === "trigger")
  if (trigger) for (const key of ["event", "history", "i", "candle", "candles"]) producers.set(key, trigger.id)
  const market = graph.nodes.find(node => node.data.kind === "source")
  if (market) producers.set("batch", market.id)
  const edges: { source: string; target: string; label: string }[] = []
  if (market && trigger) edges.push({ source: market.id, target: trigger.id, label: "feed" })
  for (const { id, data } of graph.nodes) {
    if (trigger && (data.kind === "price" || data.kind === "indicator")) {
      edges.push({ source: trigger.id, target: id, label: "" })
    }
    if (data.kind !== "python") continue
    const block = statement(data.source)
    if (!block) continue
    const inputs = new Map<string, string[]>()
    for (const name of new Set(block.parts.flatMap(part => part.reads))) {
      const source = producers.get(name)
      if (source) inputs.set(source, [...inputs.get(source) ?? [], name])
    }
    for (const [source, names] of inputs) edges.push({ source, target: id, label: names.join(", ") })
    for (const part of block.parts) for (const name of part.writes) producers.set(name, id)
  }
  const action = graph.nodes.find(node => node.data.kind === "action")
  if (action?.data.kind === "action" && action.data.mode !== "flat") {
    for (const { id, data } of graph.nodes) {
      if (data.kind !== "risk") continue
      if (trigger) edges.push({ source: trigger.id, target: id, label: data.control === "max_hold" ? "time" : "price" })
      edges.push({ source: id, target: action.id, label: "limit" })
    }
    const inputs = new Set([producers.get("long"), producers.get("short")])
    for (const source of inputs) if (source) edges.push({ source, target: action.id, label: "" })
  }
  return edges
}
