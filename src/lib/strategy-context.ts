import { readTrigger } from "./strategy-trigger.ts"
import { pythonLanguage } from "@codemirror/lang-python"

export const mathMembers = "ceil floor sqrt exp log log10 isfinite isclose fabs fsum pi e".split(" ")
export const contextNames = ["array", "Decimal", "deque", "math", "Batch", "Candle", "Funding", "FundingEvent", "Mapping"]
export const strategyBuiltins = (
  "abs all any bool dict enumerate filter float int isinstance iter len list map max min next object range reversed " +
  "round set sorted str sum tuple type zip ArithmeticError AssertionError IndexError KeyError TypeError ValueError ZeroDivisionError"
).split(" ")

const unavailable = new Set("eval exec compile open input print globals locals vars dir getattr setattr delattr hasattr help breakpoint".split(" "))
const unsupported = new Set(["WithStatement", "YieldStatement", "YieldExpression", "ScopeStatement", "DecoratedStatement", "async", "await"])

export function contextProblems(source: string) {
  const problems: { from: number; to: number; message: string }[] = []
  pythonLanguage.parser.parse(source).iterate({
    enter({ name, from, to }) {
      if (name === "ImportStatement") {
        problems.push({ from, to, message: "Imports are disabled. Use array, Decimal, deque, math and Glitch inputs directly." })
        return false
      }
      if (unsupported.has(name)) {
        problems.push({ from, to, message: "Use plain functions, loops and classes in the strategy sandbox." })
      }
      if (name !== "VariableName" && name !== "PropertyName") return
      const word = source.slice(from, to).normalize("NFKC")
      if (name === "PropertyName" ? word.startsWith("_") : word.startsWith("__") || unavailable.has(word)) {
        problems.push({ from, to, message: "Use public data fields, local variables and the supplied strategy helpers." })
      }
    },
  })
  return problems
}

export function strategyProblem(source: string) {
  const problem = contextProblems(source)[0]
  if (problem) return problem.message
  const tree = pythonLanguage.parser.parse(source)
  let count = 0
  tree.iterate({ enter({ name, from, node }) {
    if (name === "CallExpression" && source.slice(from, node.firstChild?.to) === "trigger") count++
  } })
  if (count !== 1 || !readTrigger(source.split(/\r?\n/, 1)[0])) return 'Start with one trigger, such as trigger("candle", "1h").'
  const assignments = tree.topNode.getChildren("AssignStatement")
  const output = assignments.some(node => {
    const name = node.firstChild
    return name?.name === "VariableName" && source.slice(name.from, name.to) === "target"
  })
  if (!output) return "Set target to −1, 0 or 1 for each matching event."
}
