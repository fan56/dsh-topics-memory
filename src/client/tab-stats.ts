/**
 * 统计 (stats) tab of the topics-memory web panel — one module of the five-way
 * tab split (T6b 切片②b), rendered by T8 切片④.
 *
 * Owns everything tab-specific: the nav icon, the registry entry
 * (id / label / title / note / endpoint) and the body T6 wired to the host's
 * real-data Connection RPC wrapper — enter-tab load-once plus a manual refresh
 * button. On top of that shell, this slice renders the real T6 `stats` payload:
 * aggregateStats + aggregateOpenPanel + aggregateUsage / aggregateZeroOpen,
 * with bars and a 0.05-bucket histogram drawn in plain inline-styled divs.
 *
 * Contract (src/client/shared.ts): `createStatsTab` receives the shell's
 * TabContext and returns the TabRegistration the shell's registry lists. No
 * imports beyond types — scripts/build-client.mjs splices this module's
 * compiled body into lib/client.js, so anything beyond `import type` would
 * break the artifact's classic-script contract. For the same reason every
 * declaration in this file is a function or a `const` literal: no module-level
 * statements, no `require`, no chart library.
 */

import type { PanelConnection, TabContext, TabLoadState, TabRegistration } from './shared.ts'

type Row = Record<string, unknown>

/** Prototype palette, expressed with the shell's scoped CSS variables where possible. */
const C = {
  elev: 'var(--tmm-bg-elev)',
  hover: 'var(--tmm-bg-hover)',
  border: 'var(--tmm-border)',
  text: 'var(--tmm-text)',
  dim: 'var(--tmm-text-dim)',
  faint: 'var(--tmm-text-faint)',
  accent: 'var(--tmm-accent)',
  warn: '#d9c23c',
  bad: '#ff6b7a',
  ok: '#54d68a',
  green: '#2ecc8f',
} as const

const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'
const BAND_COLORS = [C.bad, C.warn, '#d9c23c', C.ok, C.green] as const

