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

test('resolveUiSurface guards Cordis 4 throwing getter and scopes via forPlugin', () => {
  let scoped
  const base = {
    forPlugin(name) {
      scoped = name
      return { scoped: true, setStatus() {}, registerPanel() {} }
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
})

test('without ctx.uiSurface returns inactive handle', () => {
  const ui = mountUiSurface({ ctx: {}, getSnapshot: async () => sampleSnap() })
  assert.equal(ui.active, false)
  ui.refresh()
  ui.openPanel()
  ui.dispose()
})

test('with ctx.uiSurface registers status + 3-tab panel, refreshes async, opens, and disposes', async () => {
  const statuses = []
  const updates = []
  let opened = 0
  let disposed = 0
  let panel
  let current = sampleSnap(2)
  const surface = {
    forPlugin() { return surface },
    setStatus(spec) {
      statuses.push(spec)
      return { dispose() { disposed++ } }
    },
    registerPanel(spec) {
      panel = spec
      return {
        update(next) { updates.push(next) },
        open() { opened++ },
        dispose() { disposed++ },
      }
    },
  }

  const ui = mountUiSurface({
    ctx: { get: k => (k === 'uiSurface' ? surface : undefined) },
    getSnapshot: async () => current,
  })
  assert.equal(ui.active, true)
  assert.equal(panel.tabs.length, 3)

  await new Promise(r => setTimeout(r, 15))
  assert.equal(statuses.at(-1).text, 'Topics 14 · 2 obs')

  panel.onTab('health')
  assert.equal(updates.at(-1).activeTab, 'health')
  panel.onTab('config')
  assert.equal(updates.at(-1).activeTab, 'config')

  current = sampleSnap(0)
  panel.onAction('refresh')
  await new Promise(r => setTimeout(r, 15))
  assert.equal(statuses.at(-1).text, 'Topics 14')

  ui.openPanel()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(opened, 1)

  assert.equal(buildTopicsStatusSpec(sampleSnap(1)).tone, 'accent')
  assert.equal(buildTopicsPanelBlocks(current, 'topics').some(b => b.kind === 'table'), true)

  ui.dispose()
  assert.equal(disposed, 2)
})
