/**
 * Uptake instrumentation (ADR 0020): token extraction, novelty filtering,
 * turn/end matching, the stats aggregate, the store sidecar, and the
 * end-to-end stamp on retrievalSync + `/topics stats`.
 *
 * The invariant under test everywhere: a pointer is only judged when its
 * block carried an identifier — pure-prose pointers stay out of the
 * denominator instead of counting as a miss.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BundleStore } from '../lib/store.js'
import { TopicsService } from '../lib/service.js'
import { buildTopicsCommand } from '../lib/commands.js'
import {
  extractIdentifiers,
  shownTokensOf,
  novelTokens,
  matchUptake,
  aggregateUptake,
  UPTAKE_MAX_TOKENS,
  ZERO_UPTAKE_MIN_INJECTIONS,
} from '../lib/uptake.js'

const CFG = {
  repo: '', autoInject: true, injectDedup: true, topK: 4, perTopicBudget: 300, totalBudget: 1500,
  matchThreshold: 0.3, tagBoost: 0.15, graphDepth: 2, recencyWindowDays: 7,
  autoObserve: false, observationMaxChars: 2000, distillEveryTurns: 20,
  distillOnSessionEnd: false, distillProvider: '', distillModel: '', pushDebounceSeconds: 45,
}

function tmpService(overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'topics-uptake-'))
  const store = new BundleStore(root)
  const service = new TopicsService(store, () => ({ ...CFG, ...overrides }))
  return { root, store, service, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const inv = (rawInput) => ({ rawInput, signal: undefined })

/** The injection log write is fire-and-forget on the hot path — poll for it. */
async function waitForRecords(store, count, attempts = 40) {
  for (let i = 0; i < attempts; i += 1) {
    const rows = await store.readInjectionRecords()
    if (rows.length >= count) return rows
    await new Promise((r) => setTimeout(r, 25))
  }
  return store.readInjectionRecords()
}

// ---------------------------------------------------------------------------
// Token extraction
// ---------------------------------------------------------------------------

test('uptake: extractIdentifiers keeps identifiers and drops prose', () => {
  const tokens = extractIdentifiers(
    '把 `zeroOpenDecay` 打开，改 dsh-topics-memory 的 ZERO_OPEN_TAIL，2026-12-17 之后别超过 600ms，版本 0.31.0',
  )
  assert.ok(tokens.includes('zeroOpenDecay'), 'backticked span kept verbatim')
  assert.ok(tokens.includes('dsh-topics-memory'), 'hyphenated latin identifier')
  assert.ok(tokens.includes('ZERO_OPEN_TAIL'), 'SCREAMING_SNAKE code')
  assert.ok(tokens.includes('2026-12-17'), 'date')
  assert.ok(tokens.includes('600ms'), 'number with unit')
  assert.ok(tokens.includes('0.31.0'), 'version')
  assert.equal(tokens.includes('打开'), false, 'CJK prose is not a token')
  assert.equal(tokens.includes('the'), false, 'plain english word is not a token')
})

test('uptake: extractIdentifiers dedupes case-insensitively and caps the count', () => {
  const tokens = extractIdentifiers('HTTP http HTTP_ 再看 fix-a fix-a fix-a')
  assert.equal(tokens.filter((t) => t.toLowerCase() === 'fix-a').length, 1, 'duplicate collapsed')
  const many = Array.from({ length: 80 }, (_, i) => `id-${i}-x`).join(' ')
  assert.equal(extractIdentifiers(many).length, UPTAKE_MAX_TOKENS)
})

test('uptake: shownTokensOf strips the header scaffolding, above all the slug', () => {
  const block = ['### Zero Open Tail [stable] (topics:zero-open-tail score:3.42)', '零打开高频走 `zeroOpenDecay`，见 dsh-topics-memory。'].join('\n')
  const tokens = shownTokensOf(block, 'zero-open-tail')
  assert.ok(tokens.includes('zeroOpenDecay'))
  assert.ok(tokens.includes('dsh-topics-memory'))
  // The slug is echoed by the model on every topic_open; counting it would
  // turn uptake back into the open rate it exists to avoid.
  assert.equal(tokens.includes('zero-open-tail'), false, 'slug excluded')
  assert.equal(tokens.includes('stable'), false, 'status excluded')
  assert.equal(tokens.some((t) => t.startsWith('score:')), false, 'score excluded')
})

