import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  Background, Controls, Handle, MiniMap, Position, ReactFlow, addEdge, useEdgesState, useNodesState,
  type Connection, type Edge, type Node, type NodeProps, type ReactFlowInstance,
} from "@xyflow/react"
import { Check, Copy, FlaskConical, Plus, Save, Trash2 } from "lucide-react"
import "@xyflow/react/dist/style.css"
import "./block-builder.css"
import {
  COMPARATORS, FIELDS, INDICATORS, MAX_BARS, compileGraph, dataProblem, label, output, slots,
  type BlockData, type BlockGraph, type BlockKind, type Slot,
} from "@/lib/strategy-blocks"

// Layout, palette, node and inspector styling follow the server-version webapp builder
// (webapp/app/strategies/[id]/edit/page.tsx and webapp/components/builder/*). Colours come from block-builder.css.

type FlowNode = Node<{ block: BlockData }, "block">

const PALETTE: { group: string; entries: { label: string; data: BlockData }[] }[] = [
  { group: "Sources", entries: [
    { label: "Close price", data: { kind: "price", field: "close", ago: 0 } },
    { label: "Open price", data: { kind: "price", field: "open", ago: 0 } },
    { label: "Number", data: { kind: "number", value: "0" } },
  ] },
  { group: "Indicators", entries: [
    { label: "Highest", data: { kind: "indicator", fn: "highest", field: "high", bars: 24 } },
    { label: "Lowest", data: { kind: "indicator", fn: "lowest", field: "low", bars: 24 } },
    { label: "Mean", data: { kind: "indicator", fn: "mean", field: "close", bars: 24 } },
    { label: "Percent change", data: { kind: "indicator", fn: "change", field: "close", bars: 24 } },
  ] },
  { group: "Conditions", entries: [
    { label: "Greater than", data: { kind: "compare", op: ">" } },
    { label: "Less than", data: { kind: "compare", op: "<" } },
    { label: "All", data: { kind: "all" } },
    { label: "Any", data: { kind: "any" } },
    { label: "Not", data: { kind: "not" } },
  ] },
  { group: "Signals", entries: [
    { label: "Long", data: { kind: "signal", side: "long" } },
    { label: "Short", data: { kind: "signal", side: "short" } },
  ] },
]

// The old builder coloured headers by node family; each block kind maps onto the nearest family.
type Family = "source" | "indicator" | "condition" | "action" | "var"
const FAMILY: Record<BlockKind, Family> = {
  price: "source", indicator: "indicator", number: "var",
  compare: "condition", all: "condition", any: "condition", not: "condition", signal: "action",
}

const INDICATOR_NAMES: Record<(typeof INDICATORS)[number], string> = {
  highest: "highest", lowest: "lowest", mean: "mean", change: "% change",
}

function badge(block: BlockData): string {
  switch (block.kind) {
    case "price": return block.field
    case "indicator": return block.fn
    case "number": return "const"
    case "compare": return block.op
    case "all":
    case "any":
    case "not": return block.kind
    case "signal": return block.side
    default: { const never: never = block; throw new Error(`Unhandled block ${JSON.stringify(never)}`) }
  }
}

const HEADER_HEIGHT = 24
const SLOT_STRIDE = 18
const BODY_TOP_PADDING = 8

