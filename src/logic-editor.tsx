import { readTrigger } from "./lib/strategy-trigger"
import { tradingCard } from "./lib/trading-card"
import { NodeIcon, StrategyNodeCard, type StrategyCard } from "./strategy-node-card"
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, useNodesState,
  type Edge, type NodeProps, type ReactFlowInstance,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import "./block-builder.css"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { changeBlocks, ownLine, pythonToBlocks, type Operation, type Program } from "@/lib/python-blocks"
import type { CodeSpan } from "./lib/strategy-blocks"
import { diagramScope, decisionTarget, logicDiagram, type LogicNode } from "@/lib/logic-diagram"

const snippets = new Map([
  ["Assign", "value = 0"], ["Call", "abs(value)"], ["If", "if condition:\n    pass"],
  ["If / else", "if condition:\n    pass\nelse:\n    pass"], ["For", "for item in items:\n    pass"],
  ["Elif", "elif condition:\n    pass"], ["Else", "else:\n    pass"], ["While", "while condition:\n    break"], ["Break", "break"], ["Continue", "continue"],
  ["Function", "def calculate(value):\n    return value"], ["Return", "return value"],
  ["Class", "class Model:\n    pass"], ["Method", "def calculate(self, value):\n    return value"],
  ["Try / except", "try:\n    pass\nexcept ValueError:\n    raise"], ["Raise", "raise ValueError()"],
  ["Match", "match value:\n    case _:\n        pass"],
  ["Assert", "assert condition"],
  ["Comment", "# Note"], ["Python", ""],
])

type DialogOperation = Exclude<Operation, { action: "swap" }>

const fieldStyle = "w-full min-w-0 rounded-md border bg-background px-2 py-1.5 font-mono text-sm"

const ToggleNode = createContext<(id: string) => void>(() => undefined)

function DiagramNode({ id, data, selected }: NodeProps<LogicNode>) {
  const toggle = useContext(ToggleNode)
  const { block, part, title, expanded } = data
  const kind = block.kind === "Function" ? "indicator" : block.kind === "Class" ? "source"
    : part.children.length ? "condition" : ["Return", "Yield", "Call"].includes(block.kind) ? "action" : "source"
  const rows: StrategyCard["rows"] = block.kind === "Function" ? [
    { key: "inputs", value: block.inputs.join(", ") || "None", tone: "cyan" },
    { key: "outputs", value: block.outputs.join(" · ") || "None", tone: "accent" },
  ] : block.kind === "Class" ? [
    { key: "methods", value: data.methods.join(", ") || "None", tone: "cyan" },
  ] : []
  if (block.kind !== "Function" && block.kind !== "Class") {
    if (part.reads.length) rows.push({ key: "reads", value: part.reads.join(", "), tone: "cyan" })
    if (part.writes.length) rows.push({ key: "writes", value: part.writes.join(", "), tone: "magenta" })
  }
  const control = part.children.length > 0 ? <button type="button" className="nodrag cursor-pointer uppercase hover:underline"
    aria-expanded={expanded} aria-label={(expanded ? "Collapse " : "Expand ") + title}
    onClick={() => toggle(id)}>{expanded ? "−" : "+"} {part.children.length} {part.children.length === 1 ? "block" : "blocks"}</button> : undefined
  const trigger = block.from === 0 ? readTrigger(title) : null
  return <StrategyNodeCard node={trigger ? tradingCard(trigger) : { kind, title, rows, fn: part.label }} selected={selected}
    problem={data.problem} expanded={expanded} style={{ height: "100%" }} toggle={control}>
    <Handle type="target" id="left" position={Position.Left} />
    <Handle type="source" id="right" position={Position.Right} />
    <Handle type="source" id="over" position={Position.Top} style={{ opacity: 0 }} />
    <Handle type="target" id="top" position={Position.Top} />
    <Handle type="source" id="bottom" position={Position.Bottom} />
  </StrategyNodeCard>
}

const nodeTypes = { logic: DiagramNode }
const fit = { padding: 0.12, maxZoom: 1.2 }
const edgeOptions = { markerEnd: { type: MarkerType.ArrowClosed, color: "var(--color-cyan)", width: 9, height: 9 }, zIndex: 1 }

interface EditorProps {
  scope: number | null
  navigate: (scope: number | null) => void
  onHighlight?: (range: CodeSpan | null) => void
  readOnly: boolean
  onChange: (source: string) => void
  goTo: (offset: number) => void
}

