import { LivePaper } from "./live-paper"
import { FeatureNotice } from "./availability"
import { useFeatures } from "./lib/availability"
import { HypothesisDrafts, RunNotes } from "./research-notes"
import { useEffect, useState, type FormEvent } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { LabPage } from "./lab-page"
import { RouteTabs } from "./route-tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { activeRun, createStrategiesClient, strategyHref, type Backtest, type Id, type RunEntry, type Strategy, type StrategyDetail } from "@/lib/strategies-api"
import { RunStatus, StrategyResult } from "./strategy-results"
import { PerformanceRadar } from "./performance-radar"
import { readStrategyDraft, writeStrategyDraft } from "@/lib/strategy-draft"
import { allTemplates } from "@/lib/strategy-templates"
import { STRATEGY_EVENT, type StrategyEvent } from "./strategy-editor"

const api = createStrategiesClient()
function storedDraft(id: string, version: string) {
  try { return readStrategyDraft(window.localStorage, id, version) }
  catch (error) { console.warn(`Strategy drafts are unavailable: ${errorText(error)}`); return null }
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function Failure({ error }: { error: string | null }) {
  return error && <Alert variant="destructive" role="alert">
    <AlertTitle>Strategy request failed</AlertTitle>
    <AlertDescription>{error}</AlertDescription>
  </Alert>
}

function Options({ id, value, onChange, options, placeholder }: {
  id: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; placeholder: string
}) {
  return <Select value={value} onValueChange={onChange}>
    <SelectTrigger id={id} className="w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
  </Select>
}

function StrategyList({ navigate }: { navigate: (href: string) => void }) {
  const [strategies, setStrategies] = useState<Strategy[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [template, setTemplate] = useState("Block starter")
  const [creating, setCreating] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let closed = false
    api.list().then(list => { if (!closed) setStrategies(list) }, error => { if (!closed) setLoadError(errorText(error)) })
    return () => { closed = true }
  }, [retry])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim()
    if (!name) { setError("Enter a name."); return }
    const source = allTemplates[template]
    if (!source) throw new Error(`unknown template ${template}`)
    setCreating(true)
    setError(null)
    try {
      const id = await api.create(name, source)
      navigate(strategyHref(id))
      navigate(`${strategyHref(id)}?tab=editor`)
    }
    catch (error) { setError(errorText(error)); setCreating(false) }
  }

  return <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
    <Card>
      <CardHeader><CardTitle>New strategy</CardTitle><CardDescription>Start with a trading rule or choose Flat baseline to build your own.</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={create}>
          <label className="grid gap-2 text-sm font-medium">Name<Input name="name" required disabled={creating} /></label>
          <div className="grid gap-2 text-sm font-medium">
            <label htmlFor="strategy-template">Template</label>
            <Options id="strategy-template" value={template} onChange={setTemplate} placeholder="Select a template"
              options={Object.keys(allTemplates).map(name => ({ value: name, label: name }))} />
          </div>
          <Failure error={error} />
          <Button type="submit" className="justify-self-start" disabled={creating}>{creating ? "Creating…" : "Create strategy"}</Button>
        </form>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>Saved strategies</CardTitle></CardHeader>
      <CardContent className="grid gap-2">
        <Failure error={loadError} />
        {loadError && <Button type="button" variant="outline" onClick={() => { setLoadError(null); setRetry(value => value + 1) }}>Retry list</Button>}
        {!strategies && !loadError && <Skeleton className="h-16" />}
        {strategies?.length === 0 && <p className="text-sm text-muted-foreground">No strategies saved yet.</p>}
        {strategies?.map(strategy => <Button key={strategy.id} variant="outline" className="h-auto justify-start whitespace-normal" asChild>
          <a href={strategyHref(strategy.id)}>{strategy.name}{strategy.read_only && <Badge variant="outline" className="ml-auto">Read-only</Badge>}</a>
        </Button>)}
      </CardContent>
    </Card>
  </div>
}

function useRunHistory(id: string | null, revision: number) {
  const [runs, setRuns] = useState<RunEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let closed = false
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      if (!id) return
      try {
        const list = await api.runs(id)
        if (closed) return
        setRuns(list.toSorted((a, b) => b.trial_number - a.trial_number))
        setError(null)
        if (!list.some(run => activeRun(run.state))) return
      } catch (error) {
        if (closed) return
        setError(errorText(error))
        return
      }
      timer = setTimeout(load, 2000)
    }
    void load()
    return () => { closed = true; clearTimeout(timer) }
  }, [id, revision])

  return { runs, error }
}

