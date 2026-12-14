export const eventKinds = ["candle", "cron", "interval", "order", "trade", "quote"] as const
export type EventKind = typeof eventKinds[number]
export type Trigger = { kind: "trigger"; event: EventKind; value: string }
export const triggerNames = {
  candle: "Candle close", cron: "Cron schedule", interval: "Fixed interval",
  order: "Order update", trade: "Trade tick", quote: "Quote update",
}
export const eventOptions = {
  candle: ["1s", "1m", "5m", "15m", "1h", "4h", "1d"],
  order: ["any", "accepted", "partial", "filled", "cancelled", "rejected"],
  trade: ["any", "buy", "sell"], quote: ["any"],
}
export const eventHints = {
  candle: "Evaluate when a candle of this duration closes.",
  cron: "UTC · minute, hour, day of month, month, weekday (0 = Sunday). Example 0 9 * * 1-5.",
  interval: "UTC clock ticks aligned to the Unix epoch. Enter 1 to 86,400,000 milliseconds.",
  order: "React to matching order reports. The event price is the supplied reference price.",
  trade: "Evaluate each matching trade at its execution price.",
  quote: "Evaluate every best bid and ask update at the midpoint.",
}
export function makeTrigger(event: EventKind): Trigger {
  const value = event === "candle" ? "1h" : event === "cron" ? "0 9 * * 1-5" : event === "interval" ? "1000" : "any"
  return { kind: "trigger", event, value }
}
export function triggerLabel({ event, value }: Trigger) {
  if (event === "cron") return value + " UTC"
  if (event === "interval") return "Every " + value + " ms"
  return triggerNames[event] + (value === "any" ? "" : " · " + value)
}

function cronField(text: string, low: number, high: number) {
  return text.split(",").every(item => {
    const match = /^(\*|[0-9]{1,2})(?:-([0-9]{1,2}))?(?:\/([0-9]{1,2}))?$/.exec(item)
    if (!match || (match[1] === "*" && match[2])) return false
    const start = match[1] === "*" ? low : Number(match[1])
    const end = Number(match[2] ?? high)
    const step = Number(match[3] ?? 1)
    return low <= start && start <= end && end <= high && step > 0 && step <= high - low + 1
  })
}

export function triggerProblem({ event, value }: Trigger): string | null {
  if (!eventKinds.includes(event)) return "Choose a listed trigger."
  if (event === "cron") {
    const fields = value.split(" ")
    const limits = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]]
    return value.length <= 128 && /^[a-z0-9 *,/\-]+$/.test(value) && fields.length === 5 && limits.every(([lo, hi], i) => cronField(fields[i], lo, hi))
      ? null : "Enter a valid five-field UTC cron schedule."
  }
  if (event === "interval") return /^[1-9]\d{0,7}$/.test(value) && Number(value) <= 86400000
    ? null : "Enter a whole interval from 1 to 86,400,000 ms."
  return eventOptions[event].includes(value) ? null : "Choose a listed event setting."
}

export function readTrigger(line: string): Trigger | null {
  const match = /^trigger\((["'])(\w+)\1,\s*(["'])([a-z0-9 *,/\-]+)\3(?:,\s*(0|[1-9]\d{0,4}))?\)$/.exec(line)
  const event = eventKinds.find(kind => kind === match?.[2])
  if (!match || !event || Number(match[5] ?? 0) > 10000) return null
  const result = { ...makeTrigger(event), value: match[4] }
  return triggerProblem(result) ? null : result
}
