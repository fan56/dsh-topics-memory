import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { Context, Service } from '@deepseek-ai/cordis'

// The build splices these modules into the classic client artifact and removes
// their intermediate JS files. Transpile the type-only sources in-memory so the
// pure renderer and config writer remain directly testable after `npm run build`.
async function loadTabModule(name) {
  const source = readFileSync(new URL(`../src/client/${name}.ts`, import.meta.url), 'utf8')
  const emit = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(emit).toString('base64')}`)
}

function loadClientPlugin() {
  let registration
  vm.runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    __ModuleLoader__: {
      load(entry) { registration = entry },
    },
  })
  class Component {
    constructor(props) { this.props = props; this.state = { failed: false } }
    render() { return this.props.children }
  }
  return registration.factory(() => ({
    Component,
    createElement(type, props, ...children) { return { type, props, children } },
  }))
}

function createHookHarness() {
  const states = []
  const refs = []
  let stateIndex = 0
  let refIndex = 0
  let effects = []
  return {
    React: {
      useState(initial) {
        const index = stateIndex++
        if (index === states.length) states.push(initial)
        return [states[index], value => {
          states[index] = typeof value === 'function' ? value(states[index]) : value
        }]
      },
      useRef(initial) {
        const index = refIndex++
        if (index === refs.length) refs.push({ current: initial })
        return refs[index]
      },
      useEffect(effect) { effects.push(effect) },
    },
    render(component, runEffects = false) {
      stateIndex = 0
      refIndex = 0
      effects = []
      const tree = component()
      if (runEffects) for (const effect of effects) effect()
      return tree
    },
  }
}

function findElement(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (node === null || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  return findElement(node.children, predicate)
}

async function flushAsync() {
  await new Promise(resolve => setImmediate(resolve))
}

const { createGraphTab, hasCrossedGraphDragThreshold, layoutGraph, normalizeGraphData, renderGraphSvgMarkup } = await loadTabModule('tab-graph')
const { reconcileConfigDrafts, writeConfigChanges } = await loadTabModule('tab-config')
const { createTopicsTab } = await loadTabModule('tab-topics')
const { normalizePipelineData } = await loadTabModule('tab-pipeline')

test('panel client: graph SVG escapes malicious node id/title/status and never injects tags', () => {
  const node = {
    id: `id"<&'`,
    title: `<svg onload=x>&"'`,
    status: `stable"<&'`,
    tags: [`<img src=x onerror=alert(3)>`, `" onfocus="alert(4)&'`],
    degree: 1,
  }
  const graph = { nodes: [node], edges: [], conclusions: new Map() }
  const markup = renderGraphSvgMarkup(graph, layoutGraph(graph, 960, 560, 0))

  assert.ok(markup.includes('data-node-id="id&quot;&lt;&amp;&#39;"'))
  assert.ok(markup.includes('aria-label="&lt;svg onload=x&gt;&amp;&quot;&#39;，stable&quot;&lt;&amp;&#39;"'))
  assert.ok(markup.includes('>&lt;svg onload=x&gt;&amp;&quot;&#39;</text>'))
  assert.equal(markup.includes(node.id), false)
  assert.equal(markup.includes(node.title), false)
  assert.equal(markup.includes(node.status), false)
  for (const tag of node.tags) assert.equal(markup.includes(tag), false)
  assert.doesNotMatch(markup, /onerror=|onfocus=/)
})

test('panel client: prototype-like graph slugs remain ordinary map keys', () => {
  const graph = normalizeGraphData({
    nodes: [
      { id: '__proto__', title: 'Proto', status: 'stable', tags: [], degree: 0 },
      { id: 'toString', title: 'String', status: 'draft', tags: [], degree: 0 },
    ],
    edges: [],
    conclusions: JSON.parse('{"__proto__":"proto conclusion","toString":"string conclusion"}'),
  })
  assert.ok(graph)
  assert.equal(graph.conclusions.get('__proto__'), 'proto conclusion')
  assert.equal(graph.conclusions.get('toString'), 'string conclusion')
  const markup = renderGraphSvgMarkup(
    graph,
    layoutGraph(graph, 960, 560, 0),
    '',
    '__proto__',
    null,
    new Map([['toString', { x: 12, y: 34 }]]),
  )
  assert.match(markup, /data-node-id="__proto__"/)
  assert.match(markup, /data-node-id="toString"/)
})

