import { useCallback, useEffect, useState } from "react"
import { ArrowUpRight, Minus, Plus, X } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatAge, formatUtc, statusLabel } from "@/lib/feed-format"
import { useMarket } from "./use-market"

interface Article {
  title: string
  link: string
  source: string
  published: number
  author: string
  excerpt: string
  assets: string[]
  companies: string[]
}

interface Source {
  id: string
  name: string
  status: string
  last_fetch: number | null
  error: string | null
  custom: boolean
}

interface News {
  items: Article[]
  sources: Source[]
  mock: boolean
  assets: string[]
  companies: string[]
  next_before: string | null
  as_of: number
}

async function getNews(path: string, signal: AbortSignal): Promise<News> {
  const response = await fetch(path, { signal })
  if (!response.ok) throw new Error(`News request failed (${response.status}).`)
  return response.json()
}

function articleUrl(link: string) {
  try {
    const url = new URL(link)
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

function Headlines({ items, sources, now }: { items: Article[]; sources: Source[]; now: number }) {
  return <ul className="divide-y">
    {items.map(item => {
      const href = articleUrl(item.link)
      return <li key={item.link} className="space-y-2 py-4 first:pt-0 last:pb-0">
        <p className="text-xs text-muted-foreground">
          {sources.find(source => source.id === item.source)?.name ?? item.source}
          {" · "}<time dateTime={new Date(item.published).toISOString()} title={formatUtc(item.published)}>
            {formatAge(Math.max(0, now - item.published) / 1000)}
          </time>
          {item.author && ` · ${item.author}`}
        </p>
        <h3 className="font-medium">
          {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="break-words hover:underline">
            {item.title} <ArrowUpRight className="inline size-3" aria-hidden="true" />
          </a> : item.title}
        </h3>
        {item.excerpt && <p className="break-words text-sm text-muted-foreground">{item.excerpt}</p>}
        <div className="flex flex-wrap gap-1">
          {[...item.assets, ...item.companies].map(tag => <Badge key={tag} variant="secondary">{tag}</Badge>)}
        </div>
      </li>
    })}
  </ul>
}

function Filter({ label, value, options, change }: {
  label: string
  value: string
  options: [string, string][]
  change: (value: string) => void
}) {
  return <Select value={value || "all"} onValueChange={value => change(value === "all" ? "" : value)}>
    <SelectTrigger aria-label={label} className="w-full"><SelectValue placeholder={label} /></SelectTrigger>
    <SelectContent>
      <SelectItem value="all">{`All ${label === "Company" ? "companies" : label.toLowerCase() + "s"}`}</SelectItem>
      {options.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
    </SelectContent>
  </Select>
}

export function NewsPage({ params, navigate }: { params: URLSearchParams; navigate: (href: string) => void }) {
  const { data, error, reload } = useMarket(`/api/news?${params}`, getNews, 60_000)
  const { data: filterData, reload: reloadSources } = useMarket("/api/news", getNews, 60_000)
  const refresh = useCallback(() => { reloadSources(); reload() }, [reloadSources, reload])
  const filtered = ["asset", "company", "source"].filter(key => params.has(key)).length
  // Open when a link arrives with filters set, so an active filter is never hidden.
  const [advanced, setAdvanced] = useState(filtered > 0)
  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (key !== "before") next.delete("before")
    if (value) next.set(key, value)
    else next.delete(key)
    navigate(next.size ? `/markets/news?${next}` : "/markets/news")
  }
  // Sized against the window, not the screen; when narrow, search sits above the headlines.
  return <div className="@container"><div className="grid gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">Headlines {data?.mock && <Badge variant="outline">MOCK</Badge>}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
          : !data ? <Skeleton className="h-48 w-full" aria-label="Loading news" />
          : data.items.length ? <Headlines items={data.items} sources={data.sources} now={data.as_of} />
          : <p className="text-sm text-muted-foreground">{data.sources.length ? "No matching headlines." : "No news sources configured."}</p>}
        {(data?.next_before || params.has("before")) && <div className="flex gap-2">
          {params.has("before") && <Button variant="outline" onClick={() => change("before", "")}>Newest headlines</Button>}
          {data?.next_before && <Button variant="outline" onClick={() => change("before", data.next_before ?? "")}>Older headlines</Button>}
        </div>}
      </CardContent>
    </Card>
    <div className="order-first grid content-start gap-4 @4xl:order-none">
      <Card>
        <CardHeader><CardTitle>Search</CardTitle></CardHeader>
        <CardContent className="grid gap-2">
          <form className="flex w-full gap-2" onSubmit={event => {
            event.preventDefault()
            const value = new FormData(event.currentTarget).get("q")
            change("q", typeof value === "string" ? value.trim() : "")
          }}>
            <Input className="min-w-40 flex-1" aria-label="Search news" name="q" maxLength={60}
              key={params.get("q") ?? ""} defaultValue={params.get("q") ?? ""} placeholder="Search headlines and excerpts" />
            <Button type="submit" variant="outline">Search</Button>
          </form>
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
            {advanced ? <Minus /> : <Plus />}Advanced{!advanced && filtered > 0 && ` (${filtered})`}
          </Button>
          {advanced && <div className="grid gap-2">
            <Filter label="Asset" value={params.get("asset") ?? ""} options={filterData?.assets.map(id => [id, id]) ?? []} change={value => change("asset", value)} />
            <Filter label="Company" value={params.get("company") ?? ""} options={filterData?.companies.map(id => [id, id.charAt(0).toUpperCase() + id.slice(1)]) ?? []} change={value => change("company", value)} />
            <Filter label="Source" value={params.get("source") ?? ""} options={filterData?.sources.map(({ id, name }) => [id, name]) ?? []} change={value => change("source", value)} />
          </div>}
        </CardContent>
      </Card>
      <Sources sources={filterData?.sources ?? null} navigate={navigate} changed={refresh} />
    </div>
  </div></div>
}

async function writeSource(path: string, init: RequestInit) {
  const response = await fetch(path, { redirect: "error", cache: "no-store", ...init })
  if (response.ok) return
  const body: unknown = await response.json().catch(() => null)
  const message = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : null
  throw new Error(message ?? `News source request failed (${response.status}).`)
}

// Sources change in another window (Add news source), so every News window listens for this.
const SOURCES_EVENT = "glitch:news-sources"
const announce = () => window.dispatchEvent(new Event(SOURCES_EVENT))

function Sources({ sources, navigate, changed }: { sources: Source[] | null; navigate: (href: string) => void; changed: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    window.addEventListener(SOURCES_EVENT, changed)
    return () => window.removeEventListener(SOURCES_EVENT, changed)
  }, [changed])
  async function remove(source: Source) {
    setBusy(source.id)
    setError(null)
    try {
      await writeSource(`/api/news/sources/${encodeURIComponent(source.id)}`, { method: "DELETE" })
      announce()
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(null) }
  }
  return <Card>
    <CardHeader className="flex items-center justify-between gap-2">
      <CardTitle>Sources</CardTitle>
      <Button variant="outline" size="sm" onClick={() => navigate("/markets/news/add")}><Plus />Add</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      {!sources ? <p className="text-sm text-muted-foreground">Sources unavailable.</p>
        : !sources.length ? <p className="text-sm text-muted-foreground">No sources yet. Add an RSS or Atom feed.</p>
        : <ul className="divide-y">{sources.map(source => <li key={source.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
          <div className="flex items-center gap-2 text-sm">
            <span className="mr-auto min-w-0 truncate" title={source.name}>{source.name}</span>
            {source.custom && <Badge variant="secondary">Custom</Badge>}
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant={source.error ? "destructive" : "outline"} tabIndex={0}>{statusLabel(source.status)}</Badge>
              </TooltipTrigger>
              <TooltipContent>{source.last_fetch === null ? "Not checked yet" : `Last checked ${formatUtc(source.last_fetch)}`}</TooltipContent>
            </Tooltip>
            <Button variant="ghost" size="icon" className="size-6" aria-label={`Remove ${source.name}`} title={`Remove ${source.name}`}
              disabled={busy !== null} onClick={() => void remove(source)}><X className="size-3.5" /></Button>
          </div>
          {source.error && <p className="text-sm text-destructive">{source.error}</p>}
        </li>)}</ul>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    </CardContent>
  </Card>
}

export function AddNewsSource() {
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const name = String(data.get("name") ?? "").trim()
    const url = String(data.get("url") ?? "").trim()
    setBusy(true)
    setError(null)
    setAdded(null)
    writeSource("/api/news/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, url }) })
      .then(() => {
        form.reset()
        setAdded(name)
        announce()
        // The server fetches a new feed right away; tell News windows again once that has had time to finish.
        setTimeout(announce, 5000)
      })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setBusy(false))
  }}>
    <label className="grid gap-1 text-sm">Name
      <Input name="name" placeholder="The Defiant" required maxLength={120} />
    </label>
    <label className="grid gap-1 text-sm">Feed URL
      <Input name="url" type="url" placeholder="https://example.com/feed.xml" required maxLength={2048} pattern="https://.*" title="An https:// RSS or Atom feed URL" />
    </label>
    <p className="text-xs text-muted-foreground">HTTPS RSS or Atom, up to 512 KiB. Fetched now, then every 15 minutes. Redirects are not followed, so use the feed's final URL.</p>
    <Button type="submit" disabled={busy}><Plus />Add source</Button>
    {added && <p role="status" className="text-sm text-muted-foreground">Added {added}.</p>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </form>
}

export function AssetHeadlines({ asset, assetClass }: { asset: string; assetClass?: string }) {
  // Select only the crypto aliases supported by the server.
  const path = assetClass !== "rwa" && ["BTC", "ETH", "SOL", "HYPE"].includes(asset)
    ? `/api/news?asset=${asset}` : null
  const { data } = useMarket(path, getNews, 60_000)
  if (!data?.items.length) return null
  return <Card>
    <CardHeader><CardTitle className="flex items-center gap-2">{asset} headlines
      {data.mock && <Badge variant="outline">MOCK</Badge>}
    </CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <Headlines items={data.items.slice(0, 3)} sources={data.sources} now={data.as_of} />
      <Button variant="outline" size="sm" asChild><a href={`/markets/news?asset=${asset}`}>More {asset} headlines</a></Button>
    </CardContent>
  </Card>
}
