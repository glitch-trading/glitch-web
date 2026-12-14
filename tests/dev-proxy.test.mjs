import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import test from "node:test"
import { createServer as createVite } from "vite"

test("the local proxy maps only its own browser origin to the loopback API", async t => {
  const api = createServer((request, response) => {
    response.writeHead(request.headers.origin === `http://${request.headers.host}` ? 204 : 403)
    response.end()
  })
  api.listen(0, "127.0.0.1")
  await once(api, "listening")
  t.after(() => api.close())
  const previous = process.env.GLITCH_API_URL
  process.env.GLITCH_API_URL = `http://127.0.0.1:${api.address().port}`
  t.after(() => {
    if (previous === undefined) delete process.env.GLITCH_API_URL
    else process.env.GLITCH_API_URL = previous
  })
  const vite = await createVite({ server: { host: "127.0.0.1", port: 0, ws: false }, optimizeDeps: { noDiscovery: true } })
  t.after(() => vite.close())
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  const send = headers => fetch(`${origin}/api/strategies`, { method: "POST", headers })
  assert.equal((await send({ origin })).status, 204)
  assert.equal((await send({ origin: "https://example.org" })).status, 403)
  assert.equal((await send({ origin: "http://localhost:1234" })).status, 403)
  assert.equal((await send({})).status, 403)
})
