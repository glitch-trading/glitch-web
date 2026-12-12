import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import {
  ArrowLeft, BookOpen, Building2, ChartCandlestick, Container, Database, FileCode,
  Maximize2, Minimize2, Minus, Newspaper, Search, Server, X, type LucideIcon,
} from "lucide-react"
import { Command } from "cmdk"
import { createStrategiesClient, strategyHref, type Strategy } from "@/lib/strategies-api"
import { TooltipProvider } from "@/components/ui/tooltip"
import { canonicalDashboardLocation, dataPages, servicePages } from "@/lib/dashboard-routes"
import * as ws from "@/lib/workspace"
import { Page } from "./page"

const STORAGE_KEY = "glitch.workspace"
const DOCK_HEIGHT = 44

const apps: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/strategies", label: "Strategies", icon: FileCode },
  { href: "/data", label: "Data", icon: Database },
  { href: "/markets", label: "Markets", icon: ChartCandlestick },
  { href: "/markets/news", label: "News", icon: Newspaper },
  { href: "/markets/companies", label: "Companies", icon: Building2 },
  { href: "/services", label: "Services", icon: Server },
]

function desktopSize() {
  return { w: window.innerWidth, h: window.innerHeight - DOCK_HEIGHT }
}

function currentLocation() {
  return canonicalDashboardLocation(window.location.pathname, window.location.search)
}

function initialState(): ws.Workspace {
  let state = ws.empty
  const stored = window.localStorage.getItem(STORAGE_KEY)
  if (stored) {
    try {
      state = ws.parse(stored)
    } catch (error) {
      // A layout from an older build is not worth failing the dashboard for; start a fresh desktop and say why.
      console.warn(`Discarded the saved workspace layout: ${error instanceof Error ? error.message : String(error)}`)
      window.localStorage.removeItem(STORAGE_KEY)
    }
  }
  const desktop = desktopSize()
  state = ws.fit(state, desktop, desktop)
  const location = currentLocation()
  return location.split("?")[0] === "/" ? state : ws.open(state, location, desktop)
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 767px)").matches)
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)")
    const change = () => setNarrow(query.matches)
    query.addEventListener("change", change)
    return () => query.removeEventListener("change", change)
  }, [])
  return narrow
}

