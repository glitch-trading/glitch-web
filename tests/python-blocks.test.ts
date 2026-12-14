import assert from "node:assert/strict"
import test from "node:test"
import { blocksToPython, changeBlocks, pythonToBlocks, type LogicBlock, type PythonProgram } from "../src/lib/python-blocks.ts"
import { allTemplates } from "../src/lib/strategy-templates.ts"

function valid(result: PythonProgram) {
  if (!result.ok) assert.fail(result.message)
  return result
}

function parse(source: string) {
  return valid(pythonToBlocks(source))
}

function body(block: LogicBlock) {
  return block.parts[0].children
}

test("templates, decorators, expressions, comments and line endings survive a round trip", () => {
  for (const source of [...Object.values(allTemplates), "", "# empty\r\n", "a=1; b=2 # note",
    "@log(level=2)\nasync def run(data):\n    async with session() as s:\n        async for x in data:\n            await s.send(x)\n",
    "x = {k: f'{v!r}' for k,v in data if v}\ny = lambda a: a[1:]\n",
    "def f():\r\n\treturn '''first\r\nsecond'''  # note\r\n"]) {
    assert.equal(blocksToPython(parse(source)), source)
  }
})

test("class and function containers expose their own signatures and outputs", () => {
  const source = `@register
class Strategy(Base, Mixin):
    @staticmethod
    def choose(x: int, /, pair=(1, 2), *args, flag=True, **kwargs) -> int:
        def inner():
            return 999
        if flag:
            return x
        elif pair:
            return pair[0]
        else:
            return 0

    def stream(self):
        yield from values
        yield 1
`
  const [cls] = parse(source).blocks
  assert.equal(cls.kind, "Class")
  assert.deepEqual(cls.inputs, ["Base", "Mixin"])
  assert.deepEqual(cls.decorators, ["@register"])
  const [fn, stream] = body(cls)
  assert.equal(fn.kind, "Function")
  assert.deepEqual(fn.decorators, ["@staticmethod"])
  assert.deepEqual(fn.inputs, ["x: int", "pair=(1, 2)", "*args", "flag=True", "**kwargs"])
  assert.equal(fn.annotation, "int")
  assert.deepEqual(fn.outputs, ["x", "pair[0]", "0"])
  assert.deepEqual(body(fn)[0].outputs, ["999"])
  assert.deepEqual(body(fn)[1].parts.map(part => part.label), ["If", "elif", "else"])
  assert.deepEqual(stream.outputs, ["yield from values", "yield 1"])
})

test("editing nested loop targets, conditions and outputs changes only their source ranges", () => {
  const source = `def count(items):
    total = 0
    for k, v in items:
        if v > 2:  # threshold
            total += 1
        else:
            continue
    return total
`
  const program = parse(source)
  const [, loop, result] = body(program.blocks[0])
  const [condition] = body(loop)
  const fields = [...loop.parts[0].fields, ...condition.parts[0].fields, ...result.parts[0].fields]
  const edited = valid(changeBlocks(program, { action: "edit", fields }, ["i, v", "enumerate(items)", "v >= 5", "total + 1"]))
  assert.equal(edited.source, source.replace("k, v in items", "i, v in enumerate(items)").replace("v > 2", "v >= 5").replace("return total", "return total + 1"))
  assert.deepEqual(edited.blocks[0].outputs, ["total + 1"])
})

test("try, with, while and match retain distinct suites including cleanup", () => {
  const source = `try:
    with acquire() as resource:
        while resource.ready:
            match resource.read():
                case 0:
                    break
                case value if value > 0:
                    emit(value)
except ValueError as err:
    raise
else:
    done()
finally:
    cleanup()
`
  const [attempt] = parse(source).blocks
  assert.deepEqual(attempt.parts.map(part => part.label), ["Try", "except", "else", "finally"])
  const [context] = body(attempt)
  const [loop] = body(context)
  const [match] = body(loop)
  assert.deepEqual([context.kind, loop.kind, match.kind], ["With", "While", "Match"])
  assert.deepEqual(body(match).map(item => item.kind), ["Case", "Case"])
})

