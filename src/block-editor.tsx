import { eventHints, eventKinds, eventOptions, makeTrigger, triggerNames } from "./lib/strategy-trigger"
import { riskNames } from "./lib/strategy-risk"
import { getCatalog, type Pair } from "@/markets/api"
import { useMarket } from "@/markets/use-market"
import { modes, modeNames, marketIds, type MarketSource } from "./lib/strategy-settings"
import { statement, advancedNodes, statementDependencies } from "./lib/advanced-nodes"
import { NodeIcon, StrategyNodeCard, type StrategyCard } from "./strategy-node-card"
import { portNames, tradingCard, tradingCards } from "./lib/trading-card"
import { useFeatures } from "./lib/availability"
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, addEdge, useEdgesState, useNodesState,
  type Connection, type Edge, type Node, type NodeProps, type ReactFlowInstance,
} from "@xyflow/react"
import { TrashIcon as Trash2, LockSimpleIcon } from "@phosphor-icons/react"
import "@xyflow/react/dist/style.css"
import "./block-builder.css"
import { Button } from "@/components/ui/button"
import {
  comparisonNames,
  COMPARATORS, FIELDS, INDICATORS, MAX_BARS, maxBars, label, compileGraph, COLUMN, ROW, output, slots,
  type CodeSpan, type BlockData, type BlockGraph, type Slot,
} from "@/lib/strategy-blocks"

type FlowNode = Node<{ block: BlockData }, "block">

const PALETTE: { group: string; entries: { label: string; data: BlockData }[] }[] = [
  { group: "Prices", entries: [
    { label: "Close price", data: { kind: "price", field: "close", ago: 0 } },
    { label: "Open price", data: { kind: "price", field: "open", ago: 0 } },
    { label: "High price", data: { kind: "price", field: "high", ago: 0 } },
    { label: "Low price", data: { kind: "price", field: "low", ago: 0 } },
    { label: "Fixed value", data: { kind: "number", value: "0" } },
  ] },
  { group: "Indicators", entries: [
    { label: "Highest high", data: { kind: "indicator", fn: "highest", field: "high", bars: 24 } },
    { label: "Lowest low", data: { kind: "indicator", fn: "lowest", field: "low", bars: 24 } },
    { label: "Moving average", data: { kind: "indicator", fn: "mean", field: "close", bars: 24 } },
    { label: "RSI", data: { kind: "indicator", fn: "rsi", field: "close", bars: 14 } },
    { label: "Weighted average", data: { kind: "indicator", fn: "wma", field: "close", bars: 20 } },
    { label: "Std. deviation", data: { kind: "indicator", fn: "deviation", field: "close", bars: 20 } },
    { label: "Percent change", data: { kind: "indicator", fn: "change", field: "close", bars: 24 } },
  ] },
  { group: "Conditions", entries: [
    { label: "Above", data: { kind: "compare", op: ">" } },
    { label: "Below", data: { kind: "compare", op: "<" } },
    { label: "All conditions", data: { kind: "all" } },
    { label: "Any condition", data: { kind: "any" } },
    { label: "Not", data: { kind: "not" } },
  ] },
  { group: "Risk controls", entries: [
    { label: "Stop loss", data: { kind: "risk", control: "stop_loss", limit: 2 } },
    { label: "Take profit", data: { kind: "risk", control: "take_profit", limit: 5 } },
    { label: "Max holding time", data: { kind: "risk", control: "max_hold", limit: 24 } },
  ] },
  { group: "Signals", entries: [
    { label: "Go long", data: { kind: "signal", side: "long" } },
    { label: "Go short", data: { kind: "signal", side: "short" } },
  ] },
]

const INDICATOR_NAMES: Record<(typeof INDICATORS)[number], string> = {
  wma: "Weighted average", rsi: "RSI", deviation: "Standard deviation", highest: "highest", lowest: "lowest", mean: "mean", change: "% change",
}

