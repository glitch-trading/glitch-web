import { lazy, Suspense, useState } from "react"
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
import { maxVenues, number, selectionHref, statusLabel, time, venueColor } from "./model"
import { controlStyle, MarketNotice, MarketPanel, MarketResult } from "./shared"
import { useMarket, useMarkets } from "./use-market"
import { OrderBook, PoolLadder, VenueStats } from "./venue"

const CandleChart = lazy(() => import("@glitch/charting").then(module => ({ default: module.CandleChart })))
const intervals: Interval[] = ["5m", "15m", "1h", "4h"]

// One market, one venue or several: every panel takes the same selection.
export function PairView({ pair, selected, assumption, navigate }: {
  pair: Pair; selected: string[]; assumption: string | null; navigate: (href: string) => void
}) {
  const venues = pair.venues.filter(venue => selected.includes(venue.id))
  const single = venues.length === 1 ? venues[0] : undefined
  return <>
    <VenuePicker pair={pair} selected={selected} navigate={navigate} />
    {single && <VenueStats pair={pair} venue={single} />}
    <div className={`grid min-w-0 items-start gap-4 ${single ? "xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]" : ""}`}>
      <PricePanel pair={pair} venues={venues} />
      <BooksPanel pair={pair} venues={venues} />
    </div>
    <QuotesPanel pair={pair} venues={venues} assumption={assumption} navigate={navigate} />
    <MarketPanel title="Bid / ask depth">
      <DepthPanel pair={pair} venues={venues} />
    </MarketPanel>
    <TradesPanel pair={pair} venues={venues} />
  </>
}

function Dot({ pair, id }: { pair: Pair; id: string }) {
  return <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: venueColor(pair, id) }} aria-hidden />
}

function VenuePicker({ pair, selected, navigate }: { pair: Pair; selected: string[]; navigate: (href: string) => void }) {
  function toggle(id: string) {
    const next = selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id]
    if (next.length) navigate(selectionHref(pair, pair.venues.map(venue => venue.id).filter(item => next.includes(item))))
  }
  return <fieldset className="min-w-0 rounded-lg border px-3 pb-3">
    <legend className="px-1 text-sm font-medium">Venues</legend>
    <div className="flex max-h-36 flex-wrap items-center gap-2 overflow-y-auto pt-1">
      {pair.venues.map(venue => {
        const on = selected.includes(venue.id)
        return <Button key={venue.id} size="sm" variant={on ? "secondary" : "outline"} aria-pressed={on}
          disabled={(on && selected.length === 1) || (!on && selected.length >= maxVenues)} onClick={() => toggle(venue.id)}>
          <Dot pair={pair} id={venue.id} />{venue.name}
        </Button>
      })}
      {selected.length > 1 && <span className="text-xs text-muted-foreground">Comparing {selected.length} venues.</span>}
      {selected.length < pair.venues.length && pair.venues.length > 1 && <Button size="sm" variant="ghost"
        onClick={() => navigate(selectionHref(pair, pair.venues.slice(0, maxVenues).map(venue => venue.id)))}>Compare all</Button>}
    </div>
    <p className="mt-2 text-xs text-muted-foreground">Select one venue for its stats, or up to {maxVenues} to compare them.</p>
  </fieldset>
}

function PricePanel({ pair, venues }: { pair: Pair; venues: Venue[] }) {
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
  return <MarketPanel title={single ? `${pair.label} candles` : `${pair.label} close by venue`} actions={<div className="flex flex-wrap gap-1">
    {intervals.map(value => <Button key={value} size="sm" variant={interval === value ? "secondary" : "ghost"}
      aria-pressed={interval === value} onClick={() => setIntervalValue(value)}>{value}</Button>)}
    {single && <Button size="sm" variant={averages ? "secondary" : "outline"} aria-pressed={averages} onClick={() => setAverages(!averages)}>SMA</Button>}
  </div>}>
    {single && <MarketResult result={results[paths[0]] ?? { data: null, error: null }}>{data => data.length
      ? <Suspense fallback={<Skeleton className="h-[335px] w-full" />}><CandleChart key={interval} candles={data} interval={interval} averages={averages} /></Suspense>
      : <p className="text-sm text-muted-foreground">No candles for this interval.</p>}</MarketResult>}
    {single && single.kind !== "clob" && <p className="text-sm text-muted-foreground">Pools report quotes, not candles: see the quotes and depth below.</p>}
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
  </MarketPanel>
}