test("insert a method into a tab-indented class, edit its fields, then remove its only statement", () => {
  const initial = parse("class Demo:\r\n\tpass\r\n")
  const method = valid(changeBlocks(initial, { action: "inside", block: body(initial.blocks[0])[0] }, ["def f(self):\n    return 3"]))
  assert.equal(method.source, "class Demo:\r\n\tdef f(self):\r\n\t\treturn 3\r\n")
  const fn = body(method.blocks[0])[0]
  const edited = valid(changeBlocks(method, { action: "edit", fields: fn.parts[0].fields }, ["scale", "self, x=1"]))
  assert.deepEqual(body(edited.blocks[0])[0].inputs, ["self", "x=1"])
  const removed = valid(changeBlocks(method, { action: "remove", block: body(fn)[0] }, []))
  assert.equal(removed.source, method.source.replace("return 3", "pass"))
})

test("insert before or after a compound statement without separating its branches", () => {
  const program = parse("if x: a()\nelse: b() # keep\n")
  const block = program.blocks[0]
  assert.equal(valid(changeBlocks(program, { action: "before", block }, ["x = 3"])).source, "x = 3\n" + program.source)
  assert.equal(valid(changeBlocks(program, { action: "after", block }, ["done()"])).source, program.source + "done()\n")
  assert.equal(valid(changeBlocks(parse(""), { action: "append" }, ["x = 1"])).source, "x = 1\n")
})

test("malformed edits, overlapping ranges and missing input cannot overwrite the draft", () => {
  const program = parse("if value:\n    pass\n")
  const [block] = program.blocks
  const fields = block.parts[0].fields
  assert.equal(pythonToBlocks("def broken(:\n    pass").ok, false)
  assert.equal(changeBlocks(program, { action: "edit", fields }, ["value >"]).ok, false)
  assert.equal(changeBlocks(program, { action: "edit", fields }, []).ok, false)
  assert.equal(changeBlocks(program, { action: "append" }, ["  "]).ok, false)
  assert.throws(() => blocksToPython(program, [block, block].map(target => ({ target, text: "" }))))
  assert.equal(blocksToPython(program), "if value:\n    pass\n")
})

test("rejects mismatched indentation and misplaced control statements", () => {
  for (const source of ["if ready:\n    run()\n  stop()", "   run()", "break", "continue", "return 1", "yield result",
    "for item in items:\n    def nested():\n        break"]) {
    assert.equal(pythonToBlocks(source).ok, false, source)
  }
  const inline = parse("if ready: run()")
  assert.equal(changeBlocks(inline, { action: "before", block: body(inline.blocks[0])[0] }, ["check()"]).ok, false)
})

test("new statements go before a terminal return and removal keeps adjacent comments", () => {
  const program = parse("def f():\n    return result  # final\n")
  const result = valid(changeBlocks(program, { action: "inside", block: body(program.blocks[0])[0] }, ["result = 5"]))
  assert.equal(result.source, "def f():\n    result = 5\n    return result  # final\n")
  assert.equal(valid(changeBlocks(result, { action: "remove", block: body(result.blocks[0])[0] }, [])).source, program.source)
})

test("moving a compound block preserves its contents, inline comments and final newline convention", () => {
  const program = parse("x = 1  # initial\r\nif ready:\r\n    go()  # run")
  const [first, second] = program.blocks.filter(block => block.kind !== "Comment")
  const moved = valid(changeBlocks(program, { action: "swap", first, second }, []))
  assert.equal(moved.source, "if ready:\r\n    go()  # run\r\nx = 1  # initial")
  assert.equal(changeBlocks(program, { action: "swap", first, second: body(second)[0] }, []).ok, false)
  const three = parse("a()\nb()\nc()")
  assert.equal(changeBlocks(three, { action: "swap", first: three.blocks[0], second: three.blocks[2] }, []).ok, false)
})

test("inline suites expand into indented blocks before their return", () => {
  const start = parse("class Demo:\n    def score(self): return total # value\n")
  const output = body(body(start.blocks[0])[0])[0]
  const edited = valid(changeBlocks(start, { action: "inside", block: output }, ["total = 4"]))
  assert.equal(edited.source, "class Demo:\n    def score(self):\n        total = 4\n        return total # value\n")
})