test('panel client: graph prototype statuses and negative degrees cannot corrupt SVG values', () => {
  const graph = normalizeGraphData({
    nodes: [{ id: 'constructor', title: 'Constructor', status: 'constructor', tags: [], degree: -4 }],
    edges: [],
    conclusions: {},
  })
  const markup = renderGraphSvgMarkup(graph, layoutGraph(graph))
  assert.match(markup, /<circle r="6" fill="#4f8cff"\/>/)
  assert.doesNotMatch(markup, /function Object|r="-/)
})

test('panel client: pipeline narrows malformed data and retains broken/conflict lists', () => {
  const normalized = normalizePipelineData({
    status: { topicCount: 'bad', broken: ['bad.md', 3], conflicts: ['constructor'] },
    distillState: { created: 'not-an-array', detail: 9, marked: Number.NaN },
    events: [null, { at: '2026-11-28', kind: 'slow-lane-outcome', detail: { outcome: 'delivered', nested: {} } }],
    counts: { invalid: Number.POSITIVE_INFINITY, valid: 2 },
  })
  assert.equal(normalized.status.topicCount, 0)
  assert.deepEqual(normalized.status.broken, ['bad.md'])
  assert.deepEqual(normalized.status.conflicts, ['constructor'])
  assert.deepEqual(normalized.distillState.created, [])
  assert.equal(normalized.distillState.marked, 0)
  assert.deepEqual(normalized.events, [{ at: '2026-11-28', kind: 'slow-lane-outcome', detail: { outcome: 'delivered' } }])
  assert.deepEqual(normalized.counts, { valid: 2 })
})

test('panel client: graph pointer click stays below the drag threshold and selects on pointerup', async () => {
  const drag = { startX: 100, startY: 100 }
  assert.equal(hasCrossedGraphDragThreshold(drag, 102.99, 100), false)
  assert.equal(hasCrossedGraphDragThreshold(drag, 103, 100), true)

  const harness = createHookHarness()
  const captures = []
  const releases = []
  const svg = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 560 }) }
  const canvas = {
    querySelector: selector => selector === 'svg' ? svg : null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 560 }),
    setPointerCapture: pointerId => captures.push(pointerId),
    releasePointerCapture: pointerId => releases.push(pointerId),
  }
  const node = {
    closest: () => node,
    getAttribute: name => name === 'data-node-id' ? 'alpha' : null,
  }
  const ctx = {
    React: harness.React,
    h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    strokeIcon: () => null,
    iconSize: () => 14,
    async fetchPanelData() {
      return { nodes: [{ id: 'alpha', title: 'Alpha', status: 'stable', tags: [], degree: 0 }], edges: [], conclusions: {} }
    },
  }
  const tab = createGraphTab(ctx)
  const render = (runEffects = false) => harness.render(() => tab.render({ tab, connection: {} }), runEffects)
  render(true)
  await flushAsync()

  let tree = render()
  let canvasElement = findElement(tree, element => element.props?.className === 'tmm-graph-canvas')
  const event = (clientX, clientY) => ({
    target: node, currentTarget: canvas, pointerId: 7, button: 0, clientX, clientY,
    preventDefault() {}, stopPropagation() {},
  })
  canvasElement.props.onPointerMove(event(100, 100))
  tree = render()
  canvasElement = findElement(tree, element => element.props?.className === 'tmm-graph-canvas')
  canvasElement.props.onPointerDown(event(100, 100))
  assert.deepEqual(captures, [])

  const markupBefore = findElement(canvasElement.children, element => element.props?.dangerouslySetInnerHTML).props.dangerouslySetInnerHTML.__html
  canvasElement.props.onPointerMove(event(102, 100))
  tree = render()
  canvasElement = findElement(tree, element => element.props?.className === 'tmm-graph-canvas')
  const markupBelowThreshold = findElement(canvasElement.children, element => element.props?.dangerouslySetInnerHTML).props.dangerouslySetInnerHTML.__html
  assert.equal(markupBelowThreshold, markupBefore)
  assert.deepEqual(captures, [])

  canvasElement.props.onPointerMove(event(103, 100))
  assert.deepEqual(captures, [7])
  tree = render()
  canvasElement = findElement(tree, element => element.props?.className === 'tmm-graph-canvas')
  assert.match(findElement(canvasElement.children, element => element.props?.dangerouslySetInnerHTML).props.dangerouslySetInnerHTML.__html, /translate\(103\.00,100\.00\)/)
  canvasElement.props.onPointerUp(event(103, 100))
  assert.deepEqual(releases, [7])
  tree = render()
  assert.equal(findElement(tree, element => element.props?.className === 'tmm-graph-summary-title').children[0], '未选中')

  canvasElement = findElement(tree, element => element.props?.className === 'tmm-graph-canvas')
  canvasElement.props.onPointerDown(event(103, 100))
  canvasElement.props.onPointerUp(event(103, 100))
  tree = render()
  assert.equal(findElement(tree, element => element.props?.className === 'tmm-graph-summary-title').children[0], 'Alpha')
  assert.deepEqual(captures, [7])
})

