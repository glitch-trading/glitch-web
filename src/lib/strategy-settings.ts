export type MarketSource = { kind: "source"; assets: string; venues: string }
export const defaultSource: MarketSource = { kind: "source", assets: "", venues: "" }
export const modes = ["both", "positive", "negative", "flat"] as const
export type Mode = typeof modes[number]
export const modeNames = { both: "Both directions", positive: "Positive only", negative: "Negative only", flat: "Stay flat" }
export const actions = {
  both: "1 if long and not short else -1 if short and not long else 0",
  positive: "1 if long and not short else 0",
  negative: "-1 if short and not long else 0",
  flat: "0",
}

export function marketIds(text: string, key: "assets" | "venues") {
  if (!text.trim()) return []
  return text.split(",").map(value => key === "assets" ? value.trim().toUpperCase() : value.trim().toLowerCase())
}

export function sourceProblem(source: MarketSource) {
  for (const key of ["assets", "venues"] as const) {
    const ids = marketIds(source[key], key)
    if (ids.length > 32 || ids.some(id => !/^[a-z0-9][a-z0-9._:-]{0,79}$/i.test(id)) || new Set(ids).size !== ids.length) {
      return "Enter up to 32 unique " + key + " separated by commas."
    }
  }
  return null
}

export function sourceLines(source: MarketSource) {
  return (["assets", "venues"] as const).flatMap(key => {
    const ids = marketIds(source[key], key)
    const name = key === "assets" ? "asset" : "venue"
    return ids.length ? [
      "if batch." + name + " not in " + JSON.stringify(ids) + ":",
      '    raise ValueError("Unexpected ' + name + ' for this strategy")',
    ] : []
  })
}

export function sourceFromLines(lines: string[]): MarketSource | null {
  const source = { ...defaultSource }
  for (const line of lines) {
    const match = /^if batch\.(asset|venue) not in (\[.*\]):$/.exec(line)
    if (!match) continue
    try {
      const ids: unknown = JSON.parse(match[2])
      if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return null
      source[match[1] === "asset" ? "assets" : "venues"] = ids.join(", ")
    } catch (error) {
      if (error instanceof SyntaxError) return null
      throw error
    }
  }
  return sourceProblem(source) ? null : source
}

const functions = {
  wma: [
    "def wma(window):",
    "    values = list(window)",
    "    n = len(values)",
    "    return sum(weight * value for weight, value in enumerate(values, 1)) * 2 / (n * (n + 1))",
  ],
  deviation: [
    "def deviation(window):",
    "    values = list(window)",
    "    average = sum(values) / len(values)",
    "    return (sum((value - average) ** 2 for value in values) / len(values)).sqrt()",
  ],
  rsi: [
    "def rsi(window):",
    "    values = list(window)",
    "    changes = [b - a for a, b in zip(values, values[1:])]",
    "    movement = sum(abs(delta) for delta in changes)",
    "    return 100 * sum(max(0, delta) for delta in changes) / movement if movement else Decimal(50)",
  ],
}

export function indicatorHelpers(expressions: string[]) {
  return Object.entries(functions).flatMap(([name, lines]) =>
    expressions.some(expression => expression.includes(name + "(")) ? lines : [])
}
