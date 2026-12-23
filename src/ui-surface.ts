/**
 * Optional Tier-A `ctx.uiSurface` integration for `dsh-opentui` (`@aiwayds/dsh-ui-protocol` v1).
 *
 * Zero new dependencies: structural shapes only, Cordis 4-safe lookup via
 * `ctx.get('uiSurface')` with `try/catch` around direct property fallback,
 * and namespace isolation via `forPlugin('@aiwayds/dsh-topics-memory')`.
 *
 * @module ui-surface
 */

export type UiTone = 'base' | 'muted' | 'accent' | 'success' | 'warning' | 'danger' | 'code'

export interface UiDisposable {
  dispose(): void
}

export interface UiActionSpec {
  readonly id: string
  readonly label: string
  readonly tone?: 'primary' | 'ghost' | 'danger'
}

export interface UiStatusSpec {
  readonly id: string
  readonly text: string
  readonly tone?: UiTone
  readonly priority?: number
  readonly align?: 'left' | 'right'
}

export type UiBlockSpec =
  | { readonly type: 'text'; readonly text: string; readonly tone?: UiTone; readonly bold?: boolean }
  | { readonly type: 'kv'; readonly rows: readonly { readonly key: string; readonly value: string; readonly tone?: UiTone }[] }
  | { readonly type: 'table'; readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly type: 'tabs'; readonly activeId?: string; readonly tabs: readonly { readonly id: string; readonly title: string; readonly body: readonly UiBlockSpec[] }[] }

export interface UiPanelRegistration {
  readonly id: string
  readonly title: string
  readonly size?: 'medium' | 'large' | 'xlarge' | 'full'
  readonly blocks?: readonly UiBlockSpec[]
  readonly actions?: readonly UiActionSpec[]
  onAction?(actionId: string, payload?: unknown, sessionId?: string): unknown | Promise<unknown>
}

export interface UiSurfaceLike {
  forPlugin?(pluginId: string): UiSurfaceLike
  registerStatus(def: UiStatusSpec): UiDisposable
  registerPanel(def: UiPanelRegistration): UiDisposable
  openPanel(panelId: string, params?: Record<string, unknown>): void
  updatePanel(panelId: string, patch: { title?: string; blocks?: readonly UiBlockSpec[]; actions?: readonly UiActionSpec[] }): void
}

export interface MountedUiSurface {
  readonly active: boolean
  refresh(): void
  openPanel(): void
  dispose(): void
}

export interface TopicsTopicRow {
  slug: string
  status: string
  title: string
}

export interface TopicsUiSnapshot {
  topicCount: number
  draftCount: number
  stableCount: number
  deprecatedCount: number
  observationsPending: number
  observationsTotal: number
  conflicts: number
  broken: number
  gitEnabled: boolean
  head?: string
  githubMode: boolean
  autoInject: boolean
  injectMode: string
  topK: number
  totalBudget: number
  matchThreshold: number
  distillRoute: string
  consolidateCadence: string
  topics: TopicsTopicRow[]
}

const PLUGIN_NAME = '@aiwayds/dsh-topics-memory'
const STATUS_ID = 'status'
const PANEL_ID = 'overview'

/** Safely resolve and scope the optional `uiSurface` service (Cordis 4-safe). */
export function resolveUiSurface(ctx: unknown, pluginName: string = PLUGIN_NAME): UiSurfaceLike | undefined {
  if (!ctx || typeof ctx !== 'object') return undefined
  const host = ctx as { get?: (key: string) => unknown; uiSurface?: unknown }
  let candidate: unknown
  if (typeof host.get === 'function') {
    try {
      candidate = host.get('uiSurface')
    } catch {
      candidate = undefined
    }
  }
  if (!candidate) {
    try {
      candidate = host.uiSurface
    } catch {
      candidate = undefined
    }
  }
  if (!candidate || typeof candidate !== 'object') return undefined
  const svc = candidate as Partial<UiSurfaceLike>
  if (
    typeof svc.registerStatus !== 'function' ||
    typeof svc.registerPanel !== 'function' ||
    typeof svc.openPanel !== 'function' ||
    typeof svc.updatePanel !== 'function'
  ) {
    return undefined
  }
  if (typeof svc.forPlugin === 'function') {
    try {
      const scoped = svc.forPlugin(pluginName)
      if (scoped && typeof scoped === 'object') return scoped
    } catch {
      return svc as UiSurfaceLike
    }
  }
  return svc as UiSurfaceLike
}

/** Build the footer status pill spec from the current topics-memory snapshot. */
export function buildTopicsStatusSpec(snap: TopicsUiSnapshot): UiStatusSpec {
  const obs = snap.observationsPending > 0 ? ` · ${snap.observationsPending} obs` : ''
  const tone: UiTone = snap.conflicts > 0 || snap.broken > 0
    ? 'warning'
    : snap.autoInject
      ? 'accent'
      : 'muted'
  return {
    id: STATUS_ID,
    text: `Topics ${snap.topicCount}${obs}`,
    tone,
  }
}

