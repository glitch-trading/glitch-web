import { pythonLanguage } from "@codemirror/lang-python"

type SyntaxNode = ReturnType<typeof pythonLanguage.parser.parse>["topNode"]

interface Span {
  from: number
  to: number
}

export interface LogicField extends Span {
  label: string
}

export interface LogicPart extends Span {
  label: string
  fields: LogicField[]
  reads: string[]
  writes: string[]
  children: LogicBlock[]
}

export interface LogicBlock extends Span {
  kind: string
  parts: LogicPart[]
  decorators: string[]
  inputs: string[]
  outputs: string[]
  annotation: string
}

type SyntaxProblem = { ok: false; line: number; message: string }
export type PythonProgram = { ok: true; source: string; blocks: LogicBlock[] } | { ok: false; message: string }

function children(node: SyntaxNode) {
  const result: SyntaxNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child)
  return result
}

const names = new Map(Object.entries({
  FunctionDefinition: "Function", ClassDefinition: "Class", AssignStatement: "Assign", UpdateStatement: "Update",
  ExpressionStatement: "Expression", MatchClause: "Case", StatementGroup: "Statements", ScopeStatement: "Scope",
}))

function label(node: SyntaxNode) {
  if (node.name === "ExpressionStatement" && node.firstChild?.name === "CallExpression") return "Call"
  return names.get(node.name) ?? node.name.replace(/Statement$/, "")
}

function argumentsOf(source: string, list: SyntaxNode) {
  const result: string[] = []
  let start = list.from + 1
  for (const token of children(list)) {
    if (token.name !== "," && token.name !== ")") continue
    const value = source.slice(start, token.from).trim()
    if (value && value !== "/" && value !== "*") result.push(value)
    start = token.to
  }
  return result
}

function outputsOf(source: string, node: SyntaxNode) {
  const outputs = new Set<string>()
  function visit(current: SyntaxNode) {
    if (current.name === "FunctionDefinition" || current.name === "ClassDefinition" || current.name === "LambdaExpression") return
    if (current.name === "ReturnStatement") outputs.add(source.slice(current.from + 6, current.to).trim() || "None")
    if (current.name === "YieldStatement" || current.name === "YieldExpression") outputs.add(source.slice(current.from, current.to))
    for (let child = current.firstChild; child; child = child.nextSibling) visit(child)
  }
  visit(node)
  return outputs.size ? [...outputs] : ["None"]
}

function fieldsFor(source: string, tokens: SyntaxNode[], header: Span): LogicField[] {
  const fields: LogicField[] = []
  function field(label: string, from: number, to: number) {
    while (from < to && /\s/.test(source[from])) from++
    while (to > from && /\s/.test(source[to - 1])) to--
    fields.push({ label, from, to })
  }
  const first = tokens[0]?.name === "async" ? tokens[1] : tokens[0]
  if (!first) return []
  const find = (name: string) => tokens.find(token => token.name === name)
  const assignment = find("AssignOp") ?? find("UpdateOp")
  if (first.name === "def" || first.name === "class") {
    const name = find("VariableName")
    if (name) field("Name", name.from, name.to)
    const args = find("ParamList") ?? find("ArgList")
    if (args) field(first.name === "def" ? "Inputs" : "Bases", args.from + 1, args.to - 1)
    const type = find("TypeDef")
    if (type) field("Return type", type.from + 2, type.to)
  } else if (first.name === "for") {
    const separator = find("in")
    if (separator) {
      field("Target", first.to, separator.from)
      field("Iterable", separator.to, header.to)
    }
  } else if (["if", "elif", "while"].includes(first.name)) {
    field("Condition", first.to, header.to)
  } else if (assignment) {
    field("Target", header.from, assignment.from)
    field("Value", assignment.to, header.to)
  } else if (first.name === "return" && header.to > first.to) {
    field("Output", first.to, header.to)
  }
  return fields
}