function BlockView({ data, selected }: NodeProps<FlowNode>) {
  const block = data.block
  const family = FAMILY[block.kind]
  const inputs = slots(block)
  const problem = dataProblem(block)
  const border = selected ? "var(--color-accent)" : problem ? "var(--color-danger)" : "var(--color-border)"
  return <div className="relative rounded-lg border bg-(--color-surface) text-xs" style={{ borderColor: border, minWidth: 180 }}>
    <div className="flex items-center justify-between gap-3 rounded-t-lg px-3 py-1.5 text-[10px] font-medium tracking-wider uppercase"
      style={{ background: `var(--kind-${family}-bg)`, color: `var(--kind-${family}-fg)`, height: HEADER_HEIGHT }}>
      <span>{block.kind}</span>
      <span className="opacity-70">{badge(block)}</span>
    </div>
    {/* Slot labels sit inside the body like the old node; the left padding keeps them clear of the summary. */}
    <div className="px-3 py-2 text-(--color-text)"
      style={inputs.length ? { paddingLeft: 48, minHeight: BODY_TOP_PADDING * 2 + inputs.length * SLOT_STRIDE } : undefined}>
      {label(block)}
      {inputs.map((slot, index) => <div key={`${slot.handle}-label`} aria-hidden="true"
        className="pointer-events-none absolute text-[9px] text-(--color-muted)"
        style={{ left: 10, top: HEADER_HEIGHT + BODY_TOP_PADDING + index * SLOT_STRIDE }}>{slot.handle}</div>)}
    </div>
    {inputs.map((slot, index) => <Handle key={slot.handle} id={slot.handle} type="target" position={Position.Left}
      title={`${slot.handle}: ${slot.accepts}${slot.many ? ", several" : ""}`}
      style={{ top: HEADER_HEIGHT + BODY_TOP_PADDING + index * SLOT_STRIDE + 4, background: "var(--color-accent)" }} />)}
    {output(block) && <Handle id="out" type="source" position={Position.Right} title={output(block) ?? undefined}
      style={{ background: "var(--color-accent)" }} />}
  </div>
}

const nodeTypes = { block: BlockView }

function toFlow(graph: BlockGraph): { nodes: FlowNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map(({ id, position, data }) => ({ id, position, type: "block", data: { block: data } })),
    edges: graph.edges.map(({ id, source, target, targetHandle }) => ({ id, source, target, targetHandle })),
  }
}

const SLOTS: readonly Slot[] = ["a", "b", "input", "inputs", "trigger"]

function toGraph(name: string, nodes: FlowNode[], edges: Edge[]): BlockGraph {
  return {
    name,
    nodes: nodes.map(({ id, position, data }) => ({ id, position, data: data.block })),
    edges: edges.map(({ id, source, target, targetHandle }) => {
      const slot = SLOTS.find(item => item === targetHandle)
      // xyflow only creates edges on the handles BlockView renders, so an unknown handle is a bug, not user input.
      if (!slot) throw new Error(`Connection ${id} uses unknown input ${String(targetHandle)}; expected ${SLOTS.join(", ")}`)
      return { id, source, target, targetHandle: slot }
    }),
  }
}

/**
 * `onSave` undefined hides Save version (a new strategy is saved by its form); null shows it disabled (nothing to save).
 * `onBacktest` opens the existing backtest flow. The canvas has no execution path: paper backtests only.
 */
