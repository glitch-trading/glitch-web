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
const typeOrder = ["spot", "perpetual"]

// Spot and perpetual prices differ by funding and basis, so venues are only compared within one type.
export function marketTypes(pair: Pair): string[] {
  const types = [...new Set(pair.venues.map(venue => venue.instrument))]
  const rank = (type: string) => typeOrder.includes(type) ? typeOrder.indexOf(type) : typeOrder.length
  return types.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

export function typeLabel(type: string) {
  return type === "perpetual" ? "Perp" : type.charAt(0).toUpperCase() + type.slice(1)
}

export type Selection = { type: string; venues: string[] }

// The venues a market window shows: one from the path, or a type and a `venues` list, in catalog order.
// Unknown types, unknown or repeated venues, and venues of another type are errors, never dropped.
export function venueSelection(pair: Pair, venue: string | undefined, params: URLSearchParams): Selection {
  const types = marketTypes(pair)
  const type = params.get("type")
  if (type !== null && !types.includes(type)) throw new Error(`Unknown market type ${type}. Available: ${types.join(", ")}.`)
  if (venue !== undefined) {
    const found = pair.venues.find(item => item.id === venue)
    if (!found) throw new Error(`Unknown venue ${venue}. Available: ${pair.venues.map(item => item.id).join(", ")}.`)
    if (type !== null && type !== found.instrument) throw new Error(`${venue} is a ${found.instrument} venue, not ${type}.`)
    return { type: found.instrument, venues: [venue] }
  }
  const active = type ?? types[0]
  const known = pair.venues.filter(item => item.instrument === active).map(item => item.id)
  const param = params.get("venues")
  if (param === null) return { type: active, venues: known.slice(0, defaultVenues) }
  const ids = param.split(",")
  const unknown = ids.filter(id => !pair.venues.some(item => item.id === id))
  if (unknown.length) throw new Error(`Unknown venue ${unknown.join(", ")}. Available: ${known.join(", ")}.`)
  const other = ids.filter(id => !known.includes(id))
  if (other.length) throw new Error(`${other.join(", ")} ${other.length === 1 ? "is" : "are"} not ${active}. Compare ${active} venues with each other: ${known.join(", ")}.`)
  if (new Set(ids).size !== ids.length) throw new Error("Each venue can appear once in venues.")
  if (ids.length < 2 || ids.length > maxVenues) throw new Error(`Compare 2 to ${maxVenues} venues, or open one venue on its own.`)
  return { type: active, venues: known.filter(id => ids.includes(id)) }
}

export function selectionHref(pair: Pair, type: string, ids: string[]) {
  if (!ids.length) throw new Error("select at least one venue")
  const wrong = ids.filter(id => pair.venues.find(venue => venue.id === id)?.instrument !== type)
  if (wrong.length) throw new Error(`${wrong.join(", ")} not ${type}`)
  return ids.length === 1 ? marketPath(pair.id, ids[0]) : `${marketPath(pair.id)}?type=${type}&venues=${ids.join(",")}`
}

// Venues take their company colour, so Binance reads yellow on every chart. Values live in index.css.
const brands = ["binance", "bitget", "bybit", "coinbase", "hyperliquid", "kraken", "okx", "sushiswap", "uniswap"]
export function brandOf(id: string) {
  const brand = id.split("-")[0]
  return brands.includes(brand) ? brand : null
}

export function venueColor(pair: Pair, id: string) {
  const index = pair.venues.findIndex(venue => venue.id === id)
  if (index < 0) throw new Error(`venue ${id} is not in ${pair.id}`)
  const brand = brandOf(id)
  return brand ? `var(--venue-${brand})` : colors[index % colors.length]
}