const NodeErrors = createContext<ReadonlyMap<string, string> | undefined>(undefined)
const Cards = createContext<ReadonlyMap<string, StrategyCard>>(new Map())
const numeric = "var(--color-cyan)"
const logical = "var(--color-accent)"

function BlockView({ id, data, selected }: NodeProps<FlowNode>) {
  const problem = useContext(NodeErrors)?.get(id)
  const card = useContext(Cards).get(id)
  if (!card) return null
  const block = data.block
  const inputs = slots(block)
  const port = output(block)
  return <StrategyNodeCard node={card} style={{ width: 208, minHeight: 120 }} selected={selected} problem={problem}>
    {inputs.map(({ handle, accepts, many }, index) => {
      const color = accepts === "number" ? numeric : logical
      const top = (50 + (index - (inputs.length - 1) / 2) * 28) + "%"
      return <div key={handle}>
        <span aria-hidden className="strategy-port" style={{ top, color }}>{portNames[handle]}</span>
        <Handle id={handle} type="target" position={Position.Left} style={{ top, background: color }}
          title={portNames[handle] + " · " + accepts + (many ? ", several" : "")} />
      </div>
    })}
    {["trigger", "risk", "python", "action", "indicator", "price"].includes(block.kind) && <Handle id="read" type="target" position={Position.Left} isConnectable={false} style={{ opacity: 0 }} />}
    {["trigger", "risk", "source", "python", "signal"].includes(block.kind) && <Handle id="write" type="source"
      position={Position.Right} isConnectable={false} style={{ opacity: 0 }} />}
    {port && <Handle id="out" type="source" position={Position.Right} title={port}
      style={{ background: port === "number" ? numeric : logical }} />}
  </StrategyNodeCard>
}

function dependency(edge: Edge): Edge {
  const color = edge.target !== "action" && ["read", "a", "b"].includes(edge.targetHandle ?? "") ? numeric : logical
  return {
    ...edge, style: { stroke: color, strokeOpacity: edge.selected ? 1 : 0.65, strokeWidth: edge.selected ? 2.5 : 1.3 },
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 9, height: 9 },
  }
}

const nodeTypes = { block: BlockView }

function nodeLabel(id: string, data: BlockData) {
  return `${label(data)} (${id})`
}

function toFlow(graph: BlockGraph): { nodes: FlowNode[]; edges: Edge[] } {
  return {
    nodes: graph.nodes.map(({ id, position, data }) => ({ id, position, type: "block", ariaLabel: nodeLabel(id, data), deletable: !["source", "trigger", "action"].includes(data.kind), data: { block: data } })),
    edges: graph.edges.map(({ id, source, target, targetHandle }) => ({ id, source, target, targetHandle, sourceHandle: "out" })),
  }
}

const SLOTS: readonly Slot[] = ["a", "b", "input", "inputs", "trigger", "test", "yes", "no"]

function toGraph(nodes: FlowNode[], edges: Edge[]): BlockGraph {
  return {
    nodes: nodes.map(({ id, position, data }) => ({ id, position, data: data.block })),
    edges: edges.map(({ id, source, target, targetHandle }) => {
      const slot = SLOTS.find(item => item === targetHandle)
      if (!slot) throw new Error(`Connection ${id} uses unknown input ${String(targetHandle)}; expected ${SLOTS.join(", ")}`)
      return { id, source, target, targetHandle: slot }
    }),
  }
}

