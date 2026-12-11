import { createContext, useState } from "react"

export const paneLabels = {
  stats: "Stats", price: "Price", books: "Order books", quotes: "Bid / ask quotes", depth: "Bid / ask depth", trades: "Trades",
} as const
export type PaneKey = keyof typeof paneLabels
const paneKeys = Object.keys(paneLabels) as PaneKey[]
const CLOSED_KEY = "glitch.markets.closedPanes"
const ORDER_KEY = "glitch.markets.paneOrder"

export function isPane(value: unknown): value is PaneKey {
  return typeof value === "string" && Object.hasOwn(paneLabels, value)
}

// Moves `from` into the slot `to` holds, shifting the panels between them.
export function movePane(order: PaneKey[], from: string, to: PaneKey): PaneKey[] {
  if (!isPane(from)) throw new Error(`Unknown panel ${from}. Available: ${paneKeys.join(", ")}.`)
  if (!order.includes(from) || !order.includes(to)) throw new Error(`${from} or ${to} is missing from the panel order`)
  const next = order.filter(key => key !== from)
  next.splice(order.indexOf(to), 0, from)
  return next
}

// The layout outlives the window: a value saved by an older build is reported and discarded, never half-applied.
function stored(key: string, check: (value: unknown) => value is PaneKey[], fallback: PaneKey[]): PaneKey[] {
  const raw = window.localStorage.getItem(key)
  if (raw === null) return fallback
  try {
    const value: unknown = JSON.parse(raw)
    if (!check(value)) throw new Error(`expected panels from ${paneKeys.join(", ")}`)
    return value
  } catch (error) {
    console.warn(`Discarded the saved market panels: ${error instanceof Error ? error.message : String(error)}`)
    window.localStorage.removeItem(key)
    return fallback
  }
}
const isList = (value: unknown): value is PaneKey[] => Array.isArray(value) && value.every(isPane)
const isOrder = (value: unknown): value is PaneKey[] => isList(value) && value.length === paneKeys.length && new Set(value).size === paneKeys.length

export function usePaneLayout() {
  const [closed, setClosedState] = useState(() => stored(CLOSED_KEY, isList, []))
  const [order, setOrder] = useState(() => stored(ORDER_KEY, isOrder, paneKeys))
  function setClosed(next: PaneKey[]) {
    const unique = [...new Set(next)]
    window.localStorage.setItem(CLOSED_KEY, JSON.stringify(unique))
    setClosedState(unique)
  }
  function move(from: string, to: PaneKey) {
    const next = movePane(order, from, to)
    window.localStorage.setItem(ORDER_KEY, JSON.stringify(next))
    setOrder(next)
  }
  return { closed, setClosed, order, move }
}

export function availablePanes(single: boolean): PaneKey[] {
  return paneKeys.filter(key => single || key !== "stats")
}

// Tells a Pane where it sits in the layout, so it can be dragged by its title bar and dropped on another.
export const PaneSlot = createContext<{ key: PaneKey; order: number; drop: (from: string) => void } | null>(null)
export const PANE_MIME = "application/x-glitch-pane"
