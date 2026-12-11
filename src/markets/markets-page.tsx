import { useState } from "react"
import { AssetClassFilter } from "@/asset-class-filter"
import { matchesAssetClass, type AssetClassSelection } from "@/lib/asset-class"
import { ArrowUpRight, GitCompareArrows, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { getCatalog, marketPath, type Pair, type Venue } from "./api"
import { PairView } from "./pair-view"
import { availablePanes, usePaneLayout } from "./panes-state"
import { controlStyle, MarketLink, MarketNotice, MarketPanel } from "./shared"
import { brandOf, marketTypes, typeLabel, venueKinds, venueSelection, type Selection } from "./model"
import { AssetHeadlines } from "./news-page"
import { PairPicker, PanesMenu, TypePicker, VenueDot, VenuePicker } from "./toolbar"
import { useMarket } from "./use-market"

const archived = (venue: Venue) => Boolean(venue.archives) && !venue.live
// The venue filter groups a company's listings: Binance spot and Binance perpetual are both "Binance".
const venueGroup = (venue: Venue) => brandOf(venue.id) ?? venue.id
const groupName = (venue: Venue) => {
  const brand = brandOf(venue.id)
  return brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : venue.name
}

export function MarketsPage({ route, params, navigate }: {
  route: { pair?: string; venue?: string }; params: URLSearchParams; navigate: (href: string) => void
}) {
  const { data, error } = useMarket("/api/markets", getCatalog, 15000)
  const pair = data?.pairs.find(pair => pair.id === route.pair)
  const venue = pair?.venues.find(venue => venue.id === route.venue)
  // Panels size against the window, not the screen: a market window can be narrow on a wide display.
  return <div className="@container grid min-w-0 gap-4">
    {error ? <MarketNotice error={error} /> : !data ? <Skeleton className="h-48 w-full" aria-label="Loading markets" />
      : !route.pair ? <MarketIndex pairs={data.pairs} mock={data.mock} disabled={data.disabled} navigate={navigate} />
      : !pair || (route.venue && !venue) ? <MarketNotice error="This market or venue is absent from the catalog." />
      : <PairPage pair={pair} venue={venue} pairs={data.pairs} params={params} mock={data.mock} assumption={data.comparison} navigate={navigate} />}
  </div>
}

function MarketIndex({ pairs, mock, disabled, navigate }: { pairs: Pair[]; mock: boolean; disabled: boolean; navigate: (href: string) => void }) {
  const [assetClass, setAssetClass] = useState<AssetClassSelection>("all")
  const [query, setQuery] = useState("")
  const [asset, setAsset] = useState("")
  const [group, setGroup] = useState("")
  const assets = [...new Set(pairs.map(pair => pair.base))].sort()
  const groups = [...new Map(pairs.flatMap(pair => pair.venues).map(venue => [venueGroup(venue), groupName(venue)]))].sort((a, b) => a[1].localeCompare(b[1]))
  const search = query.trim().toLowerCase()
  const shown = pairs.filter(pair => matchesAssetClass(pair.class, assetClass)
    && (!asset || pair.base === asset)
    && (!group || pair.venues.some(venue => venueGroup(venue) === group))
    && (!search || [pair.label, pair.id, ...pair.venues.flatMap(venue => [venue.name, venue.symbol])].some(text => text.toLowerCase().includes(search))))
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto text-2xl font-semibold tracking-tight">Markets</h2>
      {mock && <Badge variant="outline">MOCK DATA</Badge>}
      <label className="relative">
        <span className="sr-only">Search markets</span>
        <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search markets…" className="h-8 w-56 pl-8" />
      </label>
      <select aria-label="Asset" className={controlStyle} value={asset} onChange={event => setAsset(event.target.value)}>
        <option value="">All assets</option>{assets.map(base => <option key={base} value={base}>{base}</option>)}
      </select>
      <select aria-label="Venue" className={controlStyle} value={group} onChange={event => setGroup(event.target.value)}>
        <option value="">All venues</option>{groups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <AssetClassFilter value={assetClass} onChange={setAssetClass} />
    </div>
    <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
      {!shown.length && <p className="text-sm text-muted-foreground">{disabled ? "Market data sources are not enabled."
        : pairs.length ? "No market matches these filters." : "No markets available."}</p>}
      {shown.map(pair => <MarketPanel key={pair.id} title={pair.label}
        actions={<MarketLink href={marketPath(pair.id)} navigate={navigate} size="sm">
          {pair.venues.every(archived) ? "View market" : <><GitCompareArrows />Compare</>}<ArrowUpRight />
        </MarketLink>}>
        {pair.class === "rwa" && <Badge variant="outline">RWA</Badge>}
        {marketTypes(pair).map(type => <div key={type} className="flex flex-wrap items-center gap-2">
          <span className="w-10 text-xs text-muted-foreground">{typeLabel(type)}</span>
          {pair.venues.filter(venue => venue.instrument === type).map(venue =>
            <MarketLink key={venue.id} href={marketPath(pair.id, venue.id)} navigate={navigate} variant="secondary" size="sm">
              <VenueDot pair={pair} id={venue.id} />{venue.name}<span className="text-xs text-muted-foreground">{venueKinds[venue.kind]}</span>
            </MarketLink>)}
        </div>)}
      </MarketPanel>)}
    </div>
  </>
}

function PairPage({ pair, venue, pairs, params, mock, assumption, navigate }: {
  pair: Pair; venue: Venue | undefined; pairs: Pair[]; params: URLSearchParams; mock: boolean; assumption: string | null; navigate: (href: string) => void
}) {
  const layout = usePaneLayout()
  // Live venues get the market panels; archive-only venues link to their datasets.
  const livePair = { ...pair, venues: pair.venues.filter(item => !archived(item)) }
  const live = livePair.venues.length > 0 && !(venue && archived(venue))
  let selection: Selection | null = null
  let selectionError: string | null = null
  if (live) {
    try { selection = venueSelection(livePair, venue?.id, params) }
    catch (error) { selectionError = error instanceof Error ? error.message : String(error) }
  }
  const archives = venue ? venue.archives : pair.venues.flatMap(item => item.archives ?? [])
  return <>
    <nav aria-label="Market views" className="flex flex-wrap items-center gap-2 border-b pb-3">
      <MarketLink href={marketPath()} navigate={navigate} size="sm" variant="ghost">Markets</MarketLink>
      <span className="text-muted-foreground" aria-hidden>/</span>
      <PairPicker pair={pair} pairs={pairs} navigate={navigate} />
      {selection && <>
        <TypePicker pair={livePair} selection={selection} navigate={navigate} />
        <VenuePicker pair={livePair} selection={selection} navigate={navigate} />
      </>}
      {pair.class === "rwa" && <Badge variant="outline">RWA</Badge>}
      {mock && <Badge variant="outline">MOCK DATA</Badge>}
      {selection && <div className="ml-auto"><PanesMenu available={availablePanes(selection.venues.length === 1)} closed={layout.closed} setClosed={layout.setClosed} /></div>}
    </nav>
    {venue && <p className="text-sm text-muted-foreground">{venue.name} · {venue.instrument} · {venue.symbol} · {venue.nativeQuote} · {venueKinds[venue.kind]}</p>}
    {selectionError ? <MarketNotice error={selectionError} />
      : selection && <PairView key={pair.id} pair={livePair} selection={selection} assumption={assumption} navigate={navigate} layout={layout} />}
    {archives && archives.length > 0 && <MarketPanel title="Archive datasets">
      <div className="flex flex-wrap gap-2">{archives.map(id =>
        <MarketLink key={id} href={`/data/archive/${id}`} navigate={navigate} size="sm">{id}</MarketLink>)}</div>
    </MarketPanel>}
    <AssetHeadlines asset={pair.base} assetClass={pair.class} />
  </>
}