export function BlockEditor({ graph, readOnly, onChange, onIssues, onOpen, onHighlight, focusId, onSelection }: {
  focusId?: string | null
  onSelection?: (key: string | null) => void
  onOpen: (offset: number) => void
  onHighlight?: (range: CodeSpan | null) => void
  graph: BlockGraph; readOnly: boolean; onChange: (source: string) => void; onIssues: (issues: string[]) => void
}) {
  const initial = useMemo(() => {
    const flow = toFlow(graph)
    return { ...flow, nodes: flow.nodes.map(node => ({ ...node, selected: node.id === focusId })) }
  }, [graph, focusId])
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(initial.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges)
  const [palette, setPalette] = useState(false)
  const next = useRef(Math.max(0, ...graph.nodes.map(node => Number(node.id.replace(/^n/, "")) || 0)) + 1)
  const report = useRef({ onChange, onIssues })
  const flow = useRef<ReactFlowInstance<FlowNode, Edge> | null>(null)
  useEffect(() => { report.current = { onChange, onIssues } }, [onChange, onIssues])

  const currentGraph = useMemo(() => toGraph(nodes, edges), [nodes, edges])
  const compiled = useMemo(() => compileGraph(currentGraph), [currentGraph])
  const cards = useMemo(() => tradingCards(currentGraph), [currentGraph])
  const target = nodes.find(node => node.data.block.kind === "action")?.data.block
  const dependencies = useMemo(() => [
    ...edges.map(dependency),
    ...statementDependencies(currentGraph).map(edge => dependency({
      ...edge, id: "read-" + edge.source + "-" + edge.target, sourceHandle: "write", targetHandle: "read",
      selectable: false, deletable: false, labelStyle: { fill: numeric, fontSize: 10 }, labelBgStyle: { fill: "var(--color-bg)" },
    })),
  ], [edges, currentGraph])
  const rules = compiled.ok ? compiled.rules : []
  const previous = useRef(compiled.ok ? compiled.source : null)
  const nodeErrors = compiled.ok ? undefined : compiled.nodeErrors
  const issues = useMemo(() => compiled.ok ? [] : compiled.errors, [compiled])
  useEffect(() => {
    report.current.onIssues(issues)
    if (compiled.ok && compiled.source !== previous.current) {
      previous.current = compiled.source
      report.current.onChange(compiled.source)
    }
  }, [compiled, issues])
  useEffect(() => () => report.current.onIssues([]), [])

  const byId = new Map(nodes.map(node => [node.id, node]))
  const active = nodes.find(node => node.selected)
  const block = active?.data.block
  const selection = block?.kind === "risk" ? block.control
    : block?.kind === "source" || block?.kind === "trigger" || block?.kind === "action" ? block.kind : null
  useEffect(() => { onSelection?.(selection) }, [onSelection, selection])
  function connectionSlot(connection: Connection | Edge) {
    const source = byId.get(connection.source), target = byId.get(connection.target)
    if (!source || !target || source.id === target.id) return undefined
    return slots(target.data.block).find(({ handle, accepts }) =>
      handle === connection.targetHandle && accepts === output(source.data.block))
  }
  function connect(connection: Connection) {
    const slot = connectionSlot(connection)
    if (!slot) return
    setEdges(current => addEdge({ ...connection, id: `e-${connection.source}-${connection.target}-${slot.handle}` },
      slot.many ? current : current.filter(edge => !(edge.target === connection.target && edge.targetHandle === slot.handle))))
  }
  function add(data: BlockData) {
    setPalette(false)
    const id = `n${next.current++}`
    const column = data.kind === "signal" ? 3 : data.kind === "price" || data.kind === "indicator" || data.kind === "number" ? 0 : 1.5
    const prior = nodes.findLast(node => node.data.block.kind === "python")
    const adjacent = data.kind === "python" && prior && prior.position.x < 2 * COLUMN
    const position = adjacent ? { x: prior.position.x + COLUMN, y: prior.position.y }
      : { x: data.kind === "python" ? 0 : column * COLUMN, y: nodes.length ? Math.max(...nodes.map(node => node.position.y)) + ROW : 0 }
    setNodes(current => [...current.map(node => ({ ...node, selected: false })), {
      id, type: "block", ariaLabel: nodeLabel(id, data), data: { block: data }, selected: true,
      position,
    }])
    requestAnimationFrame(() => void flow.current?.fitView({ padding: 0.075 }))
  }
  function remove(id: string) {
    if (byId.get(id)?.deletable === false) return
    setNodes(current => current.filter(node => node.id !== id))
    setEdges(current => current.filter(edge => edge.source !== id && edge.target !== id))
  }
  function update(block: BlockData) {
    setNodes(current => current.map(node => node.id === active?.id ? { ...node, ariaLabel: nodeLabel(node.id, block), data: { block } } : node))
  }
  function focusRequired(kind: "source" | "trigger" | "action") {
    setPalette(false)
    const node = nodes.find(item => item.data.block.kind === kind)
    if (!node) return
    setNodes(current => current.map(item => ({ ...item, selected: item.id === node.id })))
    void flow.current?.fitView({ padding: 0.075, duration: 180 })
  }
  const [hover, setHover] = useState<string | null>(null)
  const range = compiled.ok ? compiled.ranges.get(hover ?? active?.id ?? "") : undefined
  const from = range?.from
  const to = range?.to
  useEffect(() => {
    onHighlight?.(from === undefined || to === undefined ? null : { from, to })
  }, [onHighlight, from, to])
  const canvas = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (element.clientWidth && element.clientHeight) void flow.current?.fitView({ padding: 0.075 })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return <div className="@container block-builder flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border">
    <div data-split={!!onHighlight} className="flex min-h-0 flex-1 flex-col overflow-hidden @3xl:flex-row">
      {(!onHighlight || palette) && <NodePalette disabled={readOnly} onAdd={add} focus={focusRequired} />}
      <div ref={canvas} className="relative min-h-32 flex-1 bg-(--color-bg)" role="region" aria-label="Block canvas">
        <NodeErrors.Provider value={nodeErrors}>
        <Cards.Provider value={cards}>
        <ReactFlow<FlowNode, Edge> nodes={nodes} edges={dependencies} nodeTypes={nodeTypes} minZoom={0.2} fitView fitViewOptions={{ padding: 0.075 }}
          onInit={instance => { flow.current = instance }}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={connect} isValidConnection={connection => Boolean(connectionSlot(connection))}
          onNodeMouseEnter={(_, node) => setHover(node.id)} onNodeMouseLeave={() => setHover(null)}
          onNodeDoubleClick={(_, node) => {
            const block = node.data.block
            if (block.kind !== "python" || !compiled.ok) return
            const kind = statement(block.source)?.kind
            const range = compiled.ranges.get(node.id)
            if (range && (kind === "Function" || kind === "Class")) {
              setHover(null)
              onOpen(range.from)
            }
          }}
          zoomOnDoubleClick={false}
          nodesDraggable={!readOnly} nodesConnectable={!readOnly} edgesReconnectable={false}
          deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]} proOptions={{ hideAttribution: true }}>
          <Background color="var(--color-grid)" variant={BackgroundVariant.Lines} gap={40} />
          <Controls showInteractive={false} />
          <MiniMap nodeColor="var(--color-surface-2)" nodeStrokeColor="var(--color-muted)" style={{ width: 126, height: 88 }} className="hidden @5xl:block" pannable zoomable maskColor="var(--color-minimap-mask)" ariaLabel="Block canvas overview" />
        </ReactFlow>
        </Cards.Provider>
        </NodeErrors.Provider>
      </div>
      <aside className="flex max-h-[32%] shrink-0 flex-col border-t bg-(--color-surface) @3xl:max-h-none @3xl:w-64 @3xl:border-t-0 @3xl:border-l">
        <div className="flex items-center border-b">
          {onHighlight && <Button size="sm" variant="outline" className="ml-2" aria-expanded={palette}
            onClick={() => setPalette(value => !value)}>Nodes</Button>}
          <h3 className="px-4 py-2 text-xs tracking-wider uppercase">Trading rules</h3>
        </div>
        <div className="flex-1 overflow-y-auto" role="region" aria-label="Inspector">
          {issues.length > 0 && <div role="alert" className="border-b p-4 text-sm text-danger-text">
            <ul className="space-y-1">
              {issues.map(issue => <li key={issue}>{issue}</li>)}
            </ul>
          </div>}
          {!active && issues.length === 0 && <div className="space-y-3 border-b p-4 text-sm">
            {nodes.some(node => node.data.block.kind === "python") && <p className="text-(--color-cyan)">Advanced nodes can change these signals before they are recorded.</p>}
            {target?.kind === "action" && target.mode !== "both" && <p>Action · {modeNames[target.mode]}</p>}
            {rules.map(rule => <p key={rule}>{rule}</p>)}
            <p className="text-(--color-muted)">{rules.length === 2 ? "Stay flat when both or neither rule matches." : rules.length ? "Stay flat otherwise." : "Stay flat until you add a rule."}</p>
          </div>}
          <Inspector inputs={active && <BlockInputs graph={currentGraph} target={active.id} readOnly={readOnly}
            connect={(source, targetHandle) => connect({ source, target: active.id, targetHandle, sourceHandle: "out" })}
            disconnect={id => setEdges(current => current.filter(edge => edge.id !== id))} />}
            node={active} problem={active && nodeErrors?.get(active.id)} readOnly={readOnly} update={update} remove={() => { if (active) remove(active.id) }} />
        </div>
      </aside>
    </div>
  </div>
}

