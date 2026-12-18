/**
 * Uptake settlement, end to end through the plugin's own event seam
 * (ADR 0020): spliced → injection stamped → assistant/message → turn/end →
 * `meta/uptake.jsonl`. The unit tests cover the pieces; this one proves the
 * wiring — that the pending is really held for the turn, that the produced
 * text really reaches the matcher, and that a turn with nothing transferred
 * still writes its (empty) settlement instead of vanishing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'
import { BundleStore } from '../lib/store.js'
import { TopicsService } from '../lib/service.js'

const CFG = {
  repo: '', autoInject: true, injectDedup: true, topK: 4, perTopicBudget: 300, totalBudget: 1500,
  matchThreshold: 0.3, tagBoost: 0.15, graphDepth: 2, recencyWindowDays: 7,
  autoObserve: false, observationMaxChars: 2000, distillEveryTurns: 0,
  distillOnSessionEnd: false, distillProvider: '', distillModel: '', pushDebounceSeconds: 45,
}

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms))

async function harness(t) {
  const root = mkdtempSync(join(tmpdir(), 'topics-uptake-wire-'))
  const prevHome = process.env.DSH_TOPICS_HOME
  process.env.DSH_TOPICS_HOME = root
  const handlers = []
  const agentsMap = new Map()
  const store = new BundleStore(root)
  await store.ensure()
  const service = new TopicsService(store, () => CFG)
  const ctx = {
    systemPrompt: { section: () => undefined, context: () => undefined },
    tools: { register: () => undefined },
    agents: { get: (id) => agentsMap.get(String(id)) },
    on: (type, handler) => {
      if (type === 'session/event') handlers.push(handler)
    },
    inject: (_deps, cb) => cb({ effect: () => () => {} }),
    effect: () => () => {},
    skills: {
      registerProvider() {
        return () => {}
      },
    },
  }
  apply(ctx, CFG)
  const onEvent = handlers[0]
  const dispatch = (sessionId, type, data) => onEvent.call(undefined, { id: sessionId }, { type, data })
  const userMsg = (text) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
  agentsMap.set('s1', { id: 's1', inbox: { nextTurn: [], nextStep: [] } })
  t.after(async () => {
    if (prevHome === undefined) delete process.env.DSH_TOPICS_HOME
    else process.env.DSH_TOPICS_HOME = prevHome
    for (let i = 0; ; i += 1) {
      try {
        rmSync(root, { recursive: true, force: true })
        break
      } catch (e) {
        if (i >= 5 || (e.code !== 'ENOTEMPTY' && e.code !== 'ENOENT')) break
        await waitMs(50)
      }
    }
  })
  return { store, service, agentsMap, dispatch, userMsg, root }
}

/** Inject a round for `query`, then settle it with `produced` at turn/end. */
function runTurn({ agentsMap, dispatch, userMsg }, query, produced) {
  agentsMap.get('s1').inbox.nextTurn = [userMsg(query)]
  dispatch('s1', 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1 })
  if (produced !== undefined) {
    dispatch('s1', 'assistant/message', { role: 'assistant', content: [{ type: 'text', text: produced }] })
  }
  dispatch('s1', 'turn/end', {})
}

async function settle(store, count = 1) {
  for (let i = 0; i < 120; i += 1) {
    const rows = await store.readUptakeRecords()
    if (rows.length >= count) return rows
    await waitMs(25)
  }
  return store.readUptakeRecords()
}

test('wiring: a transferred identifier settles into uptake.jsonl', async (t) => {
  const h = await harness(t)
  await h.service.saveTopic({
    title: 'Zero Open Tail',
    description: '零打开高频看 `zeroOpenDecay`，阈值常量 ZERO_OPEN_TAIL。',
    conclusion: '结论：先看 30 天窗口。',
  })
  runTurn(h, 'zero-open-tail 这条 memory topic 怎么算', '按 ZERO_OPEN_TAIL 的说法，30 天内注入 ≥5 次且 0 打开就衰减。')
  const rows = await settle(h.store)
  assert.equal(rows.length, 1, 'one settlement per turn')
  const row = rows[0]
  assert.equal(row.sessionId, 's1')
  assert.ok(row.injectionId.length > 0, 'joined to the injection round by id')
  assert.ok(row.producedChars > 0, 'the produced text reached the matcher')
  const hitRow = row.slugs.find((s) => s.slug === 'zero-open-tail')
  assert.notEqual(hitRow, undefined, 'the rendered slug is settled as used')
  assert.ok(hitRow.used.includes('ZERO_OPEN_TAIL'), `used tokens: ${JSON.stringify(hitRow.used)}`)
})

test('wiring: a turn that transfers nothing still writes an empty settlement', async (t) => {
  const h = await harness(t)
  await h.service.saveTopic({
    title: 'Zero Open Tail',
    description: '零打开高频看 `zeroOpenDecay`，阈值常量 ZERO_OPEN_TAIL。',
    conclusion: '结论。',
  })
  runTurn(h, 'zero-open-tail 这条 memory topic 怎么算', '好的，我先看看再说。')
  const rows = await settle(h.store)
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].slugs, [], 'settled as un-used, not left missing')
})

test('wiring: turn/start drops a pending round so tokens never cross turns', async (t) => {
  const h = await harness(t)
  await h.service.saveTopic({
    title: 'Zero Open Tail',
    description: '零打开高频看 `zeroOpenDecay`，阈值常量 ZERO_OPEN_TAIL。',
    conclusion: '结论。',
  })
  // Round injects, then the user starts a NEW turn before the model answers:
  // the stale pending must not settle against the new turn's text.
  h.agentsMap.get('s1').inbox.nextTurn = [h.userMsg('zero-open-tail 这条 memory topic 怎么算')]
  h.dispatch('s1', 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1 })
  h.dispatch('s1', 'turn/start', {})
  h.dispatch('s1', 'assistant/message', { role: 'assistant', content: [{ type: 'text', text: 'ZERO_OPEN_TAIL 无关的一句话' }] })
  h.dispatch('s1', 'turn/end', {})
  await waitMs(150)
  assert.deepEqual(await h.store.readUptakeRecords(), [], 'no cross-turn attribution')
})
