import test from 'node:test'
import assert from 'node:assert/strict'
import { mountUiSurface, resolveUiSurface, buildTopicsStatusSpec, buildTopicsPanelBlocks } from '../lib/ui-surface.js'

const sampleSnap = (pending = 2) => ({
  topicCount: 14,
  draftCount: 4,
  stableCount: 9,
  deprecatedCount: 1,
  observationsPending: pending,
  observationsTotal: 20,
  conflicts: 0,
  broken: 0,
  gitEnabled: true,
  head: 'abcdef1234567890',
  githubMode: false,
  autoInject: true,
  injectMode: 'pointer',
  topK: 4,
  totalBudget: 600,
  matchThreshold: 0.35,
  distillRoute: 'openai/gpt-5',
  consolidateCadence: 'daily',
  topics: [{ slug: 'arch-decision', status: 'stable', title: 'Architecture Decision' }],
})

function makeMockSurface() {
  const statuses = []
  const updates = []
  const opened = []
  let disposed = 0
  let panel
  const surface = {
    forPlugin() { return surface },
    registerStatus(spec) {
      statuses.push(spec)
      return { dispose() { disposed++ } }
    },
    registerPanel(spec) {
      panel = spec
      return { dispose() { disposed++ } }
    },
    updatePanel(id, patch) {
      updates.push({ id, patch })
    },
    openPanel(id) {
      opened.push(id)
    },
  }
  return { surface, statuses, updates, opened, get disposed() { return disposed }, get panel() { return panel } }
}

test('resolveUiSurface guards Cordis 4 throwing getter and scopes via forPlugin', () => {
  let scoped
  const base = {
    registerStatus() { return { dispose() {} } },
    registerPanel() { return { dispose() {} } },
    openPanel() {},
    updatePanel() {},
    forPlugin(name) {
      scoped = name
      return { ...base, scoped: true }
    },
  }
  const ctx = {
    get(key) { return key === 'uiSurface' ? base : undefined },
    get uiSurface() { throw new Error('cannot get property "uiSurface" without inject') },
  }
  assert.equal(resolveUiSurface(ctx, '@aiwayds/dsh-topics-memory')?.scoped, true)
  assert.equal(scoped, '@aiwayds/dsh-topics-memory')

  const bare = {
    get uiSurface() { throw new Error('cannot get property "uiSurface" without inject') },
  }
  assert.equal(resolveUiSurface(bare), undefined)
  assert.equal(resolveUiSurface({ get: () => ({ setStatus() {} }) }), undefined)
})

test('without ctx.uiSurface returns inactive handle', () => {
  const ui = mountUiSurface({ ctx: {}, getSnapshot: async () => sampleSnap() })
  assert.equal(ui.active, false)
  ui.refresh()
  ui.openPanel()
  ui.dispose()
})

test('with ctx.uiSurface registers status + 3-tab panel per ui-protocol v1, refreshes async, opens, and disposes', async () => {
  const mock = makeMockSurface()
  let current = sampleSnap(2)

  const ui = mountUiSurface({
    ctx: { get: k => (k === 'uiSurface' ? mock.surface : undefined) },
    getSnapshot: async () => current,
  })
  assert.equal(ui.active, true)
  assert.equal(mock.panel.blocks[0].type, 'tabs')
  assert.equal(mock.panel.blocks[0].tabs.length, 3)

  await new Promise(r => setTimeout(r, 15))
  assert.equal(mock.statuses.at(-1).text, 'Topics 14 · 2 obs')

  current = sampleSnap(0)
  await mock.panel.onAction('refresh')
  assert.equal(mock.statuses.at(-1).text, 'Topics 14')
  assert.equal(mock.updates.at(-1).id, 'overview')
  assert.equal(mock.updates.at(-1).patch.blocks[0].type, 'tabs')

  ui.openPanel()
  await new Promise(r => setTimeout(r, 15))
  assert.deepEqual(mock.opened, ['overview'])

  assert.equal(buildTopicsStatusSpec(sampleSnap(1)).tone, 'accent')
  assert.equal(buildTopicsStatusSpec({ ...sampleSnap(0), conflicts: 1 }).tone, 'warning')
  assert.equal(buildTopicsPanelBlocks(current, 'topics').some(b => b.type === 'table'), true)

  ui.dispose()
  assert.equal(mock.disposed, 2)
})
