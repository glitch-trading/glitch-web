import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react"
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, XAxis, YAxis } from "recharts"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ChartContainer } from "@/components/ui/chart"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatAge } from "@/lib/feed-format"
import { pollFeedRequests } from "@/lib/feed-polling"
import { metrics, portfolioId, PortfolioAccessDenied, readPortfolio, type PortfolioSnapshot } from "@/lib/portfolio"

const portfolioKeys = ["account", "strategy", "group", "leg", "event"] as const
const actions = ["Pause", "Cancel", "Reduce", "Flatten", "Reconcile"]
const chart = {
	gross: { label: "Gross", color: "var(--chart-2)" },
	net: { label: "Net", color: "var(--chart-3)" },
}
const exposureSeries = ["gross", "net"] as const

function amount(value: number | null, unit: string) {
	return value === null ? "Unavailable" : `${value} ${unit}`
}

function Exposure({ data }: { data: PortfolioSnapshot }) {
	const totals = [{ instrument: "Portfolio", gross: data.totals.gross, net: data.totals.net }]
	return <section aria-label="Portfolio exposure" className="grid gap-5 lg:grid-cols-2">
		{[
			{ title: "Allocation by instrument", rows: data.allocation },
			{ title: "Gross versus net exposure", rows: totals },
		].map(({ title, rows }) => <div key={title} className="min-w-0 border-t pt-3">
			<h2 className="font-medium">{title}</h2>
			{rows.some(row => exposureSeries.some(series => row[series] !== null)) &&
				<ChartContainer config={chart} className="h-40 w-full" aria-hidden="true">
					<BarChart data={rows} accessibilityLayer={false}>
						<CartesianGrid vertical={false} />
						<XAxis dataKey="instrument" />
						<YAxis domain={[(min: number) => Math.min(min, 0), (max: number) => Math.max(max, 0)]} />
						<ReferenceLine y={0} stroke="var(--border)" />
						<Legend />
						{exposureSeries.map(series => <Bar key={series} dataKey={series} name={chart[series].label}
							fill={`var(--color-${series})`} isAnimationActive={false} />)}
					</BarChart>
				</ChartContainer>}
			<Table>
				<TableCaption>{title} in {data.currency}</TableCaption>
				<TableHeader><TableRow><TableHead scope="col">Scope</TableHead>
					{exposureSeries.map(series => <TableHead key={series} scope="col">{chart[series].label}</TableHead>)}</TableRow></TableHeader>
				<TableBody>{rows.map(row => <TableRow key={row.instrument}>
					<th scope="row" className="p-2 text-left font-normal">{row.instrument}</th>
					{exposureSeries.map(series => <TableCell key={series}>{amount(row[series], data.currency)}</TableCell>)}
				</TableRow>)}</TableBody>
			</Table>
		</div>)}
	</section>
}

type Leg = PortfolioSnapshot["groups"][number]["legs"][number]