export function LogicEditor({ source, ...props }: EditorProps & { source: string }) {
  const program = useMemo(() => pythonToBlocks(source), [source])
  if (!program.ok) return <div className="grid justify-items-start gap-3 rounded-md border p-4 text-sm" role="alert">
    <p>{program.message} Your source is unchanged.</p>
    <Button variant="outline" size="sm" onClick={() => props.goTo(0)}>Edit Python</Button>
  </div>
  return <Diagram key={props.scope ?? "root"} program={program} {...props} />
}

function Diagram({ program, readOnly, onChange, goTo, scope, navigate, onHighlight }: EditorProps & { program: Program }) {
  const [palette, setPalette] = useState(false)
  const [folded, setFolded] = useState(new Set<string>())
  const { blocks, trail } = useMemo(() => diagramScope(program, scope), [program, scope])
  const diagram = useMemo(() => logicDiagram({ ...program, blocks }, folded), [program, blocks, folded])
  const [nodes, setNodes, onNodesChange] = useNodesState(diagram.nodes)
  const flow = useRef<ReactFlowInstance<LogicNode, Edge> | null>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const focus = useRef<string | undefined>(undefined)
  const [dialog, setDialog] = useState<{ operation: DialogOperation; template: string } | null>(null)
  const [moveError, setMoveError] = useState("")
  const target = trail.length ? undefined : decisionTarget(program)
  const selected = nodes.find(node => node.selected)
  const [hover, setHover] = useState<string | null>(null)
  const current = nodes.find(node => node.id === hover) ?? selected
  const currentPart = current?.data.part
  const from = currentPart?.from
  const to = currentPart?.children.at(-1)?.to ?? currentPart?.to
  useEffect(() => {
    const offset = (index: number) => program.source.slice(0, index).replace(/\r\n/g, "\n").length
    onHighlight?.(from === undefined || to === undefined ? null : { from: offset(from), to: offset(to) })
  }, [from, to, onHighlight, program.source])
  const data = selected?.data
  const last = data?.part.children.findLast(child => child.kind !== "Comment")
  const inside = last && data?.block.kind !== "Match" ? last : undefined

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === element.clientWidth || !element.clientWidth) return
      width = element.clientWidth
      void flow.current?.fitView(fit)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const id = focus.current
    const target = diagram.nodes.find(node => node.id === id)
    setNodes(current => {
      const sameLayout = !id && current.length === diagram.nodes.length && current.every((node, i) => {
        const updated = diagram.nodes[i]
        return node.id === updated.id && node.width === updated.width && node.height === updated.height
      })
      if (sameLayout) return current.map((node, i) => ({ ...node, data: diagram.nodes[i].data, ariaLabel: diagram.nodes[i].ariaLabel }))
      return diagram.nodes.map(node => node.id === id ? { ...node, selected: true } : node)
    })
    const frame = requestAnimationFrame(() => {
      if (!target) { void flow.current?.fitView(fit); return }
      const scope = target.data.expanded ? target.id : target.parentId
      void flow.current?.fitView({ ...fit, nodes: scope ? [{ id: scope }] : undefined, minZoom: 0.55 })
      focus.current = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [diagram, setNodes])

  function toggle(id: string) {
    focus.current = id
    setFolded(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function open(operation: Operation, template = "Assign") {
    setMoveError("")
    if (operation.action !== "swap") return setDialog({ operation, template })
    const result = changeBlocks(program, operation, [])
    if (result.ok) onChange(result.source)
    else setMoveError(result.message)
  }

  function add(name: string) {
    setPalette(false)
    const tail = blocks.findLast(block => block.kind !== "Comment")
    if (!data && trail.length && tail) open({ action: "inside", block: tail }, name)
    else if (!data && target && !["Function", "Class"].includes(name)) open({ action: "before", block: target }, name)
    else if (inside) open({ action: "inside", block: inside }, name)
    else if (data && ownLine(program.source, data.block)) open({ action: "after", block: data.block }, name)
    else open({ action: "append" }, name)
  }

  return <div className="@container block-builder flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border">
    <header className="flex flex-wrap items-center gap-3 border-b bg-(--color-surface) px-4 py-2 text-xs">
      {scope !== null ? <nav aria-label="Diagram path" className="flex min-w-0 flex-wrap items-center gap-2">
        <button className="hover:underline" onClick={() => navigate(null)}>Strategy</button>
        {trail.map((block, index) => <span key={block.from} className="flex items-center gap-2">
          <span aria-hidden>›</span>
          <button className="font-mono hover:underline" disabled={index === trail.length - 1}
            onClick={() => navigate(block.from)}>{block.parts[0].writes[0] ?? block.kind}</button>
        </span>)}
      </nav> : <code>{target ? "On trigger" : "strategy.py"}</code>}
      {!onHighlight && <span className="text-(--color-muted)">Arrows show which values a block uses.</span>}
      {onHighlight && !readOnly && <Button size="sm" variant="outline" aria-expanded={palette}
        onClick={() => setPalette(value => !value)}>Nodes</Button>}
      <Button size="sm" variant="outline" className="ml-auto" onClick={() => {
        setNodes(diagram.nodes)
        requestAnimationFrame(() => void flow.current?.fitView(fit))
      }}>Reset layout</Button>
      {!readOnly && <Button size="sm" onClick={() => add("Assign")}>Add block</Button>}
    </header>
    <div data-split={!!onHighlight} className="flex min-h-0 flex-1 flex-col overflow-hidden @3xl:flex-row">
      {!readOnly && (!onHighlight || palette) && <aside className="flex max-h-24 shrink-0 gap-1 overflow-auto border-b bg-(--color-surface) p-2 @3xl:max-h-none @3xl:w-40 @3xl:flex-col @3xl:border-r @3xl:border-b-0" aria-label="Add node">
        <span className="hidden px-2 py-2 text-xs tracking-wider text-(--color-muted) uppercase @3xl:block">Advanced Nodes</span>
        {[...snippets.keys()].map(name => <button type="button" key={name} onClick={() => add(name)}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm whitespace-nowrap hover:bg-(--color-hover)"><NodeIcon kind="logic" fn={name} />{name}</button>)}
      </aside>}
      <div ref={canvas} className="logic-canvas relative min-h-32 min-w-0 flex-1" role="region" aria-label="Block canvas">
        <ToggleNode.Provider value={toggle}>
          <ReactFlow<LogicNode, Edge> nodes={nodes} edges={diagram.edges} nodeTypes={nodeTypes} defaultEdgeOptions={edgeOptions}
            onInit={instance => { flow.current = instance }} onNodesChange={onNodesChange}
            onNodeMouseEnter={(_, node) => setHover(node.id)} onNodeMouseLeave={() => setHover(null)}
            zoomOnDoubleClick={false}
            onNodeDoubleClick={(_, node) => {
              const { block, part } = node.data
              if (block.kind === "Function" || block.kind === "Class") navigate(block.from)
              else if (part.children.length) toggle(node.id)
            }}
            minZoom={0.08} fitView fitViewOptions={fit} nodesConnectable={false} edgesReconnectable={false}
            deleteKeyCode={null} elevateNodesOnSelect={false} proOptions={{ hideAttribution: true }}>
            <Background color="var(--color-grid)" variant={BackgroundVariant.Lines} gap={40} />
            <Controls showInteractive={false} />
            <MiniMap style={{ width: 126, height: 88 }} className="hidden @5xl:block" pannable zoomable maskColor="var(--color-minimap-mask)"
              nodeColor="var(--color-surface-2)" nodeStrokeColor="var(--color-muted)" ariaLabel="Block canvas overview" />
          </ReactFlow>
        </ToggleNode.Provider>
        {!nodes.length && <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-sm">Add a block or write Python.</p>}
      </div>
      <aside className="max-h-[32%] shrink-0 space-y-3 overflow-auto border-t bg-(--color-surface) p-3 text-sm @3xl:max-h-none @3xl:w-60 @3xl:border-t-0 @3xl:border-l" aria-label="Inspector">
        <h3 className="text-xs tracking-wider text-(--color-muted) uppercase">Inspector</h3>
        {moveError && <p role="alert" className="text-danger-text">{moveError}</p>}
        {selected && data ? <Inspector node={selected} program={program} open={open} goTo={goTo} readOnly={readOnly}
          toggle={() => toggle(selected.id)} inside={inside} /> :
          <p className="text-(--color-muted)">Select a node to inspect it. Double-click a function or class to open its diagram.</p>}
      </aside>
    </div>
    {dialog && !readOnly && <BlockDialog {...dialog} program={program} close={() => setDialog(null)} onChange={onChange} />}
  </div>
}

function Inspector({ node, program, readOnly, goTo, toggle, open, inside }: Pick<EditorProps, "goTo" | "readOnly"> & {
  node: LogicNode; program: Program; toggle: () => void; open: (operation: Operation) => void; inside?: LogicNode["data"]["block"]
}) {
  const { block, part, title, expanded, previous, next } = node.data
  const required = block.from === 0 && !!readTrigger(title)
  const container = part.children.length > 0
  const raw = [{ ...part, label: "Python" }]
  return <>
    <div className="grid gap-2">
      <strong>{part.label}</strong>
      <code className="text-xs whitespace-pre-wrap wrap-anywhere">{[...block.decorators, title].join("\n")}</code>
      {block.kind === "Function" && <>
        <span className="wrap-anywhere">Inputs · {block.inputs.join(", ") || "None"}</span>
        <span className="wrap-anywhere">Outputs · {block.outputs.join(", ")} {block.annotation && `→ ${block.annotation}`}</span>
      </>}
      {block.kind === "Class" && <span className="wrap-anywhere">Methods · {node.data.methods.join(", ") || "None"}</span>}
    </div>
    <div className="flex flex-wrap gap-1">
      {container && <Button size="sm" variant="outline" onClick={toggle}>{expanded ? "Collapse" : "Expand"}</Button>}
      <Button size="sm" variant="outline" onClick={() => goTo(part.from)}>View code</Button>
    </div>
    {!readOnly && <div className="flex flex-wrap gap-1 border-t pt-3">
      <Button size="sm" onClick={() => open({ action: "edit", fields: part.fields.length ? part.fields : raw })}>Edit</Button>
      {part.fields.length > 0 && <Button size="sm" variant="outline" onClick={() => open({ action: "edit", fields: raw })}>
        {container ? "Edit header" : "Edit statement"}
      </Button>}
      {inside && <Button size="sm" variant="outline" onClick={() => open({ action: "inside", block: inside })}>Add inside</Button>}
      {ownLine(program.source, block) && <>
        {!required && <Button size="sm" variant="outline" onClick={() => open({ action: "before", block })}>Insert before</Button>}
        <Button size="sm" variant="outline" onClick={() => open({ action: "after", block })}>Insert after</Button>
      </>}
      {previous && !readTrigger(program.source.slice(previous.from, previous.to)) && <Button size="sm" variant="outline" onClick={() => open({ action: "swap", first: previous, second: block })}>Move up</Button>}
      {!required && next && <Button size="sm" variant="outline" onClick={() => open({ action: "swap", first: block, second: next })}>Move down</Button>}
      {!required && <Button size="sm" variant="destructive" onClick={() => open({ action: "remove", block })}>Remove {block.kind.toLowerCase()}</Button>}
    </div>}
  </>
}

function BlockDialog({ template: initial, operation, program, close, onChange }: {
  template: string; operation: DialogOperation; program: Program; close: () => void; onChange: (source: string) => void
}) {
  const [error, setError] = useState("")
  const [template, setTemplate] = useState(initial)
  const removing = operation.action === "remove"
  const editing = operation.action === "edit"
  const fields = editing ? operation.fields.map(field => ({ label: field.label, value: program.source.slice(field.from, field.to) }))
    : removing ? [] : [{ label: "Statement", value: snippets.get(template) ?? "" }]
  return <Dialog open onOpenChange={visible => { if (!visible) close() }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <form className="grid min-w-0 gap-4" onSubmit={event => {
        event.preventDefault()
        const values = new FormData(event.currentTarget).getAll("value").map(String)
        const result = changeBlocks(program, operation, values)
        if (!result.ok) { setError(result.message); return }
        onChange(result.source)
        close()
      }}>
        <DialogHeader>
          <DialogTitle>{removing ? "Remove block?" : editing ? "Edit block" : "Add block"}</DialogTitle>
          <DialogDescription>{removing ? "This removes the statement and everything inside it." : "Changes update the Python draft."}</DialogDescription>
        </DialogHeader>
        {removing && <pre className="max-h-48 overflow-auto rounded-md border p-2">{program.source.slice(operation.block.from, operation.block.to)}</pre>}
        {!editing && !removing && <label className="grid gap-1">Block type
          <select className={fieldStyle} value={template} onChange={event => { setTemplate(event.target.value); setError("") }}>
            {[...snippets.keys()].map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        {fields.map(({ label, value }, i) => <label key={template + i} className="grid min-w-0 gap-1">{label}
          <textarea name="value" className={fieldStyle} spellCheck={false} defaultValue={value}
            rows={Math.min(10, Math.max(editing ? 1 : 4, value.split("\n").length))} />
        </label>)}
        {error && <p role="alert" className="text-danger-text">{error}</p>}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" type="button">Cancel</Button></DialogClose>
          <Button type="submit" variant={removing ? "destructive" : "default"}>{removing ? "Remove block" : editing ? "Apply changes" : "Insert block"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
