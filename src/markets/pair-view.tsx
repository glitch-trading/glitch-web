import { lazy, Suspense, useState, type ReactNode } from "react"
import { LinePlot, type PlotLine } from "@glitch/charting"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  marketEndpoint, readBook, readCandles, readDepth, readLadder, readQuotes, readTrades,
  type Interval, type Pair, type Venue,
} from "./api"
import { QuoteChart } from "./comparison"
import { DepthChart } from "./depth"
import { number, statusLabel, time, venueColor, type Selection } from "./model"
import { Pane } from "./panes"
import { availablePanes, PaneSlot, type PaneKey, type usePaneLayout } from "./panes-state"
import { controlStyle, MarketNotice, MarketResult } from "./shared"
import { VenueDot } from "./toolbar"
import { useMarket, useMarkets } from "./use-market"
import { OrderBook, PoolLadder, VenueStats } from "./venue"

const CandleChart = lazy(() => import("@glitch/charting").then(module => ({ default: module.CandleChart })))
const intervals: Interval[] = ["5m", "15m", "1h", "4h"]

// One market, one venue or several of one type: every panel takes the same selection.
export function PairView({ pair, selection, assumption, navigate, layout }: {
  pair: Pair; selection: Selection; assumption: string | null; navigate: (href: string) => void
  layout: ReturnType<typeof usePaneLayout>
}) {
  const venues = pair.venues.filter(venue => selection.venues.includes(venue.id))
  const single = venues.length === 1 ? venues[0] : undefined
  const close = (key: PaneKey) => () => layout.setClosed([...layout.closed, key])
  const shown = availablePanes(venues.length === 1).filter(key => !layout.closed.includes(key))
  if (!shown.length) return <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">All panels are closed. Reopen them from Panels.</p>
  const panes: Record<PaneKey, ReactNode> = {
    stats: single && <Pane title={`${single.name} stats`} wide onClose={close("stats")}><VenueStats pair={pair} venue={single} /></Pane>,
    price: <PricePanel close={close("price")} pair={pair} venues={venues} />,
    books: <BooksPanel close={close("books")} pair={pair} venues={venues} />,
    quotes: <QuotesPanel close={close("quotes")} pair={pair} venues={venues} assumption={assumption} navigate={navigate} />,
    depth: <Pane title="Bid / ask depth" onClose={close("depth")}><DepthPanel pair={pair} venues={venues} /></Pane>,
    trades: <TradesPanel close={close("trades")} pair={pair} venues={venues} />,
  }
  // Panels keep their DOM position and move with CSS `order`, so charts are not remounted by a drag.
  return <div className="flex min-w-0 flex-wrap items-start gap-4">
    {shown.map(key => <PaneSlot.Provider key={key} value={{ key, order: layout.order.indexOf(key), drop: from => layout.move(from, key) }}>
      {panes[key]}
    </PaneSlot.Provider>)}
  </div>
}

