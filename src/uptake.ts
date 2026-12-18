/**
 * Injection uptake (ADR 0020) — did the model actually USE the pointer?
 *
 * The open rate cannot answer that: a pointer already carries a usable
 * one-line description, so the model legitimately answers from the injected
 * text without ever calling `topic_open`. Measuring utility therefore has to
 * look at what the model WROTE after seeing the pointer, not at what it
 * fetched.
 *
 * The construction is deliberately mechanical and offline-reproducible:
 *
 *   1. at injection time, extract the distinctive identifiers of each
 *      rendered pointer block (backticked spans, hyphenated/dotted latin
 *      identifiers, SCREAMING_SNAKE codes, dates, numbers with units) —
 *      prose words are NOT tokens, they appear everywhere and prove nothing;
 *   2. drop the ones the query already carried (the user pasted them, so the
 *      model did not learn them from us) — `novel`;
 *   3. at turn/end, scan the text the model produced for the round and mark
 *      the tokens that show up — that is `used`.
 *
 * A token that only lived in the pointer exists nowhere else in the context,
 * so its appearance in the model's own output is the strongest available
 * "this injection transferred a fact" evidence, and it is independent of
 * `topic_open`.
 *
 * Honest limits (they are why this is a signal, not a verdict): novelty is
 * judged against the turn's user text and the previously injected tokens
 * only — conversation history that predates the process is invisible here
 * (a resumed session under-reports novelty); and a model may use a fact
 * without restating it verbatim (uptake is a LOWER bound, like every
 * lexical signal in this plugin).
 *
 * @module uptake
 */

/** Tokens kept per pointer block — enough to carry every identifier a
 *  pointer realistically shows, small enough that the record stays lean. */
export const UPTAKE_MAX_TOKENS = 24

/** Slug qualifies for the 零使用 list at this many measurable entries. */
export const ZERO_UPTAKE_MIN_INJECTIONS = 3

