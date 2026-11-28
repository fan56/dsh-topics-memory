/**
 * Pipeline 健康 tab of the topics-memory web panel — the fifth tab
 * (T10 切片⑥, T3 决议 1). Visual baseline: the approved prototype's
 * Pipeline 健康 tab (assets/topics-memory-面板原型.html #tab-pipeline —
 * dark theme, stroke SVG icons, no emoji).
 *
 * 数据刷新约定（沿用 T6 接线，文件头立此存照）：进 tab 加载一次 + 手动
 * 刷新按钮，不自动轮询 —— 台账无推送通道，面板消费 tail/按需拉取语义（T2）。
 *
 * Data source: the host's `/api/topics-memory/pipeline` route
 * (src/panel-rpc.ts) — one snapshot of BundleStore.status() + lane heartbeat
 * + distill/consolidate state + the whole meta/pipeline-events.jsonl ledger
 * summarized into { total, counts per kind, events tail }.
 *
 * Contract (src/client/shared.ts): `createPipelineTab` receives the shell's
 * TabContext and returns the TabRegistration the shell's registry lists. No
 * imports beyond types — scripts/build-client.mjs splices this module's
 * compiled body into lib/client.js, so anything beyond `import type` would
 * break the artifact's classic-script contract. Tab-scoped CSS rides a
 * React-rendered `<style>` (tsconfig has no DOM lib) scoped under
 * `.tmm-pipeline` so it cannot leak into the shell or the other tabs.
 */

import type { PanelConnection, TabContext, TabLoadState, TabRegistration } from './shared.ts'

/** One pipeline-events ledger row as the endpoint payload carries it. */
interface PipelineEventView {
  at: string
  kind: string
  detail?: Record<string, string | number | boolean>
}

/** The pipeline endpoint payload (src/panel-rpc.ts), narrowed for rendering. */
interface PipelinePayload {
  status?: {
    topicCount?: number
    byStatus?: { draft?: number; stable?: number; deprecated?: number }
    observationsPending?: number
    observationsTotal?: number
    broken?: string[]
    conflicts?: string[]
  }
  heartbeat?: { lastInjectionAt?: string; lastObservationAt?: string }
  distillState?: {
    at?: string
    ok?: boolean
    reason?: string
    created?: string[]
    updated?: string[]
    marked?: number
    detail?: string
  } | null
  consolidateState?: {
    at?: string
    ok?: boolean
    calls?: number
    merged?: string[]
    promoted?: string[]
    deprecated?: string[]
    refreshed?: string[]
    droppedOps?: number
    detail?: string
  } | null
  eventKinds?: readonly string[]
  total?: number
  counts?: Record<string, number>
  events?: readonly PipelineEventView[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function stringArrayOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function scalarDetailOf(value: unknown): Record<string, string | number | boolean> | undefined {
  if (!isRecord(value)) return undefined
  const detail: Record<string, string | number | boolean> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry))) {
      detail[key] = entry
    }
  }
  return detail
}

