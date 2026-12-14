import { riskProblem, type Risk } from "./strategy-risk.ts"
import { readTrigger } from "./strategy-trigger.ts"
import { pythonLanguage } from "@codemirror/lang-python"

export const mathMembers = "ceil floor sqrt exp log log10 isfinite isclose fabs fsum pi e".split(" ")
export const strategyMembers = new Set([...mathMembers, ...(
  "time_ns kind detail price size bid ask order_id asset venue candles funding validate_closes start_ms end_ms time_ms rate " +
  "open high low close append appendleft extend extendleft pop popleft clear copy count index reverse sort add discard remove " +
  "get items keys values update setdefault is_finite is_nan sqrt quantize to_integral_value"
).split(" ")])
export const contextNames = ["array", "Decimal", "deque", "math", "Batch", "Candle", "Funding", "FundingEvent", "Mapping"]
export const strategyBuiltins = (
  "abs all any bool dict enumerate filter float int isinstance iter len list map max min next object range reversed " +
  "round set sorted str sum tuple type zip ArithmeticError AssertionError Exception IndexError KeyError TypeError ValueError ZeroDivisionError"
).split(" ")

const pythonBuiltins = (
  "ArithmeticError AssertionError AttributeError BaseException BaseExceptionGroup BlockingIOError BrokenPipeError " +
  "BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError ConnectionRefusedError " +
  "ConnectionResetError DeprecationWarning EOFError Ellipsis EncodingWarning EnvironmentError Exception ExceptionGroup " +
  "FileExistsError FileNotFoundError FloatingPointError FutureWarning GeneratorExit IOError ImportError ImportWarning " +
  "IndentationError IndexError InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError " +
  "ModuleNotFoundError NameError NotADirectoryError NotImplemented NotImplementedError OSError OverflowError " +
  "PendingDeprecationWarning PermissionError ProcessLookupError PythonFinalizationError RecursionError ReferenceError " +
  "ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration StopIteration SyntaxError SyntaxWarning SystemError " +
  "SystemExit TabError TimeoutError TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError " +
  "UnicodeTranslateError UnicodeWarning UserWarning ValueError Warning ZeroDivisionError abs aiter all anext any ascii " +
  "bin bool breakpoint bytearray bytes callable chr classmethod compile complex copyright credits delattr dict dir divmod " +
  "enumerate eval exec exit filter float format frozenset getattr globals hasattr hash help hex id input int isinstance " +
  "issubclass iter len license list locals map max memoryview min next object oct open ord pow print property quit range " +
  "repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip"
).split(" ")
const unavailable = new Set(pythonBuiltins.filter(name => !strategyBuiltins.includes(name)))
type SyntaxNode = ReturnType<typeof pythonLanguage.parser.parse>["topNode"]

const unsupported = new Set([
  "WithStatement", "YieldStatement", "YieldExpression", "ScopeStatement", "DecoratedStatement", "DeleteStatement",
  "TypeDefinition", "TypeParamList", "ClassPattern", "async", "await",
])
const containers = new Set(["ParenthesizedExpression", "TupleExpression", "ArrayExpression"])
const MAX_SOURCE = 65536

function children(node: SyntaxNode) {
  const found: SyntaxNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) found.push(child)
  return found
}

function attributeTargets(node: SyntaxNode): SyntaxNode[] {
  if (node.name === "MemberExpression") return node.getChild("PropertyName") ? [node] : []
  return containers.has(node.name) ? children(node).flatMap(attributeTargets) : []
}

function assignedAttributes(node: SyntaxNode) {
  const parts = children(node)
  const names = parts.map(part => part.name)
  let end = -1
  if (node.name === "AssignStatement") end = names.lastIndexOf("AssignOp") >= 0 ? names.lastIndexOf("AssignOp") : names.indexOf("TypeDef")
  else if (node.name === "UpdateStatement") end = names.indexOf("UpdateOp")
  const found = parts.slice(0, Math.max(end, 0)).flatMap(attributeTargets)
  for (const [index, name] of names.entries()) {
    if (name !== "for") continue
    const stop = names.indexOf("in", index)
    if (stop > index) found.push(...parts.slice(index + 1, stop).flatMap(attributeTargets))
  }
  return found
}

function classMethods(source: string, root: SyntaxNode) {
  const methods = new Set<string>()
  const cursor = root.cursor()
  do {
    if (cursor.name !== "ClassDefinition") continue
    for (const method of cursor.node.getChild("Body")?.getChildren("FunctionDefinition") ?? []) {
      const name = method.getChild("VariableName")
      if (name) methods.add(source.slice(name.from, name.to).normalize("NFKC"))
    }
  } while (cursor.next())
  return methods
}

function declaresName(node: SyntaxNode) {
  const parent = node.parent
  if (parent?.name === "ArgList") return node.nextSibling?.name === "AssignOp"
  return parent?.name === "ParamList" && node.prevSibling?.name !== "AssignOp"
}