function rowOf(value: unknown): Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function rowsOf(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(rowOf) : []
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`
}

function countOf(row: Row, key: string): number {
  return Math.max(0, num(row[key]))
}

function hint(ctx: TabContext, text: string): unknown {
  return ctx.h('p', { style: { color: C.faint, fontSize: 11, lineHeight: 1.6 } }, text)
}

function card(ctx: TabContext, paths: readonly [string, Record<string, unknown>][], title: string, code: string, body: unknown): unknown {
  return ctx.h('section', {
    style: { background: C.elev, border: `1px solid ${C.border}`, borderRadius: 10, padding: 16, minWidth: 0 },
  },
    ctx.h('h3', {
      style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: C.text, marginBottom: 12 },
    },
      ctx.strokeIcon(13, paths),
      title,
      ctx.h('code', { style: { fontFamily: MONO, color: C.faint, fontSize: 10 } }, code),
    ),
    body,
  )
}

function statCard(ctx: TabContext, label: string, code: string, value: string, unit?: string): unknown {
  return ctx.h('div', {
    style: { background: C.elev, border: `1px solid ${C.border}`, borderRadius: 8, padding: '12px 14px' },
  },
    ctx.h('div', { style: { fontSize: 11, color: C.dim, display: 'flex', alignItems: 'center', gap: 6 } },
      label,
      ctx.h('code', { style: { fontFamily: MONO, color: C.accent, fontSize: 10 } }, code),
    ),
    ctx.h('div', { style: { fontSize: 26, fontWeight: 700, marginTop: 4, fontFamily: MONO } },
      value,
      unit === undefined ? null : ctx.h('small', { style: { fontSize: 12, color: C.dim, fontWeight: 400 } }, unit),
    ),
  )
}

function barRow(ctx: TabContext, name: string, value: number, max: number, suffix: string, warn = false, key?: string): unknown {
  const width = max > 0 ? `${Math.max(1, Math.round((value / max) * 100))}%` : '0%'
  return ctx.h('div', {
    key,
    style: { display: 'grid', gridTemplateColumns: '190px 1fr 56px', gap: 10, alignItems: 'center', padding: '4px 0', fontSize: 12 },
  },
    ctx.h('span', { title: name, style: { fontFamily: MONO, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, name),
    ctx.h('div', { style: { height: 14, background: C.hover, border: `1px solid ${C.border}`, borderRadius: 4, overflow: 'hidden' } },
      ctx.h('div', { style: { height: '100%', width, background: warn ? C.warn : C.accent, borderRadius: 4 } }),
    ),
    ctx.h('span', { style: { fontFamily: MONO, color: C.dim, textAlign: 'right', fontSize: 11 } }, suffix),
  )
}

function kv(ctx: TabContext, key: string, value: string): unknown {
  return ctx.h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 0', fontSize: 12 } },
    ctx.h('span', { style: { color: C.dim } }, key),
    ctx.h('span', { style: { fontFamily: MONO, color: C.text } }, value),
  )
}

/**
 * Render the real T6 `stats` payload. Every metric below is read from the RPC
 * fields verified against the live bundle (2026-11-28 dump): rounds/hitRate/
 * zeroHitRounds/avgBudgetUtilization/topTopics/nearMissHistogram from
 * aggregateStats, openPanel.* from aggregateOpenPanel.
 */
function renderStats(ctx: TabContext, data: unknown): unknown {
  const s = rowOf(data)
  const op = rowOf(s.openPanel)
  const up = rowOf(s.uptake)
  const rounds = countOf(s, 'rounds')
  const topTopics = rowsOf(s.topTopics)
  const histogram = rowsOf(s.nearMissHistogram)
  const bands = rowsOf(op.bands)
  const zeroOpen = rowsOf(op.zeroOpen)
  const uptakeSessions = rowsOf(up.sessions).slice(0, 5)
  const zeroUptake = rowsOf(up.zeroUptake)
  const measurable = countOf(up, 'measurableEntries')
  const source = rowOf(s.sourceCounts)
  const maxCount = Math.max(0, ...topTopics.map(row => countOf(row, 'count')))
  const maxBucket = Math.max(0, ...histogram.map(row => countOf(row, 'count')))
  const pointerTotal = bands.reduce((sum, row) => sum + countOf(row, 'pointers'), 0)

  return ctx.h('div', { style: { maxWidth: 960, display: 'flex', flexDirection: 'column', gap: 16 } },
    hint(ctx, '指标取自本机注入与打开记录；命中率、预算占用和 near-miss 分布用于调参。'),

    ctx.h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 } },
      statCard(ctx, '检索命中率', 'hitRate', pct(num(s.hitRate))),
      statCard(ctx, '注入后打开率', 'openRate', pct(num(op.openRate))),
      statCard(ctx, '注入有效性', 'uptake.rate', measurable > 0 ? pct(num(up.rate)) : '—'),
      statCard(ctx, '零命中轮', 'zeroHitRounds', String(countOf(s, 'zeroHitRounds')), `/ ${rounds} 轮`),
      statCard(ctx, '预算平均占用', 'avgBudgetUtilization', String(num(s.avgBudgetUtilization)), 'token / 轮'),
    ),

    ctx.h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16 } },
      card(ctx, [['path', { d: 'M12 20V10M18 20V4M6 20v-4' }]], 'Top-10 注入分布', 'topTopics',
        topTopics.length === 0
          ? hint(ctx, '无注入记录。')
          : ctx.h('div', { style: { marginTop: 2 } }, ...topTopics.map((row, index) => {
            const slug = str(row.slug)
            const count = countOf(row, 'count')
            return barRow(ctx, slug, count, maxCount, `${count} 次`, false, `top:${slug}:${index}`)
          })),
      ),
      card(ctx, [['path', { d: 'M3 20h18M6 20v-6M10 20V9M14 20v-9M18 20V4' }]], 'near-miss 分数直方图', 'nearMissHistogram · 0.05 分桶',
        histogram.length === 0
          ? hint(ctx, '无 near-miss 记录。')
          : ctx.h('div', null,
            ctx.h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: 3, height: 120, padding: '0 4px' } },
              ...histogram.map((row, index) => {
                const bucket = str(row.bucket)
                const count = countOf(row, 'count')
                const below = Number(bucket.split('–')[0]) < 0.3
                return ctx.h('div', { key: `bucket:${bucket}:${index}`, style: { flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: 4, height: '100%' } },
                  ctx.h('span', { style: { fontSize: 9, color: C.dim, fontFamily: MONO } }, String(count)),
                  ctx.h('div', {
                    title: `${bucket}：${count}`,
                    style: {
                      width: '100%',
                      height: maxBucket > 0 ? `${Math.max(2, Math.round((count / maxBucket) * 100))}%` : '2px',
                      minHeight: 2,
                      background: below ? C.warn : C.accent,
                      borderRadius: '3px 3px 0 0',
                    },
                  }),
                )
              }),
            ),
            ctx.h('div', { style: { display: 'flex', gap: 3, padding: '4px 4px 0', marginTop: 4, borderTop: `1px solid ${C.border}` } },
              ...histogram.map((row, index) => ctx.h('span', {
                key: `bucket-label:${str(row.bucket)}:${index}`,
                style: { flex: 1, textAlign: 'center', fontSize: 9, color: C.faint, fontFamily: MONO },
              }, str(row.bucket).split('–')[0]?.replace(/^0/, '') ?? '')),
            ),
            hint(ctx, '黄色表示低于匹配阈值的分桶；命中率偏低时可考虑降低阈值。'),
          ),
      ),
    ),

    ctx.h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 16 } },
      card(ctx, [['path', { d: 'M21 12a9 9 0 1 1-9-9M21 3v6h-6' }]], '打开率与分档', 'aggregateOpenPanel · bands',
        ctx.h('div', null,
          ctx.h('div', { style: { display: 'flex', height: 26, borderRadius: 6, overflow: 'hidden', marginTop: 2, border: `1px solid ${C.border}` } },
            ...bands.map((row, i) => ctx.h('div', {
              key: `band:${str(row.label)}:${i}`,
              title: `${str(row.label)} · pointers=${countOf(row, 'pointers')} · slugs=${countOf(row, 'slugs')} · openRate=${pct(num(row.openRate))}`,
              style: {
                width: pointerTotal > 0 ? `${(countOf(row, 'pointers') / pointerTotal) * 100}%` : '0%',
                background: BAND_COLORS[i] ?? C.accent,
                color: '#0f1115',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 10,
                fontFamily: MONO,
                fontWeight: 600,
                whiteSpace: 'nowrap',
              },
            }, str(row.label))),
          ),
          ctx.h('div', { style: { marginTop: 12 } },
            ...bands.map((row, index) => ctx.h('div', {
              key: `band-detail:${str(row.label)}:${index}`,
              style: { display: 'grid', gridTemplateColumns: '88px 1fr 1fr 1fr', gap: 8, padding: '4px 0', fontSize: 11, fontFamily: MONO, color: C.dim },
            },
              ctx.h('span', { style: { color: C.text } }, str(row.label)),
              ctx.h('span', null, `${countOf(row, 'pointers')} ptr / ${countOf(row, 'slugs')} slug`),
              ctx.h('span', null, `${countOf(row, 'openedSlugs')} opened`),
              ctx.h('span', { style: { textAlign: 'right' } }, pct(num(row.openRate))),
            )),
          ),
          ctx.h('div', { style: { marginTop: 12 } },
            kv(ctx, 'pointerEntries', String(countOf(op, 'pointerEntries'))),
            kv(ctx, 'opensInWindow', String(countOf(op, 'opensInWindow'))),
            kv(ctx, 'slugOpenRate', `${pct(num(op.slugOpenRate))}（${countOf(op, 'opensInWindow')} / ${countOf(op, 'distinctSlugs')} slug，另有 ${countOf(op, 'unscoredSlugs')} 个无分数未进档）`),
            kv(ctx, 'pointerOpens / searchOpens', `${countOf(op, 'pointerOpens')} / ${countOf(op, 'searchOpens')}`),
            kv(ctx, 'USAGE_WINDOW_DAYS', `${num(s.usageWindowDays)} 天（滚动窗）`),
          ),
        ),
      ),
      card(ctx, [['path', { d: 'M12 8v.5M12 11.5V16M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z' }]], '零打开列表', 'zeroOpen',
        ctx.h('div', null,
          zeroOpen.length === 0
            ? hint(ctx, '无零打开条目。')
            : ctx.h('div', null, ...zeroOpen.map((row, index) => ctx.h('div', {
              key: `zero-open:${str(row.slug)}:${index}`,
              style: { display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: `1px solid ${C.border}`, fontSize: 12 },
            },
              ctx.h('span', { title: str(row.slug), style: { fontFamily: MONO, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, str(row.slug)),
              ctx.h('span', { style: { marginLeft: 'auto', color: C.faint, fontFamily: MONO, fontSize: 11 } }, `注入 ${countOf(row, 'injections')} 次 / 打开 0`),
            ))),
          hint(ctx, `共 ${countOf(op, 'zeroOpenTotal')} 条零打开（30 天窗内多次注入且从未打开）；关闭零打开降权时不调整，开启后提高打开权重。`),
        ),
      ),
    ),

    card(ctx, [['path', { d: 'M4 19h16M8 19V9M12 19V5M16 19v-7' }]], '注入有效性（uptake）', 'aggregateUptake · 与是否 topic_open 无关',
      measurable === 0
        ? hint(ctx, '暂无可测样本：新版注入记录会给每条渲染指针打 `shown` 标识符，turn 结束后结算写入 meta/uptake.jsonl。')
        : ctx.h('div', null,
          kv(ctx, '有效指针', `${pct(num(up.rate))}（${countOf(up, 'usedEntries')} / ${measurable} 条可测）`),
          kv(ctx, '有效 slug', `${pct(num(up.slugRate))}（${countOf(up, 'usedSlugs')} / ${countOf(up, 'measurableSlugs')} 个可测）`),
          kv(ctx, '零产出轮', `${countOf(up, 'wastedRounds')} / ${countOf(up, 'measurableRounds')} 轮`),
          uptakeSessions.length === 0
            ? null
            : ctx.h('div', { style: { marginTop: 10 } },
              ctx.h('div', { style: { fontSize: 11, color: C.faint, fontFamily: MONO, marginBottom: 4 } }, '按会话'),
              ...uptakeSessions.map((row, index) => ctx.h('div', {
                key: `uptake-session:${str(row.sessionId)}:${index}`,
                style: { display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0', borderBottom: `1px solid ${C.border}`, fontSize: 11, fontFamily: MONO },
              },
                ctx.h('span', { title: str(row.sessionId), style: { color: C.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200 } }, str(row.sessionId) === '' ? '（无 sessionId）' : str(row.sessionId).slice(0, 8)),
                ctx.h('span', { style: { marginLeft: 'auto', color: C.faint } }, `${countOf(row, 'rounds')} 轮`),
                ctx.h('span', { style: { color: C.faint } }, `${countOf(row, 'used')} / ${countOf(row, 'entries')}`),
                ctx.h('span', { style: { color: C.text, width: 52, textAlign: 'right' } }, pct(num(row.rate))),
              )),
            ),
          zeroUptake.length === 0
            ? null
            : ctx.h('div', { style: { marginTop: 10 } },
              ctx.h('div', { style: { fontSize: 11, color: C.faint, fontFamily: MONO, marginBottom: 4 } }, `零使用高频（≥3 条可测、产出 0，共 ${countOf(up, 'zeroUptakeTotal')} 个）`),
              ...zeroUptake.slice(0, 5).map((row, index) => ctx.h('div', {
                key: `zero-uptake:${str(row.slug)}:${index}`,
                style: { display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0', borderBottom: `1px solid ${C.border}`, fontSize: 11 },
              },
                ctx.h('span', { title: str(row.slug), style: { fontFamily: MONO, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, str(row.slug)),
                ctx.h('span', { style: { marginLeft: 'auto', color: C.faint, fontFamily: MONO } }, `${countOf(row, 'entries')} 条可测 / 0 使用`),
              )),
            ),
          hint(ctx, '分母只算「块里带标识符」的渲染指针（纯散文无法判定，既不算用上也不算浪费）；novelty 只按本轮用户输入扣除，所以这是下界。'),
        ),
    ),

    hint(ctx, `数据源：injections.jsonl ${countOf(source, 'injections')} 条 / opens.jsonl ${countOf(source, 'opens')} 条；平均预算使用量按实际注入 token 统计，不是百分比。`),
  )
}

/** Body of the 统计 tab: T6 的进 tab 加载 + 手动刷新接线，原样搬移至本文件。 */
function createStatsTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection }) {
  const h = ctx.h
  const React = ctx.React
  const tab = props.tab
  const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
  const mounted = React.useRef(true)
  const requestSeq = React.useRef(0)

  async function refresh(): Promise<void> {
    const seq = ++requestSeq.current
    setState({ status: 'loading' })
    try {
      const data = await ctx.fetchPanelData(props.connection, tab.endpoint)
      if (mounted.current && seq === requestSeq.current) setState({ status: 'ready', data })
    } catch (error) {
      if (mounted.current && seq === requestSeq.current) {
        setState({ status: 'error', error: error instanceof Error ? error.message : String(error) })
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
  const note = state.status === 'loading'
    ? '加载中…'
    : state.error ?? '未知错误'
  return h('div', null,
    h('div', { className: 'tmm-tab-toolbar' },
      h('span', { className: `tmm-load-state tmm-load-state-${state.status}` }, statusText),
      h('button', {
        type: 'button',
        className: 'tmm-refresh',
        disabled: state.status === 'loading',
        onClick: () => { void refresh() },
      }, '刷新'),
    ),
    state.status === 'ready'
      ? renderStats(ctx, state.data)
      : h('div', { className: 'tmm-placeholder' },
        h('h2', { className: 'tmm-placeholder-title' }, tab.title),
        h('p', { className: 'tmm-placeholder-note' }, note),
      ),
  )
}

/** Registry entry of the 统计 tab (label / icon / endpoint = the approved prototype). */
export function createStatsTab(ctx: TabContext): TabRegistration {
  return {
    id: 'stats',
    label: '统计',
    icon: props => ctx.strokeIcon(ctx.iconSize(props), [['path', { d: 'M4 20V10M10 20V4M16 20v-8M22 20H2' }]]),
    title: '检索与打开统计',
    note: '展示检索命中率、注入分布、near-miss 分桶、预算占用、打开率与零打开条目。',
    endpoint: 'stats',
    render: props => createStatsTabBody(ctx, props),
  }
}
