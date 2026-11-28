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

const { layoutGraph, normalizeGraphData, renderGraphSvgMarkup } = await loadTabModule('tab-graph')
const { writeConfigChanges } = await loadTabModule('tab-config')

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

test('panel client: bundled artifact passes node --check and carries no module syntax', () => {
  const artifact = new URL('../lib/client.js', import.meta.url)
  const checked = spawnSync(process.execPath, ['--check', artifact.pathname], { encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stderr || checked.error?.message || 'node --check failed')
  assert.doesNotMatch(readFileSync(artifact, 'utf8'), /^\s*(?:import|export)\s/m)
})
