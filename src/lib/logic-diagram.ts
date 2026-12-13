import { contextProblems } from "./strategy-context.ts"
import type { Edge, Node } from "@xyflow/react"
import { ownLine, type LogicBlock, type LogicPart, type Program } from "./python-blocks.ts"

export type LogicNode = Node<{
  block: LogicBlock
  part: LogicPart
  title: string
  problem?: string
  methods: string[]
  expanded: boolean
  previous?: LogicBlock
  next?: LogicBlock
}, "logic">

const width = 232
const cardHeight = 116
const gap = 56
const margin = 26

export function diagramScope(program: Program, offset: number | null) {
  function find(items: LogicBlock[], at: number): LogicBlock[] {
    for (const block of items) {
      if (block.from > at || block.to <= at) continue
      const container = block.kind === "Function" || block.kind === "Class"
      if (container && block.from === at) return [block]
      for (const part of block.parts) {
        const trail = find(part.children, at)
        if (trail.length) return container ? [block, ...trail] : trail
      }
    }
    return []
  }
  const trail = offset === null ? [] : find(program.blocks, offset)
  return { blocks: trail.at(-1)?.parts[0].children ?? program.blocks, trail }
}

export function decisionTarget(program: Program) {
  return program.blocks.find(block => block.parts[0].writes.includes("target"))
}

export function logicDiagram(program: Program, folded: ReadonlySet<string>) {
  const problems = contextProblems(program.source)
  const nodes: LogicNode[] = []
  const edges: Edge[] = []
  function suite(blocks: LogicBlock[], parent?: LogicNode, depth = 0) {
    const siblings = blocks.filter(block => ownLine(program.source, block))
    let sibling = 0
    let row = 0
    let x = 0
    let y = 0
    let height = 0
    let widest = 0
    let prior: LogicNode | undefined
    const producers = new Map<string, LogicNode>()
    for (const [index, block] of blocks.entries()) {
      const separate = siblings[sibling] === block
      const previous = separate ? siblings[sibling - 1] : undefined
      if (separate) sibling++
      const next = separate ? siblings[sibling] : undefined
      const definitions = new Map<string, LogicNode>()
      for (const [branch, part] of block.parts.entries()) {
        const id = `${parent?.id ?? "root"}-${index}-${branch}`
        const container = part.children.length > 0
        const small = part.children.length <= 2 && part.children.every(child => !child.parts[0].children.length)
        const expanded = container && ((depth < 2 || (depth === 2 && small)) !== folded.has(id))
        const title = program.source.slice(part.from, part.to)
        const methods = part.children.filter(child => child.kind === "Function").map(child => {
          const name = child.parts[0].fields[0] ?? child.parts[0]
          return program.source.slice(name.from, name.to)
        })
        const end = expanded ? part.to : part.children.at(-1)?.to ?? part.to
        const problem = problems.find(issue => issue.from >= part.from && issue.from < end)?.message
        const node: LogicNode = {
          id, type: "logic", position: { x: 0, y: 0 }, ariaLabel: title,
          ...(parent && { parentId: parent.id, extent: "parent" as const }),
          data: { block, part, title, problem, expanded, methods, previous, next },
          width, height: cardHeight,
        }
        nodes.push(node)
        if (expanded) {
          const childSize = suite(part.children, node, depth + 1)
          node.width = Math.max(440, childSize.width + 2 * margin)
          node.height = childSize.height + cardHeight + margin
        }
        const wrap = row > 0 && (row === 3 || expanded || prior?.data.expanded)
        if (wrap) {
          y += height + gap
          x = row = height = 0
        }
        node.position = { x: x + (parent ? margin : 0), y: y + (parent ? cardHeight : 0) }
        const inputs = new Map<LogicNode, string[]>()
        for (const name of part.reads) {
          const producer = producers.get(name)
          if (producer) inputs.set(producer, [...inputs.get(producer) ?? [], name])
        }
        for (const [producer, names] of inputs) {
          const across = producer.position.y === node.position.y
          const skip = across && producer !== prior
          edges.push({
            id: producer.id + ">" + id, source: producer.id, target: id,
            sourceHandle: skip ? "over" : across ? "right" : "bottom", targetHandle: across && !skip ? "left" : "top",
            type: across && !skip ? "default" : "smoothstep", selectable: false, label: names.join(", "),
          })
        }
        for (const name of part.writes) definitions.set(name, node)
        prior = node
        row++
        widest = Math.max(widest, x + (node.width ?? width))
        height = Math.max(height, node.height ?? cardHeight)
        x += (node.width ?? width) + gap
      }
      for (const [name, node] of definitions) producers.set(name, node)
    }
    return { width: widest, height: y + height }
  }
  suite(program.blocks)
  return { nodes, edges }
}
