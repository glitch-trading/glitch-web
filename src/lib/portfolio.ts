export const metrics = {
	available: "Available cash",
	reserved: "Reserved cash",
	gross: "Gross exposure",
	net: "Net exposure",
	margin: "Margin",
	fees: "Fees",
	funding: "Funding",
	realized: "Realized P&L",
	unrealized: "Unrealized P&L",
} as const

type Amount = number | null

interface Event {
	id: string
	at: string
	kind: string
	order: string | null
	quantity: Amount
	price: Amount
}

interface Leg {
	id: string
	instrument: string
	provider: string
	account: string
	unit: string
	priceUnit: string
	target: Amount
	confirmed: Amount
	remaining: Amount
	price: Amount
	priceBasis: string
	inputAt: string | null
	status: string
	settlement: string
	unbalanced: boolean
	events: Event[]
}

interface Group {
	id: string
	strategy: string
	status: string
	legs: Leg[]
}

export interface PortfolioSnapshot {
	mode: "paper"
	revision: number
	asOf: string
	currency: string
	halted: boolean
	incomplete: string[]
	accounts: string[]
	strategies: string[]
	totals: Record<keyof typeof metrics, Amount>
	allocation: { instrument: string; gross: Amount; net: Amount }[]
	groups: Group[]
}

function fields(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

const id = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value)
const label = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 256
const amount = (value: unknown) => value === null || (typeof value === "number" && Number.isFinite(value))
const instant = (value: unknown) => typeof value === "string"
	&& /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value))
const list = (value: unknown, check: (item: unknown) => boolean) =>
	Array.isArray(value) && value.length <= 1_000 && value.every(check)
const unique = (value: unknown, check: (item: unknown) => boolean, key: (item: unknown) => unknown = item => item) =>
	Array.isArray(value) && list(value, check) && new Set(value.map(key)).size === value.length
const identity = (item: unknown) => (item as { id: string }).id

function event(value: unknown) {
	return fields(value, ["id", "at", "kind", "order", "quantity", "price"])
		&& id(value.id) && instant(value.at) && label(value.kind)
		&& (value.order === null || id(value.order)) && amount(value.quantity) && amount(value.price)
}

function leg(value: unknown) {
	return fields(value, ["id", "instrument", "provider", "account", "unit", "priceUnit", "target", "confirmed",
		"remaining", "price", "priceBasis", "inputAt", "status", "settlement", "unbalanced", "events"])
		&& id(value.id) && id(value.account)
		&& [value.instrument, value.provider, value.unit, value.priceUnit, value.priceBasis, value.status, value.settlement].every(label)
		&& [value.target, value.confirmed, value.remaining, value.price].every(amount)
		&& (value.inputAt === null || instant(value.inputAt)) && typeof value.unbalanced === "boolean"
		&& unique(value.events, event, identity)
}

function group(value: unknown) {
	return fields(value, ["id", "strategy", "status", "legs"])
		&& id(value.id) && id(value.strategy) && label(value.status) && unique(value.legs, leg, identity)
}

function snapshot(value: unknown): value is PortfolioSnapshot {
	return fields(value, ["mode", "revision", "asOf", "currency", "halted", "incomplete", "accounts", "strategies", "totals", "allocation", "groups"])
		&& value.mode === "paper" && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0
		&& instant(value.asOf) && typeof value.currency === "string" && /^[A-Z]{3}$/.test(value.currency)
		&& typeof value.halted === "boolean" && list(value.incomplete, label)
		&& unique(value.accounts, id) && unique(value.strategies, id)
		&& fields(value.totals, Object.keys(metrics)) && Object.values(value.totals).every(amount)
		&& unique(value.allocation, item => fields(item, ["instrument", "gross", "net"])
			&& label(item.instrument) && amount(item.gross) && amount(item.net),
		item => (item as { instrument: string }).instrument)
		&& unique(value.groups, group, identity)
}

export function portfolioId(params: URLSearchParams, key: string) {
	const [value, ...duplicates] = params.getAll(key)
	return duplicates.length === 0 && value && id(value) ? value : null
}

export class PortfolioAccessDenied extends Error {
	constructor() {
		super("Portfolio access denied. Ask a portfolio administrator for read access.")
	}
}

export async function readPortfolio(filters: { account: string | null; strategy: string | null }, signal: AbortSignal) {
	const params = new URLSearchParams()
	for (const [key, value] of Object.entries(filters)) {
		if (value === null) continue
		if (!id(value)) throw new Error("Invalid portfolio filter.")
		params.set(key, value)
	}
	// keep: Provisional read contract until the journal projection API ships.
	const response = await fetch(`/api/v1/portfolio${params.size ? `?${params}` : ""}`, {
		signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
		cache: "no-store",
		redirect: "error",
		headers: { Accept: "application/json" },
	})
	if (response.status === 401 || response.status === 403) throw new PortfolioAccessDenied()
	if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
		throw new Error("Portfolio data unavailable. Reconnecting…")
	}
	const value: unknown = await response.json()
	if (!snapshot(value)) throw new Error("Portfolio response invalid. Waiting for a valid snapshot.")
	if (value.groups.some(group => (filters.strategy !== null && group.strategy !== filters.strategy)
		|| group.legs.some(leg => filters.account !== null && leg.account !== filters.account))) {
		throw new Error("Portfolio response does not match the selected filters.")
	}
	return value
}
