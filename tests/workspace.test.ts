import assert from "node:assert/strict"
import test from "node:test"
import { back, close, empty, fit, focus, follow, href, launch, minimize, MIN_W, navigate, open, parse, place, serialize, toggleMaximize } from "../src/lib/workspace.ts"

const desk = { w: 1400, h: 900 }
const pick = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => ({ x, y, w, h })

test("opening an open location focuses it; any other location gets its own window", () => {
  let state = open(empty, "/markets/ETH-USDC", desk)
  state = open(state, "/markets/BTC-USDC", desk)
  state = open(state, "/markets/ETH-USDC", desk)
  assert.deepEqual(state.windows.map(href), ["/markets/ETH-USDC", "/markets/BTC-USDC"])
  assert.equal(state.focused, 1)
  assert.equal(open(state, "/markets/ETH-USDC", desk, true).windows.length, 3)
})

test("the dock focuses an app's frontmost window or opens the app", () => {
  let state = open(open(empty, "/markets/ETH-USDC", desk), "/markets/BTC-USDC", desk)
  state = launch(open(state, "/data/feeds", desk), "/markets", desk)
  assert.equal(state.focused, 2)
  assert.equal(href(launch(state, "/services", desk).windows[3]), "/services")
})

test("container pages are tabs of the Services window", () => {
  let state = launch(empty, "/services", desk)
  state = follow(state, 1, "/containers/lab.worker-1/logs", desk)
  state = launch(open(state, "/markets", desk), "/services", desk)
  assert.deepEqual(state.windows.map(href), ["/containers/lab.worker-1/logs", "/markets"])
  assert.equal(state.focused, 1)
})

test("every data page is a tab of one Data window", () => {
  let state = launch(empty, "/data", desk)
  assert.deepEqual(state.windows.map(href), ["/data/feeds"])
  state = follow(state, 1, "/data/jobs", desk)
  state = launch(open(state, "/markets", desk), "/data", desk)
  assert.deepEqual(state.windows.map(href), ["/data/jobs", "/markets"])
  assert.equal(state.focused, 1)
})

test("links navigate their window, but the editor always opens its own", () => {
  let state = follow(open(empty, "/strategies", desk), 1, "/strategies/s1", desk)
  assert.deepEqual(state.windows.map(href), ["/strategies/s1"])
  state = follow(state, 1, "/strategies/s1?tab=editor", desk)
  assert.deepEqual(state.windows.map(href), ["/strategies/s1", "/strategies/s1?tab=editor"])
  assert.equal(state.windows[1].maximized, true)
  state = follow(state, 2, "/strategies/s1?tab=backtests", desk)
  assert.equal(state.windows.length, 3)
  assert.throws(() => follow(state, 9, "/markets", desk), /unknown window/)
})

test("opening the portfolio from a runner keeps the runner window and portfolio drill-down separate", () => {
  const runner = "/strategies/s1?tab=paper"
  const fill = "/portfolio?group=g1&leg=l1&event=f1"
  let state = follow(open(empty, runner, desk), 1, "/portfolio", desk)
  assert.deepEqual(state.windows.map(href), [runner, "/portfolio"])
  state = follow(state, 2, fill, desk)
  assert.deepEqual(state.windows.map(href), [runner, fill])
  state = close(state, 1)
  assert.deepEqual(state.windows.map(href), [fill])
  assert.equal(state.focused, 2)
})

test("a dialog opens its own small window, and the dock never focuses it", () => {
  let state = follow(open(empty, "/markets/news", desk), 1, "/markets/news/add", desk)
  assert.deepEqual(state.windows.map(href), ["/markets/news", "/markets/news/add"])
  assert.deepEqual([state.windows[1].w, state.windows[1].h], [440, 420])
  assert.equal(launch(state, "/markets/news", desk).focused, 1)
})

test("legacy paths open at their canonical location and the landing page is refused", () => {
  assert.equal(href(open(empty, "/feeds", desk).windows[0]), "/data/feeds")
  assert.throws(() => open(empty, "/", desk), /landing page/)
})

test("each window keeps its own history", () => {
  let state = open(empty, "/data/feeds", desk)
  state = navigate(state, 1, "/data/feeds/btc")
  state = back(state, 1)
  assert.equal(href(state.windows[0]), "/data/feeds")
  state = navigate(state, 1, "/data/jobs")
  assert.deepEqual(state.windows[0].history, ["/data/feeds", "/data/jobs"])
})

test("closing or minimizing the focused window focuses the next visible one", () => {
  let state = open(open(open(empty, "/strategies", desk), "/data/feeds", desk), "/markets", desk)
  state = minimize(state, 3)
  assert.equal(state.focused, 2)
  state = close(state, 2)
  assert.equal(state.focused, 1)
  state = focus(state, 3)
  assert.equal(state.windows.find(win => win.id === 3)?.minimized, false)
})

test("placement clamps size and keeps the title bar on the desktop", () => {
  let state = toggleMaximize(open(empty, "/strategies", desk), 1)
  state = place(state, 1, { x: -5000, y: -40, w: 10, h: 10 }, desk)
  const [win] = state.windows
  assert.equal(win.w, MIN_W)
  assert.equal(win.y, 0)
  assert.equal(win.x, 80 - MIN_W)
  assert.equal(win.maximized, false)
})

test("operations on an unknown window throw", () => {
  assert.throws(() => focus(empty, 9), /unknown window 9/)
  assert.throws(() => close(empty, 9), /unknown window 9/)
})

test("windows scale with the screen and stay on it", () => {
  const state = place(open(empty, "/markets", desk), 1, { x: 700, y: 450, w: 700, h: 450 }, desk)
  assert.deepEqual(pick(fit(state, desk, { w: 2800, h: 1800 }).windows[0]), { x: 1400, y: 900, w: 1400, h: 900 })
  assert.deepEqual(pick(fit(state, desk, { w: 500, h: 400 }).windows[0]), { x: 140, y: 160, w: 360, h: 240 })
  assert.throws(() => fit(state, desk, { w: 0, h: 900 }), /positive/)
})

test("stored layouts round-trip and malformed ones are rejected", () => {
  const state = open(open(empty, "/strategies", desk), "/services", desk)
  assert.deepEqual(parse(serialize(state)), state)
  const stored = JSON.parse(serialize(state))
  assert.throws(() => parse(JSON.stringify({ ...stored, extra: 1 })), /unknown workspace fields: extra/)
  assert.throws(() => parse(JSON.stringify({ ...stored, version: 2 })), /unsupported workspace version/)
  assert.throws(() => parse(JSON.stringify({ ...stored, focused: 7 })), /focused window does not exist/)
  const bad = (change: object) => JSON.stringify({ ...stored, windows: [{ ...stored.windows[0], ...change }] })
  assert.throws(() => parse(bad({ history: ["//evil.example"] })), /history/)
  assert.throws(() => parse(bad({ w: 10 })), /geometry/)
  assert.throws(() => parse(bad({ id: 99 })), /future window id/)
  assert.throws(() => parse(bad({ title: "x" })), /malformed window/)
})
