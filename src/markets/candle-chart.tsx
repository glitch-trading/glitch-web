import { lazy, Suspense, type ComponentProps } from "react"
import { Skeleton } from "@/components/ui/skeleton"

const CandleChart = lazy(() => import("@glitch/charting").then(module => ({ default: module.CandleChart })))

export function MarketCandleChart(props: ComponentProps<typeof CandleChart>) {
  return <Suspense fallback={<Skeleton className="h-[335px] w-full" aria-label="Loading candle chart" />}>
    <CandleChart {...props} />
  </Suspense>
}