function candleStatus(response: { status: keyof typeof statusLabel; data: unknown[] | null }) {
  if (response.status !== "ok") return statusLabel[response.status]
  return response.data?.length ? `${response.data.length} candles` : "No candles"
}

function VenueStatusList({ pair, venues, status }: { pair: Pair; venues: Venue[]; status: (venue: Venue) => string }) {
  return <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {venues.map(venue => <li key={venue.id} className="flex items-center gap-1"><Dot pair={pair} id={venue.id} />{venue.name} · {status(venue)}</li>)}
  </ul>
}

function QuotesPanel({ pair, venues, assumption, navigate }: {
  pair: Pair; venues: Venue[]; assumption: string | null; navigate: (href: string) => void
}) {
  const [size, setSize] = useState("0.1")
  const [window, setWindow] = useState("15m")
  const quotes = useMarket(`${marketEndpoint(pair.id)}/quotes?size=${size}&window=${window}`, readQuotes)
  return <MarketPanel title="Bid / ask quotes" actions={<div className="flex flex-wrap gap-2">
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
  </MarketPanel>
}

function DepthPanel({ pair, venues }: { pair: Pair; venues: Venue[] }) {
  const depth = useMarket(`${marketEndpoint(pair.id)}/depth`, readDepth)
  return <MarketResult result={depth}>{(data, stale) =>
    <DepthChart data={data} pair={pair} visible={venues.map(venue => venue.id)} stale={stale} />}</MarketResult>
}

function BooksPanel({ pair, venues }: { pair: Pair; venues: Venue[] }) {
  const title = venues.every(venue => venue.kind === "clob") ? venues.length > 1 ? "Order books" : "Order book"
    : venues.some(venue => venue.kind === "clob") ? "Order books and quote ladders" : venues.length > 1 ? "Quote ladders" : "Quote ladder"
  return <MarketPanel title={title}>
    <div className={venues.length > 1 ? "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]" : ""}>
      {venues.map(venue => <section key={venue.id} className="min-w-0 space-y-2" aria-label={`${venue.name} book`}>
        {venues.length > 1 && <h3 className="flex items-center gap-1.5 text-sm font-medium"><Dot pair={pair} id={venue.id} />{venue.name}</h3>}
        <VenueBook pair={pair} venue={venue} />
      </section>)}
    </div>
  </MarketPanel>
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

function TradesPanel({ pair, venues }: { pair: Pair; venues: Venue[] }) {
  const paths = venues.map(venue => `${marketEndpoint(pair.id, venue.id)}/trades`)
  const results = useMarkets(paths, readTrades)
  const rows = venues.flatMap((venue, i) => (results[paths[i]]?.data?.data ?? []).map(trade => ({ ...trade, venue })))
    .sort((a, b) => b.source_time_ms - a.source_time_ms).slice(0, 60)
  const many = venues.length > 1
  const failed = venues.flatMap((venue, i) => results[paths[i]]?.error ? [`${venue.name}: ${results[paths[i]].error}`] : [])
  return <MarketPanel title="Trades">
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
          {many && <TableCell><span className="flex items-center gap-1.5 font-sans"><Dot pair={pair} id={trade.venue.id} />{trade.venue.name}</span></TableCell>}
          <TableCell className={trade.side === "buy" ? "text-positive" : "text-danger-text"}>{trade.side}</TableCell>
          <TableCell className="text-right">{number(trade.price)}</TableCell><TableCell className="text-right">{number(trade.size)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <p className="text-sm text-muted-foreground">No recent trades.</p>}
  </MarketPanel>
}
