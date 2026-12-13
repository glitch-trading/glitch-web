import { useEffect, useRef, useState } from "react"
import { Annotation, Compartment, EditorState } from "@codemirror/state"
import type { CodeSpan } from "./lib/strategy-blocks"
import { Decoration, EditorView, highlightActiveLine, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view"
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands"
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language"
import { python } from "@codemirror/lang-python"
import { oneDark } from "@codemirror/theme-one-dark"
import { autocompletion, closeBrackets, closeBracketsKeymap, startCompletion } from "@codemirror/autocomplete"
import { diagnosticCount, lintGutter, linter, lintKeymap, openLintPanel } from "@codemirror/lint"
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from "@codemirror/search"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { saveStrategyKey, strategyActionKey } from "./strategy-keymap"
import { strategyCompletions, syntaxDiagnostics } from "./strategy-language"

const externalSource = Annotation.define<boolean>()

export function PythonEditor({ source, cursor, highlight, onChange, readOnly, status, onSave, fill = false }: { source: string; cursor: { offset: number } | null; highlight: CodeSpan | null; onChange: (source: string) => void; readOnly: boolean; status: string; onSave?: () => void; fill?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const [position, setPosition] = useState("Ln 1, Col 1")
  const [problems, setProblems] = useState(0)
  const [palette, setPalette] = useState(false)
  const [query, setQuery] = useState("")
  const afterPalette = useRef<(() => void) | null>(null)
  function openPalette() {
    setQuery("")
    setPalette(true)
  }
  const change = useRef(onChange)
  const save = useRef(onSave)
  const [marks] = useState(() => new Compartment())
  const [access] = useState(() => new Compartment())
  useEffect(() => { change.current = onChange; save.current = onSave }, [onChange, onSave])
  const initial = useRef(source)
  const filled = useRef(fill)

  useEffect(() => {
    if (!host.current) return
    const view = new EditorView({
      parent: host.current,
      doc: initial.current,
      extensions: [
        access.of([]), marks.of([]),
        lineNumbers(), EditorView.lineWrapping, oneDark, python(), indentOnInput(), history(),
        indentUnit.of("    "), EditorState.tabSize.of(4),
        EditorState.allowMultipleSelections.of(true),
        highlightActiveLine(), highlightSelectionMatches(), highlightSpecialChars(),
        bracketMatching(), closeBrackets(), autocompletion({ override: strategyCompletions }), foldGutter(),
        linter(view => syntaxDiagnostics(view.state)), lintGutter(),
        keymap.of([
          saveStrategyKey(() => save.current), strategyActionKey("Mod-Shift-p", () => openPalette),
          ...closeBracketsKeymap, ...searchKeymap, ...lintKeymap, ...foldKeymap, ...defaultKeymap, ...historyKeymap,
        ]),
        EditorView.contentAttributes.of({ "aria-label": "Python source", spellcheck: "false" }),
        EditorView.theme({
          "&": filled.current ? { height: "100%", fontSize: "0.875rem" } : { minHeight: "18rem", fontSize: "0.875rem" },
          ".cm-node-code": { backgroundColor: "color-mix(in srgb, var(--primary) 24%, transparent)", outline: "1px solid var(--primary)", borderRadius: "2px" },
          ".cm-scroller": filled.current ? { overflow: "auto" } : { maxHeight: "30rem", overflow: "auto" },
          ".cm-search input[type=text]": { maxWidth: "100%" },
        }),
        EditorView.updateListener.of(update => {
          if (update.transactions.some(transaction => transaction.docChanged && !transaction.annotation(externalSource))) change.current(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) {
            const head = update.state.selection.main.head
            const line = update.state.doc.lineAt(head)
            setPosition(`Ln ${line.number}, Col ${head - line.from + 1}`)
          }
          setProblems(diagnosticCount(update.state))
        }),
      ],
    })
    editor.current = view
    return () => { view.destroy(); editor.current = null }
  }, [access, marks])

  useEffect(() => {
    editor.current?.dispatch({ effects: access.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) })
  }, [access, readOnly])

  useEffect(() => {
    const view = editor.current
    if (view && view.state.doc.toString() !== source) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source }, annotations: externalSource.of(true) })
    }
  }, [source])

  useEffect(() => {
    const view = editor.current
    if (!view || !cursor) return
    const anchor = Math.min(view.state.doc.length, cursor.offset)
    view.dispatch({ selection: { anchor }, scrollIntoView: true })
    view.focus()
  }, [cursor])

  useEffect(() => {
    const view = editor.current
    if (!view) return
    if (!highlight || highlight.from < 0 || highlight.to > view.state.doc.length || highlight.to <= highlight.from) {
      view.dispatch({ effects: marks.reconfigure([]) })
      return
    }
    const mark = Decoration.mark({ class: "cm-node-code" }).range(highlight.from, highlight.to)
    view.dispatch({ effects: [
      marks.reconfigure(EditorView.decorations.of(Decoration.set([mark]))),
      EditorView.scrollIntoView(highlight.from, { y: "center", x: "center" }),
    ] })
  }, [marks, highlight, source])

  const commands: { label: string; shortcut?: string; run?: (view: EditorView) => void }[] = [
    { label: "Save as new version", shortcut: "Ctrl/⌘ S", run: !readOnly ? onSave : undefined },
    { label: readOnly ? "Find" : "Find / Replace", run: openSearchPanel },
    { label: "Show Problems", run: openLintPanel },
    { label: "Show completions", run: !readOnly ? startCompletion : undefined },
  ]
  const matchingCommands = commands.filter(command => command.run && command.label.toLowerCase().includes(query.trim().toLowerCase()))

  return <div className={`min-w-0 overflow-hidden rounded-md border ${fill ? "flex h-full flex-col" : ""}`}>
    <div className="flex flex-wrap gap-1 border-b bg-muted/40 p-1">
      <Button type="button" size="sm" variant="ghost" onClick={() => { if (editor.current) openSearchPanel(editor.current) }}>
        {readOnly ? "Find" : "Find / Replace"}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => { if (editor.current) openLintPanel(editor.current) }}>
        Problems ({problems})
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={openPalette} title="Ctrl/⌘ Shift P">Commands</Button>
    </div>
    <Dialog open={palette} onOpenChange={setPalette}>
      <DialogContent onCloseAutoFocus={event => {
        event.preventDefault()
        editor.current?.focus()
        const run = afterPalette.current
        afterPalette.current = null
        run?.()
      }}>
        <DialogHeader><DialogTitle>Editor commands</DialogTitle>
          <DialogDescription>Filter commands by name.</DialogDescription>
        </DialogHeader>
        <Input aria-label="Filter editor commands" value={query} onChange={event => setQuery(event.target.value)} />
        <div className="grid gap-1">
          {matchingCommands.map(command => <Button key={command.label} type="button" variant="ghost"
            className="justify-between gap-2" onClick={() => {
              afterPalette.current = () => {
                if (editor.current) command.run?.(editor.current)
              }
              setPalette(false)
            }}>
            {command.label}{command.shortcut && <kbd className="text-xs text-muted-foreground">{command.shortcut}</kbd>}
          </Button>)}
          {!matchingCommands.length && <p className="text-sm text-muted-foreground">No matching commands.</p>}
        </div>
      </DialogContent>
    </Dialog>
    <div ref={host} className={fill ? "min-h-0 flex-1" : undefined} />
    <div className="flex flex-wrap justify-between gap-x-3 border-t bg-muted/40 px-2 py-1 text-xs text-muted-foreground">
      <span>{status}</span>
      <span>Sandbox · array, Decimal, deque, math and Glitch inputs are preloaded. Imports are disabled.</span>
      <span>{position}</span>
    </div>
  </div>
}
