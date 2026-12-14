import assert from "node:assert/strict"
import test from "node:test"
import { decisionTarget, diagramScope, logicDiagram } from "../src/lib/logic-diagram.ts"
import { changeBlocks, pythonToBlocks } from "../src/lib/python-blocks.ts"
import { allTemplates } from "../src/lib/strategy-templates.ts"

function diagram(source: string, toggles: string[] = []) {
  const program = pythonToBlocks(source)
  if (!program.ok) assert.fail(program.message)
  return logicDiagram(program, new Set(toggles))
}

test("the canvas groups method inputs, outputs and connected statements under their owner", () => {
  const source = `class Stats:
    def count(self, values):
        total = 0
        for value in values:
            if value:
                total += 1
            else:
                continue
        return total
`
  const { nodes, edges } = diagram(source)
  const [cls, method, assign, loop, result] = nodes
  assert.deepEqual(cls.data.methods, ["count"])
  assert.equal(method.parentId, cls.id)
  assert.deepEqual(method.data.block.inputs, ["self", "values"])
  assert.deepEqual(method.data.block.outputs, ["total"])
  assert.deepEqual(edges.map(edge => [edge.source, edge.target]), [[assign.id, loop.id], [loop.id, result.id]])
  assert.equal(loop.data.expanded, false)
  const expanded = diagram(source, [loop.id])
  const branches = expanded.nodes.filter(node => node.parentId === loop.id)
  assert.deepEqual(branches.map(node => node.data.part.label), ["If", "else"])
  assert.ok(!expanded.edges.some(edge => edge.source === branches[0].id && edge.target === branches[1].id))
  assert.deepEqual(diagram(source, [cls.id]).nodes.map(node => node.id), [cls.id])
})

test("template diagrams keep child nodes inside their groups and connect only visible siblings", () => {
  for (const source of Object.values(allTemplates)) {
    const { nodes, edges } = diagram(source)
    const byId = new Map(nodes.map(node => [node.id, node]))
    assert.equal(byId.size, nodes.length)
    for (const node of nodes) {
      if (!node.parentId) continue
      const parent = byId.get(node.parentId)
      assert.ok(parent?.width && parent.height && node.width && node.height)
      assert.ok(node.position.x + node.width <= parent.width)
      assert.ok(node.position.y + node.height <= parent.height)
    }
    for (const edge of edges) {
      assert.ok(byId.has(edge.source) && byId.has(edge.target))
      assert.equal(byId.get(edge.source)?.parentId, byId.get(edge.target)?.parentId)
    }
  }
})

test("arrows follow named inputs across unrelated statements and stop at reassignment", () => {
  const { nodes, edges } = diagram("price = candle.close\nvolume = 10\nthreshold = price * 2\nprice = 0\nshow(price, threshold)\nnotify()")
  const connections = edges.map(edge => [
    nodes.findIndex(node => node.id === edge.source),
    nodes.findIndex(node => node.id === edge.target),
    edge.label,
  ])
  assert.deepEqual(connections, [[0, 2, "price"], [3, 4, "price"], [2, 4, "threshold"]])
})

test("comments, literals and independent instructions never create sequence arrows", () => {
  const { edges } = diagram('price = 3\n# price\nprint("price")\ncheck(candle.price)\nupdate()')
  assert.deepEqual(edges, [])
})

test("new advanced rules target the event decision", () => {
  for (const source of Object.values(allTemplates)) {
    const program = pythonToBlocks(source)
    assert.ok(program.ok)
    const target = decisionTarget(program)
    assert.ok(target)
    assert.match(source.slice(target.from, target.to), /^target = /)
  }
})

test("class and method diagrams retain full script offsets when editing a nested statement", () => {
  const source = `signals = array("b")
for candle in batch.candles:
    class Threshold:
        def check(self, value):
            limit = 10
            return value > limit
    signals.append(0)
`
  const program = pythonToBlocks(source)
  if (!program.ok) assert.fail(program.message)
  const cls = source.indexOf("class Threshold")
  const method = source.indexOf("def check")
  const outer = diagramScope(program, cls)
  assert.deepEqual(outer.blocks.map(item => item.kind), ["Function"])
  const inner = diagramScope(program, method)
  assert.deepEqual(inner.trail.map(item => item.kind), ["Class", "Function"])
  assert.deepEqual(inner.blocks.map(item => item.kind), ["Assign", "Return"])
  const assignment = inner.blocks[0]
  assert.equal(source.slice(assignment.from, assignment.to), "limit = 10")
  const changed = changeBlocks(program, { action: "edit", fields: [assignment.parts[0]] }, ["limit = 25"])
  if (!changed.ok) assert.fail(changed.message)
  assert.equal(changed.source, source.replace("limit = 10", "limit = 25"))
  assert.deepEqual(diagramScope(program, source.indexOf("signals.append")).blocks, program.blocks)
})