function PricePanel({ close, pair, venues }: { close: () => void; pair: Pair; venues: Venue[] }) {
  const [interval, setIntervalValue] = useState<Interval>("5m")
  const [averages, setAverages] = useState(false)
  const single = venues.length === 1 ? venues[0] : undefined
  const paths = venues.map(venue => `${marketEndpoint(pair.id, venue.id)}/candles?interval=${interval}`)
  const results = useMarkets(paths, readCandles, 15000)
  const lines = venues.flatMap<PlotLine>((venue, i) => {
    const response = results[paths[i]]?.data
    if (!response?.data?.length || response.status === "stale") return []
    return [{ key: venue.id, color: venueColor(pair, venue.id), points: response.data.map(candle => [candle.open_time_ms, candle.close]) }]
  })
  const loading = venues.some((_, i) => !results[paths[i]])
  return <Pane onClose={close} title={single ? `${pair.label} candles` : `${pair.label} close by venue`} actions={<div className="flex flex-wrap gap-1">
    {intervals.map(value => <Button key={value} size="sm" variant={interval === value ? "secondary" : "ghost"}
      aria-pressed={interval === value} onClick={() => setIntervalValue(value)}>{value}</Button>)}
    {single && <Button size="sm" variant={averages ? "secondary" : "outline"} aria-pressed={averages} onClick={() => setAverages(!averages)}>SMA</Button>}
  </div>}>
    {single && <MarketResult result={results[paths[0]] ?? { data: null, error: null }}>{data => data.length
      ? <Suspense fallback={<Skeleton className="h-[335px] w-full" />}><CandleChart key={interval} candles={data} interval={interval} averages={averages} /></Suspense>
      : <p className="text-sm text-muted-foreground">No candles for this interval.</p>}</MarketResult>}
    {single && single.kind !== "clob" && !results[paths[0]]?.data?.data?.length && <p className="text-sm text-muted-foreground">This pool has no swap candles for this interval: see the quotes and depth below.</p>}
    {!single && (loading ? <Skeleton className="h-72 w-full" aria-label="Loading candles" /> : <>
        {lines.length ? <LinePlot label={`Close price in ${pair.quote} by venue`} lines={lines}
          xLabel={value => time(value).slice(11, 16)} yLabel={value => number(Number(value.toPrecision(8)))} />
          : <p className="text-sm text-muted-foreground">None of these venues has candles for this interval. Pools report quotes, not candles: see the quotes and depth below.</p>}
        <VenueStatusList pair={pair} venues={venues} status={venue => {
          const result = results[paths[venues.indexOf(venue)]]
          return result?.error ?? (result?.data ? candleStatus(result.data) : "Loading")
        }} />
        <p className="text-xs text-muted-foreground">UTC · close price ({pair.quote}) per {interval} candle</p>
      </>)}
  </Pane>
}

function candleStatus(response: { status: keyof typeof statusLabel; data: unknown[] | null }) {
  if (response.status !== "ok") return statusLabel[response.status]
  return response.data?.length ? `${response.data.length} candles` : "No candles"
}

function VenueStatusList({ pair, venues, status }: { pair: Pair; venues: Venue[]; status: (venue: Venue) => string }) {
  return <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {venues.map(venue => <li key={venue.id} className="flex items-center gap-1"><VenueDot pair={pair} id={venue.id} />{venue.name} · {status(venue)}</li>)}
  </ul>
}

function QuotesPanel({ close, pair, venues, assumption, navigate }: {
  close: () => void; pair: Pair; venues: Venue[]; assumption: string | null; navigate: (href: string) => void
}) {
  const [size, setSize] = useState("0.1")
  const [window, setWindow] = useState("15m")
  const quotes = useMarket(`${marketEndpoint(pair.id)}/quotes?size=${size}&window=${window}`, readQuotes)
  return <Pane onClose={close} title="Bid / ask quotes" actions={<div className="flex flex-wrap gap-2">
    <select aria-label="Quote size" className={controlStyle} value={size} onChange={event => setSize(event.target.value)}>
      {[0.01, 0.1, 1, 10, 100].map(value => <option key={value} value={value}>{number(value)} {pair.base}</option>)}
    </select>
    <select aria-label="Quote window" className={controlStyle} value={window} onChange={event => setWindow(event.target.value)}>
      {["5m", "15m", "1h", "4h", "24h"].map(window => <option key={window} value={window}>Last {window}</option>)}
    </select>
  </div>}>
    {assumption && <p className="text-xs text-muted-foreground">{assumption}</p>}
    <MarketResult result={quotes}>{(data, stale) =>
      <QuoteChart pair={pair} data={data} visible={venues.map(venue => venue.id)} stale={stale} navigate={navigate} />}</MarketResult>
  </Pane>
}

function DepthPanel({ pair, venues }: { pair: Pair; venues: Venue[] }) {
  const depth = useMarket(`${marketEndpoint(pair.id)}/depth`, readDepth)
  return <MarketResult result={depth}>{(data, stale) =>
    <DepthChart data={data} pair={pair} visible={venues.map(venue => venue.id)} stale={stale} />}</MarketResult>
}

