import { canonicalDashboardLocation } from "./dashboard-routes.ts"

export type Rect = { x: number; y: number; w: number; h: number }
export type Win = Rect & {
  id: number
  history: string[]
  index: number
  z: number
  minimized: boolean
  maximized: boolean
}
export type Workspace = { windows: Win[]; focused: number | null; nextId: number }

export const MIN_W = 360
export const MIN_H = 240
const STORAGE_VERSION = 1

export const empty: Workspace = { windows: [], focused: null, nextId: 1 }

export const href = (win: Win) => win.history[win.index]

// Windows group by app: launching an app focuses its window instead of stacking duplicates.
// Small forms open beside the window that asked for them, at a size that fits the form.
const dialogs: Record<string, { w: number; h: number }> = { "/markets/news/add": { w: 440, h: 420 } }

export function appOf(location: string) {
  const path = location.split("?")[0]
  // A dialog is not its parent app's window, so the dock never focuses a form instead of the app.
  if (Object.hasOwn(dialogs, path)) return path
  if (path.startsWith("/strategies")) return "/strategies"
  if (path.startsWith("/services") || path.startsWith("/containers")) return "/services"
  if (path.startsWith("/markets/news")) return "/markets/news"
  if (path.startsWith("/markets/companies")) return "/markets/companies"
  if (path.startsWith("/markets")) return "/markets"
  // Feeds, live sources, archive, jobs and quality are tabs of one Data window.
  if (path === "/data" || path.startsWith("/data/")) return "/data"
  return path
}

function top(state: Workspace) {
  return state.windows.reduce((z, win) => Math.max(z, win.z), 0)
}

function update(state: Workspace, id: number, change: (win: Win) => Partial<Win>): Workspace {
  if (!state.windows.some(win => win.id === id)) throw new Error(`unknown window ${id}`)
  return { ...state, windows: state.windows.map(win => win.id === id ? { ...win, ...change(win) } : win) }
}

export function focus(state: Workspace, id: number): Workspace {
  const z = top(state) + 1
  return { ...update(state, id, () => ({ z, minimized: false })), focused: id }
}

// The strategy editor always gets its own window, and never navigates away from its strategy.
export const isEditor = (location: string) => /^\/strategies\/[^/?]+\?(.*&)?tab=editor(&|$)/.test(location)
const ownWindow = (location: string) => isEditor(location) || Object.hasOwn(dialogs, location.split("?")[0])

// Opening a location that is already open focuses that window; anything else gets a new window,
// so two markets (or two strategies) can sit side by side.
export function open(state: Workspace, location: string, desktop: { w: number; h: number }, newWindow = false): Workspace {
  const target = canonicalDashboardLocation(...split(location))
  if (target.split("?")[0] === "/") throw new Error("the landing page does not open as a window")
  const existing = newWindow ? undefined : state.windows.find(win => href(win) === target)
  if (existing) return focus(state, existing.id)
  const step = (state.windows.length % 8) * 28
  const size = Object.hasOwn(dialogs, target.split("?")[0]) ? dialogs[target.split("?")[0]] : { w: 1100, h: 760 }
  const w = Math.max(MIN_W, Math.min(size.w, desktop.w - 48))
  const h = Math.max(MIN_H, Math.min(size.h, desktop.h - 48))
  const win: Win = {
    id: state.nextId, history: [target], index: 0, z: top(state) + 1, minimized: false, maximized: isEditor(target),
    x: Math.min(24 + step, Math.max(0, desktop.w - w)), y: Math.min(16 + step, Math.max(0, desktop.h - h)), w, h,
  }
  return { windows: [...state.windows, win], focused: win.id, nextId: state.nextId + 1 }
}

function split(location: string): [string, string] {
  const [path, search = ""] = location.split("?")
  return [path, search ? `?${search}` : ""]
}

export function navigate(state: Workspace, id: number, location: string): Workspace {
  const target = canonicalDashboardLocation(...split(location))
  return update(state, id, win => href(win) === target ? {} : {
    history: [...win.history.slice(0, win.index + 1), target].slice(-50),
    index: Math.min(win.index + 1, 49),
  })
}

// A link followed inside a window navigates that window, except to or from an editor or a dialog, which opens a window.
export function follow(state: Workspace, id: number, location: string, desktop: { w: number; h: number }): Workspace {
  const win = state.windows.find(win => win.id === id)
  if (!win) throw new Error(`unknown window ${id}`)
  return ownWindow(location) || ownWindow(href(win)) ? open(state, location, desktop) : navigate(state, id, location)
}

// The dock brings an app's frontmost window forward, or opens the app when none is running.
export function launch(state: Workspace, app: string, desktop: { w: number; h: number }): Workspace {
  const [front] = state.windows.filter(win => appOf(href(win)) === appOf(app)).sort((a, b) => b.z - a.z)
  return front ? focus(state, front.id) : open(state, app, desktop, true)
}

