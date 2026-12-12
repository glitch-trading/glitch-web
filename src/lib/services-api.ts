export const protocols = ["rpc", "rest", "ws", "socket"] as const
export const serviceStates = ["live", "degraded", "connecting", "blocked", "error", "disabled", "unknown"] as const
const appliesValues = ["live", "restart"] as const

export type Protocol = (typeof protocols)[number]

export type Service = {
  id: string
  name: string
  group: string
  protocol: Protocol
  default_endpoint: string | null
  endpoint: string | null
  custom: boolean
  editable: boolean
  status: (typeof serviceStates)[number]
  applies: (typeof appliesValues)[number]
  spec: string
  note: string | null
}

export type ServiceList = { services: Service[]; spec: string; mock: boolean }
export type Check = { name: string; ok: boolean; detail: string }
export type CheckResult = { ok: boolean; checks: Check[] }

const serviceKeys = ["applies", "custom", "default_endpoint", "editable", "endpoint", "group", "id", "name", "note",
  "protocol", "spec", "status"].join()

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function nullableText(value: unknown) {
  return value === null || typeof value === "string"
}

const text = (value: unknown): value is string => typeof value === "string" && value.length > 0
const serviceId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)
// The spec is a guide page path and each service's spec is a heading anchor in it, both used to build links.
const specPath = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(value)
const anchor = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(value)

// Exact keys: a renamed or extra field means the server and this page disagree, and guessing would hide that.
function isService(value: unknown): value is Service {
  return record(value) && Object.keys(value).sort().join() === serviceKeys
    && serviceId(value.id) && text(value.name) && text(value.group)
    && protocols.includes(value.protocol as Protocol)
    && nullableText(value.default_endpoint) && nullableText(value.endpoint)
    && typeof value.custom === "boolean" && typeof value.editable === "boolean"
    && serviceStates.includes(value.status as Service["status"])
    && appliesValues.includes(value.applies as Service["applies"])
    && anchor(value.spec) && nullableText(value.note)
}

export function parseServiceList(value: unknown): ServiceList {
  if (!record(value)) throw new Error("Services API returned an invalid service list")
  const { services, spec, mock, ...extra } = value
  if (Object.keys(extra).length || !Array.isArray(services) || !services.every(isService) || !specPath(spec)
    || !(mock === undefined || typeof mock === "boolean")) {
    throw new Error("Services API returned an invalid service list")
  }
  if (new Set(services.map(service => service.id)).size !== services.length) {
    throw new Error("Services API returned duplicate service IDs")
  }
  return { services, spec, mock: mock === true }
}

function parseService(value: unknown): Service {
  if (!record(value) || Object.keys(value).join() !== "service" || !isService(value.service)) {
    throw new Error("Services API returned an invalid service")
  }
  return value.service
}

export function parseCheckResult(value: unknown): CheckResult {
  if (!record(value) || Object.keys(value).sort().join() !== "checks,ok" || typeof value.ok !== "boolean"
    || !Array.isArray(value.checks) || !value.checks.every(check => record(check)
      && Object.keys(check).sort().join() === "detail,name,ok"
      && text(check.name) && typeof check.ok === "boolean" && typeof check.detail === "string")) {
    throw new Error("Services API returned an invalid check result")
  }
  return { ok: value.ok, checks: value.checks as Check[] }
}

export function specHref(spec: string, section?: string) {
  if (!specPath(spec) || (section !== undefined && !anchor(section))) throw new Error("Invalid compatibility spec link")
  return `/docs/${spec}.html${section === undefined ? "" : `#${section}`}`
}

export const endpointPlaceholders: Record<Protocol, string> = {
  rpc: "https://…", rest: "https://…", ws: "wss://…", socket: "/path/to.sock or https://…",
}

// What the last Test returned, and for which input. A result only counts for the exact value it tested.
export type TestedEndpoint = { endpoint: string; ok: boolean }

export type SaveGate =
  | { kind: "empty" }
  | { kind: "ready" }
  | { kind: "test-required" }
  | { kind: "override-required"; confirmed: boolean }

// Streaming and RPC endpoints are probed before they replace a working one: Save needs a passing Test of the
// exact input, or an explicit "Save anyway" after a failed one. REST and socket endpoints save directly.
export function saveGate(protocol: Protocol, input: string, tested: TestedEndpoint | null, saveAnyway: boolean): SaveGate {
  const endpoint = input.trim()
  if (!endpoint) return { kind: "empty" }
  switch (protocol) {
    case "rest":
    case "socket":
      return { kind: "ready" }
    case "ws":
    case "rpc":
      if (tested?.endpoint !== endpoint) return { kind: "test-required" }
      return tested.ok ? { kind: "ready" } : { kind: "override-required", confirmed: saveAnyway }
    default: {
      const unknown: never = protocol
      throw new Error(`Unknown protocol ${String(unknown)}`)
    }
  }
}

export const canSave = (gate: SaveGate) => gate.kind === "ready" || (gate.kind === "override-required" && gate.confirmed)

async function body(response: Response): Promise<unknown> {
  if (!response.ok) {
    // Keep an HTTP error visible even when the server does not send JSON.
    const error: unknown = await response.json().catch(() => null)
    throw new Error(record(error) && typeof error.error === "string" ? error.error : `Services API request failed (HTTP ${response.status})`)
  }
  return response.json().catch(() => {
    throw new Error("Services API returned invalid JSON")
  })
}

function servicePath(id: string) {
  if (!serviceId(id)) throw new Error("Invalid service ID")
  return `/api/services/${id}`
}

export function createServicesClient(fetcher: typeof fetch = (...args) => fetch(...args)) {
  const request = (path: string, init?: RequestInit) => fetcher(path, { redirect: "error", cache: "no-store", ...init })
  const send = (method: "PUT" | "POST", endpoint: string): RequestInit => ({
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint }),
  })

  return {
    list: async (signal?: AbortSignal) => parseServiceList(await body(await request("/api/services", { signal }))),
    save: async (id: string, endpoint: string) => parseService(await body(await request(servicePath(id), send("PUT", endpoint)))),
    reset: async (id: string) => parseService(await body(await request(servicePath(id), { method: "DELETE" }))),
    check: async (id: string, endpoint: string) =>
      parseCheckResult(await body(await request(`${servicePath(id)}/check`, send("POST", endpoint)))),
  }
}
