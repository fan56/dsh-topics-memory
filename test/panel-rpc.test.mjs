import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CONFIG_DEFAULTS, CONFIG_KEYS } from '../lib/config.js'
import { recordPipelineEvent } from '../lib/pipeline-events.js'
import { PANEL_API_PREFIX, PANEL_ENDPOINTS, parseClientRequestFallback, registerPanelRpc } from '../lib/panel-rpc.js'
import { TopicsService } from '../lib/service.js'
import { BundleStore } from '../lib/store.js'

// Minimal registrar capturing the exact routes registerPanelRpc stands up.
function mockRegistrar(data) {
  const routes = new Map()
  return {
    routes,
    data,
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

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'topics-panel-rpc-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new BundleStore(root, { gitDisabled: true })
  const service = new TopicsService(store, () => ({ ...CONFIG_DEFAULTS, topK: 2 }))
  await store.ensure()
  await service.saveTopic({ slug: 'alpha', title: 'Alpha', conclusion: 'Alpha conclusion', tags: ['one'] })
  await service.saveTopic({
    slug: 'beta',
    title: 'Beta',
    conclusion: 'Beta conclusion',
    depends: ['topics/alpha.md'],
  })
  const at = new Date().toISOString()
  await store.appendInjectionRecord({
    at,
    queryTokenCount: 3,
    rosterSize: 2,
    hits: [{ slug: 'alpha', score: 1, reasons: ['tag'], viaGraph: false }],
    nearMisses: [{ slug: 'beta', score: 0.22 }],
    injected: true,
    usedTokens: 120,
  })
  await store.appendInjectionRecord({
    at,
    queryTokenCount: 2,
    rosterSize: 2,
    hits: [],
    nearMisses: [],
    injected: false,
  })
  await store.appendOpenRecord({ slug: 'alpha', at, source: 'pointer', score: 1 })
  await store.appendObservation({ kind: 'decision', source: 'model', text: 'keep observing' })
  await store.writeDistillState({ at, ok: true, marked: 1 })
  await store.writeConsolidateState({ at, ok: true, reason: 'no-clusters' })
  await recordPipelineEvent(root, { at, kind: 'slow-lane-outcome', detail: { outcome: 'delivered' } })
  await recordPipelineEvent(root, { at, kind: 'link-ref-rejected', detail: { slug: 'missing' } })
  return { store, service, getConfig: () => ({ ...CONFIG_DEFAULTS, topK: 2 }) }
}

let rpcSeq = 0
function rpcRequest(route, payload = {}) {
  const rpcId = `panel-test-${++rpcSeq}`
  return new Request(`https://dsh.local${route.path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'client-request',
      rpcId,
      method: route.path.slice('/api/'.length),
      payload,
    }),
  })
}

async function callRoute(ctx, endpoint, payload = {}) {
  const route = ctx.routes.get(`${PANEL_API_PREFIX}/${endpoint}`)
  assert.ok(route, `missing route ${endpoint}`)
  const response = await route.fetch(rpcRequest(route, payload))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.type, 'server-response')
  assert.equal(body.result.ok, true)
  return body.result.value
}

test('panel rpc: registers one POST route per each of the five panel endpoints', () => {
  const ctx = mockRegistrar({})
  registerPanelRpc(ctx, ctx.data)
  assert.deepEqual([...ctx.routes.keys()], PANEL_ENDPOINTS.map(endpoint => `${PANEL_API_PREFIX}/${endpoint}`))
  assert.deepEqual(PANEL_ENDPOINTS, ['topics', 'stats', 'graph', 'pipeline', 'config'])
  for (const route of ctx.routes.values()) {
    assert.deepEqual(route.methods, ['POST'])
    assert.equal(route.requestBody, 'buffered')
  }
})

test('panel rpc: missing connection service skips registration instead of failing apply', () => {
  registerPanelRpc({}, {})
})

test('panel rpc: topics returns list/backlinks and slug detail/history from the live store', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)

  const list = await callRoute(ctx, 'topics')
  assert.deepEqual(list.topics.map((topic) => topic.slug).sort(), ['alpha', 'beta'])
  assert.deepEqual(list.backlinks.alpha, [{ slug: 'beta', via: 'depends' }])

  const detail = await callRoute(ctx, 'topics', { slug: 'alpha' })
  assert.equal(detail.topic.fm.title, 'Alpha')
  assert.deepEqual(detail.backlinks, [{ slug: 'beta', via: 'depends' }])
  assert.deepEqual(detail.history, { entries: [] })

  const missing = ctx.routes.get(`${PANEL_API_PREFIX}/topics`)
  const response = await missing.fetch(rpcRequest(missing, { slug: '../escape' }))
  const body = await response.json()
  assert.equal(body.result.ok, false)
  assert.equal(body.result.error.code, 'not_found')
})

test('panel rpc: stats returns service aggregate plus open/usage/zero-open metrics', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)

  const stats = await callRoute(ctx, 'stats')
  assert.equal(stats.rounds, 2)
  assert.equal(stats.injectedRounds, 1)
  assert.equal(stats.hitRate, 0.5)
  assert.equal(stats.zeroHitRounds, 1)
  assert.equal(stats.avgBudgetUtilization, 120)
  assert.equal(stats.topTopics[0].slug, 'alpha')
  assert.equal(stats.openPanel.pointerEntries, 1)
  assert.equal(stats.openPanel.openRate, 1)
  assert.equal(stats.usage.find((row) => row.slug === 'alpha').hits, 1)
  assert.deepEqual(stats.sourceCounts, { injections: 2, opens: 1 })
})

test('panel rpc: graph returns viz.buildGraph nodes/edges and conclusions', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)

  const graph = await callRoute(ctx, 'graph')
  assert.deepEqual(graph.nodes.map((node) => node.id).sort(), ['alpha', 'beta'])
  assert.deepEqual(graph.edges, [{ from: 'beta', to: 'alpha', via: 'depends' }])
  assert.equal(graph.conclusions.alpha, 'Alpha conclusion')
})

test('panel rpc: pipeline returns status/heartbeat/state and all seven event-kind counts', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)

  const pipeline = await callRoute(ctx, 'pipeline')
  assert.equal(pipeline.status.topicCount, 2)
  assert.equal(pipeline.status.observationsPending, 1)
  assert.equal(pipeline.status.observationsTotal, 1)
  assert.equal(typeof pipeline.heartbeat.lastInjectionAt, 'string')
  assert.equal(typeof pipeline.heartbeat.lastObservationAt, 'string')
  assert.equal(pipeline.distillState.marked, 1)
  assert.equal(pipeline.consolidateState.reason, 'no-clusters')
  assert.equal(pipeline.eventKinds.length, 7)
  assert.equal(pipeline.total, 2)
  assert.equal(pipeline.counts['slow-lane-outcome'], 1)
  assert.equal(pipeline.counts['link-ref-rejected'], 1)
  assert.equal(pipeline.events.length, 2)
})

test('panel rpc: config returns every CONFIG_KEYS entry with current/default values and choices', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)

  const config = await callRoute(ctx, 'config')
  assert.equal(CONFIG_KEYS.length, 39)
  assert.equal(config.keyCount, CONFIG_KEYS.length)
  assert.equal(config.keys.length, CONFIG_KEYS.length)
  assert.equal(config.keys.find((row) => row.key === 'topK').value, 2)
  assert.equal(Object.hasOwn(config, 'values'), false)
  assert.equal(config.defaults.topK, 4)
  assert.equal(config.defaults.showInSidebar, true)
  assert.deepEqual(config.keys.find((row) => row.key === 'injectMode').choices, ['pointer', 'digest'])
  assert.deepEqual(config.keys.find((row) => row.key === 'autoInject').choices, ['on', 'off'])
  const showInSidebar = config.keys.find((row) => row.key === 'showInSidebar')
  assert.equal(showInSidebar.value, true)
  assert.equal(showInSidebar.defaultValue, true)
  assert.equal(showInSidebar.displayKey, 'show-in-sidebar')
  assert.deepEqual(showInSidebar.choices, ['on', 'off'])
  assert.equal(showInSidebar.group, 'interface')
  assert.equal(showInSidebar.warning, null)
  assert.equal(config.keys.find((row) => row.key === 'topK').value, 2)
})

test('panel rpc: stats route reads injections once for a consistent snapshot', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)
  const original = data.store.readInjectionRecords.bind(data.store)
  let reads = 0
  data.store.readInjectionRecords = async (...args) => {
    reads += 1
    return original(...args)
  }
  const stats = await callRoute(ctx, 'stats')
  assert.equal(reads, 1)
  assert.equal(stats.rounds, 2)
  assert.equal(stats.sourceCounts.injections, 2)
})

test('panel rpc: config falls back per invalid key and marks the warning', async (t) => {
  const data = await fixture(t)
  data.getConfig = () => ({ ...CONFIG_DEFAULTS, topK: 'bad', usageBoost: Number.POSITIVE_INFINITY, injectMode: 7 })
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)
  const config = await callRoute(ctx, 'config')
  const topK = config.keys.find(row => row.key === 'topK')
  const usageBoost = config.keys.find(row => row.key === 'usageBoost')
  const injectMode = config.keys.find(row => row.key === 'injectMode')
  assert.equal(topK.value, CONFIG_DEFAULTS.topK)
  assert.match(topK.warning, /已回退默认值/)
  assert.equal(usageBoost.value, CONFIG_DEFAULTS.usageBoost)
  assert.match(usageBoost.warning, /已回退默认值/)
  assert.equal(injectMode.value, CONFIG_DEFAULTS.injectMode)
  assert.equal(config.keys.find(row => row.key === 'totalBudget').warning, null)
})

test('panel rpc: absent optional config keys fall back silently without a warning', async (t) => {
  const data = await fixture(t)
  const current = { ...CONFIG_DEFAULTS }
  delete current.zeroOpenDecay
  delete current.usageBoost
  data.getConfig = () => current
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)
  const config = await callRoute(ctx, 'config')
  for (const key of ['zeroOpenDecay', 'usageBoost']) {
    const row = config.keys.find(candidate => candidate.key === key)
    assert.equal(row.value, CONFIG_DEFAULTS[key])
    assert.equal(row.warning, null, `absent key ${key} is unset, not invalid`)
  }
  assert.equal(config.keys.filter(row => row.warning != null).length, 0)
})

test('panel rpc: fallback envelope parser checks type, id and method', () => {
  const method = 'topics-memory/stats'
  const valid = parseClientRequestFallback({ type: 'client-request', rpcId: 'rpc-1', method, payload: {} }, method)
  assert.equal(valid.success, true)
  assert.equal(parseClientRequestFallback({ type: 'client-request', rpcId: '', method }, method).success, false)
  assert.equal(parseClientRequestFallback({ type: 'client-request', rpcId: 'rpc-1', method: 'other' }, method).success, false)
  assert.equal(parseClientRequestFallback({ type: 'server-response', rpcId: 'rpc-1', method }, method).success, false)
})

test('panel rpc: rejects malformed RPC envelopes before reading data', async (t) => {
  const data = await fixture(t)
  const ctx = mockRegistrar(data)
  registerPanelRpc(ctx, data)
  const route = ctx.routes.get(`${PANEL_API_PREFIX}/stats`)
  const response = await route.fetch(new Request(`https://dsh.local${route.path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'bad', method: 'topics-memory/topics', payload: {} }),
  }))
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'invalid_rpc_envelope' })
})