function BooksPanel({ close, pair, venues }: { close: () => void; pair: Pair; venues: Venue[] }) {
  const title = venues.every(venue => venue.kind === "clob") ? venues.length > 1 ? "Order books" : "Order book"
    : venues.some(venue => venue.kind === "clob") ? "Order books and quote ladders" : venues.length > 1 ? "Quote ladders" : "Quote ladder"
  return <Pane onClose={close} title={title}>
    <div className={venues.length > 1 ? "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]" : ""}>
      {venues.map(venue => <section key={venue.id} className="min-w-0 space-y-2" aria-label={`${venue.name} book`}>
        {venues.length > 1 && <h3 className="flex items-center gap-1.5 text-sm font-medium"><VenueDot pair={pair} id={venue.id} />{venue.name}</h3>}
        <VenueBook pair={pair} venue={venue} />
      </section>)}
    </div>
  </Pane>
}

// Order-book venues return levels; pools return executable quotes at fixed sizes from the same endpoint.
function VenueBook({ pair, venue }: { pair: Pair; venue: Venue }) {
  const path = `${marketEndpoint(pair.id, venue.id)}/book`
  const book = useMarket(venue.kind === "clob" ? path : null, readBook)
  const ladder = useMarket(venue.kind === "clob" ? null : path, readLadder)
  return venue.kind === "clob"
    ? <MarketResult result={book}>{data => <OrderBook book={data} base={pair.base} />}</MarketResult>
    : <MarketResult result={ladder}>{data => <PoolLadder data={data} pair={pair} />}</MarketResult>
}

function TradesPanel({ close, pair, venues }: { close: () => void; pair: Pair; venues: Venue[] }) {
  const paths = venues.map(venue => `${marketEndpoint(pair.id, venue.id)}/trades`)
  const results = useMarkets(paths, readTrades)
  const rows = venues.flatMap((venue, i) => (results[paths[i]]?.data?.data ?? []).map(trade => ({ ...trade, venue })))
    .sort((a, b) => b.source_time_ms - a.source_time_ms).slice(0, 60)
  const many = venues.length > 1
  const failed = venues.flatMap((venue, i) => results[paths[i]]?.error ? [`${venue.name}: ${results[paths[i]].error}`] : [])
  return <Pane onClose={close} title="Trades">
    <p className="text-xs text-muted-foreground">Executed orders reported by {many ? "each venue, newest first" : "the venue"}.
      {venues.some(venue => venue.kind === "pamm") && " pAMM swaps come from one observed block."}
      {venues.some(venue => venue.kind === "amm") && " AMM swaps come from sampled blocks and can have gaps."}</p>
    {failed.length > 0 && <MarketNotice error={failed.join(" · ")} />}
    {many && <VenueStatusList pair={pair} venues={venues} status={venue => {
      const result = results[paths[venues.indexOf(venue)]]
      if (!result) return "Loading"
      if (result.error) return "Failed"
      const response = result.data
      return response && response.status !== "ok" ? statusLabel[response.status] : `${response?.data?.length ?? 0} trades`
    }} />}
    {venues.some((_, i) => !results[paths[i]]) ? <Skeleton className="h-24 w-full" aria-label="Loading trades" />
      : rows.length ? <Table aria-label="Recent trades">
        <TableHeader><TableRow>
          <TableHead>Source (UTC)</TableHead>{many && <TableHead>Venue</TableHead>}<TableHead>Side</TableHead>
          <TableHead className="text-right">Price ({pair.quote})</TableHead><TableHead className="text-right">Size ({pair.base})</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rows.map(trade => <TableRow key={`${trade.venue.id}-${trade.id}`} className="font-mono text-xs">
          <TableCell>{time(trade.source_time_ms).slice(0, 19)}</TableCell>
          {many && <TableCell><span className="flex items-center gap-1.5 font-sans"><VenueDot pair={pair} id={trade.venue.id} />{trade.venue.name}</span></TableCell>}
          <TableCell className={trade.side === "buy" ? "text-positive" : "text-danger-text"}>{trade.side}</TableCell>
          <TableCell className="text-right">{number(trade.price)}</TableCell><TableCell className="text-right">{number(trade.size)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <p className="text-sm text-muted-foreground">No recent trades.</p>}
  </Pane>
}
