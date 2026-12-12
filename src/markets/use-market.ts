import { useCallback, useEffect, useState } from "react"

type Result<T> = { data: T | null; error: string | null }

export function useMarket<T>(
  path: string | null, read: (path: string, signal: AbortSignal) => Promise<T>, interval = 5000,
): Result<T> & { reload: () => void } {
  const [result, setResult] = useState<{ path: string; value: Result<T> }>()
  // Bumped after a write, so the caller sees its change without waiting for the next poll.
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    if (!path) return
    const requestPath = path
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
        const data = await read(requestPath, signal)
        if (!controller.signal.aborted) setResult({ path: requestPath, value: { data, error: null } })
      } catch (error) {
        if (!controller.signal.aborted) setResult({
          path: requestPath, value: { data: null, error: error instanceof Error ? error.message : "Market data request failed." },
        })
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, interval)
      }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, read, interval, nonce])
  const reload = useCallback(() => setNonce(value => value + 1), [])
  return { ...(path && result?.path === path ? result.value : { data: null, error: null }), reload }
}

// Several venues polled together, for panels that draw them in one chart or one table.
// One failed venue is reported on its own and never hides the others.
export function useMarkets<T>(
  paths: string[], read: (path: string, signal: AbortSignal) => Promise<T>, interval = 5000,
): Record<string, Result<T>> {
  const key = paths.join("\n")
  const [result, setResult] = useState<{ key: string; value: Record<string, Result<T>> }>()
  useEffect(() => {
    if (!key) return
    const requestPaths = key.split("\n")
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
      const settled = await Promise.allSettled(requestPaths.map(path => read(path, signal)))
      if (controller.signal.aborted) return
      setResult({
        key, value: Object.fromEntries(settled.map((outcome, i) => [requestPaths[i], outcome.status === "fulfilled"
          ? { data: outcome.value, error: null }
          : { data: null, error: outcome.reason instanceof Error ? outcome.reason.message : "Market data request failed." }])),
      })
      timer = setTimeout(poll, interval)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [key, read, interval])
  return result?.key === key ? result.value : {}
}
