import assert from 'node:assert/strict'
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

function collectElements(node, predicate, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, out)
    return out
  }
  if (node === null || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  collectElements(node.children, predicate, out)
  return out
}

async function flushAsync() {
  await new Promise(resolve => setImmediate(resolve))
}

const {
  computeGraphFitView,
  computeGraphLod,
  createGraphTab,
  hasCrossedGraphDragThreshold,
  layoutGraph,
  normalizeGraphData,
  renderGraphSvgMarkup,
  zoomGraphViewAt,
} = await loadTabModule('tab-graph')
const { createConfigTab, reconcileConfigDrafts, writeConfigChanges } = await loadTabModule('tab-config')
const { createTopicsTab } = await loadTabModule('tab-topics')
const { createPipelineTab, normalizePipelineData } = await loadTabModule('tab-pipeline')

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

/** Single-node graph tab harness for the drag-state leak regression tests. */
async function setupGraphTabHarness() {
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
  const canvasOf = () => findElement(render(), element => element.props?.className === 'tmm-graph-canvas')
  const summaryTitle = () => findElement(render(), element => element.props?.className === 'tmm-graph-summary-title').children[0]
  const pointerEvent = overrides => ({
    target: node, currentTarget: canvas, pointerId: 7,
    preventDefault() {}, stopPropagation() {},
    ...overrides,
  })
  return { canvas, node, canvasOf, render, summaryTitle, pointerEvent, captures, releases }
}

test('panel client: drag released off-canvas cannot stick to a buttonless cursor', async () => {
  const { canvas, node, canvasOf, render, summaryTitle, pointerEvent, captures } = await setupGraphTabHarness()

  // Hover shows the tooltip, then pressing and leaving the canvas before the
  // 3px threshold must drop the abandoned press AND the stale tooltip.
  canvasOf().props.onPointerMove(pointerEvent({ clientX: 40, clientY: 40 }))
  assert.ok(findElement(render(), element => element.props?.className === 'tmm-graph-tooltip'))
  canvasOf().props.onPointerDown(pointerEvent({ clientX: 40, clientY: 40 }))
  canvasOf().props.onPointerLeave()
  assert.equal(findElement(render(), element => element.props?.className === 'tmm-graph-tooltip'), undefined)
  assert.deepEqual(captures, [])

  // The cursor re-enters with the left button already released (buttons=0):
  // no sticky drag may start, and the node stays unselected.
  canvasOf().props.onPointerMove(pointerEvent({ buttons: 0, clientX: 150, clientY: 150 }))
  assert.deepEqual(captures, [])
  assert.equal(summaryTitle(), '未选中')

  // Same guard without a leave: crossing the threshold with buttons=0 cancels
  // instead of arming capture.
  canvasOf().props.onPointerDown(pointerEvent({ clientX: 150, clientY: 150 }))
  canvasOf().props.onPointerMove(pointerEvent({ buttons: 0, clientX: 160, clientY: 160 }))
  assert.deepEqual(captures, [])
  canvasOf().props.onPointerUp(pointerEvent({ clientX: 160, clientY: 160 }))
  assert.equal(summaryTitle(), '未选中')

  // A synthetic event without button still presses and selects on release
  // (undefined passes the primary-button guard).
  canvasOf().props.onPointerDown(pointerEvent({ clientX: 160, clientY: 160 }))
  canvasOf().props.onPointerUp(pointerEvent({ clientX: 160, clientY: 160 }))
  assert.equal(summaryTitle(), 'Alpha')
})