test('uptake: novelTokens drops what the user already pasted', () => {
  const tokens = ['ERR_4711', 'dsh-topics-memory', '2026-12-17']
  const kept = novelTokens(tokens, '日志里 err_4711 一直刷，帮我看看')
  assert.deepEqual(kept, ['dsh-topics-memory', '2026-12-17'])
  assert.deepEqual(novelTokens(tokens, ''), tokens, 'empty context keeps everything')
})

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

test('uptake: matchUptake is case-insensitive, per slug, and ignores untouched slugs', () => {
  const shown = new Map([
    ['alpha', ['zeroOpenDecay', '600ms']],
    ['beta', ['ZERO_OPEN_TAIL']],
  ])
  const used = matchUptake(shown, '我把 `zeroopendecay` 的阈值调到了 600ms —— 完工。')
  assert.deepEqual(used, [{ slug: 'alpha', used: ['zeroOpenDecay', '600ms'] }])
  assert.deepEqual(matchUptake(shown, ''), [], 'empty output transfers nothing')
})

// ---------------------------------------------------------------------------
// Aggregate
// ---------------------------------------------------------------------------

const injection = (over = {}) => ({
  at: '2026-12-17T10:00:00.000Z',
  injectionId: over.injectionId ?? 'inj-1',
  injected: true,
  queryTokenCount: 3,
  rosterSize: 9,
  hits: [],
  nearMisses: [],
  ...over,
})

test('uptake: aggregate counts only blocks that carried a shown token', () => {
  const records = [
    injection({
      injectionId: 'inj-1',
      sessionId: 's1',
      hits: [
        { slug: 'alpha', score: 1, reasons: [], viaGraph: false, rendered: true, shown: ['zeroOpenDecay'] },
        { slug: 'prose-only', score: 1, reasons: [], viaGraph: false, rendered: true },
      ],
    }),
    injection({
      injectionId: 'inj-2',
      sessionId: 's1',
      hits: [{ slug: 'beta', score: 1, reasons: [], viaGraph: false, rendered: true, shown: ['ZERO_OPEN_TAIL'] }],
    }),
  ]
  const settlements = [
    { at: '2026-12-17T10:00:05.000Z', injectionId: 'inj-1', slugs: [{ slug: 'alpha', used: ['zeroOpenDecay'] }], producedChars: 120 },
    { at: '2026-12-17T10:01:00.000Z', injectionId: 'inj-2', slugs: [], producedChars: 80 },
  ]
  const stats = aggregateUptake(records, settlements)
  assert.equal(stats.measurableEntries, 2, 'prose-only pointer is not measurable')
  assert.equal(stats.usedEntries, 1)
  assert.equal(stats.rate, 0.5)
  assert.equal(stats.measurableRounds, 2)
  assert.equal(stats.wastedRounds, 1)
  assert.deepEqual(stats.topUsed.map((r) => r.slug), ['alpha'])
  assert.equal(stats.slugRate, 0.5)
  assert.deepEqual(stats.sessions, [{ sessionId: 's1', rounds: 2, entries: 2, used: 1, rate: 0.5 }])
  assert.equal(stats.hasUptakeData, true)
})

test('uptake: excluded and unrendered hits never enter the denominator', () => {
  const stats = aggregateUptake(
    [
      injection({
        injectionId: 'inj-1',
        hits: [
          { slug: 'dropped-one', score: 1, reasons: [], viaGraph: false, shown: ['a-b'] },
          { slug: 'echoed-one', score: 1, reasons: [], viaGraph: false, shown: ['c-d'] },
          { slug: 'deduped-one', score: 1, reasons: [], viaGraph: false, shown: ['e-f'] },
        ],
        dropped: [{ slug: 'dropped-one', reason: 'total-budget' }],
        echoed: ['echoed-one'],
        deduped: ['deduped-one'],
      }),
      // injected:false = no text was assembled, so its hits were never seen.
      injection({ injectionId: 'inj-2', injected: false, hits: [{ slug: 'ghost', score: 1, reasons: [], viaGraph: false, shown: ['g-h'] }] }),
    ],
    [],
  )
  assert.equal(stats.measurableEntries, 0)
  assert.equal(stats.hasUptakeData, false, 'pre-instrumentation / all-excluded log reports no data')
})

