/**
 * Client (browser) half of `@aiwayds/dsh-topics-memory` — the web panel
 * carrier (T5 切片① / T6 切片②).
 *
 * Registers the `topics-memory` navigation entry (`sidebar.panellist`) and
 * the keyed `main` panel with the five-tab shell from the approved prototype
 * (topics / 统计 / 配置 / Graph / Pipeline 健康). 切片② connects every tab to
 * the host's real-data Connection RPC wrapper: entering a tab loads once and a
 * manual refresh button reloads it. Per-tab content rendering remains T7-T11.
 *
 * Mount mechanism (research/T2-web-panel-mount-mechanism.md): the host
 * client-module scan admits this package because package.json declares
 * `dsh.client.platform: "web"` + `exports["./client"]`; the browser module
 * table then evaluates this artifact as a CLASSIC script registering a lazy
 * factory with `window.__ModuleLoader__.load`. Slot registration uses
 * `ctx.slots.inject(slot, factory)` rather than a bare `register` because the
 * slot owners — ui-layout's `main`, ui-sidebar's `sidebar.panellist` —
 * declare their slots when they mount, which can follow this activation; the
 * same pattern the dsh-subagent-registry precedent (lib/client.js:1639-1660)
 * and first-party ui-schedule (src/client/index.ts:223-252) use.
 *
 * Artifact form: this source is a global script — no imports, no exports —
 * compiled verbatim by the same `tsc` run as the host half, which keeps this
 * half type-checked; scripts/build-client.mjs then strips the `export {}`
 * marker tsc appends under `"type": "module"` and proves the result is free
 * of module syntax (the browser would otherwise lose the whole artifact to a
 * SyntaxError). Every name stays inside the IIFE — nothing leaks into the
 * page's global namespace or the generated declaration file.
 */