function LegEvidence({ leg, asOf, eventId, eventHref, openEvent }: {
	leg: Leg
	asOf: string
	eventId: string | null
	eventHref: (id: string) => string
	openEvent: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
	const inputAge = leg.inputAt ? formatAge(Math.max(0, (Date.parse(asOf) - Date.parse(leg.inputAt)) / 1_000)) : "Unavailable"
	const focusEvent = useCallback((link: HTMLAnchorElement | null) => link?.focus(), [])
	return <>
		<dl className="grid grid-cols-2 gap-3">
			{[
				["Provider", leg.provider], ["Account", leg.account],
				["Target", amount(leg.target, leg.unit)], ["Confirmed", amount(leg.confirmed, leg.unit)],
				["Remaining", amount(leg.remaining, leg.unit)], ["Fill status", leg.status],
				["Input age at snapshot", inputAge], ["Settlement", leg.settlement],
				["Price", amount(leg.price, leg.priceUnit)], ["Price basis", leg.priceBasis],
			].map(([label, value]) => <div key={label} className="break-words">
				<dt className="text-muted-foreground">{label}</dt><dd>{value}</dd>
			</div>)}
		</dl>
		<h3 className="mt-5 border-t pt-3 font-medium">Event timeline</h3>
		{eventId && !leg.events.some(event => event.id === eventId) &&
			<p role="status" className="break-words py-2">Event {eventId} is unavailable in this snapshot.</p>}
		{leg.events.length === 0 ? <p className="py-2 text-muted-foreground">No recorded events.</p> :
			<ol className="divide-y">{leg.events.map(event => <li key={event.id} className="space-y-1 break-words py-3">
				<p>{event.kind}</p>
				<a href={eventHref(event.id)} onClick={openEvent} aria-current={event.id === eventId || undefined}
					ref={event.id === eventId ? focusEvent : undefined}
					className="underline underline-offset-2 focus-visible:outline-ring aria-[current=true]:font-semibold">
					Event {event.id}
				</a>
				<time className="block text-muted-foreground" dateTime={event.at}>{event.at}</time>
				{event.order && <p>Order {event.order}</p>}
				<p>{amount(event.quantity, leg.unit)} at {amount(event.price, leg.priceUnit)}</p>
			</li>)}</ol>}
	</>
}

export function PortfolioPage({ focused, params, navigate }: {
	focused: boolean
	params: URLSearchParams
	navigate: (href: string) => void
}) {
	const [account, strategy, groupId, legId, eventId] = portfolioKeys.map(key => portfolioId(params, key))
	const invalid = Array.from(params.keys()).some(key => !portfolioKeys.some(allowed => allowed === key))
		|| [account, strategy, groupId, legId, eventId].some((value, index) => value === null && params.has(portfolioKeys[index]))
		|| (groupId === null) !== (legId === null)
		|| (eventId !== null && legId === null)
	if (invalid) return <Alert variant="destructive" role="alert">
		<AlertTitle>Invalid portfolio link</AlertTitle>
		<AlertDescription><a className="underline" href="/portfolio">Open portfolio</a></AlertDescription>
	</Alert>
	return <PortfolioScope focused={focused} key={JSON.stringify([account, strategy])} account={account} strategy={strategy}
		groupId={groupId} legId={legId} eventId={eventId} navigate={navigate} />
}

function PortfolioScope({ focused, account, strategy, groupId, legId, eventId, navigate }: {
	focused: boolean
	account: string | null
	strategy: string | null
	groupId: string | null
	legId: string | null
	eventId: string | null
	navigate: (href: string) => void
}) {
	const [view, setView] = useState<{ data: PortfolioSnapshot | null; error: string | null }>({ data: null, error: null })
	const heading = useRef<HTMLHeadingElement>(null)
	const opener = useRef<HTMLAnchorElement>(null)

	useEffect(() => {
		let current: PortfolioSnapshot | null = null
		return pollFeedRequests(async signal => {
			const next = await readPortfolio({ account, strategy }, signal)
			if (signal.aborted) return false
			if (current && next.revision < current.revision) throw new Error("Portfolio revision is behind. Waiting for the journal to catch up.")
			current = next
			setView({ data: current, error: null })
			return true
		}, error => {
			if (error instanceof PortfolioAccessDenied) current = null
			setView({ data: current, error: error instanceof Error ? error.message : "Portfolio data unavailable." })
		})
	}, [account, strategy])

	const { data, error } = view
	const group = data?.groups.find(row => row.id === groupId)
	const leg = group?.legs.find(row => row.id === legId)
	function href(scope: Partial<Record<typeof portfolioKeys[number], string | null>> = {}) {
		const query = new URLSearchParams()
		for (const [key, value] of Object.entries({ account, strategy, ...scope })) {
			if (value) query.set(key, value)
		}
		return query.size ? `/portfolio?${query}` : "/portfolio"
	}

	function followEvidence(event: MouseEvent<HTMLAnchorElement>) {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
		event.preventDefault()
		if (!legId) opener.current = event.currentTarget
		navigate(event.currentTarget.getAttribute("href") ?? href())
	}

	return <section className="grid min-w-0 gap-4 text-sm">
		<header className="flex flex-wrap items-baseline justify-between gap-2">
			<h1 ref={heading} tabIndex={-1} className="text-lg font-semibold">Paper portfolio</h1>
			{data && <p className="text-xs text-muted-foreground">Reporting in {data.currency} · Updated <time dateTime={data.asOf}>{data.asOf}</time></p>}
		</header>

		<Alert>
			<AlertTitle>{data ? data.halted ? "Paper portfolio halted" : "No halt reported" : "Halt status unavailable"}{data && error && " (last known)"}</AlertTitle>
			<AlertDescription>
				<p>Paper operator commands are unavailable.</p>
				<ul className="flex flex-wrap gap-x-4 gap-y-1">
					{actions.map(action => <li key={action}>{action}</li>)}
				</ul>
			</AlertDescription>
		</Alert>

		{error && <Alert variant="destructive" role="alert">
			<AlertTitle>{data ? "Stale portfolio data" : "Portfolio unavailable"}</AlertTitle>
			<AlertDescription>{error}</AlertDescription>
		</Alert>}
		{!data && !error && <p role="status">Loading portfolio…</p>}
		{!data && (account || strategy) && <a className="underline" href="/portfolio">Clear filters</a>}

		{data && <>
			<div className="flex flex-wrap gap-3">
				{([
					["Account", account, data.accounts, "account"],
					["Strategy", strategy, data.strategies, "strategy"],
				] as const).map(([label, value, options, key]) => <label key={key} className="flex items-center gap-2">
					{label}
					<select className="max-w-48 rounded-md border bg-background px-2 py-1 focus-visible:outline-ring"
						value={value ?? ""} onChange={event => navigate(href({ [key]: event.target.value || null }))}>
						<option value="">All</option>
						{Array.from(new Set(value ? [value, ...options] : options)).map(option => <option key={option}>{option}</option>)}
					</select>
				</label>)}
			</div>
			{(data.incomplete.length > 0 || Object.values(data.totals).includes(null)
				|| data.allocation.some(row => row.gross === null || row.net === null)) &&
				<Alert role="status"><AlertTitle>Incomplete portfolio data</AlertTitle>
					<AlertDescription>{data.incomplete.map(reason => <p key={reason}>{reason}</p>)}</AlertDescription>
				</Alert>}
			<dl aria-label="Portfolio totals" className="grid grid-cols-2 gap-3 border-y py-3 sm:grid-cols-3">
				{(Object.keys(metrics) as (keyof typeof metrics)[]).map(key => <div key={key} className="min-w-0 break-words">
					<dt className="text-muted-foreground">{metrics[key]}</dt><dd className="tabular-nums">{amount(data.totals[key], data.currency)}</dd>
				</div>)}
			</dl>
			<Exposure data={data} />
			<section aria-label="Position groups" className="border-t pt-3">
				<h2 className="font-medium">Position groups</h2>
				{data.groups.length === 0 ? <p className="py-2 text-muted-foreground">No position groups in this view.</p> :
					<ul className="divide-y">{data.groups.map(row => <li key={row.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_2fr]">
						<div className="break-words"><h3>{row.id}</h3><p className="text-muted-foreground">{row.strategy} · {row.status}</p></div>
						<ul className="grid gap-1">{row.legs.map(item => <li key={item.id} className="break-words">
							<a className="underline underline-offset-2 focus-visible:outline-ring" href={href({ group: row.id, leg: item.id })} onClick={followEvidence}>
								{item.instrument} · {item.provider}
							</a>
							<p className={item.unbalanced ? "text-caution" : "text-muted-foreground"}>
								{item.status}{item.unbalanced ? " · Unbalanced" : ""} · {amount(item.confirmed, item.unit)} confirmed
							</p>
						</li>)}</ul>
					</li>)}</ul>}
			</section>
		</>}

		<Sheet open={focused && groupId !== null && legId !== null} onOpenChange={open => { if (!open) navigate(href()) }}>
			<SheetContent className="w-full overflow-y-auto sm:max-w-md" onCloseAutoFocus={event => {
				event.preventDefault()
				if (!focused) return
				if (opener.current?.isConnected) opener.current.focus()
				else heading.current?.focus()
			}}>
				<SheetHeader className="pr-12">
					<SheetTitle>{leg?.instrument ?? "Leg evidence"}</SheetTitle>
					<SheetDescription className="break-words">Group {groupId} · Leg {legId}</SheetDescription>
				</SheetHeader>
				<div className="px-4 pb-4">
					{error && <p role="alert" className="mb-3">{data ? "Stale evidence. " : ""}{error}</p>}
					{leg && data ? <LegEvidence leg={leg} asOf={data.asOf} eventId={eventId}
						eventHref={event => href({ group: groupId, leg: legId, event })} openEvent={followEvidence} />
						: !error && <p role="status">{data ? "Leg unavailable in this snapshot." : "Loading leg evidence…"}</p>}
				</div>
			</SheetContent>
		</Sheet>
	</section>
}