function useRunDetail(id: string, revision: number) {
  const [run, setRun] = useState<Backtest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!id) return
    let closed = false
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const result = await api.run(id)
        if (closed) return
        setRun(result)
        setError(null)
        if (activeRun(result.state)) timer = setTimeout(load, 2000)
      } catch (error) {
        if (!closed) setError(errorText(error))
      }
    }
    void load()
    return () => { closed = true; clearTimeout(timer) }
  }, [id, revision, retry])

  return { run, error, retry: () => setRetry(value => value + 1) }
}

function RunPanel({ id, result, cancel, busy }: { id: string; result: ReturnType<typeof useRunDetail>; cancel: () => void; busy: boolean }) {
  const { run, error, retry } = result
  return <div className="grid min-w-0 content-start gap-2">
    <Failure error={error} />
    {error && <Button type="button" variant="outline" onClick={retry}>Retry run detail</Button>}
    {!run && !error && <Skeleton className="h-32" />}
    {run && <>
      {activeRun(run.state) && <Button type="button" variant="outline" disabled={busy || Boolean(error)} onClick={cancel} className="justify-self-start">Cancel trial #{run.trial_number}</Button>}
      <StrategyResult run={run} />
      <RunNotes id={id} />
    </>}
  </div>
}

function RunResults({ primary, comparison, revision, busy, cancel }: {
  primary: string; comparison: string; revision: number; busy: boolean; cancel: (id: string) => void
}) {
  const first = useRunDetail(primary, revision)
  const second = useRunDetail(comparison, revision)
  const runs = [first.run, second.run].filter((run): run is Backtest => run?.state === "done" && Boolean(run.summary?.metrics?.length))
  return <>
    {runs.length > 0 && <PerformanceRadar runs={runs} />}
    <div className={comparison ? "grid min-w-0 gap-4 lg:grid-cols-2" : "grid min-w-0 gap-4"}>
      <RunPanel id={primary} result={first} busy={busy} cancel={() => cancel(primary)} />
      {comparison && <RunPanel id={comparison} result={second} busy={busy} cancel={() => cancel(comparison)} />}
    </div>
  </>
}

function StrategyWorkspace({ id, tab, navigate }: { id: string; tab: string; navigate: (href: string) => void }) {
  const [detail, setDetail] = useState<StrategyDetail | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [version, setVersion] = useState("")
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState("")
  const [comparison, setComparison] = useState("")
  const { runs, error: historyError } = useRunHistory(tab === "evidence" ? id : null, revision)

  useEffect(() => {
    let closed = false
    async function load() {
      try {
        const detail = await api.detail(id)
        if (closed) return
        setDraft(detail.read_only ? null : storedDraft(id, detail.version))
        setVersion(detail.version)
        setDetail(detail)
        setLoadError(null)
      } catch (error) {
        if (!closed) setLoadError(errorText(error))
      }
    }
    void load()
    return () => { closed = true }
  }, [id, retry])

  async function action(operation: () => Promise<void>) {
    setBusy(true)
    setError(null)
    setNotice("")
    try { await operation() }
    catch (error) { setError(errorText(error)) }
    finally { setBusy(false) }
  }

  const dirty = Boolean(detail && draft !== null && draft !== detail.source)
  const historical = Boolean(detail && version !== detail.version)

  useEffect(() => {
    function changed(event: Event) {
      const { id: changedId, saved } = (event as StrategyEvent).detail
      if (changedId !== id) return
      if (saved) setRetry(value => value + 1)
      else if (detail) setDraft(storedDraft(id, detail.version))
    }
    window.addEventListener(STRATEGY_EVENT, changed)
    return () => window.removeEventListener(STRATEGY_EVENT, changed)
  }, [id, detail])

  const runOptions = (runs ?? []).map(run => ({
    value: String(run.id), label: `#${run.trial_number} · ${run.state}`,
  }))
  const primary = selected || runOptions[0]?.value || ""

  function cancel(run: Id) {
    void action(async () => {
      const result = await api.cancel(run)
      setNotice(result === "cancelled" ? "Backtest cancelled." : "Cancellation requested.")
      setRevision(value => value + 1)
    })
  }

  return <>
    <div className="flex flex-wrap gap-x-4">
      <Button variant="link" className="px-0" asChild><a href="/strategies">All strategies</a></Button>
      {tab === "paper" && <Button variant="link" className="px-0" asChild><a href="/portfolio">Open paper portfolio</a></Button>}
    </div>
    <Failure error={loadError ?? error} />
    {loadError && <Button variant="outline" onClick={() => { setLoadError(null); setRetry(value => value + 1) }}>Retry strategy</Button>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {!detail && !loadError && <Skeleton className="h-64" />}
    {detail && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="break-all text-xl font-semibold">{detail.name}</h2>
        {!detail.read_only && <Dialog>
          <DialogTrigger asChild><Button variant="outline" disabled={busy}>Archive strategy</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Archive {detail.name}?</DialogTitle>
              <DialogDescription>Removes the strategy from the active list. Unsaved edits in this editor will be lost.</DialogDescription></DialogHeader>
            <DialogFooter>
              <DialogClose asChild><Button variant="outline">Keep strategy</Button></DialogClose>
              <DialogClose asChild><Button variant="destructive" onClick={() => void action(async () => {
                await api.remove(id)
                try { writeStrategyDraft(window.localStorage, id, detail.version, detail.source, detail.source) }
                catch (error) { console.warn(`Could not clear the strategy draft: ${errorText(error)}`) }
                navigate("/strategies")
              })}>Archive</Button></DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
      </div>
      <RouteTabs label="Strategy" active={tab} navigate={navigate} tabs={[
        { key: "code", label: "Code", href: strategyHref(id) },
        { key: "paper", label: "Paper runner", href: `${strategyHref(id)}?tab=paper` },
        { key: "backtests", label: "Backtests", status: "soon", href: `${strategyHref(id)}?tab=backtests` },
        { key: "evidence", label: "Evidence", href: `${strategyHref(id)}?tab=evidence` },
      ]} />
      {tab === "paper" && <LivePaper id={id} />}
      {tab === "code" && (
        <div className="grid min-w-0 items-start gap-4 md:grid-cols-[11rem_minmax(0,1fr)]">
          <Card>
            <CardHeader><CardTitle>Versions</CardTitle></CardHeader>
            <CardContent className="flex max-h-56 flex-wrap gap-1 overflow-auto md:grid md:max-h-[30rem]">
              {[detail.version, ...detail.versions.filter(hash => hash !== detail.version)].map(hash =>
                <Button key={hash} variant={hash === version ? "secondary" : "ghost"} size="sm"
                  className="justify-start font-mono" aria-pressed={hash === version} title={hash} disabled={busy}
                  onClick={() => setVersion(hash)}>
                  {hash.slice(0, 12)}{hash === detail.version && <span className="font-sans">Current</span>}
                </Button>
              )}
            </CardContent>
          </Card>
          <Card className="min-w-0">
            <CardHeader><CardTitle><code>strategy.py</code></CardTitle></CardHeader>
            <CardContent className="grid min-w-0 gap-4">
              {historical ? (
                <p className="text-sm text-muted-foreground">Source is available only for the current version.</p>
              ) : <>
                <p className="text-sm text-muted-foreground">
                  {detail.read_only ? "Read-only starter. Open the builder to inspect the source."
                    : dirty ? "An unsaved draft is open in the editor." : "Edit this strategy in Python or blocks."}
                </p>
                <Button className="justify-self-start" onClick={() => navigate(`${strategyHref(id)}?tab=editor`)}>Open builder</Button>
              </>}
            </CardContent>
          </Card>
        </div>
      )}
    </>}
    {detail && tab === "evidence" && <><Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">Trial history {runs && <Badge variant="outline">N = {runs.length}</Badge>}</CardTitle>
        <CardDescription>Every recorded trial counts, including failed and cancelled runs.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Failure error={historyError} />
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => setRevision(value => value + 1)}>Refresh runs</Button>
        {!runs && !historyError && <Skeleton className="h-12" />}
        {runs?.length === 0 && !primary && <p className="text-sm text-muted-foreground">No runs recorded yet.</p>}
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          {runOptions.length > 0 && <div className="grid gap-2 text-sm font-medium">
            <label htmlFor="primary-run">Run</label>
            <Options id="primary-run" value={primary} onChange={value => {
              setSelected(value)
              if (value === comparison) setComparison("")
            }} placeholder="Select a trial" options={runOptions} />
          </div>}
          {runOptions.length > 1 && <div className="grid gap-2 text-sm font-medium">
            <label htmlFor="comparison-run">Compare with</label>
            <Options id="comparison-run" value={comparison} onChange={setComparison}
              placeholder="Select a second trial" options={runOptions.filter(option => option.value !== primary)} />
            {comparison && <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setComparison("")}>Clear comparison</Button>}
          </div>}
        </div>
        {runs?.some(run => activeRun(run.state)) && <ul className="flex flex-wrap gap-3 text-sm" aria-label="Active trials">
          {runs.filter(run => activeRun(run.state)).map(run => <li key={run.id}>
            <Button type="button" variant="outline" size="sm" onClick={() => { setSelected(String(run.id)); if (comparison === String(run.id)) setComparison("") }}>
              Trial #{run.trial_number} <RunStatus state={run.state} />
            </Button>
          </li>)}
        </ul>}
      </CardContent>
    </Card>
    {primary && <RunResults key={`${primary}/${comparison}`} primary={primary}
      comparison={comparison === primary ? "" : comparison} revision={revision} busy={busy} cancel={cancel} />}
    <LabPage path="/runs" strategyId={id} />
    </>}
  </>
}

export function StrategiesPage({ id, params, navigate }: {
  id: string | null
  params: URLSearchParams
  navigate: (href: string) => void
}) {
  const features = useFeatures()
  const dashboard = features.strategies === "ready"
  const view = params.get("view")
  const tab = params.get("tab")
  if (id !== null && tab === "backtests") return <>
    <Button variant="link" className="justify-self-start px-0" asChild><a href={strategyHref(id)}>Open strategy</a></Button>
    <FeatureNotice label="Backtests" status="soon" />
  </>
  if (id !== null) return <StrategyWorkspace key={id} id={id} tab={tab === "evidence" || tab === "paper" ? tab : "code"} navigate={navigate} />
  const catalog = view === "gates" || view === "backtests" || view === "runs" ? view : "all"
  return <>
    <RouteTabs label="Strategy catalog" active={catalog} navigate={navigate} tabs={[
      { key: "all", label: "All strategies", href: "/strategies" },
      { key: "backtests", label: "Backtests", status: "soon", href: "/strategies?view=backtests" },
      { key: "runs", label: "Run history", href: "/strategies?view=runs" },
      { key: "gates", label: features.lab === "ready" ? "Gate status" : "Hypotheses", href: "/strategies?view=gates" },
    ]} />
    {catalog === "all" ? <>
      {dashboard ? <StrategyList navigate={navigate} /> : <FeatureNotice label="Strategy editor" status={features.strategies} />}
      <LabPage key="studies" path="/studies" />
    </> : catalog === "backtests" ? <FeatureNotice label="Backtests" status="soon" />
      : catalog === "gates" ? <>{dashboard && <HypothesisDrafts />}<LabPage key="gates" path="/funnel" /></>
      : <>{dashboard && <DashboardHistory />}{features.lab === "ready" && <h2 className="text-lg font-semibold">Lab runs</h2>}
        <LabPage key="runs" path="/runs" />
        {features.lab === "ready" && (features.compare !== "ready"
          ? <FeatureNotice label="Archived Lab comparison" status={features.compare} />
          : params.get("report") === "compare"
          ? <LabPage key="compare" path="/compare" />
          : <a className="justify-self-start text-sm underline" href="/strategies?view=runs&report=compare">Archived Lab comparison</a>)}
      </>}
  </>
}

function DashboardHistory() {
  const [strategies, setStrategies] = useState<Strategy[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [selected, setSelected] = useState("")
  useEffect(() => {
    let closed = false
    void api.list().then(list => {
      if (!closed) setStrategies(list)
    }, error => {
      if (!closed) setFailure(errorText(error))
    })
    return () => { closed = true }
  }, [])
  const id = selected || strategies?.[0]?.id || ""
  return <Card>
    <CardHeader><CardTitle>Recorded trials</CardTitle></CardHeader>
    <CardContent className="grid gap-3">
      <Failure error={failure} />
      {!failure && !strategies && <Skeleton className="h-12" />}
      {strategies?.length === 0 && <p>No saved strategies.</p>}
      {id && <>
        <label htmlFor="backtest-strategy" className="text-sm">Strategy</label>
        <Options id="backtest-strategy" value={id} onChange={setSelected} placeholder="Select a strategy"
          options={(strategies ?? []).map(strategy => ({ value: strategy.id, label: strategy.name }))} />
        <DashboardRunList key={id} id={id} />
      </>}
    </CardContent>
  </Card>
}

function DashboardRunList({ id }: { id: string }) {
  const { runs, error } = useRunHistory(id, 0)
  return <>
    <Failure error={error} />
    {!runs && !error && <Skeleton className="h-12" />}
    {runs?.length === 0 && <p>No backtests recorded.</p>}
    {runs?.map(run => <div key={run.id} className="flex items-center gap-2 text-sm">
      <span>Trial #{run.trial_number}</span><RunStatus state={run.state} />
    </div>)}
    <a className="justify-self-start text-sm underline" href={`${strategyHref(id)}?tab=evidence`}>Compare recorded runs</a>
  </>
}
