import type { createStrategiesClient, StrategyDetail } from "./strategies-api"

function draftKey(id: string, version: string) {
  return `glitch:strategy-draft:${id}:${version}`
}

export function readStrategyDraft(storage: Pick<Storage, "getItem">, id: string, version: string) {
  return storage.getItem(draftKey(id, version))
}

export function writeStrategyDraft(
  storage: Pick<Storage, "setItem" | "removeItem">,
  id: string,
  version: string,
  source: string,
  savedSource: string,
) {
  const key = draftKey(id, version)
  if (source === savedSource) storage.removeItem(key)
  else storage.setItem(key, source)
}

export function planEdit(next: string, current: string, replace: boolean) {
  return { refresh: replace || next !== current, edit: next !== current }
}

export function previousDrafts(storage: Pick<Storage, "getItem">, detail: StrategyDetail) {
  return detail.versions.flatMap(version => {
    if (version === detail.version) return []
    const source = readStrategyDraft(storage, detail.id, version)
    return source === null || source === detail.source ? [] : [{ version, source }]
  })
}

export function discardMatchingDraft(
  storage: Pick<Storage, "getItem" | "removeItem">,
  id: string,
  version: string,
  source: string,
) {
  const key = draftKey(id, version)
  if (storage.getItem(key) === source) storage.removeItem(key)
}

export async function saveStrategyDraft(
  api: Pick<ReturnType<typeof createStrategiesClient>, "save">,
  opened: StrategyDetail,
  source: string,
  storage: () => Pick<Storage, "removeItem" | "getItem">,
) {
  const updated = await api.save(opened.id, source, opened.version)
  try {
    discardMatchingDraft(storage(), opened.id, opened.version, source)
    return { updated, draftUnavailable: false }
  } catch {
    return { updated, draftUnavailable: true }
  }
}
