/**
 * Topics tab of the topics-memory web panel — one module of the five-way tab
 * split (T6b 切片②b), real rendering by T7 切片③.
 *
 * Owns everything tab-specific: the nav icon, the registry entry
 * (id / label / title / note / endpoint), the enter-tab load-once plus manual
 * refresh wiring (moved here verbatim from the former shared TabBody in T6b)
 * and — since T7 — the prototype-aligned list/detail rendering on top of it:
 *
 * - workspace-grouped list (T6's `topics` list route carries no per-topic
 *   workspace field — the local bundle is one shared store, ADR 0008 — so the
 *   real table renders as a single honest bundle group; the group head keeps
 *   the prototype's ws-head shape and defaults expanded);
 * - rows = title + three-color status tag (draft=warn / stable=ok /
 *   deprecated=bad) + dependency count + backlink count + updated date;
 * - click a row to expand its detail: 结论 / 影响 / 依赖 / 被引用（backlinks）
 *   / git-style change history — lazily fetched through the same route with a
 *   `{ slug }` payload (panel-rpc.ts topics handler) and cached per slug;
 * - tab-scoped stylesheet injected from this module, mirroring the approved
 *   prototype's per-tab `<style>` pattern; all colors come from the shell
 *   palette plus the prototype's ok/warn/bad trio, no emoji, SVG icons only.
 *
 * Contract (src/client/shared.ts): `createTopicsTab` receives the shell's
 * TabContext and returns the TabRegistration the shell's registry lists. No
 * runtime imports — scripts/build-client.mjs splices this module's compiled
 * body into lib/client.js, so anything beyond `import type` would break the
 * artifact's classic-script contract.
 */

import type { PanelConnection, TabActivateParams, TabContext, TabLoadState, TabRegistration } from './shared.ts'

/* ------------------------------------------------------------------ *
 * Client-side structural mirrors of the T6 `topics` route payloads
 * (src/panel-rpc.ts topics handler: list = { topics, backlinks };
 * detail = { topic, backlinks, history }). Typed locally — a classic
 * script imports nothing at runtime.
 * ------------------------------------------------------------------ */

interface TopicMetaLike {
  slug: string
  title: string
  status: string
  depends: string[]
  generatedAt: string
}

interface BacklinkLike {
  slug: string
  via?: string
}

interface TopicsListLike {
  topics: TopicMetaLike[]
  backlinks: Map<string, BacklinkLike[]>
}

interface TopicDetailLike {
  fm: {
    status?: string
    depends?: string[]
    impact?: string[]
  }
  body: string
}

interface HistoryEntryLike {
  hash: string
  date: string
  message: string
  conclusion?: string
}

interface TopicDetailPayloadLike {
  topic: TopicDetailLike
  backlinks: BacklinkLike[]
  history: { entries: HistoryEntryLike[] }
}

