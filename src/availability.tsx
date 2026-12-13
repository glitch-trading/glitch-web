import { useEffect, useState, type ReactNode } from "react"
import { checkFeature, endpoints, featureStatus, Features, statusLabel, type Availability, type Endpoint, type Status } from "./lib/availability"

export function FeatureProvider({ children }: { children: ReactNode }) {
  const [features, setFeatures] = useState<Availability>({})
  useEffect(() => {
    const controller = new AbortController()
    async function check(feature: Endpoint) {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
      let result: Availability
      try {
        result = await checkFeature(feature, signal)
      } catch (error) {
        if (controller.signal.aborted) return
        console.warn(`Could not check ${feature}`, error)
        result = featureStatus(feature, "offline")
      }
      if (controller.signal.aborted) return
      setFeatures(current => ({ ...current, ...result }))
      if (result.lab === "ready") void check("compare")
      if (result.containers === "ready") void check("terminal")
    }
    for (const feature of Object.keys(endpoints) as Endpoint[]) {
      if (feature !== "compare" && feature !== "terminal") void check(feature)
    }
    return () => controller.abort()
  }, [])
  return <Features value={features}>{children}</Features>
}

export function FeatureNotice({ label, status }: { label: string; status?: Status }) {
  return <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border px-4 py-3 text-sm">
    <span>{label}</span>
    <span className="text-xs text-muted-foreground">{statusLabel(status)}</span>
    {status === "offline" && <button type="button" className="underline" onClick={() => window.location.reload()}>Reconnect</button>}
  </div>
}