test('panel client: pointercancel never selects, right button is ignored and click suppress is consumed once', async () => {
  const { canvas, node, canvasOf, summaryTitle, pointerEvent, releases } = await setupGraphTabHarness()

  // A cancelled gesture only releases capture and drops the press.
  canvasOf().props.onPointerDown(pointerEvent({ clientX: 100, clientY: 100 }))
  canvasOf().props.onPointerCancel(pointerEvent({ clientX: 100, clientY: 100 }))
  assert.deepEqual(releases, [7])
  canvasOf().props.onPointerUp(pointerEvent({ clientX: 100, clientY: 100 }))
  assert.equal(summaryTitle(), '未选中')

  // A non-primary button never starts a press.
  canvasOf().props.onPointerDown(pointerEvent({ button: 2, clientX: 100, clientY: 100 }))
  canvasOf().props.onPointerUp(pointerEvent({ button: 2, clientX: 100, clientY: 100 }))
  assert.equal(summaryTitle(), '未选中')

  // Drag release leaves a one-shot suppress; the trailing click that lands on
  // the canvas consumes it, so a later real click on the node still selects.
  canvasOf().props.onPointerDown(pointerEvent({ clientX: 100, clientY: 100 }))
  canvasOf().props.onPointerMove(pointerEvent({ clientX: 103, clientY: 100 }))
  canvasOf().props.onPointerUp(pointerEvent({ clientX: 103, clientY: 100 }))
  assert.equal(summaryTitle(), '未选中')
  canvasOf().props.onClick({ target: canvas })
  canvasOf().props.onClick({ target: node })
  assert.equal(summaryTitle(), 'Alpha')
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
  const registered = []
  plugin.apply({
    slots: {
      inject(name, factory) {
        slots.push(name)
        return factory()
      },
      register(options) {
        registered.push(options)
        return () => {}
      },
    },
    connection: {},
    effect() {},
  })
  assert.deepEqual(slots, ['main', 'plugins.bundle.config', 'sidebar.panellist'])
  const bundleEntry = registered.find(entry => entry.name === 'plugins.bundle.config')
  assert.ok(bundleEntry)
  assert.equal(bundleEntry.name, 'plugins.bundle.config')
  assert.equal(bundleEntry.key, '@aiwayds/dsh-topics-memory')
})

test('panel client: plugins.bundle.config handles undefined form and opens main panel via layout', () => {
  let bundleConfigComponent
  let configTabProps
  const selectedPanels = []
  const hookHarness = createHookHarness()
  let registration
  vm.runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    __ModuleLoader__: { load(entry) { registration = entry } },
  })
  class Component {
    constructor(props) { this.props = props; this.state = { failed: false } }
    render() { return this.props.children }
  }
  const plugin = registration.factory(() => ({
    Component,
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    ...hookHarness.React,
  }))
  plugin.apply({
    get(key) {
      return key === 'layout' ? { selectPanel: id => selectedPanels.push(id) } : undefined
    },
    slots: {
      inject(_name, factory) { return factory() },
      register(options, component) {
        if (options.name === 'plugins.bundle.config') bundleConfigComponent = component
        return () => {}
      },
    },
    connection: {},
    effect() {},
  })
  assert.equal(typeof bundleConfigComponent, 'function')
  assert.equal(bundleConfigComponent({ view: 'summary', form: undefined }), null)
  const tree = hookHarness.render(() => bundleConfigComponent({ view: 'page', form: undefined }))
  assert.equal(tree.props.className, 'tmm-panel tmm-embedded')
  const boundary = tree.children[0]
  configTabProps = boundary.children[0].props
  assert.equal(configTabProps.embedded, true)
  assert.equal(typeof configTabProps.onOpenPanel, 'function')
  configTabProps.onOpenPanel()
  assert.deepEqual(selectedPanels, ['topics-memory'])

  // Also tolerates being called with no props at all.
  const bareTree = hookHarness.render(() => bundleConfigComponent())
  assert.equal(bareTree.props.className, 'tmm-panel tmm-embedded')
})