/** Per-slug detail fetch state backing the expand interaction. */
interface TopicDetailState {
  status: 'loading' | 'ready' | 'error'
  value?: TopicDetailPayloadLike
  error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stringArrayOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** List payload guard: T6 guarantees the shape; unknowns degrade to empties. */
function topicsListOf(payload: unknown): TopicsListLike {
  const rec = isRecord(payload) ? payload : {}
  const rawTopics = Array.isArray(rec.topics) ? rec.topics : []
  const topics: TopicMetaLike[] = []
  for (const item of rawTopics) {
    if (!isRecord(item)) continue
    const slug = typeof item.slug === 'string' ? item.slug : ''
    if (slug === '') continue
    topics.push({
      slug,
      title: typeof item.title === 'string' && item.title !== '' ? item.title : slug,
      status: typeof item.status === 'string' ? item.status : 'draft',
      depends: stringArrayOf(item.depends),
      generatedAt: typeof item.generatedAt === 'string' ? item.generatedAt : '',
    })
  }
  const backlinks = new Map<string, BacklinkLike[]>()
  const rawBacklinks = isRecord(rec.backlinks) ? rec.backlinks : {}
  for (const [key, list] of Object.entries(rawBacklinks)) {
    if (!Array.isArray(list)) continue
    const entries: BacklinkLike[] = []
    for (const item of list) {
      if (!isRecord(item)) continue
      if (typeof item.slug !== 'string' || item.slug === '') continue
      entries.push({ slug: item.slug, ...(typeof item.via === 'string' ? { via: item.via } : {}) })
    }
    backlinks.set(key, entries)
  }
  return { topics, backlinks }
}

/** Detail payload guard for the `{ slug }` call of the same route. */
function topicDetailOf(payload: unknown): TopicDetailPayloadLike {
  const rec = isRecord(payload) ? payload : {}
  const rawTopic = isRecord(rec.topic) ? rec.topic : {}
  const rawFm = isRecord(rawTopic.fm) ? rawTopic.fm : {}
  const rawHistory = isRecord(rec.history) ? rec.history : {}
  const rawEntries = Array.isArray(rawHistory.entries) ? rawHistory.entries : []
  const entries: HistoryEntryLike[] = []
  for (const item of rawEntries) {
    if (!isRecord(item)) continue
    entries.push({
      hash: typeof item.hash === 'string' ? item.hash : '',
      date: typeof item.date === 'string' ? item.date : '',
      message: typeof item.message === 'string' ? item.message : '',
      ...(typeof item.conclusion === 'string' ? { conclusion: item.conclusion } : {}),
    })
  }
  const rawBacklinks = Array.isArray(rec.backlinks) ? rec.backlinks : []
  const backlinks: BacklinkLike[] = []
  for (const item of rawBacklinks) {
    if (!isRecord(item)) continue
    if (typeof item.slug !== 'string' || item.slug === '') continue
    backlinks.push({ slug: item.slug, ...(typeof item.via === 'string' ? { via: item.via } : {}) })
  }
  return {
    topic: {
      fm: {
        status: typeof rawFm.status === 'string' ? rawFm.status : undefined,
        depends: stringArrayOf(rawFm.depends),
        impact: stringArrayOf(rawFm.impact),
      },
      body: typeof rawTopic.body === 'string' ? rawTopic.body : '',
    },
    backlinks,
    history: { entries },
  }
}

/* ------------------------------------------------------------------ *
 * Formatting / parsing helpers (prototype-aligned, no deps).
 * ------------------------------------------------------------------ */

/** `2026-10-11T06:35:56.634Z` → `2026-10-11`; unexpected shapes pass through. */
function fmtDay(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : iso
}

/** `2026-10-11T14:37:50+08:00` → `10-11 14:37` (prototype gitlog stamp). */
function fmtStamp(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : iso
}

/** Real `depends` entries are bundle-relative paths (`topics/<slug>.md`) or free text; paths render as bare slugs. */
function dependsLabel(entry: string): string {
  return entry.replace(/^topics\//, '').replace(/\.md$/, '')
}

/** First paragraph after the `# Conclusion` heading of a topic body (case-insensitive). */
function conclusionOf(body: string): string {
  const lines = body.split('\n')
  let collecting = false
  const paragraph: string[] = []
  for (const line of lines) {
    if (!collecting) {
      if (/^#{1,6}\s+conclusion\s*$/i.test(line.trim())) collecting = true
      continue
    }
    if (/^#{1,6}\s/.test(line.trim())) break
    if (line.trim() === '') {
      if (paragraph.length > 0) break
      continue
    }
    paragraph.push(line.trim())
  }
  return paragraph.join(' ')
}

/** Status tag face: the T3 trio maps to the prototype's ok/warn/bad trio; unknowns stay neutral. */
function statusClass(status: string): string {
  return status === 'stable' || status === 'deprecated' ? `tmm-tag-${status}` : status === 'draft' ? 'tmm-tag-draft' : 'tmm-tag-unknown'
}

/* ------------------------------------------------------------------ *
 * Tab-scoped stylesheet — the prototype's topics-tab block renamed with
 * tmm-topic- prefixes and scoped under .tmm-panel; colors reuse the shell
 * palette plus the prototype's ok/warn/bad trio (原型 :root :7-25).
 * ------------------------------------------------------------------ */

const TOPICS_CSS = `
.tmm-panel .tmm-topics-wrap{max-width:720px}
.tmm-panel .tmm-ws-group{margin-bottom:24px}
.tmm-panel .tmm-ws-head{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--tmm-text-dim);margin-bottom:8px;cursor:pointer;border:none;background:transparent;font-family:inherit;padding:0;width:100%;text-align:left}
.tmm-panel .tmm-ws-head:hover{color:var(--tmm-text)}
.tmm-panel .tmm-ws-head code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--tmm-text);font-size:12px;background:var(--tmm-bg-elev);padding:1px 8px;border-radius:4px}
.tmm-panel .tmm-ws-count{margin-left:auto;color:var(--tmm-text-faint);font-size:12px}
.tmm-panel .tmm-topic-row{background:var(--tmm-bg-elev);border:1px solid var(--tmm-border);border-radius:6px;margin-bottom:6px;overflow:hidden}
.tmm-panel .tmm-topic-grid{display:grid;grid-template-columns:minmax(0,1fr) auto auto auto auto 26px;gap:12px;align-items:center;padding:10px 16px;cursor:pointer}
.tmm-panel .tmm-topic-grid:hover{background:var(--tmm-bg-hover)}
.tmm-panel .tmm-topic-title{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tmm-panel .tmm-topic-m{font-size:11px;color:var(--tmm-text-dim);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:nowrap}
.tmm-panel .tmm-tag{display:inline-flex;align-items:center;font-size:11px;font-weight:600;letter-spacing:.5px;border-radius:999px;padding:2px 10px;white-space:nowrap}
.tmm-panel .tmm-tag-stable{background:rgba(63,191,127,.14);color:#3fbf7f}
.tmm-panel .tmm-tag-draft{background:rgba(217,161,60,.15);color:#d9a13c}
.tmm-panel .tmm-tag-deprecated{background:rgba(224,92,92,.15);color:#e05c5c}
.tmm-panel .tmm-tag-unknown{background:var(--tmm-bg-hover);color:var(--tmm-text-dim)}
.tmm-panel .tmm-topic-chev{display:inline-flex;color:var(--tmm-text-faint);transition:transform .15s}
.tmm-panel .tmm-topic-row.tmm-open .tmm-topic-chev{transform:rotate(90deg)}
.tmm-panel .tmm-topic-detail{border-top:1px solid var(--tmm-border);padding:16px;background:var(--tmm-bg-elev)}
.tmm-panel .tmm-detail-grid{display:grid;grid-template-columns:1.4fr 1fr;gap:16px}
.tmm-panel .tmm-sec-title{font-size:11px;color:var(--tmm-text-faint);letter-spacing:1px;margin:8px 0 4px;text-transform:uppercase}
.tmm-panel .tmm-reflist{display:flex;flex-wrap:wrap;gap:6px}
.tmm-panel .tmm-reflist span{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--tmm-accent);background:var(--tmm-accent-soft);border-radius:4px;padding:2px 8px;word-break:break-all}
.tmm-panel .tmm-reflist .tmm-none{color:var(--tmm-text-faint);background:var(--tmm-bg-hover)}
.tmm-panel .tmm-concl{font-size:13px;color:var(--tmm-text);background:var(--tmm-bg-elev);border-radius:6px;padding:10px 12px}
.tmm-panel .tmm-gitlog{list-style:none;font-size:12px}
.tmm-panel .tmm-gitlog li{display:flex;gap:10px;padding:4px 0;color:var(--tmm-text-dim)}
.tmm-panel .tmm-gitlog .tmm-hash{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#d9a13c;font-size:11px}
.tmm-panel .tmm-gitlog .tmm-msg{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tmm-panel .tmm-gitlog .tmm-when{margin-left:auto;color:var(--tmm-text-faint);font-size:11px;white-space:nowrap}
.tmm-panel .tmm-detail-note{color:var(--tmm-text-dim);font-size:12px;padding:8px 0}
`

/* ------------------------------------------------------------------ *
 * Render helpers (pure element builders — node-assertable without a DOM).
 * ------------------------------------------------------------------ */

/** A reflist of chips; an empty list renders the prototype's dim 无 chip. */
function reflist(ctx: TabContext, entries: string[], emptyLabel: string): unknown {
  const h = ctx.h
  if (entries.length === 0) {
    return h('div', { className: 'tmm-reflist' }, h('span', { className: 'tmm-none' }, emptyLabel))
  }
  return h('div', { className: 'tmm-reflist' }, ...entries.map((entry, index) => h('span', { key: `${entry}-${index}` }, entry)))
}

/** One detail section: uppercase small title + content. */
function secTitle(ctx: TabContext, text: string): unknown {
  return ctx.h('div', { className: 'tmm-sec-title' }, text)
}

/**
 * The expanded detail of one topic: 结论 / 影响 / 依赖 / 被引用 / 变更历史.
 * `detail` is the per-slug fetch state — loading and error render inline notes.
 */
function renderTopicDetail(ctx: TabContext, detail: TopicDetailState, key?: string): unknown {
  const h = ctx.h
  if (detail.status === 'loading') {
    return h('div', { className: 'tmm-topic-detail', key }, h('div', { className: 'tmm-detail-note' }, '详情加载中…'))
  }
  if (detail.status === 'error' || detail.value === undefined) {
    return h('div', { className: 'tmm-topic-detail', key },
      h('div', { className: 'tmm-detail-note' }, `详情读取失败：${detail.error ?? '未知错误'}（收起再展开可重试）`))
  }
  const topic = detail.value.topic
  const conclusion = conclusionOf(topic.body)
  return h('div', { className: 'tmm-topic-detail', key },
    h('div', { className: 'tmm-detail-grid' },
      h('div', null,
        secTitle(ctx, '结论'),
        h('div', { className: 'tmm-concl' }, conclusion === '' ? '（无结论记录）' : conclusion),
        secTitle(ctx, '影响'),
        reflist(ctx, topic.fm.impact ?? [], '无'),
      ),
      h('div', null,
        secTitle(ctx, '依赖（depends）'),
        reflist(ctx, (topic.fm.depends ?? []).map(dependsLabel), '无'),
        secTitle(ctx, '被引用（backlinks）'),
        reflist(ctx, detail.value.backlinks.map(link => link.slug), '无'),
      ),
    ),
    secTitle(ctx, '变更历史'),
    detail.value.history.entries.length === 0
      ? h('div', { className: 'tmm-detail-note' }, '（无 git 变更历史）')
      : h('ul', { className: 'tmm-gitlog' },
          ...detail.value.history.entries.map((entry, index) => h('li', { key: `${entry.hash}-${index}` },
            h('span', { className: 'tmm-hash' }, entry.hash),
            h('span', { className: 'tmm-msg' }, entry.message === '' ? entry.conclusion ?? '（无提交信息）' : entry.message),
            h('span', { className: 'tmm-when' }, fmtStamp(entry.date)),
          ))),
  )
}

/** One topic row: title + status tag + 依赖数 + 被引数 + 更新日期 + chevron. */
function renderTopicRow(
  ctx: TabContext,
  meta: TopicMetaLike,
  backlinkCount: number,
  open: boolean,
  onToggle: (slug: string) => void,
): unknown {
  const h = ctx.h
  return h('div', {
    className: open ? 'tmm-topic-row tmm-open' : 'tmm-topic-row',
    key: meta.slug,
    'data-topic-slug': meta.slug,
  },
    h('div', {
      className: 'tmm-topic-grid',
      role: 'button',
      onClick: () => { onToggle(meta.slug) },
    },
      h('span', { className: 'tmm-topic-title' }, meta.title),
      h('span', { className: `tmm-tag ${statusClass(meta.status)}` }, meta.status),
      h('span', { className: 'tmm-topic-m' }, `依赖 ${meta.depends.length}`),
      h('span', { className: 'tmm-topic-m' }, `被引 ${backlinkCount}`),
      h('span', { className: 'tmm-topic-m' }, fmtDay(meta.generatedAt)),
      h('span', { className: 'tmm-topic-chev' },
        ctx.strokeIcon(14, [['path', { d: 'M9 6l6 6-6 6' }]])),
    ),
  )
}

/** The DOM slice the T13 deep-locate scroll uses, read off `globalThis` (tsconfig has no DOM lib). */
interface LocateElement {
  getAttribute(name: string): string | null
  scrollIntoView(options?: { block?: string }): void
}

interface LocateDocument {
  querySelectorAll(selectors: string): { length: number; [index: number]: LocateElement }
}

/**
 * Body of the Topics tab: T6 的进 tab 加载 + 手动刷新接线原样保留，T7 在其上
 * 接入原型对齐的分组列表 + 展开详情渲染；T13 再接受 activateTab 转发的
 * `{ topicId }` 深定位参数（列表就绪后展开对应行并滚动到它）。
 */
function createTopicsTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection; params?: TabActivateParams }) {
  const h = ctx.h
  const React = ctx.React
  const tab = props.tab
  const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
  const mounted = React.useRef(true)
  const requestSeq = React.useRef(0)
  /** Expanded rows and their per-slug detail cache. */
  const [openSlugs, setOpenSlugs] = React.useState<ReadonlySet<string>>(new Set())
  const [details, setDetails] = React.useState<ReadonlyMap<string, TopicDetailState>>(new Map())
  /** Value-setter contract (shared.ts): the ref mirrors the latest detail state so concurrent per-slug fetches never write from a stale closure. */
  const detailsRef = React.useRef<ReadonlyMap<string, TopicDetailState>>(new Map())
  /** Collapsed groups — groups default expanded (默认展开). */
  const [closedGroups, setClosedGroups] = React.useState<ReadonlySet<string>>(new Set())
  const [locateError, setLocateError] = React.useState<string | null>(null)

  async function refresh(): Promise<void> {
    const seq = ++requestSeq.current
    setState({ status: 'loading' })
    detailsRef.current = new Map()
    setDetails(new Map())
    setOpenSlugs(new Set())
    setLocateError(null)
    try {
      const data = await ctx.fetchPanelData(props.connection, tab.endpoint)
      if (mounted.current && seq === requestSeq.current) setState({ status: 'ready', data })
    } catch (error) {
      if (mounted.current && seq === requestSeq.current) {
        setState({ status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  /** Lazy per-slug detail fetch; cached, retried after an error. */
  async function ensureDetail(slug: string): Promise<void> {
    const seq = requestSeq.current
    const cached = detailsRef.current.get(slug)
    if (cached !== undefined && cached.status !== 'error') return
    const loading = new Map(detailsRef.current).set(slug, { status: 'loading' as const })
    detailsRef.current = loading
    setDetails(loading)
    try {
      const data = await ctx.fetchPanelData(props.connection, tab.endpoint, { slug })
      if (mounted.current && seq === requestSeq.current) {
        const next = new Map(detailsRef.current).set(slug, { status: 'ready' as const, value: topicDetailOf(data) })
        detailsRef.current = next
        setDetails(next)
      }
    } catch (error) {
      if (mounted.current && seq === requestSeq.current) {
        const next = new Map(detailsRef.current).set(slug, {
          status: 'error' as const,
          error: error instanceof Error ? error.message : String(error),
        })
        detailsRef.current = next
        setDetails(next)
      }
    }
  }

  function toggleRow(slug: string): void {
    const next = new Set(openSlugs)
    if (next.has(slug)) {
      next.delete(slug)
    } else {
      next.add(slug)
      void ensureDetail(slug)
    }
    setOpenSlugs(next)
  }

  function toggleGroup(key: string): void {
    const next = new Set(closedGroups)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setClosedGroups(next)
  }

  React.useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
      requestSeq.current += 1
    }
  }, [])

  /**
   * T13 deep locate: activateTab hands `{ topicId }`; expand + scroll once per
   * target slug. Keyed by slug (not a plain boolean): a plain manual refresh
   * must NOT re-jump to a target the user already collapsed (L1), while a new
   * activateTab param (or the 刷新并重试 button) still re-locates.
   */
  const rawTopicId = props.params === undefined ? undefined : props.params.topicId
  const locateSlug = typeof rawTopicId === 'string' && rawTopicId !== '' ? rawTopicId : undefined
  const locatedRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (state.status !== 'ready' || locateSlug === undefined || locatedRef.current === locateSlug) return
    const list = topicsListOf(state.data)
    if (!list.topics.some(topic => topic.slug === locateSlug)) {
      setLocateError(`未找到主题：${locateSlug}`)
      return
    }
    locatedRef.current = locateSlug
    setLocateError(null)
    const nextOpen = new Set(openSlugs)
    nextOpen.add(locateSlug)
    setOpenSlugs(nextOpen)
    void ensureDetail(locateSlug)
    const doc = (globalThis as { document?: LocateDocument }).document
    if (doc === undefined) return
    const rows = doc.querySelectorAll('.tmm-topic-row[data-topic-slug]')
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]
      if (row !== undefined && row !== null && row.getAttribute('data-topic-slug') === locateSlug) {
        row.scrollIntoView({ block: 'center' })
        break
      }
    }
  }, [state.status, locateSlug])

