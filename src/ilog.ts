/**
 * Injection log (ADR 0007) — one record per retrieval round, no conversation
 * text, only features and decisions. Aggregations power `/topics stats` and the
 * near-miss evidence that makes threshold tuning measurable.
 *
 * @module ilog
 */

/** Shadow re-gate verdict for one slow-lane pick (log-only, never blocks — v4 B3). */
export interface ShadowVerdict {
  slug: string
  pass: boolean
  why: string
}

/** Slow-lane query-build shape audit (v4 §4.3): priming evidence, no content. */
export interface QueryBuildShape {
  rawChars: number
  keptChars: number
  /** Content categories the query build dropped (e.g. pasted dumps). */
  stripped: string[]
}

/** One slow-lane pointer that entered (or was budgeted out of) the context. */
export interface SlowItem {
  slug: string
  why: string
  /** 0-based position among the round's rendered pointers (write-time stamp). */
  position?: number
}

/**
 * Slow-lane full-lifecycle outcome (A4 决议 3, spec §3.2): where a slow-lane
 * run (or round with a slow-lane stake) ended. Precedent = decisions.jsonl's
 * outcome enum — a closed vocabulary so 「没跑」(no-run/no-claim) and 「跑了
 * 全败」(llm-error/timeout) are finally distinguishable in the log.
 */
export type SlowOutcome = 'no-run' | 'no-claim' | 'no-candidates' | 'llm-error' | 'timeout' | 'delivered' | 'expired'

export interface InjectionRecord {
  at: string
  /** Correlation id for this round; a pointer open carries it back as
   *  `injectionId` so an open can be joined to the exact injection. */
  injectionId?: string
  sessionId?: string
  /** Query shape: token count and a bounded sample (features, not content). */
  queryTokenCount: number
  querySample?: string
  rosterSize: number
  hits: {
    slug: string
    score: number
    reasons: string[]
    viaGraph: boolean
    strong?: boolean
    bodyHits?: number
    /** Write-time truth: this hit's pointer was rendered into the injected
     *  text (false when the round injected nothing, or the hit was
     *  deduped/echoed/dropped). Absent on records that predate the stamp —
     *  readers must fall back to renderedPointers(). */
    rendered?: boolean
    /** 0-based position among the round's rendered pointers (fast, then slow). */
    position?: number
    /**
     * Distinctive identifiers of this hit's rendered block (uptake
     * instrumentation, ADR 0020) — what a later turn/end looks for in the
     * model's own output. Empty/absent when the block carried no such token
     * (pure prose) or the record predates the stamp; such hits are not
     * measurable either way and stay out of the uptake denominator.
     */
    shown?: string[]
  }[]
  nearMisses: { slug: string; score: number; reasons?: string[] }[]
  injected: boolean
  why?: string
  dropped?: { slug: string; reason: string }[]
  /** Slugs blocked this round by session-level injection dedup (never assembled). */
  deduped?: string[]
  /** Slugs blocked this round as 蒸馏回声 (distilled from this session's own turns). */
  echoed?: string[]
  usedTokens?: number
  // ---- v4 lane field family (§4.3) — absent on pure fast-lane rounds ----
  /** fast = lexical pointers only; slow = async picks only; mixed = both. */
  lane?: 'fast' | 'slow' | 'mixed'
  /** Slow lane: the consumed pending died at its hard bounds (TTL / turn-lag). */
  slowExpired?: 'ttl' | 'turn-lag'
  /** Slow lane: when the pending was computed (turn/end) and consumed (spliced). */
  computedAt?: string
  consumedAt?: string
  /** Log-only lexical re-gate verdicts taken at consumption time. */
  shadowVerdict?: ShadowVerdict[]
  queryBuild?: QueryBuildShape
  /** Slow-lane model route (`provider/model`) and pipeline wall time in ms. */
  slowModel?: string
  slowMs?: number
  /** Slow-lane pointers this round, in delivery order. */
  slow?: SlowItem[]
  /**
   * Slow-lane disposition for this round (A4 决议 3, spec §8.2): `delivered`
   * when a pending was consumed and packed, `expired` at its hard bounds, and
   * the producing run's failure point (no-run/no-claim/no-candidates/
   * llm-error/timeout) when a spliced arrived with no pending. Optional —
   * older lines predate the field and pure fast-lane rounds may omit it.
   * Written once with the record, never backfilled (ilog append-only).
   */
  slowOutcome?: SlowOutcome
  /**
   * Lesson gate fields (B2, spec 卷一 §6.3/§7) — present only on rounds where
   * lessonInject is shadow|on AND at least one established lesson matched the
   * query. `lessons` is the trigger-channel match list with whether the entry
   * entered the context; shadow rounds always carry included:false there (the
   * double-compute lands in meta/lesson-shadow.jsonl instead).
   */
  lessonInject?: 'shadow' | 'on'
  lessons?: { slug: string; score: number; source: string; included: boolean }[]
}

