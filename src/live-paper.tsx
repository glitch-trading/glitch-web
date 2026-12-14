import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createPaperClient, PaperRequestError, previewMatches, type PaperPreview, type PaperState } from "@/lib/live-paper"
import { strategyHref } from "@/lib/strategies-api"

function PreviewDetails({ preview, strategyId, currentVersion }: {
	preview: PaperPreview
	strategyId: string
	currentVersion: string
}) {
	function blockers(items: PaperPreview["blockers"]) {
		return items.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">
			{items.map(({ message, block_id }, index) => <li key={index}>
				{message}
				{block_id && (currentVersion === preview.version
					? <> <a className="underline" href={`${strategyHref(strategyId)}?tab=editor&block=${encodeURIComponent(block_id)}&version=${preview.version}`}>Open block {block_id}</a></>
					: <> (block {block_id} in previewed version)</>)}
			</li>)}
		</ul>
	}

	return <section aria-label="Strategy preview" className="grid gap-3 border-t pt-4">
		<h3 className="font-semibold">{preview.ready ? "Preview ready" : "Preview blocked"}</h3>
		<dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
			{[
				["Strategy version", preview.version],
				["Plan digest", preview.plan_digest],
				["Catalog revision", preview.catalog_revision],
				["Settings revision", preview.revision],
				["Account aliases", preview.settings.account_aliases.join(", ") || "None"],
				["Paper capital", preview.settings.paper_capital],
				["Leverage cap", preview.settings.leverage_cap],
				["Daily loss limit", preview.settings.daily_loss_limit],
				["Expires", new Date(preview.expires_at).toISOString()],
			].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt>
				<dd className="break-all font-mono">{value}</dd></div>)}
		</dl>
		{blockers(preview.blockers)}
		{preview.groups.map(group => <section key={group.id} className="grid gap-2 border-t pt-3">
			<h4 className="font-semibold">Group {group.id}</h4>
			<p className="text-sm">{group.sizing_basis}</p>
			{group.legs.map(leg => <div key={leg.id} className="grid gap-2 rounded-md border p-3">
				<p className="break-words font-medium">{leg.instrument} · {leg.destination}</p>
				<dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
					{[
						["Direction", leg.direction],
						["Account requirement", leg.account_requirement],
						["Required inputs", leg.required_inputs.join(", ") || "None"],
						[leg.quantity?.kind === "indicative" ? "Indicative estimate" : "Executable quantity", leg.quantity?.amount],
						["Estimated cash", leg.cash], ["Estimated margin", leg.margin], ["Fees", leg.fees],
						["Conversion source", leg.conversion_source],
					].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt>
						<dd className="break-words">{value ?? "Unavailable"}</dd></div>)}
				</dl>
				{blockers(leg.blockers)}
			</div>)}
		</section>)}
	</section>
}