/** Narrow untrusted ledger JSON before any renderer assumes arrays or strings exist. */
export function normalizePipelineData(value: unknown): PipelinePayload {
  const input = isRecord(value) ? value : {}
  const statusInput = isRecord(input.status) ? input.status : {}
  const byStatusInput = isRecord(statusInput.byStatus) ? statusInput.byStatus : {}
  const heartbeatInput = isRecord(input.heartbeat) ? input.heartbeat : {}
  const countsInput = isRecord(input.counts) ? input.counts : {}
  const counts: Record<string, number> = {}
  for (const [key, count] of Object.entries(countsInput)) {
    if (typeof count === 'number' && Number.isFinite(count)) counts[key] = count
  }
  const events: PipelineEventView[] = Array.isArray(input.events)
    ? input.events.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.at !== 'string' || typeof entry.kind !== 'string') return []
      return [{ at: entry.at, kind: entry.kind, detail: scalarDetailOf(entry.detail) }]
    })
    : []
  const distillInput = isRecord(input.distillState) ? input.distillState : undefined
  const consolidateInput = isRecord(input.consolidateState) ? input.consolidateState : undefined
  return {
    status: {
      topicCount: finiteNumber(statusInput.topicCount),
      byStatus: {
        draft: finiteNumber(byStatusInput.draft),
        stable: finiteNumber(byStatusInput.stable),
        deprecated: finiteNumber(byStatusInput.deprecated),
      },
      observationsPending: finiteNumber(statusInput.observationsPending),
      observationsTotal: finiteNumber(statusInput.observationsTotal),
      broken: stringArrayOf(statusInput.broken),
      conflicts: stringArrayOf(statusInput.conflicts),
    },
    heartbeat: {
      lastInjectionAt: optionalString(heartbeatInput.lastInjectionAt),
      lastObservationAt: optionalString(heartbeatInput.lastObservationAt),
    },
    distillState: input.distillState === null ? null : distillInput === undefined ? undefined : {
      at: optionalString(distillInput.at),
      ok: typeof distillInput.ok === 'boolean' ? distillInput.ok : undefined,
      reason: optionalString(distillInput.reason),
      created: stringArrayOf(distillInput.created),
      updated: stringArrayOf(distillInput.updated),
      marked: finiteNumber(distillInput.marked),
      detail: optionalString(distillInput.detail),
    },
    consolidateState: input.consolidateState === null ? null : consolidateInput === undefined ? undefined : {
      at: optionalString(consolidateInput.at),
      ok: typeof consolidateInput.ok === 'boolean' ? consolidateInput.ok : undefined,
      calls: finiteNumber(consolidateInput.calls),
      merged: stringArrayOf(consolidateInput.merged),
      promoted: stringArrayOf(consolidateInput.promoted),
      deprecated: stringArrayOf(consolidateInput.deprecated),
      refreshed: stringArrayOf(consolidateInput.refreshed),
      droppedOps: finiteNumber(consolidateInput.droppedOps),
      detail: optionalString(consolidateInput.detail),
    },
    eventKinds: stringArrayOf(input.eventKinds),
    total: finiteNumber(input.total),
    counts,
    events,
  }
}

/** The 7 ledger kinds' display text (closed vocabulary, src/pipeline-events.ts). */
const KIND_DESC: Record<string, string> = {
  'slow-lane-outcome': '慢道每轮处置结果',
  'distill-op-invalid': '蒸馏产出无效操作',
  'distill-op-retry-exhausted': '蒸馏重试耗尽',
  'link-ref-rejected': '链接引用被拒（目标不存在）',
  'seam-observations-fed': '接缝①观察喂入审计',
  'seam-lesson-status': '接缝②lesson 状态审计',
  'lesson-conflict-flagged': 'lesson 冲突标记',
}

/** Fast-lane stall threshold: 2× the documented default pushDebounceSeconds=45 (T3 决议 1 判定). */
const HEARTBEAT_STALL_MS = 90_000

const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'