function NodePalette({ disabled, onAdd, focus }: { focus: (kind: "source" | "trigger" | "action") => void; disabled: boolean; onAdd: (data: BlockData) => void }) {
  return <aside className="max-h-28 shrink-0 overflow-y-auto border-b bg-(--color-surface) @3xl:max-h-none @3xl:w-44 @3xl:border-r @3xl:border-b-0"
    aria-label="Add node">
    <div className="px-4 py-3 text-xs tracking-wider text-(--color-muted) uppercase">Nodes</div>
    <div className="mx-2 mb-3 rounded-md border p-1">
      <div className="px-2 py-1 text-[10px] tracking-wider text-(--color-muted) uppercase">Required</div>
      {(["source", "trigger", "action"] as const).map(kind => <button key={kind} type="button" onClick={() => focus(kind)}
        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-(--color-hover)">
        <NodeIcon kind={kind} fn={kind} />{kind === "source" ? "Source" : kind === "trigger" ? "Trigger" : "Action"}
        <LockSimpleIcon size={12} className="ml-auto text-(--color-muted)" aria-hidden />
      </button>)}
    </div>
    {PALETTE.map(section => <div key={section.group} className="px-2 pb-3">
      <div className="px-2 py-1 text-[10px] tracking-wider text-(--color-muted) uppercase" id={`palette-${section.group}`}>{section.group}</div>
      <ul className="space-y-0.5" aria-labelledby={`palette-${section.group}`}>
        {section.entries.map(entry => <li key={entry.label}>
          <button type="button" disabled={disabled} onClick={() => onAdd(entry.data)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-(--color-text) hover:bg-(--color-hover) disabled:opacity-50 disabled:hover:bg-transparent">
            <NodeIcon {...tradingCard(entry.data)} />
            <span>{entry.label}</span>
          </button>
        </li>)}
      </ul>
    </div>)}
    <details className="sticky bottom-0 border-t bg-(--color-surface) px-3 py-3 text-sm open:static"
      onToggle={({ currentTarget }) => {
        if (currentTarget.open) currentTarget.scrollIntoView({ block: "start", inline: "nearest" })
      }}>
      <summary className="cursor-pointer">Advanced Nodes</summary>
      {advancedNodes.map(({ name, source }) => <button key={name} type="button" disabled={disabled}
        onClick={() => onAdd({ kind: "python", source })}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-(--color-hover) disabled:opacity-50">
        <NodeIcon kind="logic" fn={name} />{name}
      </button>)}
    </details>
  </aside>
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div>
    <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">{label}</label>
    {children}
  </div>
}

const CONTROL = "w-full rounded-md border bg-secondary px-2 py-1.5 text-sm text-foreground disabled:opacity-50"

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

function Count({ id, label, value, min, max = MAX_BARS, disabled, onChange }: {
  id: string; label: string; value: number; min: number; max?: number; disabled: boolean; onChange: (value: number) => void
}) {
  return <Field id={id} label={label}>
    <input id={id} type="number" className={`${CONTROL} tabular-nums`} min={min} max={max} step={1}
      value={Number.isNaN(value) ? "" : value} disabled={disabled}
      onChange={event => onChange(event.target.value === "" ? NaN : Number(event.target.value))} />
  </Field>
}

export function MarketSourcePicker({ pairs, block, id, query, onSearch, update }: {
  pairs: Pair[]; block: MarketSource; id: string; query: string; onSearch: (query: string) => void
  update: (data: BlockData) => void
}) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  const choices = { assets: new Map<string, string>(), venues: new Map<string, string>() }
  for (const pair of pairs) {
    for (const venue of pair.venues) {
      const text = [pair.base, pair.quote, pair.label, venue.name, venue.id, venue.symbol, venue.instrument]
        .join(" ").toLowerCase()
      if (terms.every(term => text.includes(term))) {
        choices.assets.set(pair.base.toUpperCase(), pair.base)
        choices.venues.set(venue.id, venue.name)
      }
    }
  }

  return <>
    <Field id={id + "-search"} label="Search market feeds">
      <input id={id + "-search"} type="search" className={CONTROL} autoComplete="off" value={query}
        onChange={event => onSearch(event.target.value)} />
    </Field>
    {(["assets", "venues"] as const).map(key => {
      const label = key === "assets" ? "Add asset" : "Add venue"
      const selected = marketIds(block[key], key)
      const options = [...choices[key]].filter(([value]) => !selected.includes(value))
      return <Field key={key} id={id + "-add-" + key} label={label}>
        <select id={id + "-add-" + key} className={CONTROL} value="" disabled={!options.length}
          onChange={event => {
            const option = options.find(([value]) => value === event.target.value)
            if (option) update({ ...block, [key]: [...selected.filter(Boolean), option[0]].join(", ") })
          }}>
          <option value="" disabled>{options.length ? "Choose an option" : "No available matches"}</option>
          {options.map(([value, name]) => <option key={value} value={value}>{name} ({value})</option>)}
        </select>
      </Field>
    })}
    {choices.assets.size === 0 && <p role="status" className="text-xs text-(--color-muted)">
      No matching feeds. Clear the search or enter IDs directly.
    </p>}
  </>
}