function dependencies(source: string, tokens: SyntaxNode[], nested: LogicBlock[]) {
  const reads = new Set<string>()
  const writes = new Set<string>()
  const local = new Set<string>()
  const text = (token: SyntaxNode) => source.slice(token.from, token.to)
  function read(node: SyntaxNode) {
    if (node.name === "VariableName") {
      if (node.nextSibling?.name !== "AssignOp") reads.add(text(node))
      return
    }
    if (node.name === "LambdaExpression") return
    if (node.name.includes("Comprehension") || node.name === "GeneratorExpression") {
      const parts = children(node)
      const separator = parts.findIndex(item => item.name === "in")
      if (separator >= 0) parts.slice(separator + 1).forEach(read)
      return
    }
    for (let item = node.firstChild; item; item = item.nextSibling) read(item)
  }
  const head = tokens[0]?.name === "async" ? tokens.slice(1) : tokens
  const keyword = head[0]?.name
  const assignment = head.findLastIndex(token => token.name === "AssignOp" || token.name === "UpdateOp")
  if (keyword === "def" || keyword === "class") {
    const name = head.find(item => item.name === "VariableName")
    if (name) writes.add(text(name))
    return { reads: [], writes: [...writes] }
  }
  if (keyword === "import" || keyword === "from") {
    const start = head.findIndex(token => token.name === "import")
    for (const item of head.slice(start + 1)) {
      if (item.name === "VariableName" && item.nextSibling?.name !== "as" && item.prevSibling?.name !== ".") writes.add(text(item))
    }
  } else if (keyword === "for") {
    const separator = head.findIndex(item => item.name === "in")
    for (const item of head.slice(1, separator)) if (item.name === "VariableName") local.add(text(item))
    head.slice(separator + 1).forEach(read)
  } else if (assignment >= 0) {
    for (const item of head.slice(0, assignment)) {
      if (item.name === "VariableName") {
        writes.add(text(item))
        if (head[assignment].name === "UpdateOp") reads.add(text(item))
      } else if (item.name === "MemberExpression") read(item)
    }
    head.slice(assignment + 1).forEach(read)
  } else {
    head.forEach(read)
    const receiver = head[0]?.getChild("MemberExpression")
    if (receiver?.firstChild?.name === "VariableName" && receiver.lastChild && ["append", "extend"].includes(text(receiver.lastChild))) {
      writes.add(text(receiver.firstChild))
    }
  }
  for (const child of nested) {
    for (const part of child.parts) {
      for (const name of part.reads) if (!local.has(name)) reads.add(name)
      for (const name of part.writes) {
        if (child.parts.length === 1) local.add(name)
        writes.add(name)
      }
    }
  }
  return { reads: [...reads], writes: [...writes] }
}

function readBlock(source: string, outer: SyntaxNode): LogicBlock {
  const node = outer.name === "DecoratedStatement" ? outer.lastChild ?? outer : outer
  const decorators = outer === node ? [] : outer.getChildren("Decorator").map(item => source.slice(item.from, item.to).trim())
  const kind = label(node)
  const parts: LogicPart[] = []
  const tokens = children(node)
  let start = 0
  for (const [i, body] of tokens.entries()) {
    if (body.name !== "Body" && body.name !== "MatchBody") continue
    const head = tokens.slice(start, i).filter(token => token.name !== "Comment")
    const from = head[0]?.from ?? node.from
    const header = { from, to: body.from }
    const nested = children(body).filter(child => child.name !== ":").map(child => readBlock(source, child))
    parts.push({ ...header, label: parts.length ? source.slice(from, head[0].to) : kind,
      ...dependencies(source, head, nested), fields: fieldsFor(source, head, header), children: nested })
    start = i + 1
  }
  const to = outer.from + source.slice(outer.from, outer.to).trimEnd().length
  if (!parts.length) {
    const header = { from: node.from, to }
    parts.push({ ...header, label: kind, ...dependencies(source, tokens, []), fields: fieldsFor(source, tokens, header), children: [] })
  }
  const args = node.getChild("ParamList") ?? node.getChild("ArgList")
  const type = node.getChild("TypeDef")
  const body = node.getChild("Body")
  return {
    from: outer.from, to, kind, parts, decorators,
    inputs: args ? argumentsOf(source, args) : [],
    outputs: body && kind === "Function" ? outputsOf(source, body) : [],
    annotation: type && kind === "Function" ? source.slice(type.from + 2, type.to).trim() : "",
  }
}

function checkSuite(source: string, blocks: LogicBlock[], inFunction = false, inLoop = false, expected?: string): number | undefined {
  let indent = expected
  for (const block of blocks) {
    if (block.kind === "Comment") continue
    const prefix = indentation(source, block.from)
    if (!prefix.trim()) {
      indent ??= prefix
      if (prefix !== indent) return block.from
    }
    if (["Break", "Continue"].includes(block.kind) && !inLoop) return block.from
    if (["Return", "Yield"].includes(block.kind) && !inFunction) return block.from
    const scope = block.kind === "Function" || block.kind === "Class"
    for (const part of block.parts) {
      if (!part.children.length) continue
      const loop = !scope && (inLoop || part.label === "For" || part.label === "While")
      const invalid = checkSuite(source, part.children, scope ? block.kind === "Function" : inFunction, loop)
      if (invalid !== undefined) return invalid
    }
  }
}

export function pythonToBlocks(source: string): Program | SyntaxProblem {
  const tree = pythonLanguage.parser.parse(source)
  let error: number | undefined
  tree.iterate({ enter(node) {
    if (node.type.isError && error === undefined) error = node.from
    return error === undefined
  } })
  const blocks = error === undefined ? children(tree.topNode).map(node => readBlock(source, node)) : []
  error ??= checkSuite(source, blocks, false, false, "")
  if (error !== undefined) {
    const line = source.slice(0, error).split("\n").length
    return { ok: false, line, message: `Check the Python syntax near line ${line}.` }
  }
  return { ok: true, source, blocks }
}