/** Rendering artifacts of the pointer header that are never content tokens. */
const HEADER_NOISE = [/\bscore:\d+(?:\.\d+)?/g, /\[(?:draft|stable|deprecated)\]/g, /^#{1,6}\s*/gm, /为什么相关:\s*/g]

const DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g
/** `dsh-topics-memory`, `session.jsonl`, `~/.dsh/topics`, `fix/login`, `kubectl_get`. */
const LATIN_IDENT_RE = /[A-Za-z][A-Za-z0-9]*(?:[-_.:/@][A-Za-z0-9]+)+/g
const VERSION_RE = /\b\d+\.\d+(?:\.\d+)*(?:-rc\.\d+)?\b/g
/** `ZERO_OPEN_TAIL`, `HTTP`, `OKF_v2` — multi-char all-caps codes. */
const CAPS_CODE_RE = /\b[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)*\b/g
/** `600ms`, `12%`, `3.29x`. */
const UNIT_NUM_RE = /\b\d+(?:\.\d+)?(?:ms|s|kb|mb|gb|tb|%|x)\b/gi

/** Strip everything but identifier-shaped tokens, capped and de-duplicated. */
export function extractIdentifiers(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (raw: string): void => {
    const token = raw.trim().replace(/^[`'"([{<]+/, '').replace(/[`'")\]}>.,;:]+$/, '')
    if (token.length < 3 || token.length > 80) return
    const key = token.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(token)
  }
  for (const m of text.matchAll(/`([^`\n]{2,80})`/g)) push(m[1])
  for (const re of [DATE_RE, LATIN_IDENT_RE, CAPS_CODE_RE, UNIT_NUM_RE, VERSION_RE]) {
    for (const m of text.matchAll(re)) push(m[0])
  }
  return out.slice(0, UPTAKE_MAX_TOKENS)
}

/** Remove the header's slug/score/status scaffolding from a rendered block. */
function stripPointerScaffold(blockText: string, slug: string): string {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let text = blockText.replace(new RegExp(`\\(topics:${escaped}[^)]*\\)`, 'g'), ' ')
  for (const re of HEADER_NOISE) text = text.replace(re, ' ')
  return text
}

/**
 * Distinctive tokens of one rendered pointer block. The slug is removed on
 * purpose: the model echoes `(topics:<slug>)` every time it opens the topic,
 * and counting that as uptake would turn this metric back into the open rate
 * it exists to avoid.
 */
export function shownTokensOf(blockText: string, slug: string): string[] {
  return extractIdentifiers(stripPointerScaffold(blockText, slug))
}

/** Drop tokens the query already supplied — the model did not learn them. */
export function novelTokens(tokens: readonly string[], contextText: string): string[] {
  if (contextText === '') return [...tokens]
  const hay = contextText.toLowerCase()
  return tokens.filter((t) => !hay.includes(t.toLowerCase()))
}

/** One injection's uptake settlement, written once at turn/end. */
export interface UptakeRecord {
  at: string
  /** The injection round this settles (`InjectionRecord.injectionId`). */
  injectionId: string
  sessionId?: string
  /** Slugs with ≥1 transferred token; a slug absent here was not used. */
  slugs: { slug: string; used: string[] }[]
  /** Assistant-text characters scanned — proves the measurement ran. */
  producedChars: number
}

/**
 * Match the round's shown tokens against what the model produced. Returns
 * one row per slug with at least one token transfer, tokens in the order
 * they were shown (so the record reads like the pointer did).
 */
export function matchUptake(
  shownBySlug: ReadonlyMap<string, readonly string[]>,
  produced: string,
): { slug: string; used: string[] }[] {
  if (produced === '') return []
  const hay = produced.toLowerCase()
  const out: { slug: string; used: string[] }[] = []
  for (const [slug, tokens] of shownBySlug) {
    const used = tokens.filter((t) => hay.includes(t.toLowerCase()))
    if (used.length > 0) out.push({ slug, used })
  }
  return out
}

/** One slug's uptake over the window (denominator = measurable entries). */
export interface UptakeSlugRow {
  slug: string
  /** Rendered pointers whose record carries `shown` tokens. */
  entries: number
  /** Of those, the entries whose tokens reached the model's output. */
  used: number
  rate: number
}

/** One session's injection economy — 「每个 session 注入多少次、成了几条」. */
export interface UptakeSessionRow {
  sessionId: string
  /** Rounds in the window that injected something. */
  rounds: number
  entries: number
  used: number
  rate: number
}

export interface UptakeStats {
  /** Rendered pointers carrying `shown` — the measurable denominator. */
  measurableEntries: number
  usedEntries: number
  rate: number
  measurableSlugs: number
  usedSlugs: number
  slugRate: number
  /** Injection rounds with at least one measurable entry. */
  measurableRounds: number
  /** Rounds whose every measurable entry transferred nothing. */
  wastedRounds: number
  sessions: UptakeSessionRow[]
  topUsed: UptakeSlugRow[]
  zeroUptake: { slug: string; entries: number }[]
  zeroUptakeTotal: number
  /** False when no record carries `shown` yet (pre-instrumentation log). */
  hasUptakeData: boolean
}

interface ShownHit {
  slug: string
  shown?: string[]
}

/**
 * Aggregate the uptake cut from the injection log plus the settlement log.
 * Denominator semantics mirror the open panel: only pointers that TRULY
 * rendered count, and only those whose record carries `shown` tokens are
 * measurable — a pre-instrumentation (or all-prose) record cannot be judged
 * either way and stays out instead of counting as a miss.
 */
export function aggregateUptake(
  injections: readonly { at: string; injectionId?: string; sessionId?: string; injected?: boolean; hits: readonly ShownHit[]; slow?: readonly { slug: string }[]; deduped?: readonly string[]; echoed?: readonly string[]; dropped?: readonly { slug: string }[] }[],
  settlements: readonly UptakeRecord[],
): UptakeStats {
  const usedByInjection = new Map<string, Set<string>>()
  for (const s of settlements) {
    const set = usedByInjection.get(s.injectionId) ?? new Set<string>()
    for (const row of s.slugs) set.add(row.slug)
    usedByInjection.set(s.injectionId, set)
  }
  let measurableEntries = 0
  let usedEntries = 0
  let measurableRounds = 0
  let wastedRounds = 0
  const perSlug = new Map<string, { entries: number; used: number }>()
  const perSession = new Map<string, { rounds: number; entries: number; used: number }>()
  for (const record of injections) {
    if (record.injected !== true) continue
    const excluded = new Set<string>([
      ...(record.deduped ?? []),
      ...(record.echoed ?? []),
      ...(record.dropped ?? []).map((d) => d.slug),
    ])
    const usedSlugs = record.injectionId === undefined ? undefined : usedByInjection.get(record.injectionId)
    let roundEntries = 0
    let roundUsed = 0
    const seen = new Set<string>()
    for (const hit of record.hits) {
      if (excluded.has(hit.slug) || seen.has(hit.slug)) continue
      if (hit.shown === undefined || hit.shown.length === 0) continue
      seen.add(hit.slug)
      roundEntries += 1
      const used = usedSlugs?.has(hit.slug) === true
      if (used) roundUsed += 1
      const row = perSlug.get(hit.slug) ?? { entries: 0, used: 0 }
      row.entries += 1
      if (used) row.used += 1
      perSlug.set(hit.slug, row)
    }
    // Slow pointers carry no `shown` (they are LLM picks, not lexical
    // renders) — they stay out of the denominator on purpose.
    if (roundEntries === 0) continue
    measurableRounds += 1
    measurableEntries += roundEntries
    usedEntries += roundUsed
    if (roundUsed === 0) wastedRounds += 1
    const key = record.sessionId ?? ''
    const sess = perSession.get(key) ?? { rounds: 0, entries: 0, used: 0 }
    sess.rounds += 1
    sess.entries += roundEntries
    sess.used += roundUsed
    perSession.set(key, sess)
  }
  const rate = (num: number, den: number): number => (den === 0 ? 0 : Math.round((num / den) * 1000) / 1000)
  const rows: UptakeSlugRow[] = [...perSlug.entries()]
    .map(([slug, r]) => ({ slug, entries: r.entries, used: r.used, rate: rate(r.used, r.entries) }))
    .sort((a, b) => b.entries - a.entries || a.slug.localeCompare(b.slug))
  const zero = rows.filter((r) => r.entries >= ZERO_UPTAKE_MIN_INJECTIONS && r.used === 0)
  const usedSlugRows = rows.filter((r) => r.used > 0).sort((a, b) => b.used - a.used || a.slug.localeCompare(b.slug))
  return {
    measurableEntries,
    usedEntries,
    rate: rate(usedEntries, measurableEntries),
    measurableSlugs: perSlug.size,
    usedSlugs: usedSlugRows.length,
    slugRate: rate(usedSlugRows.length, perSlug.size),
    measurableRounds,
    wastedRounds,
    sessions: [...perSession.entries()]
      .map(([sessionId, s]) => ({ sessionId, rounds: s.rounds, entries: s.entries, used: s.used, rate: rate(s.used, s.entries) }))
      .sort((a, b) => b.rounds - a.rounds || a.sessionId.localeCompare(b.sessionId)),
    topUsed: usedSlugRows.slice(0, 10),
    zeroUptake: zero.slice(0, 10).map((r) => ({ slug: r.slug, entries: r.entries })),
    zeroUptakeTotal: zero.length,
    hasUptakeData: measurableEntries > 0,
  }
}