/** Tab-scoped stylesheet — the prototype's pl-* rules renamed, all selectors under .tmm-pipeline. */
const PIPELINE_CSS = `
.tmm-pipeline{--pl-ok:#54d68a;--pl-warn:#f5a623;--pl-bad:#ff6b7a;max-width:720px}
.tmm-pipeline .pl-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;font-size:12px;color:var(--tmm-text-dim)}
.tmm-pipeline .pl-toolbar-left{display:flex;align-items:center;gap:10px}
.tmm-pipeline .pl-nopoll{font-size:11px;color:var(--tmm-text-faint)}
.tmm-pipeline .pl-note{font-size:11px;line-height:1.7;color:var(--tmm-text-faint);background:var(--tmm-accent-soft);border-radius:var(--tmm-radius-sm);padding:8px 12px;margin-bottom:16px}
.tmm-pipeline .pl-row{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:16px}
.tmm-pipeline .pl-stat{flex:1;min-width:200px;background:var(--tmm-bg-elev);border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);padding:12px 16px}
.tmm-pipeline .pl-label{font-size:11px;color:var(--tmm-text-dim);display:flex;align-items:center;gap:6px}
.tmm-pipeline .pl-label code{font-family:${MONO};font-size:10px;color:var(--tmm-accent)}
.tmm-pipeline .pl-num{font-size:22px;font-weight:700;margin-top:4px;font-family:${MONO};word-break:break-all}
.tmm-pipeline .pl-num-md{font-size:16px}
.tmm-pipeline .pl-num small{font-size:11px;color:var(--tmm-text-dim);font-weight:400}
.tmm-pipeline .pl-hint{font-size:11px;color:var(--tmm-text-faint);margin-top:3px;line-height:1.5;word-break:break-all}
.tmm-pipeline .pl-dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:2px;flex:none}
.tmm-pipeline .pl-dot-ok{background:var(--pl-ok)}
.tmm-pipeline .pl-dot-warn{background:var(--pl-warn)}
.tmm-pipeline .pl-dot-bad{background:var(--pl-bad)}
.tmm-pipeline .pl-dot-faint{background:var(--tmm-text-faint)}
.tmm-pipeline .pl-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
@media (max-width:760px){.tmm-pipeline .pl-grid{grid-template-columns:1fr}.tmm-pipeline .pl-grid .pl-card{margin-bottom:0}}
.tmm-pipeline .pl-card{background:var(--tmm-bg-elev);border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);padding:16px;margin-bottom:16px}
.tmm-pipeline .pl-card-title{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--tmm-text);margin-bottom:10px}
.tmm-pipeline .pl-card-title code{font-family:${MONO};font-size:10px;color:var(--tmm-text-faint)}
.tmm-pipeline .pl-kind{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--tmm-border);font-size:12px}
.tmm-pipeline .pl-kind:last-child{border-bottom:none}
.tmm-pipeline .pl-kind code{font-family:${MONO};color:var(--tmm-text);font-size:12px;min-width:185px}
.tmm-pipeline .pl-kind-desc{color:var(--tmm-text-dim);flex:1}
.tmm-pipeline .pl-kind-last{font-family:${MONO};color:var(--tmm-text-faint);font-size:11px;white-space:nowrap}
.tmm-pipeline .pl-kind-n{font-family:${MONO};color:var(--tmm-text-dim);min-width:44px;text-align:right}
.tmm-pipeline .pl-ev{display:flex;gap:10px;padding:6px 0;font-size:12px;border-bottom:1px solid var(--tmm-border);align-items:baseline}
.tmm-pipeline .pl-ev:last-child{border-bottom:none}
.tmm-pipeline .pl-ev-t{color:var(--tmm-text-faint);font-family:${MONO};font-size:11px;min-width:96px;white-space:nowrap}
.tmm-pipeline .pl-ev-k{font-family:${MONO};color:var(--pl-warn);font-size:11px;min-width:160px}
.tmm-pipeline .pl-ev-d{color:var(--tmm-text-dim);flex:1;word-break:break-all}
.tmm-pipeline .pl-card-note{margin-top:12px;font-size:11px;color:var(--tmm-text-faint);line-height:1.6}
.tmm-pipeline .pl-refresh-error{margin-bottom:16px;border:1px solid var(--pl-bad);border-radius:var(--tmm-radius-sm);padding:8px 12px;color:var(--pl-bad);font-size:12px;background:rgba(255,107,122,.08)}
`

