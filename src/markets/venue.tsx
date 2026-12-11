import { useEffect, useMemo, useState } from "react"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { marketEndpoint, readStats, type Book, type Ladder, type Pair, type Stats, type Venue } from "./api"
import { groupBook, number, statusLabel, time } from "./model"
import { controlStyle, MarketPanel, MarketResult } from "./shared"
import { useMarket } from "./use-market"

function Countdown({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])
  const seconds = Math.ceil((at - now) / 1000)
  if (seconds <= 0) return "Awaiting update"
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, "0")).join(":")
}

const fields: [keyof Stats, string][] = [
  ["mark", "Mark"], ["oracle", "Oracle"], ["volume_24h", "24h volume"], ["open_interest", "Open interest"],
  ["funding", "Funding"], ["funding_countdown", "Next funding"],
]

export function VenueStats({ pair, venue }: { pair: Pair; venue: Venue }) {
  const stats = useMarket(`${marketEndpoint(pair.id, venue.id)}/stats`, readStats)
  return <MarketPanel title={`${venue.name} stats`}>
    <MarketResult result={stats}>{data =>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        {fields.map(([key, label]) => {
          const item = data[key]
          return <div key={key} className="min-w-0 rounded-md border p-2.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-all font-mono text-lg tabular-nums">
              {item.value === null ? statusLabel[item.status] : key === "funding_countdown"
                ? item.status === "stale" ? "Stale" : <Countdown at={item.value} />
                : item.unit === "fraction_per_hour" ? `${number(item.value * 100)}%/h` : `${number(item.value)} ${item.unit}`}
            </dd>
            {item.source_time_ms !== null && <dd className="text-[11px] text-muted-foreground">
              {item.status === "stale" && "Stale · "}{time(item.source_time_ms)}
            </dd>}
          </div>
        })}
      </dl>}
    </MarketResult>
  </MarketPanel>
}

export function PoolLadder({ data, pair }: { data: Ladder; pair: Pair }) {
  const showGas = data.quotes.some(level => level.gasUnits !== null)
  return <>
    {data.reserves && <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs" aria-label="Constant-product reserves">
      <div><dt className="text-muted-foreground">{pair.base} reserve</dt>
        <dd className="font-mono">{number(data.reserves.base)} {pair.base}</dd></div>
      <div><dt className="text-muted-foreground">{pair.quote} reserve</dt>
        <dd className="font-mono">{number(data.reserves.quote)} {pair.quote}</dd></div>
    </dl>}
    {data.block && <p className="text-xs text-muted-foreground">Block {data.block}</p>}
    {data.feeLabel && <p className="text-xs text-muted-foreground">{data.feeLabel}</p>}
    {data.reserves && <p className="text-xs text-muted-foreground">Average swap prices at each size, including the pool fee.</p>}
    {data.quotes.length ? <Table aria-label="Pool quote ladder">
      <TableHeader><TableRow><TableHead>Size ({pair.base})</TableHead><TableHead>Bid ({pair.quote}/{pair.base})</TableHead><TableHead>Ask ({pair.quote}/{pair.base})</TableHead><TableHead>Source (UTC)</TableHead>
        {showGas && <TableHead>Quoter gas units</TableHead>}
      </TableRow></TableHeader>
      <TableBody>{[...data.quotes].sort((a, b) => Number(a.size) - Number(b.size)).map((level, i) =>
        <TableRow key={i} className="font-mono text-xs">
          <TableCell>{level.size}</TableCell><TableCell>{level.bid.price === null ? statusLabel[level.bid.status] : number(level.bid.price)}</TableCell>
          <TableCell>{level.ask.price === null ? statusLabel[level.ask.status] : number(level.ask.price)}</TableCell>
          <TableCell>{time(level.source_time_ms).slice(0, 19)}</TableCell>
          {showGas && <TableCell>{level.gasUnits ?? "Missing"}</TableCell>}
        </TableRow>)}</TableBody>
    </Table> : <p className="text-sm text-muted-foreground">No pool quotes.</p>}
    {data.failures.length > 0 && <details>
      <summary className="text-sm">Failed quote requests ({data.failures.length})</summary>
      <Table aria-label="Failed pool quotes">
        <TableHeader><TableRow><TableHead>Input token</TableHead><TableHead>Atomic input</TableHead><TableHead>Reason</TableHead><TableHead>Source (UTC)</TableHead></TableRow></TableHeader>
        <TableBody>{data.failures.map((failure, i) => <TableRow key={i} className="font-mono text-xs">
          <TableCell>{failure.tokenIn}</TableCell><TableCell>{failure.amountInAtomic}</TableCell>
          <TableCell>{failure.reason.replaceAll("_", " ")}</TableCell><TableCell>{time(failure.source_time_ms).slice(0, 19)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </details>}
  </>
}

export function OrderBook({ book, base }: { book: Book; base: string }) {
  const [group, setGroup] = useState("raw")
  const { bids, asks } = useMemo(() => groupBook(book, group === "raw" ? null : Number(group)), [book, group])
  const bidShare = (book.imbalance + 1) / 2
  const shownBids = bids.slice(0, 12)
  const shownAsks = asks.slice(0, 12)
  const max = Math.max(shownBids.at(-1)?.cumulative ?? 0, shownAsks.at(-1)?.cumulative ?? 0)
  function rows(levels: typeof bids, side: "bid" | "ask") {
    return levels.map(level => <TableRow key={level.price} className="font-mono text-xs"
      style={{ backgroundImage: `linear-gradient(to left, ${side === "bid" ? "color-mix(in srgb, var(--primary) 14%, transparent)" : "color-mix(in srgb, var(--destructive) 14%, transparent)"} ${level.cumulative / max * 100}%, transparent 0)` }}>
      <TableCell className={side === "bid" ? "text-positive" : "text-danger-text"}>{number(level.price)}</TableCell>
      <TableCell className="text-right">{number(level.size)}</TableCell><TableCell className="text-right">{number(level.cumulative)}</TableCell>
    </TableRow>)
  }
  return <div className="space-y-2">
    <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">Price grouping
      <select className={controlStyle} value={group} onChange={event => setGroup(event.target.value)}>
        <option value="raw">Raw levels</option>{["0.01", "0.1", "1", "10", "100"].map(step => <option key={step}>{step}</option>)}
      </select>
    </label>
    {!max ? <p className="text-sm text-muted-foreground">No book levels.</p> : <Table aria-label="Order book levels">
      <TableHeader><TableRow><TableHead>Price</TableHead><TableHead className="text-right">Size ({base})</TableHead><TableHead className="text-right">Total ({base})</TableHead></TableRow></TableHeader>
      <TableBody>
        {rows([...shownAsks].reverse(), "ask")}
        <TableRow className="bg-muted"><TableCell colSpan={3} className="text-center font-mono tabular-nums">Mid {number(book.mid)}</TableCell></TableRow>
        {rows(shownBids, "bid")}
      </TableBody>
    </Table>}
    <p className="flex justify-between text-xs text-muted-foreground"><span>Bid / ask size</span><span>{`${(bidShare * 100).toFixed(1)}% / ${((1 - bidShare) * 100).toFixed(1)}%`}</span></p>
    <div className="h-1 overflow-hidden rounded-full bg-destructive/60" aria-hidden>
      <div className="h-full bg-positive" style={{ width: `${bidShare * 100}%` }} />
    </div>
  </div>
}