export function BlockEditor({ graph, readOnly, onChange, onIssues, onSave, onBacktest }: {
  graph: BlockGraph; readOnly: boolean; onChange: (source: string) => void; onIssues: (issues: string[]) => void
  onSave?: (() => void) | null; onBacktest?: () => void
}) {
  const initial = useMemo(() => toFlow(graph), [graph])
  const [name, setName] = useState(graph.name)
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(initial.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges)
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<"inspector" | "python">("inspector")
  const next = useRef(Math.max(0, ...graph.nodes.map(node => Number(node.id.replace(/^n/, "")) || 0)) + 1)
  const report = useRef({ onChange, onIssues })
  const flow = useRef<ReactFlowInstance<FlowNode, Edge> | null>(null)
  useEffect(() => { report.current = { onChange, onIssues } }, [onChange, onIssues])

  const compiled = useMemo(() => compileGraph(toGraph(name, nodes, edges)), [name, nodes, edges])
  const issues = useMemo(() => compiled.ok ? [] : compiled.errors, [compiled])
  useEffect(() => {
    report.current.onIssues(issues)
    if (compiled.ok) report.current.onChange(compiled.source)
  }, [compiled, issues])
  useEffect(() => () => report.current.onIssues([]), [])

  const byId = new Map(nodes.map(node => [node.id, node]))
  function validConnection(connection: Connection | Edge) {
    const source = byId.get(connection.source), target = byId.get(connection.target)
    if (!source || !target || source.id === target.id) return false
    const slot = slots(target.data.block).find(({ handle }) => handle === connection.targetHandle)
    return Boolean(slot && output(source.data.block) === slot.accepts)
  }
  function connect(connection: Connection) {
    const target = byId.get(connection.target)
    const slot = target && slots(target.data.block).find(({ handle }) => handle === connection.targetHandle)
    if (!slot) return
    setEdges(current => addEdge({ ...connection, id: `e-${connection.source}-${connection.target}-${slot.handle}` },
      // A single-input slot keeps only its newest connection.
      slot.many ? current : current.filter(edge => !(edge.target === connection.target && edge.targetHandle === slot.handle))))
  }
  function add(data: BlockData) {
    const id = `n${next.current++}`
    const column = data.kind === "signal" ? 3 : data.kind === "price" || data.kind === "indicator" || data.kind === "number" ? 0 : 1.5
    // Below the lowest block, so a new block never covers one that is already there.
    setNodes(current => [...current.map(node => ({ ...node, selected: false })), {
      id, type: "block", data: { block: data }, selected: true,
      position: { x: column * 260, y: current.length ? Math.max(...current.map(node => node.position.y)) + 120 : 0 },
    }])
    setSelected(id)
    setTab("inspector")
    requestAnimationFrame(() => void flow.current?.fitView({ padding: 0.15 }))
  }
  function remove(id: string) {
    setNodes(current => current.filter(node => node.id !== id))
    setEdges(current => current.filter(edge => edge.source !== id && edge.target !== id))
    setSelected(null)
  }
  function update(block: BlockData) {
    setNodes(current => current.map(node => node.id === selected ? { ...node, data: { block } } : node))
  }
  const active = selected ? byId.get(selected) : undefined

  return <div className="@container block-builder flex h-full min-h-[28rem] min-w-0 flex-col overflow-hidden rounded-xl border">
    <TopBar name={name} setName={setName} readOnly={readOnly} issues={issues} showPython={() => setTab("python")}
      onSave={onSave} onBacktest={onBacktest} />
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden @3xl:flex-row">
      <NodePalette disabled={readOnly} onAdd={add} />
      <div className="relative min-h-48 flex-1 bg-(--color-bg)" role="region" aria-label="Block canvas">
        <ReactFlow<FlowNode, Edge> nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.15 }}
          onInit={instance => { flow.current = instance }}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={connect} isValidConnection={validConnection}
          onSelectionChange={({ nodes: picked }) => setSelected(picked[0]?.id ?? null)}
          nodesDraggable={!readOnly} nodesConnectable={!readOnly} edgesReconnectable={false}
          deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]} proOptions={{ hideAttribution: true }}>
          <Background color="var(--color-grid)" gap={20} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable maskColor="var(--color-minimap-mask)" ariaLabel="Block canvas overview" />
        </ReactFlow>
      </div>
      <aside className="flex max-h-56 shrink-0 flex-col border-t bg-(--color-surface) @3xl:max-h-none @3xl:w-64 @3xl:border-t-0 @3xl:border-l">
        <div className="flex border-b" role="tablist" aria-label="Builder panel">
          <TabButton active={tab === "inspector"} onClick={() => setTab("inspector")}>Inspector</TabButton>
          <TabButton active={tab === "python"} onClick={() => setTab("python")}>Python</TabButton>
        </div>
        {tab === "inspector"
          ? <div className="flex-1 overflow-y-auto" role="tabpanel" aria-label="Inspector">
            <Inspector node={active} readOnly={readOnly} update={update} remove={() => { if (active) remove(active.id) }} />
          </div>
          : <PythonPreview source={compiled.ok ? compiled.source : null} issues={issues} />}
      </aside>
    </div>
  </div>
}