test('panel client: config form writes all changed keys in one mutate call', async () => {
  const changes = [
    { key: 'topK', value: 2, type: 'number' },
    { key: 'injectMode', value: 'digest', type: 'string' },
  ]
  let calls = 0
  const ctx = {
    configForms: {
      get(entryId) {
        assert.equal(entryId, 'dsh-topics-memory')
        return {
          async mutate(ops) {
            calls += 1
            assert.deepEqual(ops, [
              { op: 'set', path: ['topK'], value: 2 },
              { op: 'set', path: ['injectMode'], value: 'digest' },
            ])
            return true
          },
        }
      },
    },
  }
  const connection = { rpc: { call() { throw new Error('raw fallback must not run') } } }
  await writeConfigChanges(ctx, connection, changes)
  assert.equal(calls, 1)
})

test('panel client: raw settings fallback sends one revision-fenced batch', async () => {
  const changes = [
    { key: 'topK', value: 2, type: 'number' },
    { key: 'injectMode', value: 'digest', type: 'string' },
  ]
  const calls = []
  const connection = {
    rpc: {
      async call(channel, method, payload) {
        calls.push({ channel, method, payload })
        if (method === 'settings/describe') {
          return { ok: true, value: { writable: true, namespaces: [{ ns: 'dsh-topics-memory', revision: 7 }] } }
        }
        if (method === 'settings/mutate') return { ok: true, value: { revision: 8 } }
        throw new Error(`unexpected RPC ${method}`)
      },
    },
  }
  await writeConfigChanges({}, connection, changes)
  assert.deepEqual(calls.map(call => call.method), ['settings/describe', 'settings/mutate'])
  assert.deepEqual(calls[1].payload.args, [
    'dsh-topics-memory',
    [
      { op: 'set', path: ['topK'], value: 2 },
      { op: 'set', path: ['injectMode'], value: 'digest' },
    ],
    7,
  ])
})

test('panel client: null config form falls back to raw settings without throwing', async () => {
  const calls = []
  const ctx = { configForms: { get: () => null } }
  const connection = {
    rpc: {
      async call(channel, method, payload) {
        calls.push({ channel, method, payload })
        if (method === 'settings/describe') {
          return { ok: true, value: { writable: true, namespaces: [{ ns: 'dsh-topics-memory', revision: 3 }] } }
        }
        return { ok: true, value: { revision: 4 } }
      },
    },
  }
  await writeConfigChanges(ctx, connection, [{ key: 'topK', value: 2, type: 'number' }])
  assert.deepEqual(calls.map(call => call.method), ['settings/describe', 'settings/mutate'])
})

test('panel client: refresh reconciliation clears only drafts equal to host values', () => {
  const data = {
    keyCount: 2,
    keys: [
      { key: 'topK', displayKey: 'top-k', type: 'number', defaultValue: 4, value: 2, choices: null },
      { key: 'injectMode', displayKey: 'inject-mode', type: 'string', defaultValue: 'pointer', value: 'pointer', choices: ['pointer', 'digest'] },
    ],
  }
  const reconciled = reconcileConfigDrafts(
    data,
    { topK: '2', injectMode: 'digest' },
    new Set(['topK', 'injectMode']),
  )
  assert.deepEqual(reconciled.confirmed.map(row => row.key), ['topK'])
  assert.deepEqual([...reconciled.dirtyKeys], ['injectMode'])
  assert.equal(reconciled.drafts.topK, '2')
  assert.equal(reconciled.drafts.injectMode, 'digest')
})

