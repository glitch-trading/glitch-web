import {
  ArrowsClockwiseIcon, LightningIcon, BracketsCurlyIcon, ChartBarIcon, ChartLineIcon, CodeIcon, DatabaseIcon, EqualsIcon,
  FunctionIcon, GitBranchIcon, HashIcon, IntersectIcon, PercentIcon, ProhibitIcon, PulseIcon, ShieldCheckIcon, SigmaIcon, TargetIcon,
  TrendDownIcon, TrendUpIcon, UnionIcon, WaveSineIcon, type Icon,
} from "@phosphor-icons/react"
import type { CSSProperties, ReactNode } from "react"
import "./strategy-node-card.css"

type Tone = "default" | "accent" | "cyan" | "magenta" | "amber" | "danger"

export interface StrategyCard {
  kind: "trigger" | "risk" | "source" | "indicator" | "condition" | "action" | "signal" | "price" | "value" | "logic"
  heading?: string
  fn: string
  title: string
  rows: { key: string; value: string; tone?: Tone }[]
}

const familyIcons: Record<StrategyCard["kind"], Icon> = {
  trigger: LightningIcon, risk: ShieldCheckIcon, source: DatabaseIcon, action: TargetIcon, price: ChartBarIcon, value: HashIcon,
  condition: GitBranchIcon, indicator: ChartLineIcon, signal: PulseIcon, logic: CodeIcon,
}
const operationIcons = new Map<string, Icon>(Object.entries({
  rolling_max: TrendUpIcon, rolling_min: TrendDownIcon, moving_avg: ChartLineIcon, wma: SigmaIcon,
  rsi: PulseIcon, std_dev: WaveSineIcon, pct_change: PercentIcon, long: TrendUpIcon, short: TrendDownIcon,
  gt: TrendUpIcon, lt: TrendDownIcon, all: IntersectIcon, any: UnionIcon, not: ProhibitIcon, if: GitBranchIcon,
  "if / else": GitBranchIcon, assign: EqualsIcon, for: ArrowsClockwiseIcon, while: ArrowsClockwiseIcon,
  function: FunctionIcon, class: BracketsCurlyIcon,
}))

export function NodeIcon({ kind, fn }: Pick<StrategyCard, "kind" | "fn">) {
  const Glyph = operationIcons.get(fn.toLowerCase()) ?? familyIcons[kind]
  return <Glyph className="strategy-icon shrink-0" data-kind={kind} weight="bold" size={14} aria-hidden />
}

export function StrategyNodeCard({ node, style, selected, problem, expanded, toggle, children }: {
  node: StrategyCard
  style?: CSSProperties
  selected?: boolean
  problem?: string
  expanded?: boolean
  toggle?: ReactNode
  children?: ReactNode
}) {
  return <div className="strategy-node font-mono" data-kind={node.heading === "Logic" ? "logic" : node.kind} data-selected={selected}
    data-invalid={!!problem} data-expanded={expanded} style={style}>
    {problem && <span className="strategy-warning" role="img" aria-label={problem} title={problem}>⚠️</span>}
    <div className="strategy-node-heading">
      <span className="flex shrink-0 items-center gap-1.5"><NodeIcon kind={node.heading === "Logic" ? "logic" : node.kind} fn={node.fn} />{toggle ? node.fn : node.heading ?? node.kind}</span>
      {toggle ?? <span className="truncate opacity-75">{node.fn}</span>}
    </div>
    <div className="px-3 py-2">
      <div className="mb-1.5 truncate font-medium" title={node.title}>{node.title}</div>
      <dl className="space-y-0.5">
        {node.rows.map(row => <div key={row.key} className="flex items-center justify-between gap-2">
          <dt className="shrink-0 text-(--color-muted)">{row.key}</dt>
          <dd className="truncate" title={row.value} data-tone={row.tone}>{row.value}</dd>
        </div>)}
      </dl>
    </div>
    {children}
  </div>
}