function indentation(source: string, offset: number) {
  return source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset)
}

function splice(source: string, target: Span, text: string) {
  return source.slice(0, target.from) + text + source.slice(target.to)
}

export function blocksToPython(program: Program, edits: readonly { target: Span; text: string }[] = []) {
  let source = program.source
  let end = source.length
  for (const { target, text } of edits.toSorted((a, b) => b.target.from - a.target.from)) {
    if (target.from < 0 || target.to > end || target.to < target.from) throw new Error("Expected separate ranges within this program.")
    source = splice(source, target, text)
    end = target.from
  }
  return source
}

export type Program = Extract<PythonProgram, { ok: true }>
export type Operation =
  | { action: "edit"; fields: LogicField[] }
  | { action: "before" | "after" | "inside" | "remove"; block: LogicBlock }
  | { action: "append" }
  | { action: "swap"; first: LogicBlock; second: LogicBlock }

export function changeBlocks(program: Program, operation: Operation, values: string[]): PythonProgram {
  const { source } = program
  const newline = source.includes("\r\n") ? "\r\n" : "\n"
  if (operation.action === "edit") {
    if (!operation.fields.length || operation.fields.length !== values.length) return { ok: false, message: "Enter each field." }
    const result = blocksToPython(program, operation.fields.map((target, index) => ({ target, text: values[index].replace(/\r?\n/g, newline) })))
    return pythonToBlocks(result)
  }
  if (operation.action === "swap") {
    const { first, second } = operation
    const a = indentation(source, first.from)
    const b = indentation(source, second.from)
    if (a.trim() || a !== b || first.to >= second.from) return { ok: false, message: "Choose two statements at the same indentation." }
    const lines = (block: LogicBlock) => {
      const next = source.indexOf("\n", block.to)
      const to = next === -1 ? source.length : next - Number(source[next - 1] === "\r")
      return { from: block.from, to }
    }
    const left = lines(first)
    const right = lines(second)
    if (source.slice(left.to, right.from).trim()) return { ok: false, message: "Choose adjacent statements." }
    return pythonToBlocks(blocksToPython(program, [
      { target: left, text: source.slice(right.from, right.to) },
      { target: right, text: source.slice(left.from, left.to) },
    ]))
  }
  const text = values[0]?.trimEnd() ?? ""
  if (operation.action !== "remove" && !text.trim()) return { ok: false, message: "Enter a statement." }
  if (operation.action === "append") {
    const separator = source && !source.endsWith("\n") ? newline : ""
    return pythonToBlocks(source + separator + text.replace(/\r?\n/g, newline) + newline)
  }
  const block = operation.block
  const prefix = indentation(source, block.from)
  const inline = Boolean(prefix.trim())
  if (operation.action === "remove") {
    const lineEnd = source.indexOf("\n", block.to)
    const to = lineEnd < 0 ? source.length : lineEnd + 1
    const range = !inline && !source.slice(block.to, to).trim() ? { from: block.from - prefix.length, to } : block
    const remaining = pythonToBlocks(splice(source, range, ""))
    if (remaining.ok) return remaining
    return pythonToBlocks(splice(source, block, "pass"))
  }
  if (inline && (operation.action !== "inside" || !prefix.trimEnd().endsWith(":"))) {
    return { ok: false, message: "Choose a statement on its own line." }
  }
  const base = prefix.slice(0, prefix.length - prefix.trimStart().length)
  const unit = base.includes("\t") ? "\t" : "    "
  const indent = inline ? base + unit : base
  const statement = text.split(/\r?\n/).map(line => line.replace(/^(?:    )+/u, spaces => unit.repeat(spaces.length / 4))).join(newline + indent)
  const beginning = inline ? source.slice(0, block.from).trimEnd() + newline + indent : source.slice(0, block.from)
  if (operation.action === "inside" && block.kind === "Pass") return pythonToBlocks(beginning + statement + source.slice(block.to))
  if (operation.action === "before" || (operation.action === "inside" && ["Return", "Raise", "Continue", "Break"].includes(block.kind))) {
    return pythonToBlocks(beginning + statement + newline + indent + source.slice(block.from))
  }
  const next = source.indexOf("\n", block.to)
  return pythonToBlocks(next < 0 ? beginning + source.slice(block.from) + newline + indent + statement
    : beginning + source.slice(block.from, next + 1) + indent + statement + newline + source.slice(next + 1))
}

export function ownLine(source: string, block: LogicBlock) {
  return !indentation(source, block.from).trim()
}