test('uptake: zero-uptake list needs the threshold and skips used slugs', () => {
  const hits = (slug) => ({ slug, score: 1, reasons: [], viaGraph: false, rendered: true, shown: ['x-y'] })
  const records = []
  for (let i = 0; i < ZERO_UPTAKE_MIN_INJECTIONS; i += 1) {
    records.push(injection({ injectionId: `inj-${i}`, hits: [hits('never-used'), hits('sometimes')] }))
  }
  records.push(injection({ injectionId: 'inj-used', hits: [hits('sometimes')] }))
  const stats = aggregateUptake(records, [
    { at: '2026-12-17T10:00:00.000Z', injectionId: 'inj-used', slugs: [{ slug: 'sometimes', used: ['x-y'] }], producedChars: 10 },
  ])
  assert.deepEqual(stats.zeroUptake, [{ slug: 'never-used', entries: ZERO_UPTAKE_MIN_INJECTIONS }])
  assert.equal(stats.zeroUptakeTotal, 1)
  assert.equal(stats.usedSlugs, 1)
  assert.equal(stats.measurableSlugs, 2)
})

// ---------------------------------------------------------------------------
// Store sidecar
// ---------------------------------------------------------------------------

test('uptake: store round-trips settlements and tolerates junk lines', async (t) => {
  const { store, cleanup } = tmpService()
  t.after(cleanup)
  const { appendFile } = await import('node:fs/promises')
  await store.ensure()
  await store.appendUptakeRecord({ at: '2026-12-17T10:00:00.000Z', injectionId: 'inj-1', sessionId: 's1', slugs: [{ slug: 'alpha', used: ['zeroOpenDecay'] }], producedChars: 42 })
  // Hand-written junk: no injectionId (cannot be joined), a bad slug row, a
  // torn tail — all skipped without throwing.
  await appendFile(join(store.metaDir(), 'uptake.jsonl'), '{"at":"t","slugs":[]}\n{"at":"t","injectionId":"inj-2","slugs":[{"slug":1},{"slug":"ok"}]}\n{"torn', 'utf8')
  const rows = await store.readUptakeRecords()
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0].slugs, [{ slug: 'alpha', used: ['zeroOpenDecay'] }])
  assert.deepEqual(rows[1].slugs, [], 'only a malformed row was present')
})

// ---------------------------------------------------------------------------
// End-to-end: stamp at injection time, render in /topics stats
// ---------------------------------------------------------------------------

test('uptake: retrieveSync stamps shown tokens and returns the settlement handle', async (t) => {
  const { service, cleanup } = tmpService()
  t.after(cleanup)
  await service.store.ensure()
  await service.saveTopic({
    title: 'Zero Open Tail',
    description: '零打开高频看 `zeroOpenDecay`，见 ZERO_OPEN_TAIL 常量。',
    conclusion: '结论',
    tags: ['injection'],
  })
  // The user's own message carries ONE of the two identifiers: the other is
  // ours, and only that one may be stamped as novel.
  const query = 'zero-open-tail 里 zeroOpenDecay 怎么算'
  const r = service.retrieveSync(query, 's1', undefined, undefined, undefined, query)
  assert.notEqual(r.text, '')
  assert.equal(r.uptake.injectionId.length > 0, true)
  const shown = r.uptake.shownBySlug.get('zero-open-tail')
  assert.ok(shown !== undefined && shown.length > 0, 'handle carries the block tokens')
  assert.ok(shown.includes('ZERO_OPEN_TAIL'), 'our own identifier survives novelty filtering')
  assert.equal(shown.includes('zeroOpenDecay'), false, 'query-supplied token filtered out')
  const records = await waitForRecords(service.store, 1)
  const hit = records.at(-1).hits.find((h) => h.slug === 'zero-open-tail')
  assert.ok(Array.isArray(hit.shown) && hit.shown.length === shown.length, 'record carries the same stamp')
  assert.equal(hit.rendered, true)
})

