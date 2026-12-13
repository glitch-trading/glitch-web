import { useEffect, useState } from "react"
import { createStrategiesClient, type BacktestArchive } from "./lib/strategies-api"

const api = createStrategiesClient()

export function useBacktestArchives() {
  const [feeds, setFeeds] = useState<BacktestArchive[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    api.archives(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      archives => { if (!controller.signal.aborted) setFeeds(archives) },
      failure => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure))
      },
    )
    return () => controller.abort()
  }, [revision])
  function refresh() {
    setFeeds(null)
    setError(null)
    setRevision(value => value + 1)
  }
  const label = error ? "Archives unavailable" : !feeds ? "Checking archives…" : feeds.length ? "Configure backtest" : "Backtest · Coming soon"
  return { feeds, error, label, refresh }
}
