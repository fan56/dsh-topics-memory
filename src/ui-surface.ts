/**
 * Optional Tier-A `ctx.uiSurface` integration for `dsh-opentui`.
 *
 * Zero new dependencies: structural shapes only, Cordis 4-safe lookup via
 * `ctx.get('uiSurface')` with `try/catch` around direct property fallback,
 * and namespace isolation via `forPlugin('@aiwayds/dsh-topics-memory')`.
 *
 * @module ui-surface
 */

export type UiTone = 'neutral' | 'accent' | 'ok' | 'warn' | 'error' | 'muted'

export interface UiStatusSpec {
  id: string
  text: string
  tone?: UiTone
}

export interface UiActionSpec {
  id: string
  label: string
}

export type UiBlockSpec =
  | { kind: 'text'; text: string; tone?: UiTone }
  | { kind: 'kv'; rows: Array<{ key: string; value: string }> }
  | { kind: 'table'; columns: string[]; rows: string[][] }

export interface UiPanelRegistration {
  id: string
  title: string
  tabs?: Array<{ id: string; label: string }>
  activeTab?: string
  blocks: UiBlockSpec[]
  actions?: UiActionSpec[]
  onTab?: (tabId: string) => void
  onAction?: (actionId: string) => void
}

export interface UiDisposable {
  dispose(): void
}

export interface UiPanelHandle extends UiDisposable {
  update?(next: Partial<UiPanelRegistration>): void
  open?(): void
}

export interface UiSurfaceLike {
  forPlugin?(name: string): UiSurfaceLike
  setStatus?(spec: UiStatusSpec): UiDisposable | undefined
  clearStatus?(id: string): void
  registerPanel?(spec: UiPanelRegistration): UiPanelHandle | undefined
  removePanel?(id: string): void
  openPanel?(id: string): void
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
const TAB_TOPICS = 'topics'
const TAB_HEALTH = 'health'
const TAB_CONFIG = 'config'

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
  const surface = candidate as UiSurfaceLike
  if (typeof surface.forPlugin === 'function') {
    try {
      return surface.forPlugin(pluginName)
    } catch {
      return surface
    }
  }
  return surface
}

/** Build the footer status pill spec from the current topics-memory snapshot. */
export function buildTopicsStatusSpec(snap: TopicsUiSnapshot): UiStatusSpec {
  const obs = snap.observationsPending > 0 ? ` · ${snap.observationsPending} obs` : ''
  const tone: UiTone = snap.conflicts > 0 || snap.broken > 0
    ? 'warn'
    : snap.autoInject
      ? 'accent'
      : 'muted'
  return {
    id: STATUS_ID,
    text: `Topics ${snap.topicCount}${obs}`,
    tone,
  }
}

/** Build declarative blocks for one tab of the Topics Memory panel. */
export function buildTopicsPanelBlocks(snap: TopicsUiSnapshot, tabId: string = TAB_TOPICS): UiBlockSpec[] {
  if (tabId === TAB_HEALTH) {
    return [
      {
        kind: 'kv',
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
  }
  if (tabId === TAB_CONFIG) {
    return [
      {
        kind: 'kv',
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
        kind: 'text',
        text: 'Use /topics set <key> <value> to adjust settings.',
        tone: 'muted',
      },
    ]
  }

  if (snap.topics.length === 0) {
    return [
      {
        kind: 'text',
        text: 'No topics stored yet. Use /topics distill or topic_save.',
        tone: 'muted',
      },
    ]
  }
  return [
    {
      kind: 'table',
      columns: ['Slug', 'Status', 'Title'],
      rows: snap.topics.slice(0, 30).map(t => [t.slug, t.status, t.title]),
    },
  ]
}

/**
 * Mount the optional status pill and 3-tab panel onto `ctx.uiSurface`.
 * Returns a no-op handle when no UI surface is present.
 */
export function mountUiSurface(options: { ctx: unknown; getSnapshot: () => Promise<TopicsUiSnapshot> }): MountedUiSurface {
  const surface = resolveUiSurface(options.ctx, PLUGIN_NAME)
  if (!surface || (typeof surface.setStatus !== 'function' && typeof surface.registerPanel !== 'function')) {
    return {
      active: false,
      refresh() {},
      openPanel() {},
      dispose() {},
    }
  }

  let activeTab = TAB_TOPICS
  let disposed = false
  let statusHandle: UiDisposable | undefined
  let panelHandle: UiPanelHandle | undefined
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

  const tabs = [
    { id: TAB_TOPICS, label: 'Topics' },
    { id: TAB_HEALTH, label: 'Health & Stats' },
    { id: TAB_CONFIG, label: 'Config' },
  ]

  const renderPanel = (snap: TopicsUiSnapshot, open: boolean): void => {
    try {
      const payload: Partial<UiPanelRegistration> = {
        id: PANEL_ID,
        title: 'Topics Memory',
        tabs,
        activeTab,
        blocks: buildTopicsPanelBlocks(snap, activeTab),
        actions: [{ id: 'refresh', label: 'Refresh' }],
      }
      if (panelHandle?.update) panelHandle.update(payload)
      if (open) {
        if (panelHandle?.open) panelHandle.open()
        else surface.openPanel?.(PANEL_ID)
      }
    } catch {
      // Never break memory operations over UI rendering.
    }
  }

  const refreshAsync = (open: boolean): void => {
    void Promise.resolve()
      .then(() => options.getSnapshot())
      .then(snap => {
        if (disposed) return
        lastSnap = snap
        try {
          if (typeof surface.setStatus === 'function') {
            statusHandle = surface.setStatus(buildTopicsStatusSpec(snap))
          }
        } catch {}
        renderPanel(snap, open)
      })
      .catch(() => {
        if (disposed) return
        if (open) renderPanel(lastSnap, true)
      })
  }

  if (typeof surface.registerPanel === 'function') {
    try {
      panelHandle = surface.registerPanel({
        id: PANEL_ID,
        title: 'Topics Memory',
        tabs,
        activeTab,
        blocks: buildTopicsPanelBlocks(lastSnap, activeTab),
        actions: [{ id: 'refresh', label: 'Refresh' }],
        onTab: tabId => {
          activeTab = tabId === TAB_HEALTH || tabId === TAB_CONFIG ? tabId : TAB_TOPICS
          renderPanel(lastSnap, false)
        },
        onAction: actionId => {
          if (actionId === 'refresh') refreshAsync(false)
        },
      })
    } catch {
      panelHandle = undefined
    }
  }
  refreshAsync(false)

  return {
    active: true,
    refresh() {
      refreshAsync(false)
    },
    openPanel() {
      refreshAsync(true)
    },
    dispose() {
      disposed = true
      try {
        panelHandle?.dispose()
      } catch {}
      try {
        statusHandle?.dispose()
      } catch {}
      try {
        if (!panelHandle) surface.removePanel?.(PANEL_ID)
      } catch {}
      try {
        if (!statusHandle) surface.clearStatus?.(STATUS_ID)
      } catch {}
    },
  }
}
