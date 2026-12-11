import { useState } from "react"
import { Command } from "cmdk"
import { Check, ChevronsUpDown, LayoutGrid } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { marketPath, type Pair } from "./api"
import { marketTypes, maxVenues, selectionHref, typeLabel, venueColor, type Selection } from "./model"
import { paneLabels, type PaneKey } from "./panes-state"

export function VenueDot({ pair, id }: { pair: Pair; id: string }) {
  return <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: venueColor(pair, id) }} aria-hidden />
}

// Searchable: a catalog of dozens of pairs is faster to type than to scroll.
export function PairPicker({ pair, pairs, navigate }: { pair: Pair; pairs: Pair[]; navigate: (href: string) => void }) {
  const [open, setOpen] = useState(false)
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="outline" size="sm" role="combobox" aria-expanded={open} aria-label="Market pair" className="min-w-36 justify-between font-medium">
        {pair.label}<ChevronsUpDown className="opacity-50" />
      </Button>
    </PopoverTrigger>
    <PopoverContent className="w-72 p-0" align="start">
      <Command label="Search markets" filter={(value, search) => value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0}>
        <Command.Input placeholder="Search markets…" className="w-full border-b bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground" />
        <Command.List className="max-h-72 overflow-y-auto p-1">
          <Command.Empty className="px-2 py-4 text-center text-sm text-muted-foreground">No market matches.</Command.Empty>
          {pairs.map(item => <Command.Item key={item.id} value={`${item.label} ${item.id} ${item.venues.map(venue => venue.name).join(" ")}`}
            onSelect={() => { setOpen(false); navigate(marketPath(item.id)) }}
            className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm data-[selected=true]:bg-accent">
            <Check className={`size-4 ${item.id === pair.id ? "" : "invisible"}`} aria-hidden />
            <span>{item.label}</span>
            <span className="ml-auto text-xs text-muted-foreground">{item.venues.length} {item.venues.length === 1 ? "venue" : "venues"}</span>
          </Command.Item>)}
        </Command.List>
      </Command>
    </PopoverContent>
  </Popover>
}

export function TypePicker({ pair, selection, navigate }: { pair: Pair; selection: Selection; navigate: (href: string) => void }) {
  const types = marketTypes(pair)
  if (types.length < 2) return null
  return <div className="flex rounded-md border p-0.5" role="group" aria-label="Market type">
    {types.map(type => {
      const venues = pair.venues.filter(venue => venue.instrument === type).map(venue => venue.id)
      return <Button key={type} size="sm" variant={selection.type === type ? "secondary" : "ghost"} aria-pressed={selection.type === type}
        className="h-7" onClick={() => navigate(selectionHref(pair, type, venues.slice(0, maxVenues)))}>{typeLabel(type)}</Button>
    })}
  </div>
}

export function VenuePicker({ pair, selection, navigate }: { pair: Pair; selection: Selection; navigate: (href: string) => void }) {
  const venues = pair.venues.filter(venue => venue.instrument === selection.type)
  const chosen = venues.filter(venue => selection.venues.includes(venue.id))
  function toggle(id: string) {
    const next = selection.venues.includes(id) ? selection.venues.filter(item => item !== id) : [...selection.venues, id]
    if (next.length) navigate(selectionHref(pair, selection.type, venues.map(venue => venue.id).filter(item => next.includes(item))))
  }
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="outline" size="sm" aria-label="Venues" className="max-w-80 justify-between">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="flex -space-x-0.5">{chosen.map(venue => <VenueDot key={venue.id} pair={pair} id={venue.id} />)}</span>
          <span className="truncate">{chosen.length === 1 ? chosen[0].name : `${chosen.length} venues`}</span>
        </span>
        <ChevronsUpDown className="opacity-50" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-64">
      <DropdownMenuLabel>{typeLabel(selection.type)} venues · one for its stats, up to {maxVenues} to compare</DropdownMenuLabel>
      <DropdownMenuSeparator />
      {venues.map(venue => {
        const on = selection.venues.includes(venue.id)
        return <DropdownMenuCheckboxItem key={venue.id} checked={on}
          disabled={(on && selection.venues.length === 1) || (!on && selection.venues.length >= maxVenues)}
          // Keep the menu open so several venues can be toggled in a row.
          onSelect={event => event.preventDefault()} onCheckedChange={() => toggle(venue.id)}>
          <VenueDot pair={pair} id={venue.id} />{venue.name}
        </DropdownMenuCheckboxItem>
      })}
      {venues.length > 1 && <>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate(selectionHref(pair, selection.type, venues.slice(0, maxVenues).map(venue => venue.id)))}>
          Compare all {typeLabel(selection.type).toLowerCase()} venues
        </DropdownMenuItem>
      </>}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function PanesMenu({ available, closed, setClosed }: {
  available: PaneKey[]; closed: PaneKey[]; setClosed: (closed: PaneKey[]) => void
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="outline" size="sm" aria-label="Panels"><LayoutGrid />Panels{closed.length > 0 && ` (${closed.length} closed)`}</Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {available.map(key => <DropdownMenuCheckboxItem key={key} checked={!closed.includes(key)} onSelect={event => event.preventDefault()}
        onCheckedChange={open => setClosed(open ? closed.filter(item => item !== key) : [...closed, key])}>{paneLabels[key]}</DropdownMenuCheckboxItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}
