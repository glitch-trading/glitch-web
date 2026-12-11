import { marketPath, type Level, type Pair, type Quote, type VenueKind } from "./api.ts"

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

export const maxVenues = 12
const defaultVenues = 6

// The venues a market window shows: one from the path, or a list from `?venues=`, in catalog order.
// Unknown, repeated or too many venues are an error, never silently dropped.
export function venueSelection(pair: Pair, venue: string | undefined, param: string | null): string[] {
  const known = pair.venues.map(item => item.id)
  if (venue !== undefined) {
    if (!known.includes(venue)) throw new Error(`Unknown venue ${venue}. Available: ${known.join(", ")}.`)
    return [venue]
  }
  if (param === null) return known.slice(0, defaultVenues)
  const ids = param.split(",")
  const unknown = ids.filter(id => !known.includes(id))
  if (unknown.length) throw new Error(`Unknown venue ${unknown.join(", ")}. Available: ${known.join(", ")}.`)
  if (new Set(ids).size !== ids.length) throw new Error("Each venue can appear once in venues.")
  if (ids.length < 2 || ids.length > maxVenues) throw new Error(`Compare 2 to ${maxVenues} venues, or open one venue on its own.`)
  return known.filter(id => ids.includes(id))
}

export function selectionHref(pair: Pair, ids: string[]) {
  if (!ids.length) throw new Error("select at least one venue")
  return ids.length === 1 ? marketPath(pair.id, ids[0]) : `${marketPath(pair.id)}?venues=${ids.join(",")}`
}

export function venueColor(pair: Pair, id: string) {
  const index = pair.venues.findIndex(venue => venue.id === id)
  if (index < 0) throw new Error(`venue ${id} is not in ${pair.id}`)
  return colors[index % colors.length]
}
