import { lazy, Suspense, useState } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { getCatalog, marketEndpoint, readCandles } from "@/markets/api"
import { controlStyle, MarketNotice, MarketResult } from "@/markets/shared"
import { useMarket } from "@/markets/use-market"

const CandleChart = lazy(() => import("@glitch/charting").then(module => ({ default: module.CandleChart })))

export function BlockMarketChart() {
  const [selected, setSelected] = useState("")
  const catalog = useMarket("/api/markets", getCatalog, 15000)
  const feeds = catalog.data?.pairs.flatMap(pair => pair.venues.filter(venue => !venue.archives || venue.live).map(venue => ({
    path: `${marketEndpoint(pair.id, venue.id)}/candles?interval=1h`,
    label: `${pair.label} · ${venue.name}`,
  }))) ?? []
  const feed = feeds.find(({ path }) => path === selected)
  const candles = useMarket(feed?.path ?? null, readCandles, 15000)

  return <section aria-label="Market candles" className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
    {catalog.error ? <MarketNotice error={catalog.error} />
      : !catalog.data ? <Skeleton className="h-10 w-full" aria-label="Loading market feeds" />
      : !feeds.length ? <p className="text-sm text-muted-foreground">No market candle feeds are available.</p>
      : <label className="grid w-fit max-w-full gap-1 text-sm">
        Hourly market feed
        <select className={controlStyle} value={feed?.path ?? ""} onChange={event => setSelected(event.target.value)}>
          <option value="">Select a feed</option>
          {feeds.map(({ path, label }) => <option key={path} value={path}>{label}</option>)}
        </select>
      </label>}
    {feed && <MarketResult result={candles}>{data => data.length
      ? <Suspense fallback={<Skeleton className="h-[335px] w-full" aria-label="Loading candle chart" />}>
        <CandleChart key={feed.path} candles={data} interval="1h" averages={false} />
      </Suspense>
      : <p className="text-sm text-muted-foreground">No hourly candles for this feed.</p>}
    </MarketResult>}
  </section>
}