/**
 * One topic_open event (pointer-open log, v4 §4.3). Everything beyond
 * `slug`/`at` is optional and late-added: older lines carry only the
 * original pair, and every reader must tolerate the rest being absent.
 */
export interface OpenRecord {
  slug: string
  at: string
  /** Session that issued the topic_open, when the host surface exposed one. */
  sessionId?: string
  /** Attribution: opened off an injected pointer, or off a topic_search hit. */
  source?: 'pointer' | 'search'
  /** The injected round that delivered the pointer (pointer source only). */
  injectionId?: string
  /** Retrieval score of the matched injection hit (source='pointer' only). */
  score?: number
  /** open time − the matched injection record's at, in ms (source='pointer' only). */
  sinceInjectionMs?: number
}

/** Result of attributing one topic_open to its injection (or to search). */
export interface OpenAttribution {
  source: 'pointer' | 'search'
  score?: number
  sinceInjectionMs?: number
  /** The record that delivered the pointer, when it carries an id. */
  injectionId?: string
}

export interface AggregateStats {
  rounds: number
  injectedRounds: number
  hitRate: number
  zeroHitRounds: number
  avgHitsPerRound: number
  topTopics: { slug: string; count: number }[]
  nearMissHistogram: { bucket: string; count: number }[]
  avgBudgetUtilization: number
}