function SourceFields({ block, id, update, readOnly }: {
  block: MarketSource; id: string; update: (data: BlockData) => void; readOnly: boolean
}) {
  const { markets } = useFeatures()
  const [query, setQuery] = useState("")
  const catalog = useMarket(!readOnly && markets === "ready" ? "/api/markets" : null, getCatalog, 60000)
  const pairs = catalog.data?.pairs.filter(pair => pair.venues.length > 0) ?? []
  let status: string | undefined
  if (markets !== "ready" || catalog.data?.disabled) status = "Market catalog unavailable. Enter IDs directly."
  else if (catalog.error) status = "Could not load market feeds. Enter IDs directly or retry."
  else if (!catalog.data) status = "Loading market feeds…"
  else if (!pairs.length) status = "The market catalog is empty. Enter IDs directly."
  return <>
    {(["assets", "venues"] as const).map(key =>
      <Field key={key} id={id + key} label={key === "assets" ? "Assets" : "Venues"}>
        <input id={id + key} className={CONTROL} disabled={readOnly} autoComplete="off" value={block[key]}
          onChange={event => update({ ...block, [key]: event.target.value })} />
      </Field>
    )}
    <p className="text-xs text-(--color-muted)">Separate IDs with commas. Leave a field blank to accept any value. Each evaluation uses one matching feed.</p>
    {!readOnly && (status
      ? <p role="status" className="text-xs text-(--color-muted)">{status}</p>
      : <MarketSourcePicker pairs={pairs} block={block} id={id} query={query} onSearch={setQuery} update={update} />)}
    {!readOnly && catalog.error && <Button type="button" size="sm" variant="outline" onClick={catalog.reload}>
      Retry catalog
    </Button>}
  </>
}

