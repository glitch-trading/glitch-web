import { useState, type ReactNode } from "react"
import { Check as Pass, ExternalLink, X as Fail } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useMarket } from "@/markets/use-market"
import {
  canSave, createServicesClient, endpointPlaceholders, saveGate, specHref,
  type CheckResult, type Service, type ServiceList, type TestedEndpoint,
} from "@/lib/services-api"

const api = createServicesClient()
const readServices = (_path: string, signal: AbortSignal) => api.list(signal)

const statusLabels: Record<Service["status"], string> = {
  live: "Live", degraded: "Degraded", connecting: "Connecting", blocked: "Blocked", error: "Error", disabled: "Off", unknown: "Unknown",
}

// Notes come from the server as text; these phrases name dashboard pages, so they become links.
const noteLinks: [phrase: string, href: string][] = [["Data › Feeds", "/data/feeds"]]

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function InternalLink({ href, navigate, children }: { href: string; navigate: (href: string) => void; children: ReactNode }) {
  return <a href={href} className="underline underline-offset-4" onClick={event => {
    if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    navigate(href)
  }}>{children}</a>
}

function Note({ text, navigate }: { text: string; navigate: (href: string) => void }) {
  const link = noteLinks.find(([phrase]) => text.includes(phrase))
  if (!link) return <p className="text-xs text-muted-foreground">{text}</p>
  const [phrase, href] = link
  const at = text.indexOf(phrase)
  return <p className="text-xs text-muted-foreground">
    {text.slice(0, at)}<InternalLink href={href} navigate={navigate}>{phrase}</InternalLink>{text.slice(at + phrase.length)}
  </p>
}

function groups(services: Service[]) {
  const grouped = new Map<string, Service[]>()
  for (const service of services) grouped.set(service.group, [...grouped.get(service.group) ?? [], service])
  return [...grouped]
}

export function ServicesPage({ navigate }: { navigate: (href: string) => void }) {
  const { data, error, reload } = useMarket("/api/services", readServices, 10000)
  const [editing, setEditing] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (error && !data) return <Alert variant="destructive" role="alert">
    <AlertTitle>Services unavailable</AlertTitle>
    <AlertDescription>{error}</AlertDescription>
  </Alert>
  if (!data) return <Skeleton className="h-48 w-full" aria-label="Loading services" />

  function changed(service: Service, action: "saved" | "reset") {
    setEditing(null)
    setNotice(`${service.name} ${action === "saved" ? "endpoint saved" : "reset to default"}.${service.applies === "restart" ? " Applies after restart." : ""}`)
    reload()
  }

  return <Card className="min-w-0">
    <CardHeader>
      <div className="flex flex-wrap items-center gap-2">
        <CardTitle>Services</CardTitle>
        {data.mock && <Badge variant="outline">MOCK DATA</Badge>}
        <a href={specHref(data.spec)} className="ml-auto flex items-center gap-1 text-sm underline underline-offset-4">
          Compatibility spec<ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      </div>
      <p className="text-sm text-muted-foreground">Endpoints the platform connects to. Credentials in an endpoint are hidden.</p>
    </CardHeader>
    <CardContent className="space-y-3">
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {data.services.length === 0 ? <p className="text-sm text-muted-foreground">No services reported.</p> :
        <ServiceTable list={data} editing={editing} setEditing={id => { setNotice(null); setEditing(id) }} changed={changed} navigate={navigate} />}
    </CardContent>
  </Card>
}

function ServiceTable({ list, editing, setEditing, changed, navigate }: {
  list: ServiceList; editing: string | null; setEditing: (id: string | null) => void
  changed: (service: Service, action: "saved" | "reset") => void; navigate: (href: string) => void
}) {
  return <Table aria-label="Services">
    <TableHeader>
      <TableRow>
        <TableHead>Service</TableHead><TableHead>Protocol</TableHead><TableHead>Endpoint</TableHead>
        <TableHead>Status</TableHead><TableHead><span className="sr-only">Actions</span></TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>{groups(list.services).map(([group, services]) => [
      <TableRow key={`group-${group}`} className="hover:bg-transparent">
        <TableHead scope="colgroup" colSpan={5} className="pt-4 text-xs uppercase tracking-wide text-muted-foreground">{group}</TableHead>
      </TableRow>,
      ...services.flatMap(service => [
        <TableRow key={service.id}>
          <TableHead scope="row" className="h-auto py-2 align-top whitespace-normal">
            <div className="font-medium text-foreground">{service.name}</div>
            {service.note && <Note text={service.note} navigate={navigate} />}
          </TableHead>
          <TableCell className="align-top"><Badge variant="outline" className="font-mono uppercase">{service.protocol}</Badge></TableCell>
          <TableCell className="max-w-96 align-top whitespace-normal">
            <div className="flex flex-wrap items-center gap-2">
              {service.endpoint === null ? <span className="text-muted-foreground">Not enabled</span>
                : <span className="font-mono text-xs break-all">{service.endpoint}</span>}
              {service.custom && <Badge variant="secondary">Custom</Badge>}
            </div>
            {service.applies === "restart" && <p className="text-xs text-muted-foreground">Applies after restart</p>}
          </TableCell>
          <TableCell className="align-top">
            <Badge variant={service.status === "blocked" || service.status === "error" ? "destructive"
              : service.status === "live" ? "default" : "outline"}>{statusLabels[service.status]}</Badge>
          </TableCell>
          <TableCell className="text-right align-top">
            {service.editable && <Button variant="outline" size="sm" aria-expanded={editing === service.id}
              aria-controls={`edit-${service.id}`} onClick={() => setEditing(editing === service.id ? null : service.id)}>Edit</Button>}
          </TableCell>
        </TableRow>,
        ...(editing === service.id && service.editable ? [<TableRow key={`edit-${service.id}`} id={`edit-${service.id}`} className="hover:bg-transparent">
          <TableCell colSpan={5} className="whitespace-normal">
            <EndpointForm service={service} spec={list.spec} close={() => setEditing(null)} changed={changed} />
          </TableCell>
        </TableRow>] : []),
      ]),
    ])}</TableBody>
  </Table>
}