/** ISO timestamp → `MM-DD HH:mm` (ledger timestamps are always UTC ISO). */
function plTime(iso: string | undefined | null): string {
  if (typeof iso !== 'string' || iso.length < 16) return '—'
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`
}

/** ISO timestamp → age like `45s` / `12m` / `3h` / `5d`, or null when absent/unparsable. */
function plAge(iso: string | undefined | null, now: number): string | null {
  if (typeof iso !== 'string') return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const hrs = Math.round(m / 60)
  if (hrs < 48) return `${hrs}h`
  return `${Math.round(hrs / 24)}d`
}

/** Scalar detail map → `k=v · k=v`, values capped (session ids etc.). */
function plDetail(detail: Record<string, string | number | boolean> | undefined): string {
  const parts = Object.entries(detail ?? {}).map(([key, value]) => `${key}=${plCap(String(value), 28)}`)
  return parts.length > 0 ? plCap(parts.join(' · '), 120) : '—'
}

function plCap(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** One prototype-style pl-stat card (dot + label + code / num / hint). */
function plStat(
  h: TabContext['h'],
  dot: string,
  label: string,
  code: string,
  num: unknown[],
  hint: string,
): unknown {
  return h('div', { className: 'pl-stat' },
    h('div', { className: 'pl-label' }, h('span', { className: `pl-dot pl-dot-${dot}` }), label, h('code', null, code)),
    h('div', { className: 'pl-num' }, ...num),
    h('div', { className: 'pl-hint' }, hint),
  )
}

/** Body of the Pipeline 健康 tab: T6 的进 tab 加载 + 手动刷新接线，渲染替换为本 tab 的六卡片 + 事件台账摘要。 */
function createPipelineTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection }) {
  const h = ctx.h
  const React = ctx.React
  const tab = props.tab
  const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
  const stateRef = React.useRef(state)
  stateRef.current = state
  const mounted = React.useRef(true)
  const requestSeq = React.useRef(0)

  async function refresh(): Promise<void> {
    const seq = ++requestSeq.current
    const loading: TabLoadState = stateRef.current.data === undefined
      ? { status: 'loading' }
      : { ...stateRef.current, status: 'loading' }
    stateRef.current = loading
    setState(loading)
    try {
      const data = normalizePipelineData(await ctx.fetchPanelData(props.connection, tab.endpoint))
      if (mounted.current && seq === requestSeq.current) {
        const ready: TabLoadState = { status: 'ready', data }
        stateRef.current = ready
        setState(ready)
      }
    } catch (error) {
      if (mounted.current && seq === requestSeq.current) {
        const failed: TabLoadState = {
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
          data: stateRef.current.data,
        }
        stateRef.current = failed
        setState(failed)
      }
    }
  }

  React.useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
      requestSeq.current += 1
    }
  }, [])

  const statusText = state.status === 'loading'
    ? '加载中…'
    : state.status === 'ready' ? '数据已加载' : '刷新失败'
  const toolbar = h('div', { className: 'pl-toolbar' },
    h('div', { className: 'pl-toolbar-left' },
      h('span', { className: `tmm-load-state tmm-load-state-${state.status}` }, statusText),
      h('span', { className: 'pl-nopoll' }, '不自动轮询 · 进 tab / 手动刷新'),
    ),
    h('button', {
      type: 'button',
      className: 'tmm-refresh',
      disabled: state.status === 'loading',
      onClick: () => { void refresh() },
    }, '刷新'),
  )

  // Keep showing the last-good content across a manual refresh; the
  // placeholder only appears before the first load or on a failed load.
  const data = (state.status === 'error' && state.data === undefined
    ? undefined
    : state.data) as PipelinePayload | undefined

  const body: unknown[] = [h('style', null, PIPELINE_CSS), toolbar]
  if (data === undefined) {
    body.push(
      h('div', { className: 'tmm-placeholder' },
        h('h2', { className: 'tmm-placeholder-title' }, tab.title),
        h('p', { className: 'tmm-placeholder-note' }, state.status === 'error' ? (state.error ?? '加载失败') : '加载中…'),
        h('p', { className: 'tmm-placeholder-note' }, tab.note),
      ),
    )
    return h('div', { className: 'tmm-pipeline' }, ...body)
  }

  // A failed manual refresh must not swallow the reason: keep the last-good
  // snapshot and surface the error inline below the toolbar.
  if (state.status === 'error') {
    body.push(h('div', { className: 'pl-refresh-error', role: 'alert' }, state.error || '刷新失败'))
  }

  const now = Date.now()
  const status = data.status ?? {}
  const byStatus = status.byStatus ?? {}
  const counts = data.counts ?? {}
  const events = data.events ?? []
  // normalizePipelineData folds a missing list into [] — fall back to the
  // closed 7-kind vocabulary on absent OR empty so the ledger table never
  // degenerates to "0 种事件" on a malformed payload.
  const kinds = data.eventKinds !== undefined && data.eventKinds.length > 0
    ? data.eventKinds
    : Object.keys(KIND_DESC)

  // Latest timestamp per kind, computed from the events tail the payload carries.
  const lastByKind = new Map<string, string>()
  for (const ev of events) lastByKind.set(ev.kind, ev.at)

  // Latest slow-lane disposition row (the 慢道处置 card).
  let latestSlow: PipelineEventView | undefined
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i]?.kind === 'slow-lane-outcome') {
      latestSlow = events[i]
      break
    }
  }

  // Cards 2+3 — 上次蒸馏 / 上次合并 (distill-state.json / consolidate-state.json stamps).
  const distill = data.distillState
  const distillDot = distill === undefined || distill === null
    ? 'faint'
    : distill.ok === true ? 'ok' : 'warn'
  const distillHint = distill === undefined || distill === null
    ? '尚无 distill-state.json（蒸馏从未运行）'
    : distill.ok === true
      ? `created ${(distill.created ?? []).length} · updated ${(distill.updated ?? []).length} · marked ${distill.marked ?? 0}`
      : `reason=${distill.reason ?? '—'} · ${plCap(distill.detail ?? '', 64) || '—'}`
  const consolidate = data.consolidateState
  const consolidateDot = consolidate === undefined || consolidate === null
    ? 'faint'
    : consolidate.ok === true ? 'ok' : 'warn'
  const consolidateHint = consolidate === undefined || consolidate === null
    ? '尚无 consolidate-state.json（合并从未运行）'
    : `calls ${consolidate.calls ?? 0} · merged ${(consolidate.merged ?? []).length} · promoted ${(consolidate.promoted ?? []).length} · deprecated ${(consolidate.deprecated ?? []).length} · droppedOps ${consolidate.droppedOps ?? 0}`

  // Card 4 — 快道心跳: stalled when the newest lane beat is older than 2×pushDebounceSeconds.
  const heartbeat = data.heartbeat ?? {}
  const ageInj = plAge(heartbeat.lastInjectionAt, now)
  const ageObs = plAge(heartbeat.lastObservationAt, now)
  const beats = [heartbeat.lastInjectionAt, heartbeat.lastObservationAt]
    .map((iso) => (typeof iso === 'string' ? Date.parse(iso) : Number.NaN))
    .filter((t) => !Number.isNaN(t))
  const newest = beats.length > 0 ? Math.max(...beats) : Number.NaN
  const heartDot = Number.isNaN(newest)
    ? 'faint'
    : now - newest > HEARTBEAT_STALL_MS ? 'warn' : 'ok'
  const ageNewest = Number.isNaN(newest) ? null : plAge(new Date(newest).toISOString(), now)
  const heartNum = ageNewest === null ? '—' : `${ageNewest} 前`

  // Row 1 — prototype layout: backlog / distill / consolidate / heartbeat.
  body.push(h('div', { className: 'pl-row' },
    plStat(h, (status.observationsPending ?? 0) > 0 ? 'warn' : 'ok', '观察积压', 'observations backlog',
      [status.observationsPending ?? 0, h('small', null, ' 条未蒸馏')],
      `共 ${status.observationsTotal ?? 0} 条观察 · topics ${status.topicCount ?? 0}（draft ${byStatus.draft ?? 0} / stable ${byStatus.stable ?? 0} / deprecated ${byStatus.deprecated ?? 0}）`,
    ),
    plStat(h, distillDot, '上次蒸馏', 'distill-state.json',
      [h('span', { className: 'pl-num-md' }, plTime(distill?.at))], distillHint,
    ),
    plStat(h, consolidateDot, '上次合并', 'consolidate-state.json',
      [h('span', { className: 'pl-num-md' }, plTime(consolidate?.at))], consolidateHint,
    ),
    plStat(h, heartDot, '快道心跳', 'lane heartbeat',
      [h('span', { className: 'pl-num-md' }, heartNum)],
      `注入 ${ageInj === null ? '—' : `${ageInj} 前`}（${plTime(heartbeat.lastInjectionAt)}）· 观察 ${ageObs === null ? '—' : `${ageObs} 前`}（${plTime(heartbeat.lastObservationAt)}）· 停滞阈值 90s = 2×默认 pushDebounceSeconds`,
    ),
  ))

  const broken = status.broken ?? []
  const conflicts = status.conflicts ?? []
  body.push(h('div', { className: 'pl-card' },
    h('h3', { className: 'pl-card-title' },
      ctx.strokeIcon(13, [['path', { d: 'M12 9v4M12 17h.01M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z' }]]),
      '主题数据异常',
    ),
    h('div', { className: 'pl-card-note' },
      `无法解析 ${broken.length} 个 · 冲突 ${conflicts.length} 个`,
      broken.length === 0 ? null : h('div', null, `无法解析：${broken.join('、')}`),
      conflicts.length === 0 ? null : h('div', null, `冲突：${conflicts.join('、')}`),
      broken.length === 0 && conflicts.length === 0 ? h('div', null, '未发现异常主题。') : null,
    ),
  ))

  // Cards 5+6 — 失败/重试 / 慢道处置 (whole-ledger counts; no windowing in the payload).
  const retryCount = counts['distill-op-retry-exhausted'] ?? 0
  const invalidCount = counts['distill-op-invalid'] ?? 0
  const slowOutcome = latestSlow?.detail?.outcome
  const slowDot = slowOutcome === undefined ? 'faint' : slowOutcome === 'delivered' ? 'ok' : 'warn'
  body.push(h('div', { className: 'pl-row' },
    plStat(h, slowDot, '慢道处置', 'slow-lane-outcome',
      [h('span', { className: 'pl-num-md' }, slowOutcome === undefined ? '—' : String(slowOutcome))],
      `${plDetail(latestSlow?.detail)} · 台账 ${counts['slow-lane-outcome'] ?? 0} 条`,
    ),
    plStat(h, retryCount === 0 && invalidCount === 0 ? 'ok' : 'warn', '失败/重试', 'retry-exhausted',
      [retryCount, h('small', null, ' 全台账')],
      `distill-op-retry-exhausted ${retryCount} · distill-op-invalid ${invalidCount} · link-ref-rejected ${counts['link-ref-rejected'] ?? 0}`,
    ),
  ))

  // Bottom grid — the 7-kind ledger table + the recent-events digest.
  body.push(h('div', { className: 'pl-grid' },
    h('div', { className: 'pl-card' },
      h('h3', { className: 'pl-card-title' },
        ctx.strokeIcon(13, [['path', { d: 'M4 4h16v16H4zM4 9h16M9 9v11' }]]),
        '事件台账 ', h('span', null, `${kinds.length} 种事件`),
      ),
      ...kinds.map((kind) => h('div', { className: 'pl-kind', key: kind },
        h('code', null, kind),
        // Prototype-named kinds (toString etc.) must not read inherited props.
        h('span', { className: 'pl-kind-desc' }, Object.hasOwn(KIND_DESC, kind) ? KIND_DESC[kind]! : ''),
        h('span', { className: 'pl-kind-last' }, lastByKind.has(kind) ? plTime(lastByKind.get(kind)) : '—'),
        h('span', { className: 'pl-kind-n' }, Object.hasOwn(counts, kind) ? counts[kind]! : 0),
      )),
      h('div', { className: 'pl-card-note' },
        `台账共 ${data.total ?? 0} 条 · 最近展示 ${events.length} 条，「—」表示近期未出现该事件`,
      ),
    ),
    h('div', { className: 'pl-card' },
      h('h3', { className: 'pl-card-title' },
        ctx.strokeIcon(13, [['path', { d: 'M12 8v5M12 16.5v.5M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z' }]]),
        '最近事件（台账尾部）',
      ),
      ...(events.length === 0
        ? [h('div', { className: 'pl-card-note' }, '台账暂无事件。')]
        : events.slice(-8).reverse().map((ev, i) => h('div', { className: 'pl-ev', key: `${ev.at}-${ev.kind}-${i}` },
          h('span', { className: 'pl-ev-t' }, plTime(ev.at)),
          h('span', { className: 'pl-ev-k' }, ev.kind),
          h('span', { className: 'pl-ev-d' }, plDetail(ev.detail)),
        ))),
      h('div', { className: 'pl-card-note' },
        '手动刷新可获取最新台账；本页不自动轮询。',
      ),
    ),
  ))

  return h('div', { className: 'tmm-pipeline' }, ...body)
}

/** Registry entry of the Pipeline 健康 tab (label / icon / endpoint = the approved prototype). */
export function createPipelineTab(ctx: TabContext): TabRegistration {
  return {
    id: 'pipeline',
    label: 'Pipeline 健康',
    icon: props => ctx.strokeIcon(ctx.iconSize(props), [['path', { d: 'M22 12h-4l-3 8-6-16-3 8H2' }]]),
    title: 'Pipeline 健康',
    note: '展示主题、观察、蒸馏、合并、心跳与事件台账；进入页签或手动刷新，不自动轮询。',
    endpoint: 'pipeline',
    render: props => createPipelineTabBody(ctx, props),
  }
}