export function LivePaper({ id }: { id: string }) {
	const api = useMemo(() => createPaperClient(id), [id])
	const [state, setState] = useState<PaperState | null>(null)
	const [preview, setPreview] = useState<PaperPreview | null>(null)
	const [busy, setBusy] = useState(false)
	const [checking, setChecking] = useState(false)
	const [error, setError] = useState("")
	const [loadError, setLoadError] = useState("")
	const [notice, setNotice] = useState("")
	const [expired, setExpired] = useState(false)
	const operation = useRef(0)
	const pending = useRef(false)

	useEffect(() => {
		let closed = false
		let readingEpoch: number | undefined
		async function refresh(recheck = false) {
			if (pending.current || (!recheck && readingEpoch === operation.current)) return
			const epoch = ++operation.current
			readingEpoch = epoch
			if (recheck) setChecking(true)
			try {
				const result = await api.state()
				if (!closed && epoch === operation.current) {
					setState(result)
					setLoadError("")
				}
			} catch (error) {
				if (!closed && epoch === operation.current) {
					setState(null)
					setLoadError(error instanceof Error ? error.message : "Could not load the paper runner.")
				}
			} finally {
				if (readingEpoch === epoch) readingEpoch = undefined
				if (!closed && epoch === operation.current) setChecking(false)
			}
		}
		const recheck = () => void refresh(true)
		void refresh()
		const interval = window.setInterval(() => void refresh(), 5000)
		window.addEventListener("online", recheck)
		window.addEventListener("focus", recheck)
		return () => {
			closed = true
			window.clearInterval(interval)
			window.removeEventListener("online", recheck)
			window.removeEventListener("focus", recheck)
		}
	}, [api])

	useEffect(() => {
		if (!preview) return
		const remaining = preview.expires_at - Date.now()
		const timeout = window.setTimeout(() => setExpired(true), Math.max(0, Math.min(remaining, 2_147_483_647)))
		return () => window.clearTimeout(timeout)
	}, [preview])

	async function act(action: () => Promise<void>) {
		if (pending.current) return
		pending.current = true
		operation.current++
		setChecking(false)
		setBusy(true)
		setError("")
		setNotice("")
		try {
			await action()
		} catch (error) {
			setError(error instanceof Error ? error.message : "Paper runner action failed.")
		} finally {
			pending.current = false
			setBusy(false)
		}
	}

	async function refreshPreview(previous?: PaperPreview) {
		setPreview(null)
		const next = await api.preview()
		setState(await api.state())
		setExpired(next.expires_at <= Date.now())
		setPreview(next)
		if (previous) {
			const changes = [
				next.version !== previous.version && "saved strategy version",
				next.plan_digest !== previous.plan_digest && "plan",
				next.catalog_revision !== previous.catalog_revision && "catalog",
				next.revision !== previous.revision && "runner settings",
				JSON.stringify(next.groups) !== JSON.stringify(previous.groups) && "leg details",
				(JSON.stringify(next.blockers) !== JSON.stringify(previous.blockers) || next.ready !== previous.ready) && "readiness",
			].filter(Boolean)
			setNotice(changes.length ? `Preview refreshed. Changed: ${changes.join(", ")}.`
				: "Preview refreshed with a new expiry.")
		}
	}

	function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (!state) return
		const form = new FormData(event.currentTarget)
		const text = (key: string) => String(form.get(key) ?? "").trim()
		void act(async () => {
			setPreview(null)
			try {
				setState(await api.save({
					account_aliases: text("account_aliases").split(",").map(alias => alias.trim()).filter(Boolean),
					paper_capital: text("paper_capital"),
					leverage_cap: text("leverage_cap"),
					daily_loss_limit: text("daily_loss_limit"),
				}, state.revision))
				setNotice("Runner settings saved.")
			} catch (error) {
				if (error instanceof PaperRequestError && error.status === 409) setState(await api.state())
				throw error
			}
		})
	}

	async function start(quote: PaperPreview) {
		if (quote.expires_at <= Date.now()) {
			await refreshPreview(quote)
			return
		}
		setPreview(null)
		try {
			const receipt = await api.start(quote.ref)
			if (receipt.version !== quote.version) throw new Error("The start receipt returned a different strategy version.")
		} catch (error) {
			if (error instanceof PaperRequestError && [400, 409, 410, 422].includes(error.status)) {
				try {
					await refreshPreview(quote)
				} catch (refreshError) {
					throw new Error("Start was rejected and the preview could not refresh. Preview the saved plan to try again.", {
						cause: refreshError,
					})
				}
				setError("Start was rejected. Review the refreshed preview before starting.")
				return
			}
			setState(null)
			throw error
		}
		setState(null)
		setState(await api.state())
		setNotice("Paper session started.")
	}

	const stale = !!(preview && state && !previewMatches(state, preview))
	return <section className="grid min-w-0 gap-4" aria-label="Paper runner">
		<h2 className="text-lg font-semibold">Paper runner</h2>
		<p className="text-sm text-muted-foreground">Real execution is unavailable.</p>
		{(error || loadError) && <p role="alert" className="text-sm">{error || loadError}</p>}
		{notice && <p role="status" className="text-sm">{notice}</p>}
		{!state && !error && !loadError && <p role="status">Loading runner…</p>}
		{state && <>
			<div className="grid gap-1 text-sm">
				<p>Saved version <code className="break-all">{state.version}</code></p>
				<p>{state.active ? <>Running version <code className="break-all">{state.active.version}</code></> : "No active paper session."}</p>
			</div>
			<form key={state.revision} className="grid gap-3" onSubmit={save}>
				<fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
					<label className="grid gap-1 text-sm">Account aliases (comma separated)
						<Input name="account_aliases" defaultValue={state.settings.account_aliases.join(", ")} maxLength={2624} />
					</label>
					{([
						["paper_capital", "Paper capital"],
						["leverage_cap", "Leverage cap"],
						["daily_loss_limit", "Daily loss limit"],
					] as const).map(([field, label]) => <label key={field} className="grid gap-1 text-sm">{label}
						<Input name={field} defaultValue={state.settings[field]} inputMode="decimal" maxLength={28} required />
					</label>)}
				</fieldset>
				<div className="flex flex-wrap gap-2">
					<Button type="submit" variant="outline" disabled={busy}>Save settings</Button>
					<Button type="button" variant="outline" disabled={busy}
						onClick={() => void act(() => refreshPreview(preview ?? undefined))}>Preview saved plan</Button>
					{state.active && <Button type="button" variant="outline" disabled={busy} onClick={() => {
						const active = state.active
						if (active) void act(async () => {
							setState(await api.stop(active.id))
							setPreview(null)
							setNotice("Paper session stopped.")
						})
					}}>Stop paper session</Button>}
				</div>
			</form>
			{preview && <>
				<PreviewDetails preview={preview} strategyId={id} currentVersion={state.version} />
				{checking && <p role="status">Checking saved runner state…</p>}
				{(expired || stale) && <p role="status">Preview is out of date. Refresh it before starting.</p>}
				<Button className="justify-self-start" disabled={busy || checking || !!state.active || stale || expired || !preview.ready}
					onClick={() => void act(() => start(preview))}>Start paper session</Button>
			</>}
		</>}
	</section>
}