  const statusText = state.status === 'loading'
    ? '加载中…'
    : state.status === 'ready' ? '数据已加载' : '刷新失败'
  const note = state.status === 'loading'
    ? '加载中…'
    : state.status === 'ready'
      ? null
      : state.error ?? '未知错误'

  // Ready-state tree: the grouped list (group head keeps the prototype's
  // ws-head shape; T6 list data has no workspace field so the bundle renders
  // as one group, expanded by default — see the module doc comment).
  const list = state.status === 'ready' ? topicsListOf(state.data) : undefined
  const groupOpen = !closedGroups.has('')
  const rows: unknown[] = []
  if (list !== undefined && groupOpen) {
    for (const meta of list.topics) {
      rows.push(renderTopicRow(ctx, meta, list.backlinks.get(meta.slug)?.length ?? 0, openSlugs.has(meta.slug), toggleRow))
      if (openSlugs.has(meta.slug)) {
        const detail = details.get(meta.slug) ?? { status: 'loading' as const }
        rows.push(renderTopicDetail(ctx, detail, `detail:${meta.slug}`))
      }
    }
  }

  const topicCount = list?.topics.length ?? 0
  const backlinkCount = list === undefined ? 0 : list.backlinks.size

  return h('div', null,
    h('style', null, TOPICS_CSS),
    h('div', { className: 'tmm-tab-toolbar' },
      h('span', { className: `tmm-load-state tmm-load-state-${state.status}` }, statusText),
      h('button', {
        type: 'button',
        className: 'tmm-refresh',
        disabled: state.status === 'loading',
        onClick: () => { void refresh() },
      }, '刷新'),
    ),
    state.status !== 'ready' || list === undefined
      ? h('div', { className: 'tmm-placeholder' },
          h('h2', { className: 'tmm-placeholder-title' }, tab.title),
          h('p', { className: 'tmm-placeholder-note' }, note ?? '加载中…'),
          h('p', { className: 'tmm-placeholder-note' }, tab.note),
        )
      : h('div', { className: 'tmm-topics-wrap' },
          locateError === null ? null : h('div', { className: 'tmm-detail-note' },
            locateError,
            h('button', {
              type: 'button', className: 'tmm-refresh',
              onClick: () => { locatedRef.current = null; setLocateError(null); void refresh() },
            }, '刷新并重试'),
          ),
          h('div', { className: 'tmm-ws-group' },
            h('button', {
              type: 'button',
              className: 'tmm-ws-head',
              onClick: () => { toggleGroup('') },
            },
              ctx.strokeIcon(13, [['path', { d: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1z' }]]),
              h('code', null, '本地 bundle（全部 workspace）'),
              h('span', { className: 'tmm-ws-count' }, `${topicCount} 条`),
            ),
            ...(rows.length > 0
              ? rows
              : [h('div', { className: 'tmm-detail-note' }, '（bundle 中暂无 topic）')]),
          ),
          h('div', { className: 'tmm-detail-note' }, `backlinks 索引：${backlinkCount} 个 topic 被引用`),
        ),
  )
}

/** Registry entry of the Topics tab (label / icon / endpoint = the approved prototype). */
export function createTopicsTab(ctx: TabContext): TabRegistration {
  return {
    id: 'topics',
    label: 'Topics',
    icon: props => ctx.strokeIcon(ctx.iconSize(props), [['path', { d: 'M4 6h16M4 12h16M4 18h10' }]]),
    title: 'Topics 列表',
    note: '分组展示主题状态，支持展开查看结论、影响、依赖、引用与变更历史。',
    endpoint: 'topics',
    render: props => createTopicsTabBody(ctx, props),
  }
}
