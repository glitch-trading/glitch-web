import { createContext, useContext } from "react"
import { canonicalDashboardLocation, containerRoute } from "./dashboard-routes.ts"
import { strategyPath } from "./strategies-api.ts"
import { marketPath, marketRoute, parseCatalog } from "../markets/api.ts"

export const endpoints = {
  strategies: "strategies", feeds: "feeds", markets: "markets", news: "news/sources",
  companies: "companies", services: "services", containers: "system/containers", lab: "lab/studies",
  terminal: "system/terminal", compare: "lab/compare",
} as const

export type Endpoint = keyof typeof endpoints
export type Feature = Endpoint | "portfolio" | "quality" | "maker" | "candles"
export type Status = "ready" | "soon" | "offline" | "checking"
export type Availability = Partial<Record<Feature, Status>> & { marketLinks?: ReadonlySet<string> }

export const Features = createContext<Availability>({})
export const useFeatures = () => useContext(Features)

export function statusLabel(status: Status = "checking") {
  switch (status) {
    case "checking": return "Checking…"
    case "soon": return "Coming soon"
    case "offline": return "Unavailable"
    case "ready": return ""
  }
}

export function featureFor(location: string): Feature | undefined {
  if (!location.startsWith("/") || location.startsWith("//") || /[\\#\p{Cc}]/u.test(location)) return
  const path = canonicalDashboardLocation(location.split("?")[0], "").split("?")[0]
  if (path === "/portfolio") return "portfolio"
  if (strategyPath(path) !== undefined) return "strategies"
  if (path === "/strategies/lab/maker-competition") return "maker"
  if (/^\/strategies\/lab\/(ledger|[1-9]\d{0,18})$/.test(path)) return "lab"
  if (path === "/data/quality") return "quality"
  if (/^\/data\/(?:(feeds|archive)(\/[a-z0-9-]{1,80})?|jobs|live-sources)$/.test(path)) return "feeds"
  if (path === "/services") return "services"
  const container = containerRoute(path)
  if (container) return container.tab === "terminal" ? "terminal" : "containers"
  if (path === "/markets/news" || path === "/markets/news/add") return "news"
  if (/^\/markets\/companies(\/[a-z0-9-]{1,80})?$/.test(path)) return "companies"
  if (!/^\/markets\/(news|companies)\//.test(path) && marketRoute(path)) return "markets"
}

export function statusFor(location: string, availability: Availability): Status {
  const feature = featureFor(location)
  if (!feature) return "soon"
  if (feature === "portfolio") return "ready"
  const status = availability[feature] ?? "checking"
  if (feature === "strategies" && canonicalDashboardLocation(location.split("?")[0], "").split("?")[0] === "/strategies") {
    if (status !== "ready" && availability.lab === "ready") return "ready"
    if (status === "soon") return availability.lab ?? "checking"
  }
  return status
}

export function featureStatus(feature: Endpoint, status: Status): Availability {
  if (feature === "lab") return { lab: status, maker: status, quality: status, compare: status }
  if (feature === "containers") return { containers: status, terminal: status }
  if (feature === "markets") return { markets: status, candles: status }
  return { [feature]: status }
}

export async function checkFeature(feature: Endpoint, signal: AbortSignal, request = fetch): Promise<Availability> {
  const unsupported = featureStatus(feature, feature === "markets" ? "offline" : "soon")
  const offline = featureStatus(feature, "offline")
  const ready = { [feature]: "ready" } as const
  const response = await request(`/api/${endpoints[feature]}`, {
    signal, redirect: "error", cache: "no-store", headers: { Accept: "application/json" },
  })
  if (response.status === 404 || response.status === 501) return unsupported
  if (!response.ok) return offline
  if (response.headers.get("content-type")?.includes("text/html")) return unsupported
  const body: unknown = await response.json()
  if (feature === "containers" && Array.isArray(body)) return ready
  if (!body || typeof body !== "object") return offline
  if (feature === "terminal") {
    return "configured" in body && body.configured === false ? unsupported
      : "url" in body && typeof body.url === "string" ? ready : offline
  }
  if (feature === "companies" && "enabled" in body && body.enabled === false) return unsupported
  const key = feature === "lab" ? "runs" : feature === "news" ? "sources" : feature === "compare" ? "rows" : feature
  const rows: unknown = Object.hasOwn(body, key) ? Reflect.get(body, key) : undefined
  if (!Array.isArray(rows)) return offline
  if (feature === "lab") return {
    lab: "ready",
    quality: "series_quality" in body && body.series_quality === true ? "ready" : "soon",
    maker: "maker_competition" in body && body.maker_competition === true ? "ready" : "soon",
  }
  if (feature === "markets") {
    const { pairs } = parseCatalog(body)
    const candles = pairs.some(pair => pair.venues.some(venue => !venue.archives || venue.live))
    const marketLinks = new Set(pairs.flatMap(pair => pair.venues.map(venue => marketPath(pair.id, venue.id))))
    return { markets: "ready", candles: candles ? "ready" : "offline", marketLinks }
  }
  return ready
}