void (function topicsMemoryPanel() {
  /** Package name; also the id this Client artifact must register its factory under. */
  const PACKAGE = '@aiwayds/dsh-topics-memory'

  /** Panel id: the `main` keyed slot AND the `sidebar.panellist` entry id — the pair host `selectPanel` requires. */
  const PANEL_ID = 'topics-memory'

  /** Sidebar label (the prototype's nav item text). */
  const PANEL_LABEL = 'topics-memory'

  /** Nav order: after the first-party pages (ui-schedule 10) and the registry precedents (50/60). */
  const PANEL_ORDER = 70

  /** Host-side real-data routes (src/panel-rpc.ts) the five tabs consume. */
  const PANEL_API_PREFIX = '/api/topics-memory'
  const PANEL_RPC_NAMESPACE = 'topics-memory'
  type PanelEndpoint = 'topics' | 'stats' | 'graph' | 'pipeline' | 'config'

  type PanelRpcResult =
    | { ok: true; value: unknown }
    | { ok: false; error: { message: string } }

  interface PanelConnection {
    rpc: {
      call(channel: string, endpoint: string, payload: unknown): Promise<PanelRpcResult>
    }
  }

  /** The loader facade as the bootstrap queue script installs it. */
  interface ModuleLoader {
    load(entry: { id: string; factory: (require: (specifier: string) => unknown) => unknown }): void
  }

  /** Minimal React surface this bundle uses, through the runtime `require('react')`. */
  interface ReactApi {
    createElement(
      type: string | ((props: never) => unknown),
      props?: Record<string, unknown> | null,
      ...children: unknown[]
    ): unknown
    useState<T>(initial: T): [T, (next: T) => void]
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
    useRef<T>(initial: T): { current: T }
  }

  /** The slot registry face this bundle's apply touches (typed locally — a classic script imports nothing). */
  interface SlotsService {
    register(options: Record<string, unknown>, component: unknown): () => void
    inject(slotName: string, factory: () => unknown): unknown
  }

  /** Browser services this bundle's apply needs (the bundle face exports `inject: ['slots']`). */
  interface PanelClientContext {
    slots: SlotsService
    connection: PanelConnection
    effect(effect: () => (() => void) | void, name?: string): unknown
  }

  /** The DOM slice the scoped-stylesheet injection uses, read off `globalThis` (tsconfig has no DOM lib). */
  interface PanelDocument {
    head: { append(node: unknown): void }
    createElement(tag: string): { dataset: Record<string, string>; textContent: string; append(...nodes: unknown[]): void; remove(): void }
  }

  /** One tab of the panel shell. */
  interface TabDef {
    id: string
    label: string
    /** Headline for the not-yet-rendered tab body. */
    title: string
    /** Loading/error/ready copy; concrete content remains each tab slice's job. */
    note: string
    endpoint: PanelEndpoint
    icon: (props: { size?: number } | undefined) => unknown
  }

  const loader = (globalThis as { __ModuleLoader__?: ModuleLoader }).__ModuleLoader__
  if (loader === undefined) return

  loader.load({
    id: PACKAGE,
    factory(require) {
      const React = require('react') as ReactApi
      const h = React.createElement

      /** Authenticated Connection Fetch wrapper shared by all five tabs. */
      async function fetchPanelData(
        connection: PanelConnection,
        endpoint: PanelEndpoint,
        payload: unknown = {},
      ): Promise<unknown> {
        const result = await connection.rpc.call('/api', `${PANEL_RPC_NAMESPACE}/${endpoint}`, payload)
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      }

      /** Stroke-icon wrapper shared by every icon in the panel (原型 svg.icon: 1.8 stroke, round caps). */
      function strokeIcon(
        size: number,
        paths: readonly [tag: string, attrs: Record<string, unknown>][],
      ): unknown {
        return h(
          'svg',
          {
            viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
            stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
            className: 'tmm-svg', 'aria-hidden': 'true',
          },
          ...paths.map(([tag, attrs]) => h(tag, attrs)),
        )
      }

      /** The sidebar nav icon: the panel mark from the approved prototype. */
      function PanelIcon(props: { size?: number } | undefined) {
        const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 16
        return strokeIcon(size, [
          ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
          ['path', { d: 'M7 9h10M7 13h7M7 17h4' }],
        ])
      }

      function TopicsIcon(props: { size?: number } | undefined) {
        return strokeIcon(sizeOf(props), [['path', { d: 'M4 6h16M4 12h16M4 18h10' }]])
      }

      function StatsIcon(props: { size?: number } | undefined) {
        return strokeIcon(sizeOf(props), [['path', { d: 'M4 20V10M10 20V4M16 20v-8M22 20H2' }]])
      }

      function ConfigIcon(props: { size?: number } | undefined) {
        return strokeIcon(sizeOf(props), [
          ['circle', { cx: 12, cy: 12, r: 3 }],
          ['path', { d: 'M19.4 15a1.6 1.6 0 0 0 .3 1.7l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.7-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.4 1.6 1.6 0 0 0-1.7.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.7 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.4-1 1.6 1.6 0 0 0-.3-1.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.7.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.4 1.6 1.6 0 0 0 1.7-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.7v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1z' }],
        ])
      }

      function GraphIcon(props: { size?: number } | undefined) {
        return strokeIcon(sizeOf(props), [
          ['circle', { cx: 5, cy: 6, r: 2.5 }],
          ['circle', { cx: 19, cy: 6, r: 2.5 }],
          ['circle', { cx: 12, cy: 18, r: 2.5 }],
          ['path', { d: 'M7 7.5l3.5 8M17 7.5l-3.5 8M7.5 6h9' }],
        ])
      }

      function PipelineIcon(props: { size?: number } | undefined) {
        return strokeIcon(sizeOf(props), [['path', { d: 'M22 12h-4l-3 8-6-16-3 8H2' }]])
      }

      /** Tab icon size guard: hosts may hand no props at all. */
      function sizeOf(props: { size?: number } | undefined): number {
        return typeof props?.size === 'number' && props.size > 0 ? props.size : 14
      }

      /** The five-tab shell (order and labels = the approved prototype). */
      const TABS: readonly TabDef[] = [
        {
          id: 'topics', label: 'Topics', icon: TopicsIcon,
          title: 'Topics 列表',
          note: '列表、详情、backlinks 与变更历史数据已接入；具体渲染由 T7 接入。',
          endpoint: 'topics',
        },
        {
          id: 'stats', label: '统计', icon: StatsIcon,
          title: '检索与打开统计',
          note: 'aggregateStats / openPanel / usage / zeroOpen 数据已接入；具体渲染由 T8 接入。',
          endpoint: 'stats',
        },
        {
          id: 'config', label: '配置', icon: ConfigIcon,
          title: '面板配置',
          note: 'CONFIG_KEYS 全键的默认值、当前值与枚举已接入；settings wire 写回由 T11 接入。',
          endpoint: 'config',
        },
        {
          id: 'graph', label: 'Graph', icon: GraphIcon,
          title: '依赖图',
          note: 'viz.buildGraph 的 nodes / edges / conclusions 已接入；面板内渲染由 T9 接入。',
          endpoint: 'graph',
        },
        {
          id: 'pipeline', label: 'Pipeline 健康', icon: PipelineIcon,
          title: 'Pipeline 健康',
          note: '台账、distill/consolidate state 与快道心跳已接入；进 tab 或手动刷新，不自动轮询。',
          endpoint: 'pipeline',
        },
      ]

      /** Scoped dark stylesheet — the prototype's variables renamed with the tmm- prefix, all selectors under .tmm-panel. */
      const PANEL_CSS = `
.tmm-panel{
  --tmm-bg:#0f1115;--tmm-bg-elev:#171a21;--tmm-bg-hover:#222733;
  --tmm-border:#2a3040;
  --tmm-text:#e6e9f0;--tmm-text-dim:#8b93a7;--tmm-text-faint:#5c6478;
  --tmm-accent:#4f8cff;--tmm-accent-soft:rgba(79,140,255,.14);
  --tmm-radius:10px;--tmm-radius-sm:6px;
  box-sizing:border-box;height:100%;min-width:0;overflow:hidden;
  display:flex;flex-direction:column;
  background:var(--tmm-bg);color:var(--tmm-text);
  font:inherit;font-size:14px;line-height:1.55;
}
.tmm-panel *{box-sizing:border-box;margin:0;padding:0}
.tmm-svg{flex:none}
.tmm-topbar{display:flex;align-items:center;gap:12px;padding:0 24px;height:52px;flex:none;background:var(--tmm-bg-elev);border-bottom:1px solid var(--tmm-border)}
.tmm-title{display:flex;align-items:center;gap:8px;color:var(--tmm-accent)}
.tmm-h1{font-size:15px;font-weight:600;letter-spacing:.2px}
.tmm-spacer{flex:1}
.tmm-badge{display:inline-flex;align-items:center;border:1px solid rgba(199,125,255,.4);color:#c77dff;background:rgba(199,125,255,.16);border-radius:999px;padding:2px 12px;font-size:12px;font-weight:600;letter-spacing:1px}
.tmm-tabs{display:flex;gap:2px;padding:12px 24px 0;flex:none;border-bottom:1px solid var(--tmm-border);background:var(--tmm-bg-elev)}
.tmm-tab{appearance:none;border:none;background:transparent;color:var(--tmm-text-dim);font:inherit;font-size:13px;padding:9px 16px;cursor:pointer;border-radius:var(--tmm-radius-sm) var(--tmm-radius-sm) 0 0;border-bottom:2px solid transparent;display:flex;align-items:center;gap:7px}
.tmm-tab:hover{color:var(--tmm-text)}
.tmm-tab-active{color:var(--tmm-accent);border-bottom-color:var(--tmm-accent);font-weight:600}
.tmm-body{flex:1;overflow-y:auto;padding:24px}
.tmm-placeholder{max-width:720px;border:1px dashed var(--tmm-border);border-radius:var(--tmm-radius);padding:32px;text-align:center;color:var(--tmm-text-faint);font-size:13px;display:flex;flex-direction:column;gap:10px;align-items:center}
.tmm-placeholder-title{font-size:14px;font-weight:600;color:var(--tmm-text-dim)}
.tmm-placeholder-note{max-width:520px;color:var(--tmm-text-faint)}
.tmm-placeholder-seam{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--tmm-accent);background:var(--tmm-accent-soft);border-radius:4px;padding:2px 10px}
.tmm-tab-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;max-width:720px;margin:0 auto 12px;color:var(--tmm-text-dim);font-size:12px}
.tmm-load-state{display:inline-flex;align-items:center;gap:6px}
.tmm-load-state::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--tmm-text-faint)}
.tmm-load-state-ready::before{background:#54d68a}
.tmm-load-state-error::before{background:#ff6b7a}
.tmm-refresh{appearance:none;border:1px solid var(--tmm-border);background:var(--tmm-bg-elev);color:var(--tmm-text);font:inherit;font-size:12px;line-height:1.4;padding:5px 12px;border-radius:var(--tmm-radius-sm);cursor:pointer}
.tmm-refresh:hover:not(:disabled){border-color:var(--tmm-accent);color:var(--tmm-accent)}
.tmm-refresh:disabled{cursor:wait;opacity:.5}
`

      interface TabLoadState {
        status: 'loading' | 'ready' | 'error'
        data?: unknown
        error?: string
      }

      /** One tab's data-loading shell. Concrete content rendering stays in T7-T11. */
      function TabBody(props: { tab: TabDef; connection: PanelConnection }) {
        const tab = props.tab
        const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
        const mounted = React.useRef(true)
        const requestSeq = React.useRef(0)

        async function refresh(): Promise<void> {
          const seq = ++requestSeq.current
          setState({ status: 'loading' })
          try {
            const data = await fetchPanelData(props.connection, tab.endpoint)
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
          ? '正在从 host 读取真实数据…'
          : state.status === 'ready'
            ? '数据通路已就绪；本 tab 内容渲染由对应切片接入。'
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
          h('div', { className: 'tmm-placeholder' },
            h('h2', { className: 'tmm-placeholder-title' }, tab.title),
            h('p', { className: 'tmm-placeholder-note' }, note),
            h('p', { className: 'tmm-placeholder-note' }, tab.note),
            h('code', { className: 'tmm-placeholder-seam' }, `${PANEL_API_PREFIX}/${tab.endpoint}`),
          ),
        )
      }

      /** The panel page: topbar + five switchable tabs, each loading through the shared RPC wrapper. */
      function TopicsMemoryPanel(props: { connection: PanelConnection }) {
        const [active, setActive] = React.useState(TABS[0]!.id)
        return h('div', { className: 'tmm-panel' },
          h('header', { className: 'tmm-topbar' },
            h('div', { className: 'tmm-title' }, h(PanelIcon, { size: 16 }), h('h1', { className: 'tmm-h1' }, PANEL_LABEL)),
            h('span', { className: 'tmm-spacer' }),
            h('span', { className: 'tmm-badge' }, '切片②数据面'),
          ),
          h('nav', { className: 'tmm-tabs', role: 'tablist', 'aria-label': 'topics-memory 面板页签' },
            ...TABS.map(tab => h('button', {
              key: tab.id, type: 'button', role: 'tab',
              'aria-selected': active === tab.id ? 'true' : 'false',
              className: active === tab.id ? 'tmm-tab tmm-tab-active' : 'tmm-tab',
              onClick: () => setActive(tab.id),
            }, h(tab.icon, { size: 14 }), h('span', null, tab.label))),
          ),
          h('div', { className: 'tmm-body' },
            ...TABS.filter(tab => tab.id === active).map(tab => h(TabBody, { key: tab.id, tab, connection: props.connection })),
          ),
        )
      }

      /** Browser services this bundle's apply needs. */
      const inject = ['slots', 'connection']

      /**
       * Register the navigation entry and the panel.
       * @param ctx - browser services (`slots` guaranteed by the inject list).
       */
      function apply(ctx: PanelClientContext): void {
        // Scoped stylesheet; removed with the plugin fiber (registry precedent).
        ctx.effect(() => {
          const doc = (globalThis as { document?: PanelDocument }).document
          if (doc === undefined) return
          const style = doc.createElement('style')
          style.dataset.plugin = PACKAGE
          style.textContent = PANEL_CSS
          doc.head.append(style)
          return () => { style.remove() }
        }, 'topics-memory: panel style')
        // `slots.inject` rather than a bare `register`: the slot owners
        // (ui-layout `main`, ui-sidebar `sidebar.panellist`) declare their
        // slots when they mount, which can follow this activation.
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID },
          () => h(TopicsMemoryPanel, { connection: ctx.connection }),
        ))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, label: PANEL_LABEL, order: PANEL_ORDER },
          PanelIcon,
        ))
      }

      return { inject, apply }
    },
  })
})()