export function aggregateStats(records: readonly InjectionRecord[]): AggregateStats {
  const rounds = records.length
  let injectedRounds = 0
  let zeroHitRounds = 0
  let hitsSum = 0
  let budgetSamples = 0
  let budgetSum = 0
  const topicCounts = new Map<string, number>()
  const buckets = new Map<string, number>()
  for (const r of records) {
    if (r.injected) injectedRounds += 1
    if (r.hits.length === 0) zeroHitRounds += 1
    hitsSum += r.hits.length
    if (typeof r.usedTokens === 'number' && r.usedTokens > 0) {
      budgetSamples += 1
      budgetSum += r.usedTokens
    }
    // topTopics feeds 「Top-N 被注入 Topic」— use the one rendered-pointers
    // definition so deduped/echoed/dropped hits AND rounds that injected
    // nothing (injected:false) never inflate the per-slug injection counts.
    // Retrieval-shape metrics above (hits/rounds, zero-hit rounds) keep
    // counting raw hits.
    for (const p of renderedPointers(r)) {
      topicCounts.set(p.slug, (topicCounts.get(p.slug) ?? 0) + 1)
    }
    for (const nm of r.nearMisses) {
      const bucket = nmBucket(nm.score)
      buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1)
    }
  }
  const topTopics = [...topicCounts.entries()]
    .map(([slug, count]) => ({ slug, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
  const nearMissHistogram = [...buckets.entries()]
    .sort((a, b) => bucketOrder(a[0]) - bucketOrder(b[0]))
    .map(([bucket, count]) => ({ bucket, count }))
  return {
    rounds,
    injectedRounds,
    hitRate: rounds === 0 ? 0 : Math.round((injectedRounds / rounds) * 1000) / 1000,
    zeroHitRounds,
    avgHitsPerRound: rounds === 0 ? 0 : Math.round((hitsSum / rounds) * 100) / 100,
    topTopics,
    nearMissHistogram,
    avgBudgetUtilization: budgetSamples === 0 ? 0 : Math.round((budgetSum / budgetSamples) * 100) / 100,
  }
}

function nmBucket(score: number): string {
  const floor = Math.floor(score * 20) / 20
  return `${floor.toFixed(2)}–${(floor + 0.05).toFixed(2)}`
}

function bucketOrder(label: string): number {
  return Number(label.split('–')[0])
}

/** Bounded sample of the query kept for debugging — words only, max 40 chars. */
export function querySample(query: string): string {
  const words = query.replace(/\s+/g, ' ').trim()
  return words.length <= 40 ? words : `${words.slice(0, 40)}…`
}

/** Rolling usage-signal window (ADR 0015) — days of Injection/Open history. */
export const USAGE_WINDOW_DAYS = 30

export interface UsageSignal {
  hits: number
  opens: number
}

/**
 * Usage signals per slug over a rolling window (ADR 0015): an injection hit
 * (truly assembled, not deduped/echoed/dropped) counts 1, a topic_open counts
 * 3 — the model chose to read the full text, the strongest "this helped"
 * evidence available. Downstream, only PRESENCE matters (the boost is a
 * fixed capped bonus, never linear in votes); the counts exist for the
 * consolidation payload, where "0 vs many" is the gardening evidence.
 */
export function aggregateUsage(
  injections: readonly InjectionRecord[],
  opens: readonly { slug: string; at: string }[],
  windowDays: number,
  now: number,
): Map<string, UsageSignal> {
  const cutoff = now - windowDays * 86_400_000
  const out = new Map<string, UsageSignal>()
  const bump = (slug: string, kind: keyof UsageSignal): void => {
    if (slug === '') return
    const entry = out.get(slug) ?? { hits: 0, opens: 0 }
    entry[kind] += 1
    out.set(slug, entry)
  }
  for (const record of injections) {
    const at = Date.parse(record.at)
    if (!Number.isFinite(at) || at < cutoff) continue
    if (record.injected !== true) continue
    const excluded = new Set<string>([
      ...(record.deduped ?? []),
      ...(record.echoed ?? []),
      ...(record.dropped ?? []).map((d) => d.slug),
    ])
    for (const hit of record.hits) {
      if (excluded.has(hit.slug)) continue
      bump(hit.slug, 'hits')
    }
    for (const slow of record.slow ?? []) bump(slow.slug, 'hits')
  }
  for (const open of opens) {
    const at = Date.parse(open.at)
    if (!Number.isFinite(at) || at < cutoff) continue
    bump(open.slug, 'opens')
  }
  return out
}

// ---------------------------------------------------------------------
// Injection-vs-open metrics (v5) — open enrichment attribution + the
// /topics stats panel aggregate. All pure: file I/O stays in store/service.
// ---------------------------------------------------------------------

/** How many tail injection records the cheap open attribution scans. */
export const OPEN_ATTRIBUTION_TAIL = 50
/** An injected pointer stays attributable for 48h (a work session's span). */
export const OPEN_ATTRIBUTION_WINDOW_MS = 48 * 3_600_000

/**
 * Cheap source attribution for one open event: scan the injection tail
 * (newest first) for a same-session record within the attribution window
 * where the slug was truly delivered to the model's eyes. That is hits
 * minus echoed/dropped (echo suppression and budget drops never rendered),
 * PLUS slow-lane deliveries, PLUS deduped hits — dedup only blocks
 * re-packing THIS round; the pointer rendered earlier in the same session
 * and the model saw it (deliberately wider than renderedPointers: the panel
 * denominator asks "did it render this round", attribution asks "did the
 * model ever see it"). A fast-hit match carries that hit's score; a
 * slow-only match carries none (slow pointers have no lexical score).
 * Anything else (no session id, other session, expired, never rendered)
 * is `search`.
 */
export function attributeOpen(
  injections: readonly InjectionRecord[],
  slug: string,
  sessionId: string | undefined,
  nowMs: number,
): OpenAttribution {
  if (sessionId === undefined) return { source: 'search' }
  for (let i = injections.length - 1; i >= 0; i -= 1) {
    const record = injections[i]
    if (record.sessionId !== sessionId) continue
    // injected:false means no injected text this round — the model saw no
    // pointer, even when retrieval had hits. Never attribute an open to it.
    if (record.injected !== true) continue
    const atMs = Date.parse(record.at)
    if (!Number.isFinite(atMs) || nowMs - atMs > OPEN_ATTRIBUTION_WINDOW_MS) continue
    const sinceInjectionMs = Math.max(0, nowMs - atMs)
    const suppressed = new Set<string>([...(record.echoed ?? []), ...(record.dropped ?? []).map((d) => d.slug)])
    const hit = record.hits.find((h) => h.slug === slug && !suppressed.has(h.slug))
    if (hit !== undefined) {
      return { source: 'pointer', score: hit.score, sinceInjectionMs, ...(record.injectionId !== undefined ? { injectionId: record.injectionId } : {}) }
    }
    if ((record.slow ?? []).some((s) => s.slug === slug)) {
      return { source: 'pointer', sinceInjectionMs, ...(record.injectionId !== undefined ? { injectionId: record.injectionId } : {}) }
    }
  }
  return { source: 'search' }
}

/** Score bands for the open-rate-by-score cut of the stats panel. */
export const SCORE_BANDS: readonly { label: string; lo: number; hi: number }[] = [
  { label: '[0.3,0.5)', lo: 0.3, hi: 0.5 },
  { label: '[0.5,1)', lo: 0.5, hi: 1 },
  { label: '[1,2)', lo: 1, hi: 2 },
  { label: '[2,5)', lo: 2, hi: 5 },
  { label: '[5,∞)', lo: 5, hi: Number.POSITIVE_INFINITY },
]

/** Zero-open listing threshold: injections at or above this with zero opens. */
export const ZERO_OPEN_MIN_INJECTIONS = 5
/** Rolling window of the zero-open rule: only rendered injections inside it count. */
export const ZERO_OPEN_WINDOW_DAYS = 30
/** Injection-tail rows the decay read scans — a bound comfortably covering
 *  the 30-day window at observed round volumes. */
export const ZERO_OPEN_TAIL = 500

/**
 * Slugs that truly rendered in one round, in delivery order: raw hits minus
 * the round's exclusions (deduped/echoed/dropped were never assembled), plus
 * delivered slow pointers; a slug the fast lane already delivered counts
 * once even when the slow lane also reports it delivered ("not packed
 * twice"). Scores ride along from the fast hit only — slow pointers carry
 * no lexical score. Shared by the stats panel and the zero-open rule.
 */
export function renderedPointers(record: InjectionRecord): { slug: string; score?: number }[] {
  // `injected` is the final word: an injected:false round assembled no text
  // (`service.ts`: injected = injection.text !== ''), so its hits were never
  // seen by the model. Guarding here fixes every caller at once — the stats
  // panel, the zero-open list, the decay and the usage votes.
  if (record.injected !== true) return []
  const excluded = new Set<string>([
    ...(record.deduped ?? []),
    ...(record.echoed ?? []),
    ...(record.dropped ?? []).map((d) => d.slug),
  ])
  const seen = new Set<string>()
  const out: { slug: string; score?: number }[] = []
  for (const h of record.hits) {
    if (excluded.has(h.slug) || seen.has(h.slug)) continue
    seen.add(h.slug)
    out.push({ slug: h.slug, score: h.score })
  }
  for (const s of record.slow ?? []) {
    if (seen.has(s.slug)) continue
    seen.add(s.slug)
    out.push({ slug: s.slug })
  }
  return out
}

/**
 * Write-time per-hit attribution, called on a fresh InjectionRecord before it
 * is appended: `rendered` marks hits whose pointer truly entered the injected
 * text and `position` is the 0-based delivery index (fast hits, then slow
 * pointers). Persisting the derivation means later readers no longer have to
 * reconstruct it from the deduped/echoed/dropped exclusion lists. Old records
 * lack both fields; `renderedPointers()` stays the shared fallback.
 */
export function stampRenderedPointers(record: InjectionRecord): void {
  const order = renderedPointers(record)
  const posBySlug = new Map(order.map((p, i) => [p.slug, i]))
  for (const h of record.hits) {
    const pos = posBySlug.get(h.slug)
    h.rendered = pos !== undefined
    if (pos !== undefined) h.position = pos
  }
  for (const s of record.slow ?? []) {
    const pos = posBySlug.get(s.slug)
    if (pos !== undefined) s.position = pos
  }
}

/**
 * Zero-open slug set — the single shared 零打开高频 rule (v5): slugs whose
 * truly-rendered pointer count within the rolling ZERO_OPEN_WINDOW_DAYS
 * reaches ZERO_OPEN_MIN_INJECTIONS while the WHOLE open log has never
 * recorded an open (wide scope — an open long after the last injection
 * still disqualifies). Returns slug → windowed rendered-pointer count for
 * the qualifying slugs; `/topics stats` (the panel's zero-open list) and
 * the retrieval decay (`zeroOpenDecay`) both consume this one
 * implementation. Records with unparsable `at` cannot prove window
 * membership and are skipped (same tolerance as aggregateUsage).
 */
export function aggregateZeroOpen(
  injections: readonly InjectionRecord[],
  opens: readonly { slug: string }[],
  nowMs: number,
): Map<string, number> {
  const cutoff = nowMs - ZERO_OPEN_WINDOW_DAYS * 86_400_000
  const counts = new Map<string, number>()
  for (const record of injections) {
    const at = Date.parse(record.at)
    if (!Number.isFinite(at) || at < cutoff) continue
    for (const p of renderedPointers(record)) {
      counts.set(p.slug, (counts.get(p.slug) ?? 0) + 1)
    }
  }
  const opened = new Set(opens.map((o) => o.slug))
  const out = new Map<string, number>()
  for (const [slug, n] of counts) {
    if (n >= ZERO_OPEN_MIN_INJECTIONS && !opened.has(slug)) out.set(slug, n)
  }
  return out
}

export interface OpenTopicRow {
  slug: string
  /** Truly rendered pointers for this slug (deduped/echoed/dropped excluded). */
  injections: number
  /** Opens attributed by slug over the whole open log (wide scope, by design). */
  opens: number
  openRate: number
}

export interface OpenBandRow {
  label: string

  /** Rendered pointer entries whose hit score falls in this band (volume,
   *  not the rate denominator — a heavily injected slug would otherwise
   *  dominate the bucket). */
  pointers: number
  /** DISTINCT slugs assigned to this band by their highest rendered score
   *  in the window: one band per slug, so the column sums to
   *  OpenPanelStats.distinctSlugs. */
  slugs: number
  /** Of those slugs, the ones opened in-window from a pointer — the same
   *  numerator the header's slug rate uses. */
  openedSlugs: number
  /** openedSlugs / slugs. Comparable with the header's slug rate; NOT with
   *  its entry rate (different denominator by design). */
  openRate: number
}

export interface OpenPanelStats {
  /** Rendered pointer entries across the window: hits − deduped − echoed − dropped, plus slow pointers (same-slug fast+slow pairs counted once). */
  pointerEntries: number
  /** DISTINCT slugs from the window's rendered set with an in-window open
   *  (search-sourced and never-rendered slugs excluded; one per slug). */
  opensInWindow: number
  /** DISTINCT slugs in the window's rendered set (band denominators). */
  distinctSlugs: number
  /** Rendered slugs whose pointers carry no score — never in any band, so
   *  the band columns sum to distinctSlugs − unscoredSlugs. */
  unscoredSlugs: number
  /** opensInWindow / distinctSlugs — the per-slug cut of the same window,
   *  the one the score bands decompose. */
  slugOpenRate: number
  openRate: number
  topics: OpenTopicRow[]
  zeroOpen: { slug: string; injections: number }[]
  zeroOpenTotal: number
  pointerOpens: number
  searchOpens: number
  /** False when no open record carries a source field (pre-enrichment data). */
  hasSourceData: boolean
  bands: OpenBandRow[]
}

/**
 * Aggregate the injection-vs-open panel from the two JSONL windows. The
 * per-topic/band denominators count only pointers that truly rendered
 * (deduped/echoed/dropped excluded — same exclusion family as
 * aggregateUsage); the header numerator counts only DISTINCT slugs from
 * that rendered set with an open inside the injection window — a search
 * open or an open of a never-rendered slug cannot enter, and repeat opens
 * of the same slug count once, so the rate can no longer be pinned at
 * 100% by repeated or off-scope opens. Opens per slug stay wide-scope
 * (the model may open a topic long after its last injection). The
 * zero-open list shares the decay's rule: rendered injections counted
 * within the rolling 30-day window (anchored at the newest round), opens
 * wide-scope.
 */
export function aggregateOpenPanel(
  injections: readonly InjectionRecord[],
  opens: readonly OpenRecord[],
): OpenPanelStats {
  // Numerator window: the earliest round represented in the denominator;
  // the zero-open anchor is the newest round — the panel describes the log
  // window it was fed, so a stale log still shows the topics that
  // dominated it. The rendered-slug set below shares that window: only
  // opens of slugs this window rendered can enter the numerator.
  let windowStart = Number.POSITIVE_INFINITY
  let windowEnd = Number.NEGATIVE_INFINITY
  for (const r of injections) {
    const atMs = Date.parse(r.at)
    if (!Number.isFinite(atMs)) continue
    if (atMs < windowStart) windowStart = atMs
    if (atMs > windowEnd) windowEnd = atMs
  }
  const topicCounts = new Map<string, number>()
  const bandPointers = new Array<number>(SCORE_BANDS.length).fill(0)
  let pointerEntries = 0
  const renderedSlugs = new Set<string>()
  // Score-band membership is per SLUG, not per entry: a slug lands in the
  // band of its highest rendered score. Entry-based bands let one heavily
  // injected topic own a whole bucket, which is how the panel used to
  // report band rates (76%) several times the header's (6%).
  const slugMaxScore = new Map<string, number>()
  for (const r of injections) {
    // renderedPointers keeps the entry/per-topic counts honest: excluded
    // slugs never counted, a fast+slow pair for the same slug counted once.
    for (const p of renderedPointers(r)) {
      pointerEntries += 1
      renderedSlugs.add(p.slug)
      topicCounts.set(p.slug, (topicCounts.get(p.slug) ?? 0) + 1)
      const score = p.score
      if (score === undefined) continue
      const bi = SCORE_BANDS.findIndex((b) => score >= b.lo && score < b.hi)
      if (bi >= 0) bandPointers[bi] += 1
      const prev = slugMaxScore.get(p.slug)
      if (prev === undefined || score > prev) slugMaxScore.set(p.slug, score)
    }
  }
  const opensBySlug = new Map<string, number>()
  let pointerOpens = 0
  let searchOpens = 0
  let hasSourceData = false
  // Numerator: DISTINCT slugs from the window's rendered set with an
  // in-window open — search-sourced opens never count (the model found the
  // topic by asking, not by following a rendered pointer), a never-rendered
  // slug never counts, and repeat opens of the same slug count once.
  const openedSlugsInWindow = new Set<string>()
  for (const o of opens) {
    opensBySlug.set(o.slug, (opensBySlug.get(o.slug) ?? 0) + 1)
    if (o.source === 'pointer' || o.source === 'search') hasSourceData = true
    if (o.source === 'pointer') pointerOpens += 1
    else if (o.source === 'search') searchOpens += 1
    if (o.source === 'search') continue
    const atMs = Date.parse(o.at)
    // An open joins the windowed numerator unless it is provably older than
    // the window's earliest round (unparsable stamps cannot prove either
    // way) — and only when the window actually rendered its slug.
    if (Number.isFinite(windowStart) && Number.isFinite(atMs) && atMs < windowStart) continue
    if (!renderedSlugs.has(o.slug)) continue
    openedSlugsInWindow.add(o.slug)
  }
  const opensInWindow = openedSlugsInWindow.size
  const rate = (num: number, den: number): number => (den === 0 ? 0 : Math.min(1, num / den))
  const bandSlugs = new Array<number>(SCORE_BANDS.length).fill(0)
  const bandOpenedSlugs = new Array<number>(SCORE_BANDS.length).fill(0)
  for (const [slug, score] of slugMaxScore) {
    const bi = SCORE_BANDS.findIndex((b) => score >= b.lo && score < b.hi)
    if (bi < 0) continue
    bandSlugs[bi] += 1
    if (openedSlugsInWindow.has(slug)) bandOpenedSlugs[bi] += 1
  }
  const topics: OpenTopicRow[] = [...topicCounts.entries()]
    .map(([slug, injections]) => {
      const opens = opensBySlug.get(slug) ?? 0
      return { slug, injections, opens, openRate: rate(opens, injections) }
    })
    .sort((a, b) => b.injections - a.injections || a.slug.localeCompare(b.slug))
  // Zero-open cut: the shared 30-day rule (aggregateZeroOpen), anchored at
  // the newest round so window semantics match the decay's rolling window
  // without growing a time-bomb dependency on the wall clock.
  const zeroOpenCounts =
    windowEnd === Number.NEGATIVE_INFINITY ? new Map<string, number>() : aggregateZeroOpen(injections, opens, windowEnd)
  const zeroOpenAll = [...zeroOpenCounts.entries()]
    .map(([slug, injections]) => ({ slug, injections }))
    .sort((a, b) => b.injections - a.injections || a.slug.localeCompare(b.slug))
  return {
    pointerEntries,
    opensInWindow,
    distinctSlugs: renderedSlugs.size,
    unscoredSlugs: renderedSlugs.size - bandSlugs.reduce((acc, n) => acc + n, 0),
    slugOpenRate: rate(opensInWindow, renderedSlugs.size),
    openRate: rate(opensInWindow, pointerEntries),
    topics: topics.slice(0, 10),
    zeroOpen: zeroOpenAll.slice(0, 10).map((t) => ({ slug: t.slug, injections: t.injections })),
    zeroOpenTotal: zeroOpenAll.length,
    pointerOpens,
    searchOpens,
    hasSourceData,
    bands: SCORE_BANDS.map((b, i) => ({
      label: b.label,
      pointers: bandPointers[i],
      slugs: bandSlugs[i],
      openedSlugs: bandOpenedSlugs[i],
      openRate: rate(bandOpenedSlugs[i], bandSlugs[i]),
    })),
  }
}