test('panel client: sidebar.panellist tracks live showInSidebar snapshots while main stays registered', () => {
  const listeners = new Set()
  let snapshot = { status: 'loading', value: undefined }
  const form = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    mutate: async () => true,
  }
  const emit = next => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  const events = []
  const active = new Set()
  let seq = 0
  const plugin = loadClientPlugin()
  plugin.apply({
    slots: {
      inject(name, factory) {
        const cleanup = factory()
        return () => { if (typeof cleanup === 'function') cleanup() }
      },
      register(options) {
        const id = `${options.name}#${++seq}`
        active.add(options.name)
        events.push(`mount:${options.name}`)
        return () => {
          active.delete(options.name)
          events.push(`dispose:${options.name}`)
        }
      },
    },
    connection: {},
    effect(fn) { return fn() },
    inject(_deps, cb) {
      cb({
        configForms: { get: ns => (ns === 'dsh-topics-memory' ? form : undefined) },
        effect(fn) { return fn() },
      })
    },
  })

  // Fail-open while loading.
  assert.ok(active.has('main'))
  assert.ok(active.has('plugins.bundle.config'))
  assert.ok(active.has('sidebar.panellist'))

  // Error snapshot stays fail-open.
  emit({ status: 'error', value: { showInSidebar: false } })
  assert.ok(active.has('sidebar.panellist'))

  // Explicit false disposes sidebar.panellist immediately; main stays registered.
  emit({ status: 'ready', value: { showInSidebar: false } })
  assert.ok(active.has('main'))
  assert.ok(active.has('plugins.bundle.config'))
  assert.equal(active.has('sidebar.panellist'), false)

  // Explicit true remounts sidebar.panellist immediately.
  emit({ status: 'ready', value: { showInSidebar: true } })
  assert.ok(active.has('main'))
  assert.ok(active.has('sidebar.panellist'))
  assert.deepEqual(events.filter(e => e.includes('sidebar.panellist')), [
    'mount:sidebar.panellist',
    'dispose:sidebar.panellist',
    'mount:sidebar.panellist',
  ])
})

test('panel client: showInSidebar starts hidden when initial snapshot is false', () => {
  const form = {
    getSnapshot: () => ({ status: 'ready', value: { showInSidebar: false } }),
    subscribe: () => () => {},
    mutate: async () => true,
  }
  const active = new Set()
  const plugin = loadClientPlugin()
  plugin.apply({
    slots: {
      inject(_name, factory) { return factory() },
      register(options) {
        active.add(options.name)
        return () => { active.delete(options.name) }
      },
    },
    connection: {},
    effect(fn) { return fn() },
    inject(_deps, cb) {
      cb({
        configForms: { get: ns => (ns === 'dsh-topics-memory' ? form : undefined) },
        effect(fn) { return fn() },
      })
    },
  })
  assert.ok(active.has('main'))
  assert.ok(active.has('plugins.bundle.config'))
  assert.equal(active.has('sidebar.panellist'), false)
})

