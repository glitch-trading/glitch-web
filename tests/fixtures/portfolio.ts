import type { PortfolioSnapshot } from "../../src/lib/portfolio"

const asOf = "2026-12-01T12:00:00Z"

export const healthy: PortfolioSnapshot = {
	mode: "paper", revision: 1, asOf, currency: "USD", halted: false, incomplete: [],
	accounts: ["paper-a", "paper-b"], strategies: ["spread", "carry"],
	totals: { available: 500, reserved: 80, gross: 350, net: -50, margin: 60, fees: -2, funding: -1, realized: 12, unrealized: -8 },
	allocation: [{ instrument: "ALPHA", gross: 350, net: -50 }],
	groups: [],
}

export const partial: PortfolioSnapshot = {
	...healthy,
	revision: 2,
	incomplete: ["FX unavailable for BETA.", "Conversion input delayed."],
	totals: { ...healthy.totals, unrealized: null },
	allocation: [...healthy.allocation, { instrument: "BETA", gross: null, net: null }],
	groups: [{ id: "group-42", strategy: "spread", status: "Partially filled", legs: [{
		id: "leg-b", instrument: "BETA", provider: "Paper venue B", account: "paper-b",
		unit: "BETA", priceUnit: "EUR", target: 10, confirmed: 4, remaining: 6, price: 20,
		priceBasis: "Confirmed fill average", status: "Partial fill", inputAt: "2026-12-01T11:59:30Z",
		settlement: "Delivery pending", unbalanced: true,
		events: [{ id: "fill-4", at: asOf, kind: "Partial fill 4", order: "order-7", quantity: 4, price: 20 }],
	}] }],
}