export function BlockInputs({ graph, target, readOnly, connect, disconnect }: {
  graph: BlockGraph; target: string; readOnly: boolean
  connect: (source: string, slot: Slot) => void; disconnect: (id: string) => void
}) {
  const block = graph.nodes.find(node => node.id === target)
  if (!block) return null
  return slots(block.data).map(({ handle, accepts, many }) => {
    const id = `block-${target}-connection-${handle}`
    const links = new Map(graph.edges.filter(edge => edge.target === target && edge.targetHandle === handle)
      .map(edge => [edge.source, edge.id]))
    const candidates = graph.nodes.filter(node => node.id !== target && output(node.data) === accepts)
    const hasChoices = links.size > 0 || candidates.length > 0
    return <div key={handle}>
      <Field id={id} label={many ? "Edit inputs" : `Connect ${portNames[handle]}`}>
        <select id={id} className={CONTROL} value={many ? "" : links.keys().next().value ?? ""}
          disabled={readOnly || !hasChoices} aria-describedby={hasChoices ? undefined : id + "-hint"}
          onChange={event => {
            const source = event.target.value
            const edge = links.get(source)
            if (many && edge) disconnect(edge)
            else if (!many && source === "") links.forEach(disconnect)
            else if (candidates.some(node => node.id === source)) connect(source, handle)
          }}>
          <option value="" disabled={many}>{many ? "Choose a connection" : "Disconnected"}</option>
          {candidates.map(node => <option key={node.id} value={node.id}>
            {many && (links.has(node.id) ? "Disconnect " : "Connect ")}{nodeLabel(node.id, node.data)}
          </option>)}
        </select>
      </Field>
      {!hasChoices && <p id={id + "-hint"} className="text-xs text-muted-foreground">
        {readOnly ? "No compatible blocks." : accepts === "number" ? "Add a number block." : "Add a condition block."}
      </p>}
    </div>
  })
}