test('panel client: showInSidebar switch saves immediately and fallback notifies listener', async () => {
  const mutations = []
  const notified = []
  const form = {
    getSnapshot: () => ({ status: 'ready', value: { showInSidebar: true } }),
    subscribe: () => () => {},
    async mutate(ops) {
      mutations.push(ops)
      return true
    },
  }
  const harness = createHookHarness()
  const ctx = {
    React: harness.React,
    h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    strokeIcon: () => null,
    iconSize: () => 14,
    configForms: { get: () => form },
    onConfigWritten: changes => notified.push(changes),
    async fetchPanelData() {
      return {
        keyCount: 2,
        keys: [
          { key: 'showInSidebar', displayKey: 'show-in-sidebar', type: 'boolean', defaultValue: true, value: true, choices: ['on', 'off'], group: 'interface', warning: null },
          { key: 'topK', displayKey: 'top-k', type: 'number', defaultValue: 4, value: 2, choices: null, group: 'general', warning: null },
        ],
      }
    },
  }
  const tab = createConfigTab(ctx)
  const opened = []
  const render = (runEffects = false) => harness.render(
    () => tab.render({ tab, connection: {}, embedded: true, onOpenPanel: () => opened.push('open') }),
    runEffects,
  )
  render(true)
  await flushAsync()
  const tree = render()
  const sw = findElement(tree, el => el.props?.id === 'tmm-config-showInSidebar')
  assert.ok(sw, 'showInSidebar switch must render in top interface card')
  assert.equal(sw.props['aria-checked'], 'true')
  // Must appear once (not duplicated in the editable grid or read-only table).
  assert.equal(collectElements(tree, el => el.props?.id === 'tmm-config-showInSidebar').length, 1)
  // Embedded mode wraps the read-only table in <details> and exposes the open-panel button.
  assert.ok(findElement(tree, el => el.type === 'details' && el.props?.className === 'tmm-config-details'))
  const openBtn = findElement(tree, el => el.props?.className === 'tmm-config-open')
  assert.ok(openBtn)
  openBtn.props.onClick()
  assert.deepEqual(opened, ['open'])

  sw.props.onClick()
  await flushAsync()
  assert.deepEqual(mutations, [[{ op: 'set', path: ['showInSidebar'], value: false }]])
  assert.deepEqual(notified, [[{ key: 'showInSidebar', value: false, type: 'boolean' }]])

  // Raw RPC fallback also notifies onConfigWritten.
  const fallbackNotified = []
  await writeConfigChanges(
    { onConfigWritten: changes => fallbackNotified.push(changes) },
    {
      rpc: {
        async call(_ch, method) {
          if (method === 'settings/describe') {
            return { ok: true, value: { writable: true, namespaces: [{ ns: 'dsh-topics-memory', revision: 1 }] } }
          }
          return { ok: true, value: { revision: 2 } }
        },
      },
    },
    [{ key: 'showInSidebar', value: false, type: 'boolean' }],
  )
  assert.deepEqual(fallbackNotified, [[{ key: 'showInSidebar', value: false, type: 'boolean' }]])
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

test('panel client: bundled artifact parses as a classic script and carries no module syntax', () => {
  const artifact = new URL('../lib/client.js', import.meta.url)
  // build-client.mjs gates the artifact with vm.Script (Classic Script
  // semantics); node --check would misparse it as ESM under "type": "module".
  new vm.Script(readFileSync(artifact, 'utf8'), { filename: artifact.pathname })
  assert.doesNotMatch(readFileSync(artifact, 'utf8'), /^\s*(?:import|export)\s/m)
})

test('panel client: pipeline refresh failure keeps the last snapshot and shows an inline alert', async () => {
  const harness = createHookHarness()
  const payload = {
    status: { topicCount: 3, observationsPending: 1 },
    eventKinds: ['slow-lane-outcome'],
    counts: { 'slow-lane-outcome': 2 },
    total: 2,
    events: [{ at: '2026-11-28T00:00:00Z', kind: 'slow-lane-outcome', detail: { outcome: 'delivered' } }],
  }
  let calls = 0
  const ctx = {
    React: harness.React,
    h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    strokeIcon: () => null,
    iconSize: () => 14,
    async fetchPanelData() {
      calls += 1
      if (calls === 1) return payload
      throw new Error('pipeline ledger 读失败')
    },
  }
  const tab = createPipelineTab(ctx)
  const render = (runEffects = false) => harness.render(() => tab.render({ tab, connection: {} }), runEffects)
  render(true)
  await flushAsync()
  assert.ok(findElement(render(), element => element.props?.className === 'pl-stat'), 'first load must render cards')

  findElement(render(), element => element.props?.className === 'tmm-refresh').props.onClick()
  await flushAsync()
  await flushAsync()
  const tree = render()
  const alert = findElement(tree, element => element.props?.className === 'pl-refresh-error')
  assert.ok(alert, 'the failure reason must be surfaced inline')
  assert.equal(alert.props.role, 'alert')
  assert.equal(alert.children[0], 'pipeline ledger 读失败')
  assert.ok(findElement(tree, element => element.props?.className === 'pl-stat'), 'the last-good snapshot must survive')
})

test('panel client: pipeline kind table falls back without eventKinds and never reads prototype keys', async () => {
  const harness = createHookHarness()
  const ctx = {
    React: harness.React,
    h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    strokeIcon: () => null,
    iconSize: () => 14,
    async fetchPanelData() { return { total: 3 } },
  }
  const tab = createPipelineTab(ctx)
  const render = (runEffects = false) => harness.render(() => tab.render({ tab, connection: {} }), runEffects)
  render(true)
  await flushAsync()
  const fallbackRows = collectElements(render(), element => element.props?.className === 'pl-kind')
  assert.equal(fallbackRows.length, 7, 'an absent eventKinds list must fall back to the 7 known kinds')
  assert.ok(fallbackRows.some(row => findElement(row, el => el.type === 'code' && el.children[0] === 'slow-lane-outcome')))

  ctx.fetchPanelData = async () => ({
    total: 1,
    eventKinds: ['toString', 'constructor', 'slow-lane-outcome'],
    counts: { 'slow-lane-outcome': 2 },
  })
  render(true)
  await flushAsync()
  const rows = collectElements(render(), element => element.props?.className === 'pl-kind')
  assert.equal(rows.length, 3)
  const toStringRow = rows.find(row => findElement(row, el => el.type === 'code' && el.children[0] === 'toString'))
  assert.ok(toStringRow)
  assert.equal(findElement(toStringRow, el => el.props?.className === 'pl-kind-desc').children[0], '')
  assert.equal(findElement(toStringRow, el => el.props?.className === 'pl-kind-n').children[0], 0)
  const knownRow = rows.find(row => findElement(row, el => el.type === 'code' && el.children[0] === 'slow-lane-outcome'))
  assert.equal(findElement(knownRow, el => el.props?.className === 'pl-kind-n').children[0], 2)
})

test('panel client: config save failure reports both the host rejection and the reconciliation result', async () => {
  const configPayload = () => ({
    keyCount: 2,
    keys: [
      { key: 'topK', displayKey: 'top-k', type: 'number', defaultValue: 4, value: 2, choices: null, warning: null },
      { key: 'injectMode', displayKey: 'inject-mode', type: 'string', defaultValue: 'pointer', value: 'pointer', choices: ['pointer', 'digest'] },
    ],
  })

  async function runSaveFailureScenario(secondFetch) {
    const harness = createHookHarness()
    let calls = 0
    const ctx = {
      React: harness.React,
      h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      strokeIcon: () => null,
      iconSize: () => 14,
      configForms: { get: () => ({ mutate: async () => false }) },
      async fetchPanelData() {
        calls += 1
        if (calls === 1) return configPayload()
        return secondFetch()
      },
    }
    const tab = createConfigTab(ctx)
    const render = (runEffects = false) => harness.render(() => tab.render({ tab, connection: {} }), runEffects)
    render(true)
    await flushAsync()
    findElement(render(), element => element.props?.id === 'tmm-config-topK')
      .props.onChange({ target: { value: '3' } })
    findElement(render(), element => element.props?.className === 'tmm-config-save').props.onClick()
    await flushAsync()
    await flushAsync()
    const message = findElement(render(), element =>
      typeof element.props?.className === 'string' && element.props.className.includes('tmm-config-message'))
    assert.ok(message, 'the save result message must be visible')
    return message
  }

  // Host rejected the write, the reconciliation refresh succeeded.
  const reconciled = await runSaveFailureScenario(async () => configPayload())
  assert.equal(reconciled.props.role, 'alert')
  assert.match(reconciled.children[0], /宿主拒绝写入：top-k/)
  assert.match(reconciled.children[0], /已刷新核对（宿主当前值：top-k=2）/)

  // Host rejected the write and the reconciliation refresh itself failed.
  const unreconciled = await runSaveFailureScenario(async () => { throw new Error('config 路由不可用') })
  assert.match(unreconciled.children[0], /宿主拒绝写入：top-k/)
  assert.match(unreconciled.children[0], /刷新核对失败/)
})

test('panel client: graph LOD scales node radii sublinearly and adapts detail tiers', () => {
  const overview = computeGraphLod(0.45)
  assert.equal(overview.tier, 'overview')
  assert.equal(overview.showPill, false)
  assert.equal(overview.showSublabel, false)
  assert.ok(overview.radiusScale < 1 && overview.radiusScale >= 0.62)

  const standard = computeGraphLod(1)
  assert.equal(standard.tier, 'standard')
  assert.equal(standard.radiusScale, 1)
  assert.equal(standard.showPill, false)
  assert.equal(standard.showSublabel, false)

  const detailMid = computeGraphLod(1.8)
  assert.equal(detailMid.tier, 'detail')
  assert.equal(detailMid.showPill, true)
  assert.equal(detailMid.showSublabel, false)

  const detailHigh = computeGraphLod(3)
  assert.equal(detailHigh.tier, 'detail')
  assert.equal(detailHigh.showPill, true)
  assert.equal(detailHigh.showSublabel, true)
  assert.ok(detailHigh.radiusScale > 1 && detailHigh.radiusScale <= 1.55)
})

test('panel client: semantic zoom expands spacing, avoids colliding labels and reveals sublabels when zoomed in', () => {
  const nodes = [
    { id: 'hub-topic', title: 'Core Hub Topic', status: 'stable', tags: [], degree: 4 },
    { id: 'leaf-a', title: 'Leaf Alpha Topic', status: 'draft', tags: [], degree: 0 },
    { id: 'leaf-b', title: 'Leaf Beta Topic', status: 'deprecated', tags: [], degree: 0 },
    { id: 'leaf-c', title: 'Leaf Gamma Topic', status: 'stable', tags: [], degree: 0 },
  ]
  const graph = {
    nodes,
    edges: [{ from: 'hub-topic', to: 'leaf-a', via: 'depends' }],
    conclusions: new Map(),
  }
  const layout = {
    nodes: [
      { ...nodes[0], x: 400, y: 260 },
      { ...nodes[1], x: 405, y: 268 },
      { ...nodes[2], x: 412, y: 274 },
      { ...nodes[3], x: 418, y: 280 },
    ],
  }

  // At 1x, overlapping cluster keeps only the highest-priority hub label and suppresses colliding neighbors.
  const standardSvg = renderGraphSvgMarkup(graph, layout, '', null, null, new Map(), { scale: 1, tx: 0, ty: 0 })
  assert.match(standardSvg, /data-lod="standard"/)
  assert.ok(standardSvg.includes('>Core Hub Topic</text>'))
  assert.equal(standardSvg.includes('>Leaf Alpha Topic</text>'), false)

  // At 0.45x overview, low-degree non-matching leaves stay unlabeled while searched/focused nodes keep labels (truncated to 14 chars).
  const overviewSvg = renderGraphSvgMarkup(graph, layout, 'Alpha', null, null, new Map(), { scale: 0.45, tx: 0, ty: 0 })
  assert.match(overviewSvg, /data-lod="overview"/)
  assert.ok(overviewSvg.includes('>Leaf Alpha To…</text>'))
  assert.equal(overviewSvg.includes('Core Hub To…</text>'), false)
  assert.equal(overviewSvg.includes('Leaf Beta To…</text>'), false)

  // At 3x centered around (409, 270), spacing expands 3x so labels separate, pills & sublabels appear, and radius grows <= 1.55x.
  const zoomedView = zoomGraphViewAt({ scale: 1, tx: 0, ty: 0 }, 409, 270, 3)
  const wideLayout = {
    nodes: [
      { ...nodes[0], x: 360, y: 220 },
      { ...nodes[1], x: 430, y: 220 },
      { ...nodes[2], x: 360, y: 290 },
      { ...nodes[3], x: 430, y: 290 },
    ],
  }
  const detailSvg = renderGraphSvgMarkup(graph, wideLayout, '', null, null, new Map(), zoomedView)
  assert.match(detailSvg, /data-lod="detail"/)
  assert.match(detailSvg, /class="tmm-graph-label-bg"/)
  assert.match(detailSvg, /class="tmm-graph-sublabel"/)
  assert.ok(detailSvg.includes('>Core Hub Topic</text>'))
  assert.ok(detailSvg.includes('>Leaf Alpha Topic</text>'))
  assert.ok(detailSvg.includes('>Leaf Beta Topic</text>'))
  assert.ok(detailSvg.includes('>Leaf Gamma Topic</text>'))
  // Leaf radius is 6 at 1x and <= 6 * 1.55 = 9.3 at 3x (not 18 as CSS transform would produce).
  const leafMatch = detailSvg.match(/data-node-id="leaf-a"[^>]*>\s*<circle r="([^"]+)"/)
  assert.ok(leafMatch)
  assert.ok(Number(leafMatch[1]) <= 9.3)
})

test('panel client: zoomGraphViewAt preserves cursor world anchor and computeGraphFitView bounds points', () => {
  const view0 = { scale: 1, tx: 0, ty: 0 }
  const anchorX = 320
  const anchorY = 190
  const view1 = zoomGraphViewAt(view0, anchorX, anchorY, 2.5)
  const worldBefore = { x: (anchorX - view0.tx) / view0.scale, y: (anchorY - view0.ty) / view0.scale }
  const screenAfter = { x: worldBefore.x * view1.scale + view1.tx, y: worldBefore.y * view1.scale + view1.ty }
  assert.ok(Math.abs(screenAfter.x - anchorX) < 1e-6)
  assert.ok(Math.abs(screenAfter.y - anchorY) < 1e-6)

  const points = [
    { x: -200, y: -100 },
    { x: 1400, y: 900 },
  ]
  const fit = computeGraphFitView(points)
  assert.ok(fit.scale < 1 && fit.scale >= 0.35)
  for (const p of points) {
    const sx = p.x * fit.scale + fit.tx
    const sy = p.y * fit.scale + fit.ty
    assert.ok(sx >= 40 && sx <= 920)
    assert.ok(sy >= 40 && sy <= 520)
  }
})

test('panel client: graph wheel listener preserves `this` binding, skips CSS scale transform, and supports HUD/pan/drag/reset', async () => {
  const states = []
  const refs = []
  const prevDeps = []
  const cleanups = []
  let stateIndex = 0
  let refIndex = 0
  let effectIndex = 0
  let pendingEffects = []
  const React = {
    useState(initial) {
      const idx = stateIndex++
      if (idx === states.length) states.push(initial)
      return [states[idx], value => {
        states[idx] = typeof value === 'function' ? value(states[idx]) : value
      }]
    },
    useRef(initial) {
      const idx = refIndex++
      if (idx === refs.length) refs.push({ current: initial })
      return refs[idx]
    },
    useEffect(effect, deps) {
      const idx = effectIndex++
      const prev = prevDeps[idx]
      const changed = prev === undefined
        || deps === undefined
        || deps.length !== prev.length
        || deps.some((d, i) => !Object.is(d, prev[i]))
      if (changed) pendingEffects.push({ idx, effect, deps })
    },
  }
  const captures = []
  const releases = []
  const wheelListeners = []
  const svg = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 560 }) }
  const canvas = {
    querySelector: selector => selector === 'svg' ? svg : null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 560 }),
    setPointerCapture: pointerId => captures.push(pointerId),
    releasePointerCapture: pointerId => releases.push(pointerId),
    addEventListener(type, listener) {
      assert.equal(this, canvas, 'addEventListener must preserve canvas receiver to avoid Illegal invocation')
      if (type === 'wheel') wheelListeners.push(listener)
    },
    removeEventListener(type, listener) {
      assert.equal(this, canvas, 'removeEventListener must preserve canvas receiver')
      const idx = wheelListeners.indexOf(listener)
      if (idx !== -1) wheelListeners.splice(idx, 1)
    },
  }
  const nodeEl = {
    closest: selector => selector === '[data-node-id]' ? nodeEl : null,
    getAttribute: name => name === 'data-node-id' ? 'alpha' : null,
  }
  const hudBtnEl = {
    closest: selector => selector === '[data-graph-hud]' ? hudBtnEl : null,
    getAttribute: name => name === 'data-graph-hud' ? 'true' : null,
  }
  const ctx = {
    React,
    h: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    strokeIcon: () => null,
    iconSize: () => 14,
    async fetchPanelData() {
      return {
        nodes: [
          { id: 'alpha', title: 'Alpha', status: 'stable', tags: [], degree: 1 },
          { id: 'beta', title: 'Beta', status: 'draft', tags: [], degree: 1 },
        ],
        edges: [{ from: 'alpha', to: 'beta', via: 'depends' }],
        conclusions: {},
      }
    },
  }
  const tab = createGraphTab(ctx)
  const render = () => {
    stateIndex = 0
    refIndex = 0
    effectIndex = 0
    pendingEffects = []
    const tree = tab.render({ tab, connection: {} })
    const canvasNode = findElement(tree, element => typeof element.props?.className === 'string' && element.props.className.includes('tmm-graph-canvas'))
    if (canvasNode?.props?.ref) canvasNode.props.ref.current = canvas
    for (const item of pendingEffects) {
      cleanups[item.idx]?.()
      prevDeps[item.idx] = item.deps
      cleanups[item.idx] = item.effect()
    }
    return tree
  }
  render()
  await flushAsync()

  let tree = render()
  let canvasEl = findElement(tree, element => element.props?.className?.includes('tmm-graph-canvas'))
  const stageEl = findElement(tree, element => element.props?.className === 'tmm-graph-stage')
  assert.equal(stageEl.props.style, undefined, 'SVG stage must use semantic SVG projection instead of CSS transform')
  assert.equal(wheelListeners.length, 1)

  let prevented = false
  wheelListeners[0]({
    clientX: 480,
    clientY: 280,
    deltaY: -120,
    deltaMode: 0,
    preventDefault() { prevented = true },
  })
  assert.equal(prevented, true)
  tree = render()
  const badgeAfterWheel = findElement(tree, element => element.props?.className === 'tmm-graph-lod-badge').children[0]
  assert.match(badgeAfterWheel, /124%/)

  // Dragging a node while zoomed converts screen delta using the current semantic zoom.
  canvasEl = findElement(tree, element => element.props?.className?.includes('tmm-graph-canvas'))
  canvasEl.props.onPointerDown({
    target: nodeEl, currentTarget: canvas, pointerId: 3, button: 0, clientX: 480, clientY: 280,
    preventDefault() {}, stopPropagation() {},
  })
  canvasEl.props.onPointerMove({
    target: nodeEl, currentTarget: canvas, pointerId: 3, buttons: 1, clientX: 492, clientY: 280,
    preventDefault() {}, stopPropagation() {},
  })
  canvasEl.props.onPointerUp({
    target: nodeEl, currentTarget: canvas, pointerId: 3, button: 0, clientX: 492, clientY: 280,
    preventDefault() {}, stopPropagation() {},
  })
  assert.deepEqual(captures, [3])
  assert.deepEqual(releases, [3])

  // HUD zoom-in button increases scale; double-clicking HUD does NOT reset.
  tree = render()
  const hud = findElement(tree, element => element.props?.className === 'tmm-graph-hud')
  const zoomInBtn = hud.children.find(child => child.props?.['aria-label'] === '放大视图')
  zoomInBtn.props.onClick()
  tree = render()
  const badgeAfterHud = findElement(tree, element => element.props?.className === 'tmm-graph-lod-badge').children[0]
  assert.match(badgeAfterHud, /细节 · 168%/)

  canvasEl = findElement(tree, element => element.props?.className?.includes('tmm-graph-canvas'))
  canvasEl.props.onDoubleClick({ target: hudBtnEl })
  tree = render()
  assert.match(findElement(tree, element => element.props?.className === 'tmm-graph-lod-badge').children[0], /168%/)

  // Panning empty canvas activates is-panning and releases on pointerup.
  canvasEl = findElement(tree, element => element.props?.className?.includes('tmm-graph-canvas'))
  canvasEl.props.onPointerDown({
    target: canvas, currentTarget: canvas, pointerId: 9, button: 0, clientX: 200, clientY: 200,
    preventDefault() {}, stopPropagation() {},
  })
  canvasEl.props.onPointerMove({
    target: canvas, currentTarget: canvas, pointerId: 9, buttons: 1, clientX: 240, clientY: 210,
    preventDefault() {}, stopPropagation() {},
  })
  tree = render()
  canvasEl = findElement(tree, element => element.props?.className?.includes('tmm-graph-canvas'))
  assert.match(canvasEl.props.className, /\bis-panning\b/)
  canvasEl.props.onPointerUp({
    target: canvas, currentTarget: canvas, pointerId: 9, button: 0, clientX: 240, clientY: 210,
    preventDefault() {}, stopPropagation() {},
  })
  tree = render()
  canvasEl = findElement(tree, element => element.props?.className?.includes('tmm-graph-canvas'))
  assert.doesNotMatch(canvasEl.props.className, /\bis-panning\b/)

  // Double-clicking empty canvas resets back to 100%.
  canvasEl.props.onDoubleClick({ target: canvas })
  tree = render()
  assert.match(findElement(tree, element => element.props?.className === 'tmm-graph-lod-badge').children[0], /标准 · 100%/)
})