test('panel client: rejected config mutation names the submitted keys', async () => {
  const ctx = { configForms: { get() { return { mutate: async () => false } } } }
  await assert.rejects(
    writeConfigChanges(ctx, {}, [{ key: 'topK', value: 2, type: 'number' }]),
    /宿主拒绝写入：top-k/,
  )
})

test('panel client: missing configForms does not block panel apply', () => {
  const plugin = loadClientPlugin()
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'connection'])
  const slots = []
  plugin.apply({
    slots: {
      inject(name) { slots.push(name) },
      register() { throw new Error('slot owner is deferred') },
    },
    connection: {},
    effect() {},
  })
  assert.deepEqual(slots, ['main', 'sidebar.panellist'])
})

class MockSlots extends Service {
  constructor(ctx) { super(ctx, 'slots') }
  inject() {}
  register() { return () => {} }
}

class MockConnection extends Service {
  constructor(ctx) { super(ctx, 'connection') }
}

class MockConfigForms extends Service {
  constructor(ctx) { super(ctx, 'configForms') }
  get() { return { mutate: async () => true } }
}

async function assertPanelFiberActive(withConfigForms) {
  const ctx = new Context()
  const serviceFibers = [ctx.plugin(MockSlots), ctx.plugin(MockConnection)]
  if (withConfigForms) serviceFibers.push(ctx.plugin(MockConfigForms))
  await Promise.all(serviceFibers)

  const plugin = loadClientPlugin()
  const panelFiber = ctx.plugin(plugin)
  let applyError
  try {
    try { await panelFiber } catch (error) { applyError = error }
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(applyError, undefined, applyError?.message ?? 'panel apply failed')
    assert.equal(panelFiber.state, 2, `panel fiber state = ${panelFiber.state}`)
    assert.deepEqual(Array.from(plugin.inject), ['slots', 'connection'])
  } finally {
    await panelFiber.dispose()
    await Promise.all(serviceFibers.map(fiber => fiber.dispose()))
  }
}

test('panel client: real cordis keeps panel ACTIVE when configForms is present', async () => {
  await assertPanelFiberActive(true)
})

test('panel client: real cordis keeps panel ACTIVE when configForms is absent', async () => {
  await assertPanelFiberActive(false)
})

test('panel client: topics detail response from before refresh cannot poison the new cache', async () => {
  const harness = createHookHarness()
  const listRequests = []
  const detailRequests = []
  const listPayload = {
    topics: [{ slug: 'alpha', title: 'Alpha', status: 'stable', depends: [], generatedAt: '' }],
    backlinks: {},
  }
  const detailPayload = {
    topic: { fm: { status: 'stable', depends: [], impact: [] }, body: '# Conclusion\n\nAlpha conclusion' },
    backlinks: [],
    history: { entries: [] },
  }
  const ctx = {
    React: harness.React,
    h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    strokeIcon: () => null,
    iconSize: () => 14,
    fetchPanelData(_connection, _endpoint, payload) {
      if (payload?.slug !== undefined) {
        return new Promise(resolve => detailRequests.push(resolve))
      }
      return new Promise(resolve => listRequests.push(resolve))
    },
  }
  const tab = createTopicsTab(ctx)
  const render = (runEffects = false) => harness.render(() => tab.render({ tab, connection: {} }), runEffects)
  render(true)
  assert.equal(listRequests.length, 1)
  listRequests[0](listPayload)
  await flushAsync()

  let tree = render()
  findElement(tree, element => element.props?.className === 'tmm-topic-grid').props.onClick()
  assert.equal(detailRequests.length, 1)
  tree = render()
  findElement(tree, element => element.props?.className === 'tmm-refresh').props.onClick()
  assert.equal(listRequests.length, 2)
  listRequests[1](listPayload)
  await flushAsync()
  tree = render()

  detailRequests[0](detailPayload)
  await flushAsync()
  tree = render()
  findElement(tree, element => element.props?.className === 'tmm-topic-grid').props.onClick()
  assert.equal(detailRequests.length, 2, 'stale ready detail must not satisfy the post-refresh expansion')
})

test('panel client: bundled artifact passes node --check and carries no module syntax', () => {
  const artifact = new URL('../lib/client.js', import.meta.url)
  const checked = spawnSync(process.execPath, ['--check', artifact.pathname], { encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stderr || checked.error?.message || 'node --check failed')
  assert.doesNotMatch(readFileSync(artifact, 'utf8'), /^\s*(?:import|export)\s/m)
})
