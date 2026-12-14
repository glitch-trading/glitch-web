import { isPaperSettings, type PaperPreview, type PaperSession, type PaperState } from "../../src/lib/live-paper.ts"

export const settings = { account_aliases: ["paper-a"], paper_capital: "1000", leverage_cap: "2", daily_loss_limit: "50" }

export function createPaperRunner(now = Date.now) {
	let generation = 1
	let revision = 1
	let catalog = 1
	let config = settings
	let active: PaperSession | null = null
	let blocked = false
	let sequence = 0
	const previews = new Map<string, PaperPreview>()
	const receipts = new Map<string, PaperSession>()
	const version = () => generation.toString(16).padStart(64, "0")
	const state = (): PaperState => ({ version: version(), revision: String(revision), settings: config, active })
	const reject = (status: number) => Response.json({}, { status })

	async function request(method: string, body?: unknown, path = "") {
		if (method === "GET" && path === "") return Response.json(state())
		if (body === null || typeof body !== "object" || Array.isArray(body)) return reject(400)
		if (method === "PUT" && path === "") {
			const { revision: expected, ...next } = body as Record<string, unknown>
			if (!isPaperSettings(next)) return reject(400)
			if (expected !== String(revision)) return reject(409)
			config = next
			revision++
			return Response.json(state())
		}
		if (method !== "POST") return reject(405)
		if (path === "/stop") {
			if (Object.keys(body).length !== 1 || !("session_id" in body)) return reject(400)
			if (!active || active.id !== body.session_id) return reject(409)
			active = null
			return Response.json(state())
		}
		if (!("mode" in body) || body.mode !== "paper") return reject(400)
		if (path === "/preview") {
			if (Object.keys(body).length !== 1) return reject(400)
			const quote: PaperPreview = {
				ref: `preview-${++sequence}`, version: version(), revision: String(revision), plan_digest: "a".repeat(64),
				catalog_revision: String(catalog), expires_at: now() + 60_000, ready: !blocked, settings: config, blockers: [],
				groups: [{ id: "pair", sizing_basis: "500 USD from paper capital", legs: [{
					id: "first", destination: "Paper venue A", instrument: "ALPHA", direction: "Buy",
					account_requirement: "Paper spot account", required_inputs: ["Order book"],
					quantity: { kind: "executable", amount: "5 ALPHA" }, cash: "500 USD", margin: "0 USD",
					fees: "1 USD", conversion_source: "Fixture USD quote", blockers: [],
				}, {
					id: "second", destination: "Paper venue B", instrument: "BETA", direction: "Sell",
					account_requirement: "Paper derivatives account", required_inputs: ["Outcome", "Order book"],
					quantity: blocked ? null : { kind: "indicative", amount: "2 BETA" },
					cash: null, margin: blocked ? null : "200 USD", fees: null, conversion_source: null,
					blockers: blocked ? ["Adapter disabled", "Account missing", "Order book stale", "Outcome unresolved",
						"Operation unsupported"].map(message => ({ message, block_id: "action" })) : [],
				}] }],
			}
			previews.set(quote.ref, quote)
			return Response.json(quote)
		}
		if (path !== "/start" || Object.keys(body).length !== 2 || !("preview_ref" in body)
			|| typeof body.preview_ref !== "string") return reject(400)
		const receipt = receipts.get(body.preview_ref)
		if (receipt) return Response.json(receipt)
		const quote = previews.get(body.preview_ref)
		if (!quote || quote.version !== version() || quote.revision !== String(revision)
			|| quote.catalog_revision !== String(catalog) || active) return reject(409)
		if (quote.expires_at <= now()) return reject(410)
		if (!quote.ready) return reject(422)
		active = { id: `session-${sequence}`, version: quote.version }
		receipts.set(quote.ref, active)
		return Response.json(active)
	}

	return {
		request,
		saveVersion() { generation++ },
		blockLeg() { blocked = true; catalog++ },
	}
}
