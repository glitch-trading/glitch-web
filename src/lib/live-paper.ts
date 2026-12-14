export interface PaperSettings {
	account_aliases: string[]
	paper_capital: string
	leverage_cap: string
	daily_loss_limit: string
}

export interface PaperSession {
	id: string
	version: string
}

export interface PaperState {
	version: string
	settings: PaperSettings
	revision: string
	active: PaperSession | null
}

interface Blocker {
	message: string
	block_id: string | null
}

interface Leg {
	id: string
	destination: string
	instrument: string
	direction: string
	account_requirement: string
	required_inputs: string[]
	quantity: { kind: "indicative" | "executable"; amount: string } | null
	cash: string | null
	margin: string | null
	fees: string | null
	conversion_source: string | null
	blockers: Blocker[]
}

export interface PaperPreview {
	ref: string
	version: string
	revision: string
	plan_digest: string
	catalog_revision: string
	expires_at: number
	ready: boolean
	settings: PaperSettings
	blockers: Blocker[]
	groups: { id: string; sizing_basis: string; legs: Leg[] }[]
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
	return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

const string = (value: unknown): value is string => typeof value === "string" && value.length > 0
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
const optionalText = (value: unknown) => value === null || string(value)
const decimal = (value: unknown) => typeof value === "string" && /^(?:0|[1-9]\d{0,14})(?:\.\d{1,12})?$/.test(value)
const list = <T>(value: unknown, check: (item: unknown) => item is T): value is T[] =>
	Array.isArray(value) && value.every(check)

export function isPaperSettings(value: unknown): value is PaperSettings {
	return fields(value, ["account_aliases", "paper_capital", "leverage_cap", "daily_loss_limit"])
		&& list(value.account_aliases, (alias): alias is string =>
			typeof alias === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(alias))
		&& value.account_aliases.length <= 32 && new Set(value.account_aliases).size === value.account_aliases.length
		&& [value.paper_capital, value.leverage_cap, value.daily_loss_limit].every(decimal)
}

function session(value: unknown): value is PaperSession {
	return record(value) && string(value.id) && hash(value.version)
}

function state(value: unknown): value is PaperState {
	return record(value) && hash(value.version) && string(value.revision)
		&& isPaperSettings(value.settings) && (value.active === null || session(value.active))
}

function blocker(value: unknown): value is Blocker {
	return record(value) && string(value.message)
		&& (value.block_id === null || (typeof value.block_id === "string" && /^[\w-]{1,128}$/.test(value.block_id)))
}

function leg(value: unknown): value is Leg {
	return record(value)
		&& [value.id, value.destination, value.instrument, value.direction, value.account_requirement].every(string)
		&& list(value.required_inputs, string) && list(value.blockers, blocker)
		&& [value.cash, value.margin, value.fees, value.conversion_source].every(optionalText)
		&& (value.quantity === null || (record(value.quantity) && string(value.quantity.amount)
			&& (value.quantity.kind === "indicative" || value.quantity.kind === "executable")))
}

function preview(value: unknown): value is PaperPreview {
	return record(value) && string(value.ref) && hash(value.version) && string(value.revision)
		&& hash(value.plan_digest) && string(value.catalog_revision) && typeof value.ready === "boolean"
		&& typeof value.expires_at === "number" && Number.isSafeInteger(value.expires_at)
		&& value.expires_at > 0 && value.expires_at <= 8.64e15
		&& isPaperSettings(value.settings) && list(value.blockers, blocker)
		&& Array.isArray(value.groups) && value.groups.every((group: unknown) =>
			record(group) && string(group.id) && string(group.sizing_basis) && list(group.legs, leg))
}

export class PaperRequestError extends Error {
	readonly status: number

	constructor(status: number) {
		super(status === 409 || status === 410 ? "The runner state changed." : `Paper runner request failed (HTTP ${status}).`)
		this.status = status
	}
}

export function previewMatches(current: PaperState, quote: PaperPreview) {
	return current.version === quote.version && current.revision === quote.revision
		&& current.settings.paper_capital === quote.settings.paper_capital
		&& current.settings.leverage_cap === quote.settings.leverage_cap
		&& current.settings.daily_loss_limit === quote.settings.daily_loss_limit
		&& current.settings.account_aliases.join(",") === quote.settings.account_aliases.join(",")
}

export function createPaperClient(id: string, fetcher: typeof fetch = (...args) => fetch(...args)) {
	const base = `/api/strategies/${encodeURIComponent(id)}/paper`
	async function request<T>(check: (value: unknown) => value is T, path = "", method = "GET", data?: object) {
		const response = await fetcher(base + path, {
			method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
			...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
		})
		if (!response.ok) throw new PaperRequestError(response.status)
		const result: unknown = await response.json()
		if (!check(result)) throw new Error("The paper runner returned an invalid response.")
		return result
	}
	return {
		state: () => request(state),
		save(settings: PaperSettings, revision: string) {
			if (!isPaperSettings(settings)) throw new Error("Enter valid decimal limits and up to 32 unique account aliases.")
			return request(state, "", "PUT", { ...settings, revision })
		},
		preview: () => request(preview, "/preview", "POST", { mode: "paper" }),
		start: (ref: string) => request(session, "/start", "POST", { preview_ref: ref, mode: "paper" }),
		stop: (id: string) => request(state, "/stop", "POST", { session_id: id }),
	}
}