function Inspector({ node, problem, readOnly, update, remove, inputs }: {
  inputs: ReactNode
  problem?: string
  node: FlowNode | undefined; readOnly: boolean; update: (block: BlockData) => void; remove: () => void
}) {
  if (!node) return <p className="p-4 text-sm text-(--color-muted)">
    {readOnly ? "Select a block to inspect its settings." : "Select a block to edit its settings and connections."}
  </p>
  const block = node.data.block
  const id = `block-${node.id}`
  const required = ["source", "trigger", "action"].includes(block.kind)
  return <div className="space-y-3 p-4 text-sm" aria-label="Selected block">
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-2 text-xs tracking-wider text-(--color-muted) uppercase"><NodeIcon {...tradingCard(block)} />{block.kind}</span>
      {required && <span className="flex items-center gap-1 text-xs text-(--color-muted)"><LockSimpleIcon />Required</span>}
      {!required && !readOnly && <button type="button" onClick={remove} aria-label="Delete block" title="Delete block"
        className="rounded p-1 text-(--color-danger) hover:bg-(--color-hover)">
        <Trash2 size={14} aria-hidden="true" />
      </button>}
    </div>
    {block.kind === "source" && <SourceFields block={block} id={id} update={update} readOnly={readOnly} />}
    {block.kind === "trigger" && <>
      <Choice id={id + "-event"} label="Evaluate on" options={eventKinds} names={triggerNames} value={block.event}
        disabled={readOnly} onChange={event => update(makeTrigger(event))} />
      {block.event === "cron" || block.event === "interval" ?
        <Field id={id + "-schedule"} label={block.event === "cron" ? "Cron (UTC)" : "Interval (ms)"}>
          <input id={id + "-schedule"} className={CONTROL} value={block.value} disabled={readOnly}
            inputMode={block.event === "cron" ? "text" : "numeric"} maxLength={128}
            onChange={event => update({ ...block, value: event.target.value })} />
        </Field> : block.event !== "quote" &&
        <Choice id={id + "-setting"} label={block.event === "candle" ? "Duration" : block.event === "order" ? "Status" : "Trade side"}
          options={eventOptions[block.event]} value={block.value} disabled={readOnly}
          onChange={value => update({ ...block, value })} />}
      <p className="text-xs text-(--color-muted)">{eventHints[block.event]}</p>
      <p className="text-xs text-(--color-muted)">Paper only. Windows count matching events. Tick and order strategies require event data.</p>
    </>}
    {block.kind === "risk" && <>
      <Field id={id + "-limit"} label={riskNames[block.control] + (block.control === "max_hold" ? " (hours)" : " (%)")}>
        <input id={id + "-limit"} type="number" className={CONTROL} disabled={readOnly}
          min={block.control === "max_hold" ? 1 : 0.01} max={block.control === "max_hold" ? 10000 : 100}
          step={block.control === "max_hold" ? 1 : 0.01} value={Number.isNaN(block.limit) ? "" : block.limit}
          onChange={event => update({ ...block, limit: event.target.valueAsNumber })} />
      </Field>
      <p className="text-xs text-(--color-muted)">Applies to both directions. {block.control === "max_hold"
        ? "Checks elapsed time at each trigger."
        : "Compares the event price with the entry reference."} A breach sets the target to flat. The same signal must clear before re-entry.</p>
    </>}
    {block.kind === "action" && <>
      <Choice id={id + "-target"} label="Target" options={modes} names={modeNames} value={block.mode} disabled={readOnly}
        onChange={mode => update({ ...block, mode })} />
      <p className="text-xs text-(--color-muted)">Output +1, −1 or 0 for the active market. Conflicting signals produce 0. The strategy sends no orders.</p>
    </>}
    {block.kind === "python" && <>
      <Field id={id + "-statement"} label="Statement">
        <textarea id={id + "-statement"} value={block.source} readOnly={readOnly} spellCheck={false}
          className={CONTROL + " min-h-36 font-mono text-xs"} onChange={event => update({ ...block, source: event.target.value })} />
      </Field>
      <p className="text-xs text-(--color-muted)">Read event, history, state, long and short. Set the signals with Long and Short blocks, or assign them inside an if, for or while body. Statements run in insertion order after the signals and before the target is set.</p>
    </>}
    {block.kind === "price" && <>
      <Choice id={`${id}-field`} label="Field" value={block.field} options={FIELDS} disabled={readOnly} onChange={field => update({ ...block, field })} />
      <Count id={`${id}-ago`} label="Events ago" value={block.ago} min={0} disabled={readOnly} onChange={ago => update({ ...block, ago })} />
    </>}
    {block.kind === "indicator" && <>
      <Choice id={`${id}-fn`} label="Indicator" value={block.fn} options={INDICATORS} names={INDICATOR_NAMES} disabled={readOnly} onChange={fn => update({ ...block, fn })} />
      <Choice id={`${id}-field`} label="Field" value={block.field} options={FIELDS} disabled={readOnly} onChange={field => update({ ...block, field })} />
      <Count id={`${id}-bars`} label="Earlier events" value={block.bars} min={1} max={maxBars(block.fn)} disabled={readOnly} onChange={bars => update({ ...block, bars })} />
    </>}
    {block.kind === "number" && <Field id={`${id}-value`} label="Value">
      <input id={`${id}-value`} className={`${CONTROL} tabular-nums`} value={block.value} inputMode="decimal" disabled={readOnly}
        onChange={event => update({ ...block, value: event.target.value.trim() })} />
    </Field>}
    {block.kind === "compare" && <Choice id={`${id}-op`} label="Comparison" value={block.op} options={COMPARATORS} names={comparisonNames} disabled={readOnly} onChange={op => update({ ...block, op })} />}
    {block.kind === "choose" && <p>Connect a condition to test. Use the yes input when it passes and the no input otherwise.</p>}
    {block.kind === "signal" && <p className="text-(--color-muted)">Targets {block.side} while its trigger is true.</p>}
    {(block.kind === "all" || block.kind === "any") && <p className="text-(--color-muted)">Connect two or more conditions.</p>}
    {inputs}
    {problem && <p className="text-(--color-danger)">{problem}</p>}
  </div>
}