export default function WorkspaceShell() {
  const [state, setState] = useState(initialState)
  const [titles, setTitles] = useState<Record<number, string>>({})
  const narrow = useNarrow()
  const focusedWin = state.windows.find(win => win.id === state.focused)
  const focusedHref = focusedWin ? ws.href(focusedWin) : null

  useEffect(() => window.localStorage.setItem(STORAGE_KEY, ws.serialize(state)), [state])

  // The address bar follows the focused window, so a copied URL reopens what you were looking at.
  useEffect(() => {
    if (focusedHref && focusedHref !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, "", focusedHref)
    }
  }, [focusedHref])

  useEffect(() => {
    const onPop = () => {
      const location = currentLocation()
      if (location.split("?")[0] !== "/") setState(state => ws.open(state, location, desktopSize()))
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [])

  const setTitle = useCallback((id: number, title: string) => {
    setTitles(titles => titles[id] === title ? titles : { ...titles, [id]: title })
  }, [])

  function launch(href: string, newWindow: boolean) {
    const running = focusedWin && !focusedWin.minimized && ws.appOf(ws.href(focusedWin)) === href
    setState(state => newWindow ? ws.open(state, href, desktopSize(), true)
      : running ? ws.minimize(state, focusedWin.id) : ws.launch(state, href, desktopSize()))
  }

  const desktop = useRef(desktopSize())
  useEffect(() => {
    const resize = () => {
      const from = desktop.current, to = desktopSize()
      if (to.w <= 0 || to.h <= 0 || (from.w === to.w && from.h === to.h)) return
      desktop.current = to
      setState(state => ws.fit(state, from, to))
    }
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [])

  const [palette, setPalette] = useState(false)
  useEffect(() => {
    const toggle = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); setPalette(open => !open) }
    }
    window.addEventListener("keydown", toggle)
    return () => window.removeEventListener("keydown", toggle)
  }, [])

  const visible = state.windows.filter(win => !win.minimized && (!narrow || win.id === state.focused))

  return <TooltipProvider>
    <div className="grid-bg flex h-dvh flex-col overflow-hidden">
      <main className="relative min-h-0 flex-1" aria-label="Workspace">
        {!visible.length && <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">
          <p>Open an app from the dock, or press ⌘K to open a page or switch windows.</p>
        </div>}
        {visible.map(win => <WindowFrame key={win.id} win={win} title={titles[win.id] ?? apps.find(app => app.href === ws.appOf(ws.href(win)))?.label ?? "glitch"}
          focused={win.id === state.focused} maximized={narrow || win.maximized} setState={setState}>
          <WindowPage id={win.id} location={ws.href(win)} setState={setState} setTitle={setTitle} />
        </WindowFrame>)}
      </main>
      {palette && <Palette open={palette} setOpen={setPalette} state={state} titles={titles}
        focus={id => setState(state => ws.focus(state, id))}
        openLocation={href => setState(state => ws.open(state, href, desktopSize()))} />}
      <nav className="flex shrink-0 items-center gap-1 overflow-x-auto border-t bg-background/90 px-2 backdrop-blur" style={{ height: DOCK_HEIGHT }} aria-label="Dock">
        <a className="glitch mr-2 px-2 text-sm font-medium tracking-wider" href="/">glitch</a>
        <button type="button" aria-label="Open command palette" title="Open or switch (⌘K)" onClick={() => setPalette(true)}
          className="flex h-9 shrink-0 items-center gap-2 rounded-sm px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring">
          <Search className="size-4" aria-hidden="true" />
        </button>
        {apps.map(({ href, label, icon: Icon }) => {
          const windows = state.windows.filter(win => ws.appOf(ws.href(win)) === href)
          const active = focusedWin !== undefined && !focusedWin.minimized && ws.appOf(ws.href(focusedWin)) === href
          return <button key={href} type="button" title={label} aria-label={label} aria-pressed={active}
            className={`relative flex h-9 shrink-0 items-center gap-2 rounded-sm px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring ${active ? "bg-accent text-foreground" : ""}`}
            onClick={event => launch(href, event.shiftKey)}>
            <Icon className="size-4" aria-hidden="true" />
            <span className="hidden xl:inline">{label}</span>
            {windows.length > 0 && <span className="absolute inset-x-2 bottom-0.5 h-0.5 bg-primary" aria-hidden="true" />}
          </button>
        })}
        <div className="ml-auto flex shrink-0 items-center gap-3 pl-2 text-xs text-muted-foreground">
          <span data-dashboard-host className="hidden 2xl:inline">{window.location.host}</span>
          <a className="flex items-center gap-1 hover:text-foreground" href="/docs/"><BookOpen className="size-4" aria-hidden="true" /><span className="hidden sm:inline">Docs</span></a>
        </div>
      </nav>
    </div>
  </TooltipProvider>
}

const strategies = createStrategiesClient()
const itemClass = "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm data-[selected=true]:bg-accent data-[selected=true]:text-foreground"
const groupClass = "text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs"

