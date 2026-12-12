import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { createStrategiesClient, strategyHref, type StrategyDetail } from "@/lib/strategies-api"
import { parsePython, STARTER_SOURCE, type BlockGraph } from "@/lib/strategy-blocks"
import { readStrategyDraft, writeStrategyDraft } from "@/lib/strategy-draft"
import { allTemplates } from "@/lib/strategy-templates"

const PythonEditor = lazy(() => import("./python-editor").then(module => ({ default: module.PythonEditor })))
const BlockEditor = lazy(() => import("./block-editor").then(module => ({ default: module.BlockEditor })))

const api = createStrategiesClient()
// Python typed by hand is re-read as blocks once typing pauses, so the canvas does not rebuild on every key.
const PARSE_DELAY_MS = 300

// Other windows showing this strategy (its page, its backtest form) listen for drafts and saves.
export const STRATEGY_EVENT = "glitch:strategy"
export type StrategyEvent = CustomEvent<{ id: string; saved: boolean }>
function announce(id: string, saved: boolean) {
  window.dispatchEvent(new CustomEvent(STRATEGY_EVENT, { detail: { id, saved } }))
}

type Blocks = { graph: BlockGraph; key: number } | { error: string } | null

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function StrategyEditor({ id, navigate, onTitle }: { id: string; navigate: (href: string) => void; onTitle: (title: string) => void }) {
  const [detail, setDetail] = useState<StrategyDetail | null>(null)
  const [source, setSource] = useState("")
  const [recovered, setRecovered] = useState(false)
  const [draftUnavailable, setDraftUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [blocks, setBlocks] = useState<Blocks>(null)
  const [retry, setRetry] = useState(0)
  // The last source the canvas wrote. Reading it back as blocks would rebuild the canvas under the cursor.
  const fromBlocks = useRef<string | null>(null)
  const keys = useRef(0)

  useEffect(() => { if (detail) onTitle(`${detail.name} · editor`) }, [detail, onTitle])

  useEffect(() => {
    let closed = false
    api.detail(id).then(detail => {
      if (closed) return
      let draft: string | null = null
      if (!detail.read_only) {
        try { draft = readStrategyDraft(window.localStorage, id, detail.version) }
        catch { setDraftUnavailable(true) }
      }
      setRecovered(draft !== null && draft !== detail.source)
      setSource(draft ?? detail.source)
      setDetail(detail)
      setLoadError(null)
    }, error => { if (!closed) setLoadError(errorText(error)) })
    return () => { closed = true }
  }, [id, retry])

  useEffect(() => {
    if (!detail || source === fromBlocks.current) return
    const timer = setTimeout(() => {
      const parsed = parsePython(source)
      if (parsed.ok) setBlocks({ graph: parsed.graph, key: ++keys.current })
      else setBlocks({ error: parsed.message })
    }, PARSE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [detail, source])

  const readOnly = Boolean(detail?.read_only) || busy
  const dirty = Boolean(detail && source !== detail.source)

  useEffect(() => {
    if (!dirty) return
    function confirmLeave(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", confirmLeave)
    return () => window.removeEventListener("beforeunload", confirmLeave)
  }, [dirty])

  function edit(next: string) {
    if (!detail || detail.read_only || busy) return
    setSource(next)
    if (next === detail.source) setRecovered(false)
    try {
      writeStrategyDraft(window.localStorage, id, detail.version, next, detail.source)
      setDraftUnavailable(false)
    } catch {
      setDraftUnavailable(true)
    }
    announce(id, false)
  }

  function fromCanvas(next: string) {
    fromBlocks.current = next
    if (next !== source) edit(next)
  }

  function save() {
    if (!detail || detail.read_only || busy || blocked || !dirty || !source.trim()) return
    setBusy(true)
    setError(null)
    setNotice("")
    api.save(id, source).then(updated => {
      try { writeStrategyDraft(window.localStorage, id, detail.version, detail.source, detail.source) }
      catch { setDraftUnavailable(true) }
      setRecovered(false)
      setDetail(updated)
      setSource(updated.source)
      setNotice(`Saved version ${updated.version.slice(0, 12)}.`)
      announce(id, true)
    }, error => setError(errorText(error))).finally(() => setBusy(false))
  }

  const backtest = () => navigate(`${strategyHref(id)}?tab=backtests`)

  if (loadError) return <Alert variant="destructive" role="alert" className="m-3">
    <AlertTitle>Strategy request failed</AlertTitle>
    <AlertDescription className="grid gap-2">{loadError}
      <Button variant="outline" size="sm" className="justify-self-start" onClick={() => { setLoadError(null); setRetry(value => value + 1) }}>Retry</Button>
    </AlertDescription>
  </Alert>
  if (!detail) return <Skeleton className="m-3 h-96" />

  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
      <span className="font-medium">{detail.name}</span>
      <code className="text-xs text-muted-foreground">strategy.py · {detail.version.slice(0, 12)}</code>
      {detail.read_only ? <Badge variant="outline">Read-only starter</Badge> : <Badge variant="outline">{dirty ? "Unsaved draft" : "Saved"}</Badge>}
      {notice && <span role="status" className="text-xs text-muted-foreground">{notice}</span>}
      <div className="ml-auto flex flex-wrap gap-2">
        {!detail.read_only && <Templates dirty={dirty} disabled={readOnly} load={edit} />}
        {!detail.read_only && dirty && <Dialog>
          <DialogTrigger asChild><Button size="sm" variant="outline" disabled={busy}>Discard draft</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Discard unsaved edits?</DialogTitle>
              <DialogDescription>Restore the current saved version of strategy.py.</DialogDescription></DialogHeader>
            <DialogFooter>
              <DialogClose asChild><Button variant="outline">Keep editing</Button></DialogClose>
              <DialogClose asChild><Button variant="destructive" onClick={() => edit(detail.source)}>Discard</Button></DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
        <Button size="sm" variant="outline" onClick={backtest}>Backtest</Button>
        {!detail.read_only && <Button size="sm" disabled={busy || blocked || !dirty || !source.trim()} onClick={save}>Save as new version</Button>}
      </div>
    </div>
    {(error || recovered || (draftUnavailable && dirty)) && <div className="grid shrink-0 gap-2 border-b p-2">
      {error && <Alert variant="destructive" role="alert"><AlertTitle>Strategy request failed</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {recovered && <Alert role="status"><AlertTitle>Local draft recovered</AlertTitle>
        <AlertDescription>Save as a new version to keep these edits in the strategy history.</AlertDescription></Alert>}
      {draftUnavailable && dirty && <Alert variant="destructive"><AlertTitle>Draft recovery is unavailable</AlertTitle>
        <AlertDescription>Save a new version before closing this window.</AlertDescription></Alert>}
    </div>}
    <div className="grid min-h-0 flex-1 grid-rows-2 gap-2 p-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-rows-1">
      <section className="min-h-0" aria-label="Python">
        <Suspense fallback={<Skeleton className="h-full" />}>
          <PythonEditor fill source={source} onChange={edit} readOnly={readOnly} onSave={dirty ? save : undefined} onBacktest={backtest}
            status={detail.read_only ? "Read-only" : dirty ? "Unsaved" : "Saved"} />
        </Suspense>
      </section>
      <section className="min-h-0" aria-label="Blocks">
        {blocks === null ? <Skeleton className="h-full" />
          : "error" in blocks ? <Alert role="status" className="h-full content-start">
            <AlertTitle>This Python cannot be shown as blocks</AlertTitle>
            <AlertDescription className="grid gap-2">
              <span>{blocks.error}</span>
              <span>The blocks return once the Python is back in the form the block editor writes.</span>
              {!detail.read_only && <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={readOnly}
                onClick={() => edit(STARTER_SOURCE)}>Replace with block starter</Button>}
            </AlertDescription>
          </Alert>
          : <Suspense fallback={<Skeleton className="h-full" />}>
            <BlockEditor key={blocks.key} graph={blocks.graph} readOnly={readOnly} onChange={fromCanvas}
              onIssues={issues => setBlocked(issues.length > 0)} />
          </Suspense>}
      </section>
    </div>
  </div>
}

function Templates({ dirty, disabled, load }: { dirty: boolean; disabled: boolean; load: (source: string) => void }) {
  const [pending, setPending] = useState<string | null>(null)
  return <>
    {Object.keys(allTemplates).map(name => <Button key={name} size="sm" variant="ghost" disabled={disabled}
      onClick={() => { if (dirty) setPending(name); else load(allTemplates[name]) }}>{name}</Button>)}
    <Dialog open={pending !== null} onOpenChange={open => { if (!open) setPending(null) }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Replace draft with {pending}?</DialogTitle>
          <DialogDescription>This replaces the Python source currently in the editor.</DialogDescription></DialogHeader>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">Keep editing</Button></DialogClose>
          <Button onClick={() => { if (pending) load(allTemplates[pending]); setPending(null) }}>Load {pending}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}
