export const controls = ["stop_loss", "take_profit", "max_hold"] as const
type Control = typeof controls[number]
export type Risk = { kind: "risk"; control: Control; limit: number }

export const riskNames = { stop_loss: "Stop loss", take_profit: "Take profit", max_hold: "Max holding time" }

export function riskLabel(risk: Risk) {
  return riskNames[risk.control] + " · " + risk.limit + (risk.control === "max_hold" ? "h" : "%")
}

export function riskProblem({ control, limit }: Risk) {
  if (!controls.includes(control)) return "Choose stop loss, take profit or max holding time."
  if (control === "max_hold") {
    return Number.isInteger(limit) && limit >= 1 && limit <= 10000 ? null : "Enter 1 to 10,000 whole hours."
  }
  return limit >= 0.01 && limit <= 100 && Number(limit.toFixed(2)) === limit ? null : "Enter 0.01 to 100% with up to 2 decimal places."
}

export function readRisks(lines: string[]): Risk[] {
  return controls.flatMap(control => {
    const prefix = 'risk("' + control + '", '
    const line = lines.find(line => line.startsWith(prefix))
    return line ? [{ kind: "risk", control, limit: Number(line.slice(prefix.length, -1)) }] : []
  })
}

export function riskCode(risks: Risk[]) {
  return controls.flatMap(control => {
    const risk = risks.find(item => item.control === control)
    return risk ? ['risk("' + control + '", ' + risk.limit + ')'] : []
  })
}