test('uptake: a prose-only pointer is stamped with no tokens (unmeasurable, not a miss)', async (t) => {
  const { service, cleanup } = tmpService()
  t.after(cleanup)
  await service.store.ensure()
  await service.saveTopic({ title: '只讲道理的条目', description: '这里没有任何标识符，只有叙述。', conclusion: '结论' })
  const r = service.retrieveSync('只讲道理 的条目 叙述')
  assert.notEqual(r.text, '')
  assert.equal(r.uptake.shownBySlug.size, 0)
  const records = await waitForRecords(service.store, 1)
  const hit = records.at(-1).hits[0]
  assert.equal(hit.shown, undefined, 'no token stamped')
})

test('uptake: /topics stats renders the effectiveness cut and the per-session table', async (t) => {
  const { service, cleanup } = tmpService()
  t.after(cleanup)
  await service.store.ensure()
  const hit = (slug, shown) => ({ slug, score: 1, reasons: [], viaGraph: false, rendered: true, ...(shown === undefined ? {} : { shown }) })
  const at = (m) => new Date(Date.parse('2026-12-17T10:00:00Z') + m * 60_000).toISOString()
  const S1 = 'aaa-111111-1111'
  const S2 = 'bbb-222222-2222'
  await service.store.appendInjectionRecord({
    at: at(0), injectionId: 'inj-1', sessionId: S1, queryTokenCount: 3, rosterSize: 9,
    hits: [hit('alpha', ['zeroOpenDecay']), hit('beta', ['ZERO_OPEN_TAIL'])], nearMisses: [], injected: true,
  })
  await service.store.appendInjectionRecord({
    at: at(1), injectionId: 'inj-2', sessionId: S2, queryTokenCount: 3, rosterSize: 9,
    hits: [hit('beta', ['ZERO_OPEN_TAIL']), hit('prose', undefined)], nearMisses: [], injected: true,
  })
  // A third beta round with NO settlement — the zero-uptake list needs 3.
  await service.store.appendInjectionRecord({
    at: at(2), injectionId: 'inj-3', sessionId: S1, queryTokenCount: 3, rosterSize: 9,
    hits: [hit('beta', ['ZERO_OPEN_TAIL'])], nearMisses: [], injected: true,
  })
  await service.store.appendUptakeRecord({ at: at(0.5), injectionId: 'inj-1', sessionId: S1, slugs: [{ slug: 'alpha', used: ['zeroOpenDecay'] }], producedChars: 100 })
  await service.store.appendUptakeRecord({ at: at(1.5), injectionId: 'inj-2', sessionId: S2, slugs: [], producedChars: 60 })
  await service.store.appendUptakeRecord({ at: at(2.5), injectionId: 'inj-3', sessionId: S1, slugs: [], producedChars: 40 })
  const r = await buildTopicsCommand(service, async () => {}).handler(inv('stats'))
  assert.equal(r.kind, 'success')
  // 4 measurable entries (alpha, beta x3 — the prose-only pointer is out), 1 used.
  assert.match(r.text, /注入有效性（uptake/)
  assert.match(r.text, /有效指针 \| 25\.0%（1 条有用 \/ 4 条可测）/)
  assert.match(r.text, /零产出轮 \| 2 \/ 3 轮/)
  assert.match(r.text, /\| `alpha` \| 1 \| 1 \| 100\.0% \|/, 'top-used table')
  assert.match(r.text, /零使用高频（注入 ≥3、产出 0）：`beta`/, 'zero-uptake list')
  assert.match(r.text, /\| `aaa-1111…` \| 2 \| 3 \| 1 \| 33\.3% \|/, 'per-session row, busiest first')
  assert.match(r.text, /\| `bbb-2222…` \| 1 \| 1 \| 0 \| 0\.0% \|/)
  assert.match(r.text, /下界/, 'the honesty note ships with the number')
})

test('uptake: /topics stats says so when there is nothing measurable yet', async (t) => {
  const { service, cleanup } = tmpService()
  t.after(cleanup)
  await service.store.ensure()
  await service.store.appendInjectionRecord({
    at: '2026-12-17T10:00:00.000Z', queryTokenCount: 3, rosterSize: 9,
    hits: [{ slug: 'legacy', score: 1, reasons: [], viaGraph: false }], nearMisses: [], injected: true,
  })
  const r = await buildTopicsCommand(service, async () => {}).handler(inv('stats'))
  assert.match(r.text, /暂无可测样本/)
  assert.doesNotMatch(r.text, /有效指针/)
})