function TopBar({ name, setName, readOnly, issues, showPython, onSave, onBacktest }: {
  name: string; setName: (name: string) => void; readOnly: boolean; issues: string[]; showPython: () => void
  onSave?: (() => void) | null; onBacktest?: () => void
}) {
  return <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-(--color-surface) px-6 py-3">
    <div className="flex flex-wrap items-center gap-4">
      <label className="sr-only" htmlFor="block-class-name">Class name</label>
      <input id="block-class-name" className="w-64 rounded-md bg-(--color-surface-2) px-2 py-1 text-sm font-medium text-(--color-text) disabled:opacity-50"
        value={name} disabled={readOnly} spellCheck={false} onChange={event => setName(event.target.value.trim())} />
      <div className="flex items-center gap-2 text-xs text-(--color-muted)">
        <span>Schedule</span>
        <span className="rounded-md bg-(--color-surface-2) px-2 py-1 text-(--color-text)">hourly bars</span>
      </div>
    </div>
    <div className="flex items-center gap-2">
      {/* The old save badge; here it reports whether the blocks compile to Python. */}
      <span role="status"><button type="button" onClick={showPython}
        className={`text-xs ${issues.length ? "text-(--color-danger)" : "text-(--color-success)"}`}>
        {issues.length ? `${issues.length} block ${issues.length === 1 ? "problem" : "problems"}` : "Python up to date"}
      </button></span>
      {onSave !== undefined && <button type="button" onClick={onSave ?? undefined} disabled={!onSave || readOnly || issues.length > 0}
        className="inline-flex items-center gap-1.5 rounded-md bg-(--color-surface-2) px-3 py-1.5 text-sm font-medium text-(--color-text) disabled:opacity-50">
        <Save size={14} aria-hidden="true" /> Save version
      </button>}
      {onBacktest && <button type="button" onClick={onBacktest}
        className="inline-flex items-center gap-1.5 rounded-md bg-(--color-accent) px-3 py-1.5 text-sm font-medium text-(--color-text)">
        <FlaskConical size={14} aria-hidden="true" /> Backtest
      </button>}
    </div>
  </header>
}

function NodePalette({ disabled, onAdd }: { disabled: boolean; onAdd: (data: BlockData) => void }) {
  return <aside className="max-h-28 shrink-0 overflow-y-auto border-b bg-(--color-surface) @3xl:max-h-none @3xl:w-44 @3xl:border-r @3xl:border-b-0"
    aria-label="Add node">
    <div className="px-4 py-3 text-xs tracking-wider text-(--color-muted) uppercase">Nodes</div>
    {PALETTE.map(section => <div key={section.group} className="px-2 pb-3">
      <div className="px-2 py-1 text-[10px] tracking-wider text-(--color-muted) uppercase" id={`palette-${section.group}`}>{section.group}</div>
      <ul className="space-y-0.5" aria-labelledby={`palette-${section.group}`}>
        {section.entries.map(entry => <li key={entry.label}>
          <button type="button" disabled={disabled} onClick={() => onAdd(entry.data)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-(--color-text) hover:bg-(--color-hover) disabled:opacity-50 disabled:hover:bg-transparent">
            <Plus size={12} className="text-(--color-muted)" aria-hidden="true" />
            <span>{entry.label}</span>
          </button>
        </li>)}
      </ul>
    </div>)}
  </aside>
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick}
    className={`flex-1 border-b-2 py-2 text-xs tracking-wider uppercase ${active ? "border-b-(--color-accent) text-(--color-text)" : "border-b-transparent text-(--color-muted)"}`}>
    {children}
  </button>
}

function PythonPreview({ source, issues }: { source: string | null; issues: string[] }) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  async function copy() {
    if (source === null) return
    try {
      await navigator.clipboard.writeText(source)
      setCopyError(null)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : String(error))
    }
  }
  return <div className="flex min-h-0 flex-1 flex-col" role="tabpanel" aria-label="Python">
    <div className="flex items-center justify-between border-b px-4 py-2">
      <span className="text-xs tracking-wider text-(--color-muted) uppercase">strategy.py</span>
      <button type="button" onClick={() => void copy()} disabled={source === null}
        className="inline-flex items-center gap-1 text-xs text-(--color-muted) disabled:opacity-50">
        {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
        {copied ? "copied" : "copy"}
      </button>
    </div>
    {copyError && <p role="alert" className="px-4 pt-2 text-xs text-(--color-danger)">Copy failed: {copyError}</p>}
    {source !== null
      ? <pre className="flex-1 overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed text-(--color-text)">{source}</pre>
      : <div className="flex-1 overflow-auto px-4 py-3 text-xs">
        <p className="mb-2 text-(--color-danger)">Python not updated: {issues.length} block {issues.length === 1 ? "problem" : "problems"}</p>
        <ul className="list-disc space-y-1 pl-4 text-(--color-muted)">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
      </div>}
  </div>
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div>
    <label htmlFor={id} className="mb-1 block text-xs text-(--color-muted)">{label}</label>
    {children}
  </div>
}