export function contextProblems(source: string, allowDirectives = true) {
  const problems: { from: number; to: number; message: string }[] = []
  const tree = pythonLanguage.parser.parse(source)
  const attributes = new Set([...strategyMembers, ...classMethods(source, tree.topNode)])
  tree.iterate({
    enter({ name, from, to, node }) {
      if (!allowDirectives && name === "CallExpression" && node.firstChild?.name === "VariableName"
        && ["trigger", "risk"].includes(source.slice(node.firstChild.from, node.firstChild.to))) {
        problems.push({ from, to, message: "Use the required Trigger or a Risk control." })
      }
      if (name === "ImportStatement") {
        problems.push({ from, to, message: "Imports are disabled. Use array, Decimal, deque, math and Glitch inputs directly." })
        return false
      }
      if (unsupported.has(name)
        || (name === "TryStatement" && node.getChild("*"))
        || (name === "ClassDefinition" && node.getChild("ArgList"))) {
        problems.push({ from, to, message: "Use plain functions, loops and classes in the strategy sandbox." })
      }
      if (name === "UpdateStatement" || name === "AssignStatement" || node.getChild("for")) {
        for (const target of assignedAttributes(node)) {
          problems.push({ from: target.from, to: target.to, message: "Assign to local variables or state[\"name\"], not to attributes." })
        }
      }
      if (name !== "VariableName" && name !== "PropertyName") return
      const word = source.slice(from, to).normalize("NFKC")
      if (name === "PropertyName" ? word.startsWith("_") || !attributes.has(word) : !declaresName(node) && (word.startsWith("__") || unavailable.has(word))) {
        problems.push({ from, to, message: "Use public data fields, local variables and the supplied strategy helpers." })
      }
    },
  })
  return problems
}

function riskLines(source: string, root: SyntaxNode): Risk[] | string {
  const calls = (node: SyntaxNode) => node.name === "ExpressionStatement" && node.firstChild?.name === "CallExpression"
    && node.firstChild.firstChild?.name === "VariableName" && source.slice(node.firstChild.firstChild.from, node.firstChild.firstChild.to) === "risk"
    ? node.firstChild : null
  const statements = children(root).filter(node => node.name !== "Comment").slice(1)
  const leading: SyntaxNode[] = []
  for (const statement of statements) {
    const call = calls(statement)
    if (!call) break
    leading.push(call)
  }
  let total = 0
  const cursor = root.cursor()
  do {
    if (cursor.name === "CallExpression" && cursor.node.firstChild?.name === "VariableName"
      && source.slice(cursor.node.firstChild.from, cursor.node.firstChild.to) === "risk") total++
  } while (cursor.next())
  if (total !== leading.length) return "Declare each risk limit on its own line directly after the trigger."
  const risks: Risk[] = []
  for (const call of leading) {
    const args = children(call.getChild("ArgList") ?? call).filter(node => !["(", ")", ","].includes(node.name))
    const [key, value] = args.map(node => source.slice(node.from, node.to))
    const control = /^(["'])(stop_loss|take_profit|max_hold)\1$/.exec(key ?? "")?.[2]
    const limit = Number(value)
    const risk = control === "stop_loss" || control === "take_profit" || control === "max_hold"
      ? { kind: "risk", control, limit } as const : null
    if (args.length !== 2 || args[0].name !== "String" || args[1].name !== "Number" || !risk
      || (control === "max_hold" && !/^\d+$/.test(value)) || riskProblem(risk) || risks.some(item => item.control === control)) {
      return "Use risk(\"stop_loss\", 0.01 to 100), risk(\"take_profit\", 0.01 to 100) or risk(\"max_hold\", 1 to 10000 whole hours), each at most once."
    }
    risks.push(risk)
  }
  return risks
}

export function strategyProblem(source: string) {
  if (source.length > MAX_SOURCE && Array.from(source).length > MAX_SOURCE) return "Strategy source is limited to 65,536 characters."
  const problem = contextProblems(source)[0]
  if (problem) return problem.message
  const tree = pythonLanguage.parser.parse(source)
  let count = 0
  tree.iterate({ enter({ name, from, node }) {
    if (name === "CallExpression" && source.slice(from, node.firstChild?.to) === "trigger") count++
  } })
  if (count !== 1 || !readTrigger(source.split(/\r?\n/, 1)[0])) return 'Start with one trigger, such as trigger("candle", "1h").'
  const risks = riskLines(source, tree.topNode)
  if (typeof risks === "string") return risks
  const assignments = tree.topNode.getChildren("AssignStatement")
  const output = assignments.some(node => {
    const name = node.firstChild
    return name?.name === "VariableName" && source.slice(name.from, name.to) === "target"
  })
  if (!output) return "Set target to −1, 0 or 1 for each matching event."
}
