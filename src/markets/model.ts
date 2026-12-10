import type { Level, Quote, VenueKind } from "./api.ts"

const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 })
export const number = (value: number | null | undefined) => value == null ? "—" : decimal.format(value)
export const bps = (value: number | null | undefined) => value == null ? "—" : value.toFixed(2)
export const time = (value: number) => new Date(value).toISOString().replace("T", " ").slice(0, 19) + " UTC"
const chartColors = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5", "--muted-foreground"]
export const colors = [
  ...chartColors.map(color => `var(${color})`),
  ...chartColors.map(color => `color-mix(in srgb, var(${color}) 58%, white)`),
]

export const venueKinds: Record<VenueKind, string> = { clob: "Order book", amm: "AMM", pamm: "pAMM" }
export const statusLabel = { ok: "Available", stale: "Stale", missing: "Missing", not_supported: "Not supported", insufficient_depth: "Insufficient depth" }

function groupedLevels(levels: Level[], step: number | null, bid: boolean) {
  const bins = new Map<number, number>()
  for (const { price, size } of levels) {
    const ratio = step ? price / step : price
    const tick = Math.abs(ratio - Math.round(ratio)) <= Math.abs(ratio) * Number.EPSILON * 2 ? Math.round(ratio) : ratio
    const grouped = step ? Number(((bid ? Math.floor(tick) : Math.ceil(tick)) * step).toPrecision(15)) : price
    bins.set(grouped, (bins.get(grouped) ?? 0) + size)
  }
  let cumulative = 0
  return [...bins].sort(([a], [b]) => bid ? b - a : a - b).map(([price, size]) => {
    cumulative += size
    return { price, size, cumulative }
  })
}

export function groupBook(book: { bids: Level[]; asks: Level[] }, step: number | null) {
  return { bids: groupedLevels(book.bids, step, true), asks: groupedLevels(book.asks, step, false) }
}

export function latestQuote(quotes: Quote[]) {
  return quotes.reduce<Quote | undefined>((latest, item) =>
    !latest || item.sample_time_ms >= latest.sample_time_ms ? item : latest, undefined)
}