function Palette({ open, setOpen, state, titles, focus, openLocation }: {
  open: boolean; setOpen: (open: boolean) => void; state: ws.Workspace; titles: Record<number, string>
  focus: (id: number) => void; openLocation: (href: string) => void
}) {
  const [query, setQuery] = useState("")
  const [list, setList] = useState<Strategy[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Mounted only while open, so the query starts empty and the strategy list is fresh each time.
  useEffect(() => {
    let closed = false
    strategies.list().then(
      list => { if (!closed) { setList(list); setError(null) } },
      error => { if (!closed) setError(error instanceof Error ? error.message : String(error)) },
    )
    return () => { closed = true }
  }, [])
  function run(action: () => void) { setOpen(false); action() }
  const windows = [...state.windows].sort((a, b) => b.z - a.z)
  const path = query.trim()

  // Substring, not fuzzy: a typed path must pick that exact window, and "BTC" must not match "volatility_breakout".
  return <Command.Dialog open={open} onOpenChange={setOpen} label="Open or switch windows"
    filter={(value, search) => value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0}
    overlayClassName="fixed inset-0 z-[9998] bg-black/50"
    contentClassName="fixed left-1/2 top-[15vh] z-[9999] w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden border border-primary/60 bg-background shadow-2xl">
    <Command.Input value={query} onValueChange={setQuery} placeholder="Open a page, a strategy or a window…"
      className="w-full border-b bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground" />
    <Command.List className="max-h-96 overflow-y-auto p-1">
      <Command.Empty className="px-2 py-6 text-center text-sm text-muted-foreground">No match. Type a path such as /markets/ETH-USDC.</Command.Empty>
      {path.startsWith("/") && !path.startsWith("//") && path !== "/" && <Command.Group heading="Go to" className={groupClass}>
        <Command.Item value={`go ${path}`} className={itemClass} onSelect={() => run(() => openLocation(path))}>{path}</Command.Item>
      </Command.Group>}
      {windows.length > 0 && <Command.Group heading="Windows" className={groupClass}>
        {windows.map(win => <Command.Item key={win.id} value={`window ${win.id} ${titles[win.id] ?? ""} ${ws.href(win)}`} className={itemClass}
          onSelect={() => run(() => focus(win.id))}>
          <span className="text-foreground">{titles[win.id] ?? ws.href(win)}</span>
          <span className="ml-auto truncate font-mono text-xs">{ws.href(win)}{win.minimized ? " · minimized" : ""}</span>
        </Command.Item>)}
      </Command.Group>}
      <Command.Group heading="Open" className={groupClass}>
        {apps.map(({ href, label, icon: Icon }) => <Command.Item key={href} value={`open ${label} ${href}`} className={itemClass}
          onSelect={() => run(() => openLocation(href))}><Icon className="size-4" aria-hidden="true" />{label}</Command.Item>)}
        {dataPages.map(([key, label]) => <Command.Item key={key} value={`open data ${label} /data/${key}`} className={itemClass}
          onSelect={() => run(() => openLocation(`/data/${key}`))}><Database className="size-4" aria-hidden="true" />Data · {label}</Command.Item>)}
        {/* The Services app itself is listed above; its other tabs get their own entries. */}
        {servicePages.filter(([key]) => key !== "services").map(([key, label, href]) => <Command.Item key={key} value={`open services ${label} ${href}`}
          className={itemClass} onSelect={() => run(() => openLocation(href))}><Container className="size-4" aria-hidden="true" />Services · {label}</Command.Item>)}
      </Command.Group>
      <Command.Group heading="Strategies" className={groupClass}>
        {error && <p className="px-2 py-1.5 text-xs text-destructive">Strategies did not load: {error}</p>}
        {list?.map(strategy => <Command.Item key={strategy.id} value={`strategy ${strategy.name} ${strategy.id}`} className={itemClass}
          onSelect={() => run(() => openLocation(strategyHref(strategy.id)))}>
          <FileCode className="size-4" aria-hidden="true" />{strategy.name}
        </Command.Item>)}
        {list?.filter(strategy => !strategy.read_only).map(strategy => <Command.Item key={`edit-${strategy.id}`}
          value={`edit editor ${strategy.name} ${strategy.id}`} className={itemClass}
          onSelect={() => run(() => openLocation(`${strategyHref(strategy.id)}?tab=editor`))}>
          <FileCode className="size-4" aria-hidden="true" />Edit {strategy.name}
        </Command.Item>)}
      </Command.Group>
    </Command.List>
  </Command.Dialog>
}

type SetState = (change: (state: ws.Workspace) => ws.Workspace) => void

function WindowPage({ id, location, setState, setTitle }: {
  id: number; location: string; setState: SetState; setTitle: (id: number, title: string) => void
}) {
  const navigate = useCallback((href: string) => setState(state => ws.follow(state, id, href, desktopSize())), [id, setState])
  const onTitle = useCallback((title: string) => setTitle(id, title), [id, setTitle])
  return <Page location={location} navigate={navigate} onTitle={onTitle} />
}

function WindowFrame({ win, title, focused, maximized, setState, children }: {
  win: ws.Win; title: string; focused: boolean; maximized: boolean; setState: SetState; children: ReactNode
}) {
  const frame = useRef<HTMLElement>(null)
  const [live, setLive] = useState<ws.Rect | null>(null)
  const rect = live ?? win

  // Drag and resize move this frame only; the workspace state updates once, on release.
  function track(event: ReactPointerEvent, mode: "move" | "resize") {
    if (event.button !== 0 || maximized) return
    event.preventDefault()
    const start = { px: event.clientX, py: event.clientY, ...rect }
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    let latest: ws.Rect = rect
    const move = (e: PointerEvent) => {
      const dx = e.clientX - start.px, dy = e.clientY - start.py
      latest = mode === "move"
        ? { x: start.x + dx, y: start.y + dy, w: start.w, h: start.h }
        : { x: start.x, y: start.y, w: Math.max(ws.MIN_W, start.w + dx), h: Math.max(ws.MIN_H, start.h + dy) }
      setLive(latest)
    }
    const up = () => {
      target.removeEventListener("pointermove", move as EventListener)
      target.removeEventListener("pointerup", up)
      target.removeEventListener("pointercancel", up)
      setLive(null)
      setState(state => ws.place(state, win.id, latest, desktopSize()))
    }
    target.addEventListener("pointermove", move as EventListener)
    target.addEventListener("pointerup", up)
    target.addEventListener("pointercancel", up)
  }

  const style = maximized ? { inset: 0, zIndex: win.z } : { left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: win.z }

  return <section ref={frame} aria-label={title} style={style}
    className={`grid-bg absolute flex flex-col overflow-hidden border shadow-2xl ${focused ? "border-primary/60" : "border-border opacity-95"}`}
    onPointerDownCapture={() => { if (!focused) setState(state => ws.focus(state, win.id)) }}>
    <header className={`flex h-8 shrink-0 cursor-default select-none items-center gap-1 border-b px-1 text-xs ${focused ? "bg-accent" : "bg-card"}`}
      onPointerDown={event => { if ((event.target as HTMLElement).closest("button") === null) track(event, "move") }}
      onDoubleClick={event => { if ((event.target as HTMLElement).closest("button") === null) setState(state => ws.toggleMaximize(state, win.id)) }}>
      <TitleButton label="Back" disabled={win.index === 0} onClick={() => setState(state => ws.back(state, win.id))}><ArrowLeft /></TitleButton>
      <span className={`min-w-0 flex-1 truncate px-1 tracking-wide ${focused ? "text-foreground" : "text-muted-foreground"}`}>{title}</span>
      <TitleButton label="Minimize" onClick={() => setState(state => ws.minimize(state, win.id))}><Minus /></TitleButton>
      <TitleButton label={win.maximized ? "Restore" : "Maximize"} onClick={() => setState(state => ws.toggleMaximize(state, win.id))}>
        {win.maximized ? <Minimize2 /> : <Maximize2 />}
      </TitleButton>
      <TitleButton label="Close" danger onClick={() => setState(state => ws.close(state, win.id))}><X /></TitleButton>
    </header>
    <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    {!maximized && <div className="absolute right-0 bottom-0 size-3 cursor-nwse-resize" aria-hidden="true"
      onPointerDown={event => track(event, "resize")} />}
  </section>
}

function TitleButton({ label, danger, disabled, onClick, children }: {
  label: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode
}) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
    className={`grid size-6 place-items-center rounded-sm text-muted-foreground disabled:opacity-30 [&>svg]:size-3.5 hover:text-foreground ${danger ? "hover:bg-destructive/80" : "hover:bg-background"}`}>
    {children}
  </button>
}