/** Build declarative `UiBlock[]` for one tab or the tabbed panel body. */
export function buildTopicsPanelBlocks(snap: TopicsUiSnapshot, tabId?: string): UiBlockSpec[] {
  const topicsBody: UiBlockSpec[] = snap.topics.length === 0
    ? [
        {
          type: 'text',
          text: 'No topics stored yet. Use /topics distill or topic_save.',
          tone: 'muted',
        },
      ]
    : [
        {
          type: 'table',
          columns: ['Slug', 'Status', 'Title'],
          rows: snap.topics.slice(0, 30).map(t => [t.slug, t.status, t.title]),
        },
      ]

  const healthBody: UiBlockSpec[] = [
    {
      type: 'kv',
      rows: [
        { key: 'Topics total', value: String(snap.topicCount) },
        { key: 'Draft / Stable / Deprecated', value: `${snap.draftCount} / ${snap.stableCount} / ${snap.deprecatedCount}` },
        { key: 'Observations pending', value: `${snap.observationsPending} / ${snap.observationsTotal}` },
        { key: 'Conflicts', value: String(snap.conflicts) },
        { key: 'Broken files', value: String(snap.broken) },
        { key: 'Git bundle', value: snap.gitEnabled ? (snap.head ? snap.head.slice(0, 10) : 'yes') : 'no' },
        { key: 'Sync mode', value: snap.githubMode ? 'github' : 'local-only' },
      ],
    },
  ]

  const configBody: UiBlockSpec[] = [
    {
      type: 'kv',
      rows: [
        { key: 'Auto inject', value: snap.autoInject ? 'on' : 'off' },
        { key: 'Inject mode', value: snap.injectMode },
        { key: 'topK', value: String(snap.topK) },
        { key: 'Total budget', value: String(snap.totalBudget) },
        { key: 'Match threshold', value: String(snap.matchThreshold) },
        { key: 'Distill route', value: snap.distillRoute },
        { key: 'Consolidate cadence', value: snap.consolidateCadence },
      ],
    },
    {
      type: 'text',
      text: 'Use /topics set <key> <value> to adjust settings.',
      tone: 'muted',
    },
  ]

  if (tabId === 'topics') return topicsBody
  if (tabId === 'health') return healthBody
  if (tabId === 'config') return configBody
  return [
    {
      type: 'tabs',
      activeId: 'topics',
      tabs: [
        { id: 'topics', title: 'Topics', body: topicsBody },
        { id: 'health', title: 'Health & Stats', body: healthBody },
        { id: 'config', title: 'Config', body: configBody },
      ],
    },
  ]
}

/**
 * Mount the optional status pill and 3-tab panel onto `ctx.uiSurface`.
 * Returns a no-op handle when no UI surface is present.
 */
export function mountUiSurface(options: { ctx: unknown; getSnapshot: () => Promise<TopicsUiSnapshot> }): MountedUiSurface {
  const surface = resolveUiSurface(options.ctx, PLUGIN_NAME)
  if (!surface) {
    return {
      active: false,
      refresh() {},
      openPanel() {},
      dispose() {},
    }
  }

  let disposed = false
  let statusHandle: UiDisposable | undefined
  let panelHandle: UiDisposable | undefined
  let lastSnap: TopicsUiSnapshot = {
    topicCount: 0,
    draftCount: 0,
    stableCount: 0,
    deprecatedCount: 0,
    observationsPending: 0,
    observationsTotal: 0,
    conflicts: 0,
    broken: 0,
    gitEnabled: false,
    githubMode: false,
    autoInject: false,
    injectMode: 'pointer',
    topK: 0,
    totalBudget: 0,
    matchThreshold: 0,
    distillRoute: 'unset',
    consolidateCadence: 'off',
    topics: [],
  }

  const pushPanel = (snap: TopicsUiSnapshot, open: boolean): void => {
    try {
      surface.updatePanel(PANEL_ID, {
        title: 'Topics Memory',
        blocks: buildTopicsPanelBlocks(snap),
      })
      if (open) surface.openPanel(PANEL_ID)
    } catch {
      // Never break memory operations over UI rendering.
    }
  }

  const refreshAsync = (open: boolean): Promise<void> =>
    Promise.resolve()
      .then(() => options.getSnapshot())
      .then(snap => {
        if (disposed) return
        lastSnap = snap
        try {
          statusHandle = surface.registerStatus(buildTopicsStatusSpec(snap))
        } catch {}
        pushPanel(snap, open)
      })
      .catch(() => {
        if (disposed) return
        if (open) pushPanel(lastSnap, true)
      })

  try {
    panelHandle = surface.registerPanel({
      id: PANEL_ID,
      title: 'Topics Memory',
      size: 'large',
      blocks: buildTopicsPanelBlocks(lastSnap),
      actions: [{ id: 'refresh', label: 'Refresh', tone: 'ghost' }],
      onAction: async actionId => {
        if (actionId === 'refresh') await refreshAsync(false)
        return { ok: true }
      },
    })
  } catch {
    panelHandle = undefined
  }
  void refreshAsync(false)

  return {
    active: true,
    refresh() {
      void refreshAsync(false)
    },
    openPanel() {
      void refreshAsync(true)
    },
    dispose() {
      disposed = true
      try {
        panelHandle?.dispose()
      } catch {}
      try {
        statusHandle?.dispose()
      } catch {}
    },
  }
}