const CONTROL = "w-full rounded-md bg-(--color-surface-2) px-2 py-1.5 text-sm text-(--color-text) disabled:opacity-50"

function Choice<T extends string>({ id, label, value, options, names, disabled, onChange }: {
  id: string; label: string; value: T; options: readonly T[]; names?: Record<T, string>; disabled: boolean; onChange: (value: T) => void
}) {
  return <Field id={id} label={label}>
    <select id={id} className={CONTROL} value={value} disabled={disabled} onChange={event => {
      const found = options.find(option => option === event.target.value)
      if (found) onChange(found)
    }}>
      {options.map(option => <option key={option} value={option}>{names?.[option] ?? option}</option>)}
    </select>
  </Field>
}

function Count({ id, label, value, min, disabled, onChange }: {
  id: string; label: string; value: number; min: number; disabled: boolean; onChange: (value: number) => void
}) {
  return <Field id={id} label={label}>
    <input id={id} type="number" className={`${CONTROL} tabular-nums`} min={min} max={MAX_BARS} step={1}
      value={Number.isNaN(value) ? "" : value} disabled={disabled}
      onChange={event => onChange(event.target.value === "" ? NaN : Number(event.target.value))} />
  </Field>
}

function Inspector({ node, readOnly, update, remove }: {
  node: FlowNode | undefined; readOnly: boolean; update: (block: BlockData) => void; remove: () => void
}) {
  if (!node) return <p className="p-4 text-sm text-(--color-muted)">
    Select a node to edit its parameters. Drag from a right handle to a left handle to connect.
  </p>
  const block = node.data.block
  const problem = dataProblem(block)
  const id = `block-${node.id}`
  return <div className="space-y-3 p-4 text-sm" aria-label="Selected block">
    <div className="flex items-center justify-between">
      <span className="text-xs tracking-wider text-(--color-muted) uppercase">{block.kind} · {node.id}</span>
      {!readOnly && <button type="button" onClick={remove} aria-label="Delete block" title="Delete block"
        className="rounded p-1 text-(--color-danger) hover:bg-(--color-hover)">
        <Trash2 size={14} aria-hidden="true" />
      </button>}
    </div>
    {block.kind === "price" && <>
      <Choice id={`${id}-field`} label="Field" value={block.field} options={FIELDS} disabled={readOnly} onChange={field => update({ ...block, field })} />
      <Count id={`${id}-ago`} label="Bars ago" value={block.ago} min={0} disabled={readOnly} onChange={ago => update({ ...block, ago })} />
    </>}
    {block.kind === "indicator" && <>
      <Choice id={`${id}-fn`} label="Function" value={block.fn} options={INDICATORS} names={INDICATOR_NAMES} disabled={readOnly} onChange={fn => update({ ...block, fn })} />
      <Choice id={`${id}-field`} label="Field" value={block.field} options={FIELDS} disabled={readOnly} onChange={field => update({ ...block, field })} />
      <Count id={`${id}-bars`} label="Window (bars)" value={block.bars} min={1} disabled={readOnly} onChange={bars => update({ ...block, bars })} />
    </>}
    {block.kind === "number" && <Field id={`${id}-value`} label="Value">
      <input id={`${id}-value`} className={`${CONTROL} tabular-nums`} value={block.value} inputMode="decimal" disabled={readOnly}
        onChange={event => update({ ...block, value: event.target.value.trim() })} />
    </Field>}
    {block.kind === "compare" && <Choice id={`${id}-op`} label="Operator" value={block.op} options={COMPARATORS} disabled={readOnly} onChange={op => update({ ...block, op })} />}
    {block.kind === "signal" && <p className="text-(--color-muted)">Targets {block.side} while its trigger is true.</p>}
    {(block.kind === "all" || block.kind === "any") && <p className="text-(--color-muted)">Connect two or more conditions.</p>}
    {problem && <p className="text-(--color-danger)">{problem}</p>}
  </div>
}
