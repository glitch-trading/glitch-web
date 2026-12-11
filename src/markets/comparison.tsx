import { useMemo } from "react"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { marketPath, type Pair, type Quotes } from "./api"
import { LinePlot, type PlotLine } from "@glitch/charting"
import { bps, colors, latestQuote, number, statusLabel, time } from "./model"
import { MarketLink } from "./shared"

export function QuoteChart({ pair, data, visible, stale, navigate }: {
  pair: Pair; data: Quotes; visible: string[]; stale: boolean; navigate: (href: string) => void
}) {
  const lines = useMemo(() => stale ? [] : data.venues.flatMap<PlotLine>(series => {
    if (!visible.includes(series.venue)) return []
    const color = colors[pair.venues.findIndex(item => item.id === series.venue) % colors.length] ?? colors[0]
    const samples = [...series.samples].sort((a, b) => a.sample_time_ms - b.sample_time_ms)
    return (["bid", "ask"] as const).map(side => ({
      key: `${series.venue}-${side}`, color, dashed: side === "bid",
      points: samples.map(sample => sample[side].price === null ? null : [sample.sample_time_ms, sample[side].price]),
    }))
  }), [pair, data, visible, stale])
  const ranked = visible.map(id => {
    const series = data.venues.find(item => item.venue === id)
    const quote = latestQuote(series?.samples.filter(sample => !data.captured || sample.source_time_ms != null) ?? [])
    const entry = stale || data.reference.status !== "ok" ? undefined : data.ranking.find(item => item.venue === id)
    return { id, series, quote, entry }
  }).sort((a, b) => (a.entry?.spread_bps ?? Infinity) - (b.entry?.spread_bps ?? Infinity))
  const tightest = ranked.filter(row => row.entry).length > 1 ? ranked[0]?.entry?.spread_bps : undefined
  return <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(360px,2fr)]">
    <div className="min-w-0 space-y-2">
      {data.captured && <p className="text-xs text-muted-foreground">Window ending at the newest captured block. Ranking requires fresh quotes from that block.</p>}
      <LinePlot label={`Bid and ask quotes in ${pair.quote}`} lines={lines}
        xLabel={value => time(value).slice(11, 16)} yLabel={value => new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(value)} />
      <p className="text-xs text-muted-foreground">UTC · Price ({pair.quote}) · solid ask · dashed bid</p>
    </div>
    <Table aria-label="Ranked venue quotes">
      <TableHeader><TableRow><TableHead>Venue</TableHead><TableHead className="text-right">Spread</TableHead>
        <TableHead className="text-right">Bid</TableHead><TableHead className="text-right">Ask</TableHead></TableRow></TableHeader>
      <TableBody>{ranked.map(({ id, series, quote, entry }) => {
        const index = pair.venues.findIndex(venue => venue.id === id)
        const source = entry?.source_time_ms ?? quote?.source_time_ms
        const bidStatus = statusLabel[quote?.bid.status ?? "missing"]
        const askStatus = statusLabel[quote?.ask.status ?? "missing"]
        const captureStatus = data.captured ? series?.status ?? data.reference.status : null
        const freshness = stale || captureStatus === "stale" ? "Stale"
          : bidStatus === askStatus ? bidStatus : `Bid ${bidStatus} · ask ${askStatus}`
        return <TableRow key={id}>
          <TableCell>
            <div className="flex items-center gap-1">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} aria-hidden />
              <MarketLink href={marketPath(pair.id, id)} navigate={navigate} variant="link" className="h-auto p-0 text-xs">{pair.venues[index].name}</MarketLink>
              {entry && entry.spread_bps === tightest && <Badge variant="secondary">Tightest</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">{freshness}{source != null && ` · ${time(source)}`}</p>
            {series && <p className="text-xs text-muted-foreground">{series.fee_label}</p>}
          </TableCell>
          {[entry?.spread_bps, entry?.bid_bps, entry?.ask_bps].map((value, i) =>
            <TableCell key={i} className="text-right font-mono text-xs">{bps(value)}</TableCell>)}
        </TableRow>
      })}</TableBody>
      <caption className="caption-bottom pt-2 text-left text-xs text-muted-foreground">Spread, bid and ask in bps · reference {number(data.reference.price)} {pair.quote} · {data.reference.venue} · {time(data.reference.source_time_ms)} · {statusLabel[data.reference.status]}</caption>
    </Table>
  </div>
}