function EndpointForm({ service, spec, close, changed }: {
  service: Service; spec: string; close: () => void; changed: (service: Service, action: "saved" | "reset") => void
}) {
  const [input, setInput] = useState("")
  const [tested, setTested] = useState<(TestedEndpoint & { result: CheckResult }) | null>(null)
  const [saveAnyway, setSaveAnyway] = useState(false)
  const [pending, setPending] = useState<"test" | "save" | "reset" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const endpoint = input.trim()
  const gate = saveGate(service.protocol, input, tested, saveAnyway)

  async function run(action: "test" | "save" | "reset") {
    setPending(action)
    setError(null)
    try {
      if (action === "test") {
        setTested(null)
        setSaveAnyway(false)
        const result = await api.check(service.id, endpoint)
        setTested({ endpoint, ok: result.ok, result })
      } else if (action === "save") {
        changed(await api.save(service.id, endpoint), "saved")
      } else {
        changed(await api.reset(service.id), "reset")
      }
    } catch (failure) {
      setError(message(failure))
    } finally {
      setPending(null)
    }
  }

  const id = `endpoint-${service.id}`
  return <form className="grid max-w-2xl gap-3 py-2" onSubmit={event => { event.preventDefault(); if (canSave(gate)) void run("save") }}>
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">New endpoint for {service.name}</label>
      <Input id={id} value={input} autoComplete="off" spellCheck={false} placeholder={endpointPlaceholders[service.protocol]}
        className="font-mono" onChange={event => { setInput(event.target.value); setSaveAnyway(false) }} />
      {service.default_endpoint !== null && <p className="text-xs text-muted-foreground">
        Default: <span className="font-mono break-all">{service.default_endpoint}</span>
      </p>}
      {service.applies === "restart" && <p className="text-xs text-muted-foreground">Applies after restart.</p>}
      {gate.kind === "test-required" && <p className="text-xs text-muted-foreground">Test this endpoint before saving.</p>}
    </div>
    {tested && tested.endpoint === endpoint && <ul aria-label="Check results" className="divide-y rounded-md border text-sm">
      {tested.result.checks.map((check, index) => <li key={index} className="flex items-start gap-2 px-3 py-2">
        {check.ok ? <Pass className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Passed" />
          : <Fail className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Failed" />}
        <span className="font-medium">{check.name}</span>
        <span className="min-w-0 break-words text-muted-foreground">{check.detail}</span>
      </li>)}
      {!tested.result.checks.length && <li className="px-3 py-2 text-muted-foreground">{tested.ok ? "Test passed." : "Test failed."}</li>}
    </ul>}
    {gate.kind === "override-required" && <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={saveAnyway} onCheckedChange={value => setSaveAnyway(value === true)} />
      Save anyway
    </label>}
    {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={!endpoint || pending !== null} onClick={() => void run("test")}>
        {pending === "test" ? "Testing…" : "Test"}
      </Button>
      <Button type="submit" size="sm" disabled={!canSave(gate) || pending !== null}>{pending === "save" ? "Saving…" : "Save"}</Button>
      {service.custom && <Button type="button" variant="outline" size="sm" disabled={pending !== null} onClick={() => void run("reset")}>
        {pending === "reset" ? "Resetting…" : "Reset to default"}
      </Button>}
      <Button type="button" variant="ghost" size="sm" onClick={close}>Cancel</Button>
      <a href={specHref(spec, service.spec)} className="ml-auto text-xs underline underline-offset-4">Requirements for this service</a>
    </div>
  </form>
}
