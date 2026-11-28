import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PANEL_API_PREFIX, PANEL_ENDPOINTS, registerPanelRpc } from '../lib/panel-rpc.js'

// Minimal registrar capturing the exact routes registerPanelRpc stands up.
// Real hosts fire this through ctx.inject(['connection']); bare harnesses
// without the service never reach it (the guarded skip is exercised by every
// suite mock whose inject fires with a seam-less context).
function mockRegistrar() {
  const routes = new Map()
  return {
    routes,
    connection: {
      fetch: {
        register(route) {
          assert.ok(!routes.has(route.path), `duplicate exact route ${route.path}`)
          routes.set(route.path, route)
        },
      },
    },
  }
}

test('panel rpc: registers one POST route per panel endpoint under /api/topics-memory', () => {
  const ctx = mockRegistrar()
  registerPanelRpc(ctx)
  assert.deepEqual([...ctx.routes.keys()], PANEL_ENDPOINTS.map(endpoint => `${PANEL_API_PREFIX}/${endpoint}`))
  for (const route of ctx.routes.values()) {
    assert.deepEqual(route.methods, ['POST'])
    assert.equal(route.requestBody, 'buffered')
  }
})

test('panel rpc: every stub answers 501 not_implemented naming its endpoint', async () => {
  const ctx = mockRegistrar()
  registerPanelRpc(ctx)
  for (const [path, route] of ctx.routes) {
    const response = await route.fetch(new Request(`https://dsh.local${path}`, { method: 'POST' }))
    assert.equal(response.status, 501)
    const body = await response.json()
    assert.equal(body.error, 'not_implemented')
    assert.equal(body.endpoint, path)
  }
})

test('panel rpc: missing connection service skips registration instead of failing apply', () => {
  // The suite-wide mock contract: inject callbacks fire with a seam-less
  // context — the skeleton must degrade, not crash activation.
  registerPanelRpc({})
})