export function back(state: Workspace, id: number): Workspace {
  return update(state, id, win => ({ index: Math.max(0, win.index - 1) }))
}

export function close(state: Workspace, id: number): Workspace {
  const windows = state.windows.filter(win => win.id !== id)
  if (windows.length === state.windows.length) throw new Error(`unknown window ${id}`)
  const visible = windows.filter(win => !win.minimized).sort((a, b) => b.z - a.z)
  return { ...state, windows, focused: state.focused === id ? visible[0]?.id ?? null : state.focused }
}

export function minimize(state: Workspace, id: number): Workspace {
  const next = update(state, id, () => ({ minimized: true }))
  const visible = next.windows.filter(win => !win.minimized).sort((a, b) => b.z - a.z)
  return { ...next, focused: state.focused === id ? visible[0]?.id ?? null : state.focused }
}

export function toggleMaximize(state: Workspace, id: number): Workspace {
  return focus(update(state, id, win => ({ maximized: !win.maximized })), id)
}

// Keep at least the title bar reachable, and never shrink below the minimum size.
export function place(state: Workspace, id: number, rect: Rect, desktop: { w: number; h: number }): Workspace {
  const w = Math.max(MIN_W, Math.round(rect.w))
  const h = Math.max(MIN_H, Math.round(rect.h))
  const x = Math.min(Math.max(Math.round(rect.x), 80 - w), desktop.w - 80)
  const y = Math.min(Math.max(Math.round(rect.y), 0), desktop.h - 36)
  return update(state, id, () => ({ x, y, w, h, maximized: false }))
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

// When the screen changes size, windows keep their place and size in proportion and stay fully on the desktop.
// Pass the same size twice to only pull windows back on screen, as for a layout saved on another display.
export function fit(state: Workspace, from: { w: number; h: number }, to: { w: number; h: number }): Workspace {
  if (from.w <= 0 || from.h <= 0 || to.w <= 0 || to.h <= 0) throw new Error("desktop sizes must be positive")
  const sx = to.w / from.w, sy = to.h / from.h
  return {
    ...state, windows: state.windows.map(win => {
      const w = clamp(Math.round(win.w * sx), MIN_W, Math.max(MIN_W, to.w))
      const h = clamp(Math.round(win.h * sy), MIN_H, Math.max(MIN_H, to.h))
      return { ...win, w, h, x: clamp(Math.round(win.x * sx), 0, Math.max(0, to.w - w)), y: clamp(Math.round(win.y * sy), 0, Math.max(0, to.h - h)) }
    }),
  }
}

export function serialize(state: Workspace) {
  return JSON.stringify({ version: STORAGE_VERSION, ...state })
}

const winKeys = ["h", "history", "id", "index", "maximized", "minimized", "w", "x", "y", "z"].join()

// Stored layouts come from an older build or a hand edit: accept only the exact current shape.
export function parse(raw: string): Workspace {
  const value: unknown = JSON.parse(raw)
  if (typeof value !== "object" || value === null) throw new Error("workspace must be an object")
  const { version, windows, focused, nextId, ...extra } = value as Record<string, unknown>
  if (Object.keys(extra).length) throw new Error(`unknown workspace fields: ${Object.keys(extra).join(", ")}`)
  if (version !== STORAGE_VERSION) throw new Error(`unsupported workspace version ${String(version)}`)
  if (!Array.isArray(windows) || !Number.isSafeInteger(nextId)) throw new Error("malformed workspace")
  const ids = new Set<number>()
  for (const win of windows as Record<string, unknown>[]) {
    if (typeof win !== "object" || win === null || Object.keys(win).sort().join() !== winKeys) throw new Error("malformed window")
    const { id, history, index, x, y, w, h, z, minimized, maximized } = win
    const numbers = [id, index, x, y, w, h, z]
    if (!numbers.every(n => Number.isSafeInteger(n)) || typeof minimized !== "boolean" || typeof maximized !== "boolean") {
      throw new Error("malformed window")
    }
    if (!Array.isArray(history) || !history.length || !history.every(item => typeof item === "string" && item.startsWith("/") && !item.startsWith("//"))) {
      throw new Error("malformed window history")
    }
    if ((index as number) < 0 || (index as number) >= history.length || (w as number) < MIN_W || (h as number) < MIN_H) throw new Error("malformed window geometry")
    if (ids.has(id as number) || (id as number) >= (nextId as number)) throw new Error("duplicate or future window id")
    ids.add(id as number)
  }
  if (focused !== null && !ids.has(focused as number)) throw new Error("focused window does not exist")
  return { windows: windows as Win[], focused: focused as number | null, nextId: nextId as number }
}
