import { useContext, useState, type ReactNode } from "react"
import { GripVertical, X } from "lucide-react"
import { PANE_MIME, PaneSlot } from "./panes-state"

// A small window inside the market window: drag the title bar to move it, the corner to resize, × to close.
// ponytail: native CSS resize and HTML drag and drop; sizes reset on reload, persist them if people ask.
export function Pane({ title, actions, wide = false, onClose, children }: {
  title: string; actions?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode
}) {
  const slot = useContext(PaneSlot)
  const [over, setOver] = useState(false)
  return <section aria-label={title} style={slot ? { order: slot.order } : undefined}
    onDragOver={event => { if (slot && event.dataTransfer.types.includes(PANE_MIME)) { event.preventDefault(); setOver(true) } }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
    onDrop={event => {
      if (!slot) return
      event.preventDefault()
      setOver(false)
      const from = event.dataTransfer.getData(PANE_MIME)
      if (from !== slot.key) slot.drop(from)
    }}
    className={`flex min-h-48 min-w-72 max-w-full resize flex-col overflow-hidden rounded-lg border bg-card ${over ? "ring-2 ring-ring" : ""} ${wide ? "w-full" : "w-full @5xl:w-[calc(50%-0.5rem)]"}`}>
    <header draggable={Boolean(slot)} title={slot ? "Drag to move" : undefined}
      onDragStart={event => { if (!slot) return; event.dataTransfer.setData(PANE_MIME, slot.key); event.dataTransfer.effectAllowed = "move" }}
      className={`flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-1.5 ${slot ? "cursor-grab active:cursor-grabbing" : ""}`}>
      {slot && <GripVertical className="-ml-1.5 size-3.5 text-muted-foreground" aria-hidden />}
      <h2 className="text-sm font-medium">{title}</h2>
      <div className="ml-auto flex flex-wrap items-center gap-1">{actions}</div>
      <button type="button" aria-label={`Close ${title}`} title={`Close ${title}`} onClick={onClose}
        className="grid size-6 place-items-center rounded-sm text-muted-foreground hover:bg-destructive/20 hover:text-foreground"><X className="size-3.5" /></button>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">{children}</div>
  </section>
}
