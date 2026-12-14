import { strategyProblem } from "./lib/strategy-context"
import { lazy, Suspense, useEffect, useMemo, useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { createStrategiesClient, strategyHref, type StrategyDetail } from "@/lib/strategies-api"
import { parsePython, type BlockGraph, type CodeSpan } from "@/lib/strategy-blocks"
import { discardMatchingDraft, previousDrafts, saveStrategyDraft, planEdit, readStrategyDraft, writeStrategyDraft } from "@/lib/strategy-draft"
import { allTemplates } from "@/lib/strategy-templates"

const LogicEditor = lazy(() => import("./logic-editor").then(module => ({ default: module.LogicEditor })))
const PythonEditor = lazy(() => import("./python-editor").then(module => ({ default: module.PythonEditor })))
const BlockEditor = lazy(() => import("./block-editor").then(module => ({ default: module.BlockEditor })))

const api = createStrategiesClient()

export const STRATEGY_EVENT = "glitch:strategy"
export type StrategyEvent = CustomEvent<{ id: string; saved: boolean }>
function announce(id: string, saved: boolean) {
  window.dispatchEvent(new CustomEvent(STRATEGY_EVENT, { detail: { id, saved } }))
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function StrategyEditor({ id, onTitle, blockId, blockVersion }: {
  id: string; onTitle: (title: string) => void; blockId: string | null; blockVersion: string | null
}) {
  const [detail, setDetail] = useState<StrategyDetail | null>(null)
  const [source, setSource] = useState("")
  const [olderDrafts, setOlderDrafts] = useState<ReturnType<typeof previousDrafts>>([])
  const [recovered, setRecovered] = useState(false)
  const [draftUnavailable, setDraftUnavailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [graphVersion, setGraphVersion] = useState(0)
  const [selection, setSelection] = useState<string | null>(null)
  const [signals, setSignals] = useState<BlockGraph | null>(null)
  const [scope, setScope] = useState<number | null>(null)
  const [highlight, setHighlight] = useState<CodeSpan | null>(null)
  const [cursor, setCursor] = useState<{ offset: number } | null>(null)
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<"blocks" | "code" | "split">("blocks")
  const contextError = useMemo(() => strategyProblem(source), [source])
  const split = mode === "split"
  const diagram = !signals || scope !== null

  useEffect(() => { if (detail) onTitle(`${detail.name} · builder`) }, [detail, onTitle])

  useEffect(() => {
    let closed = false
    api.detail(id).then(detail => {
      if (closed) return
      let draft: string | null = null
      setOlderDrafts([])
      if (!detail.read_only && !blockId) {
        try {
          draft = readStrategyDraft(window.localStorage, id, detail.version)
          setOlderDrafts(previousDrafts(window.localStorage, detail))
        }
        catch { setDraftUnavailable(true) }
      }
      setRecovered(draft !== null && draft !== detail.source)
      const initial = draft ?? detail.source
      setSource(initial)
      refreshDiagram(initial, true)
      setScope(null)
      setCursor(null)
      setDetail(detail)
      setLoadError(null)
    }, error => { if (!closed) setLoadError(errorText(error)) })
    return () => { closed = true }
  }, [id, retry, blockId])

  function refreshDiagram(next: string, resetSelection: boolean) {
    const parsed = parsePython(next)
    if (resetSelection || (parsed.ok && !parsed.graph.nodes.some(node => node.id === selection))) setSelection(null)
    setGraphVersion(value => value + 1)
    setSignals(parsed.ok ? parsed.graph : null)
    setBlocked(false)
    setHighlight(null)
  }

  function editSource(next: string, replace = false) {
    const plan = planEdit(next, source, replace)
    if (plan.refresh) refreshDiagram(next, replace)
    if (plan.edit) edit(next)
  }

  function navigate(offset: number | null) {
    setScope(offset)
    setHighlight(null)
  }

  const readOnly = Boolean(detail?.read_only || blockId) || busy
  const dirty = Boolean(detail && source !== detail.source)

  useEffect(() => {
    if (!dirty && !blocked) return
    function confirmLeave(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", confirmLeave)
    return () => window.removeEventListener("beforeunload", confirmLeave)
  }, [dirty, blocked])

  function edit(next: string) {
    if (!detail || readOnly) return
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

  function replaceSource(next: string) {
    setScope(null)
    setCursor(null)
    editSource(next, true)
  }

  function save() {
    if (!detail || readOnly || blocked || contextError !== undefined || !dirty || !source.trim()) return
    setBusy(true)
    setError(null)
    setNotice("")
    saveStrategyDraft(api, detail, source, () => window.localStorage).then(({ updated, draftUnavailable }) => {
      setDraftUnavailable(draftUnavailable)
      setRecovered(false)
      setDetail(updated)
      setSource(updated.source)
      setNotice(`Saved version ${updated.version.slice(0, 12)}.`)
      announce(id, true)
    }, error => setError(errorText(error))).finally(() => setBusy(false))
  }

  if (loadError) return <Alert variant="destructive" role="alert" className="m-3">
    <AlertTitle>Strategy request failed</AlertTitle>
    <AlertDescription className="grid gap-2">{loadError}
      <Button variant="outline" size="sm" className="justify-self-start" onClick={() => { setLoadError(null); setRetry(value => value + 1) }}>Retry</Button>
    </AlertDescription>
  </Alert>
  if (!detail) return <Skeleton className="m-3 h-96" />

  return <div className="flex h-full min-h-[32rem] flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
      <span className="font-medium">{detail.name}</span>
      <code className="text-xs text-muted-foreground">strategy.py · {detail.version.slice(0, 12)}</code>
      {detail.read_only ? <Badge variant="outline">Read-only starter</Badge> : <Badge variant="outline">{dirty || blocked ? "Unsaved draft" : "Saved"}</Badge>}
      {notice && <span role="status" className="text-xs text-muted-foreground">{notice}</span>}
      <div role="group" aria-label="Builder view" className="flex gap-1 rounded-md border p-0.5">
        {([["blocks", "Blocks"], ["code", "Code"], ["split", "Split View"]] as const).map(([view, label]) =>
          <Button key={view} size="sm" variant={mode === view ? "secondary" : "ghost"} aria-pressed={mode === view}
            disabled={blocked && view === "code"} onClick={() => setMode(view)}>{label}</Button>)}
      </div>
      {blocked && <span role="status" className="text-xs text-danger-text">Fix block errors to update the code and save.</span>}
      <div className="ml-auto flex flex-wrap gap-2">
        {blockId && <Button asChild size="sm" variant="outline"><a href={`${strategyHref(id)}?tab=editor`}>Open editor</a></Button>}
        {!detail.read_only && !blockId && <Templates dirty={dirty || blocked} disabled={readOnly} load={replaceSource} />}
        {!detail.read_only && (dirty || blocked) && <Dialog>
          <DialogTrigger asChild><Button size="sm" variant="outline" disabled={busy}>Discard draft</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Discard unsaved edits?</DialogTitle>
              <DialogDescription>Restore the current saved version of strategy.py.</DialogDescription></DialogHeader>
            <DialogFooter>
              <DialogClose asChild><Button variant="outline">Keep editing</Button></DialogClose>
              <DialogClose asChild><Button variant="destructive" onClick={() => replaceSource(detail.source)}>Discard</Button></DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
        <Button size="sm" variant="outline" disabled>Backtest · Coming soon</Button>
        {!detail.read_only && !blockId && <Button size="sm" disabled={busy || blocked || contextError !== undefined || !dirty || !source.trim()} onClick={save}>Save version</Button>}
      </div>
    </div>
    {blockId && (blockVersion !== detail.version || !signals?.nodes.some(node => node.id === blockId)) &&
      <p role="status" className="border-b px-3 py-2 text-sm">This block is unavailable in the saved strategy.</p>}
    {contextError && !detail.read_only && <p role="alert" className="border-b px-3 py-2 text-xs text-danger-text">{contextError}</p>}
    {olderDrafts.map(draft => <details key={draft.version} className="border-b px-3 py-2 text-sm">
      <summary>View local draft from {draft.version.slice(0, 12)}</summary>
      <textarea readOnly aria-label="Earlier draft" className="w-full font-mono" value={draft.source} />
      <Button size="sm" variant="outline" onClick={() => {
        try {
          discardMatchingDraft(window.localStorage, id, draft.version, draft.source)
          setOlderDrafts(previousDrafts(window.localStorage, detail))
        } catch {
          setError("Could not discard the draft. Check browser storage and try again.")
        }
      }}>Discard earlier draft</Button>
    </details>)}
    {(error || recovered || (draftUnavailable && dirty)) && <div className="grid shrink-0 gap-2 border-b p-2">
      {error && <Alert variant="destructive" role="alert"><AlertTitle>Strategy request failed</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {recovered && <Alert role="status"><AlertTitle>Local draft recovered</AlertTitle>
        <AlertDescription>Save as a new version to keep these edits in the strategy history.</AlertDescription></Alert>}
      {draftUnavailable && dirty && <Alert variant="destructive"><AlertTitle>Draft recovery is unavailable</AlertTitle>
        <AlertDescription>Save a new version before closing this window.</AlertDescription></Alert>}
    </div>}
    <div className="@container min-h-0 flex-1 p-2">
      <div className={split ? "grid h-full min-h-0 grid-rows-[minmax(26rem,3fr)_minmax(16rem,2fr)] gap-2 overflow-auto @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @4xl:grid-rows-1" : "h-full"}>
        {diagram && mode !== "code" && <section className="min-h-0 min-w-0 h-full" aria-label="Logic diagram">
          <Suspense fallback={<Skeleton className="h-full" />}>
            <LogicEditor source={source} readOnly={readOnly || blocked} onChange={next => editSource(next)} scope={scope} navigate={navigate}
              onHighlight={split ? setHighlight : undefined}
              goTo={offset => { setCursor({ offset: source.slice(0, offset).replace(/\r\n/g, "\n").length }); if (!split) setMode("code") }} />
          </Suspense>
        </section>}
        {signals && <section hidden={diagram || mode === "code"} className="h-full min-h-0 min-w-0" aria-label="Blocks">
          <Suspense fallback={<Skeleton className="h-full" />}>
            <BlockEditor key={graphVersion} focusId={blockId ? (blockVersion === detail.version ? blockId : null) : selection} onSelection={setSelection}
              graph={signals} readOnly={readOnly} onChange={next => { if (next !== source) edit(next) }}
              onHighlight={split && !diagram ? setHighlight : undefined} onOpen={navigate}
              onIssues={issues => setBlocked(issues.length > 0)} />
          </Suspense>
        </section>}
        <section hidden={mode === "blocks"} className="h-full min-h-0 min-w-0" aria-label="Code">
          <Suspense fallback={<Skeleton className="h-full" />}>
            <PythonEditor fill source={source} cursor={cursor} highlight={split && !blocked ? highlight : null}
              onChange={next => editSource(next)} readOnly={readOnly || blocked} onSave={dirty && !contextError && !blocked ? save : undefined}
              status={blocked ? "Last valid code" : detail.read_only ? "Read-only" : dirty ? "Unsaved" : "Saved"} />
          </Suspense>
        </section>
      </div>
    </div>
  </div>
}

function Templates({ dirty, disabled, load }: { dirty: boolean; disabled: boolean; load: (source: string) => void }) {
  return <Dialog>
    <DialogTrigger asChild><Button size="sm" variant="outline" disabled={disabled}>Templates</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Load a template</DialogTitle>
        <DialogDescription>{dirty ? "Choosing a template replaces your unsaved edits." : "Save a new version to keep the template."}</DialogDescription>
      </DialogHeader>
      {Object.entries(allTemplates).map(([name, source]) => <DialogClose key={name} asChild>
        <Button variant="outline" disabled={disabled} onClick={() => load(source)}>{name}</Button>
      </DialogClose>)}
    </DialogContent>
  </Dialog>
}
