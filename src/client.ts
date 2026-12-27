/**
 * Client (browser) half of `@aiwayds/dsh-topics-memory` — the web panel
 * shell (T5 切片① / T6 切片② / T6b 切片②b).
 *
 * Since T6b this file is only the shell: the `topics-memory` navigation entry,
 * the keyed `main` panel container, tab switching, the shared Connection RPC
 * fetch wrapper and the enter-tab-load + manual-refresh convention. Each tab
 * lives in its own module (src/client/tab-topics.ts, tab-stats.ts,
 * tab-config.ts, tab-graph.ts, tab-pipeline.ts) and src/client/shared.ts is
 * their type-only contract, so the five tab slices (T7-T11) can proceed in
 * parallel without touching this file. The thin registry below (TABS) is the
 * single place the shell names a tab module.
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
 * Artifact form: the shell and the five tab modules are compiled by the same
 * `tsc` run as the host half, which keeps everything type-checked; the tab
 * modules are `import type`-only ESM whose emit carries no runtime module
 * syntax. scripts/build-client.mjs then strips the `export {}` marker tsc
 * appends under `"type": "module"`, splices the five tab modules' emit into
 * the `__TMM_TAB_MODULES__` seam inside the factory, and proves the result is
 * free of module syntax (the browser would otherwise lose the whole artifact
 * to a SyntaxError). Every name stays inside the IIFE — nothing leaks into
 * the page's global namespace or the generated declaration file.
 */

import type {
  ModuleLoader,
  PanelClientContext,
  PanelConnection,
  PanelDocument,
  PanelEndpoint,
  ReactApi,
  SlotsService,
  TabActivateParams,
  TabContext,
  TabRegistration,
} from './client/shared.ts'

/**
 * Tab-module seam, type side: the five factories are provided at runtime by
 * build-client.mjs splicing the compiled tab modules into the
 * `__TMM_TAB_MODULES__` marker inside the factory below; `declare` keeps the
 * shell type-checked against that contract and is erased on emit.
 */
declare function createTopicsTab(ctx: TabContext): TabRegistration
declare function createStatsTab(ctx: TabContext): TabRegistration
declare function createConfigTab(ctx: TabContext): TabRegistration
declare function createGraphTab(ctx: TabContext): TabRegistration
declare function createPipelineTab(ctx: TabContext): TabRegistration

void (function topicsMemoryPanel() {
  /** Package name; also the id this Client artifact must register its factory under. */
  const PACKAGE = '@aiwayds/dsh-topics-memory'

  /** Panel id: the `main` keyed slot AND the `sidebar.panellist` entry id — the pair host `selectPanel` requires. */
  const PANEL_ID = 'topics-memory'

  /** Sidebar label: the user-approved Chinese name; id stays 'topics-memory' (the host selectPanel key pair). */
  const PANEL_LABEL = '主题记忆'

  /** Nav order: after the first-party pages (ui-schedule 10) and the registry precedents (50/60). */
  const PANEL_ORDER = 70

  const PANEL_RPC_NAMESPACE = 'topics-memory'
  const SETTINGS_NAMESPACE = 'dsh-topics-memory'

  const loader = (globalThis as { __ModuleLoader__?: ModuleLoader }).__ModuleLoader__
  if (loader === undefined) return

  loader.load({
    id: PACKAGE,
    factory(require) {
      const React = require('react') as ReactApi
      const h = React.createElement

      /** Keep one malformed tab from blanking the entire panel. */
      const ReactComponent = (React as unknown as {
        Component: new (props: { children?: unknown }) => {
          props: { children?: unknown }
          state: { failed: boolean }
          render(): unknown
        }
      }).Component
      class TabErrorBoundary extends ReactComponent {
        state = { failed: false }
        static getDerivedStateFromError(): { failed: boolean } {
          return { failed: true }
        }
        componentDidCatch(error: unknown, info: { componentStack?: string }): void {
          console.error('[topics-memory] tab render failed', error, info)
        }
        render(): unknown {
          return this.state.failed
            ? h('div', { className: 'tmm-placeholder' },
                h('p', { className: 'tmm-placeholder-note' }, '该页签渲染失败，请刷新面板重试。'))
            : this.props.children
        }
      }

      /* __TMM_TAB_MODULES__ */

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

      /** Tab icon size guard: hosts may hand no props at all. */
      function sizeOf(props: { size?: number } | undefined): number {
        return typeof props?.size === 'number' && props.size > 0 ? props.size : 14
      }

      /** The sidebar nav icon: the panel mark from the approved prototype. */
      function PanelIcon(props: { size?: number } | undefined) {
        const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 16
        return strokeIcon(size, [
          ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
          ['path', { d: 'M7 9h10M7 13h7M7 17h4' }],
        ])
      }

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
.tmm-panel.tmm-embedded{height:auto;overflow:visible;background:transparent}
`

      /**
       * Sample the host page theme and map it onto the panel's --tmm-* tokens.
       * The stylesheet's dark values stay as the fallback for dark hosts and
       * for any host whose colors cannot be parsed.
       */
      function panelLuminance(color: string): number {
        const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color)
        if (m === null) return -1
        const r = Number(m[1]) / 255
        const g = Number(m[2]) / 255
        const b = Number(m[3]) / 255
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }

      /** The style handle applyHostTheme writes the sampled tokens to. */
      interface PanelThemeTarget {
        style: { setProperty(key: string, value: string): void; removeProperty(key: string): void }
        parentElement?: unknown
      }

      function parseColorChannels(color: string): { r: number; g: number; b: number; a: number } | null {
        const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s]+([\d.]+))?\s*\)/.exec(color)
        if (m === null) return null
        return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) }
      }

      /**
       * Walk up from the panel and return the first OPAQUE ancestor surface.
       * body is transparent on the macOS desktop (vibrancy shows through the
       * page), and rgba(0,0,0,0) must not misread as a dark host.
       */
      function firstOpaqueSurface(start: unknown, view: NonNullable<PanelDocument['defaultView']>): { color: string; lum: number } | null {
        let el: unknown = start
        for (let depth = 0; depth < 16 && el !== null && el !== undefined; depth++) {
          const channels = parseColorChannels(view.getComputedStyle(el).backgroundColor)
          if (channels !== null && channels.a >= 1) {
            const lum = (0.2126 * channels.r + 0.7152 * channels.g + 0.0722 * channels.b) / 255
            return { color: view.getComputedStyle(el).backgroundColor, lum }
          }
          el = (el as { parentElement?: unknown }).parentElement
        }
        return null
      }

      function applyHostTheme(panel: PanelThemeTarget): void {
        const doc = (globalThis as { document?: PanelDocument }).document
        if (doc === undefined) return
        const view = doc.defaultView
        if (view === undefined || view === null) return
        const style = panel.style
        // The host publishes its theme preference on <html data-ds-theme-source>
        // ('light' | 'dark' | 'system'); ui-theme resolves 'system' through
        // prefers-color-scheme. That setting — not computed colors — is the
        // authoritative light/dark signal; color sampling is the fallback for
        // hosts without ui-theme.
        const root = doc.documentElement as { getAttribute?(name: string): string | null } | undefined
        const body = doc.body as { hasAttribute?(name: string): boolean } | undefined
        const source = typeof root?.getAttribute === 'function' ? root.getAttribute('data-ds-theme-source') : null
        const hasBodyDark = typeof body?.hasAttribute === 'function' && body.hasAttribute('data-ds-dark-theme')
        const darkQuery = view.matchMedia?.('(prefers-color-scheme: dark)')
        let dark: boolean
        if (hasBodyDark) dark = true
        else if (source === 'dark') dark = true
        else if (source === 'light') dark = false
        else if (darkQuery !== undefined) dark = darkQuery.matches
        else {
          const surface = firstOpaqueSurface(panel.parentElement, view)
          const bodyChannels = parseColorChannels(view.getComputedStyle(doc.body).backgroundColor)
          dark = surface !== null ? surface.lum < 0.5 : bodyChannels === null ? true : (0.2126 * bodyChannels.r + 0.7152 * bodyChannels.g + 0.0722 * bodyChannels.b) / 255 < 0.5
        }
        if (dark) {
          // Dark theme: the stylesheet defaults already fit.
          for (const key of ['--tmm-bg', '--tmm-bg-elev', '--tmm-bg-hover', '--tmm-border', '--tmm-text', '--tmm-text-dim', '--tmm-text-faint', '--tmm-accent', '--tmm-accent-soft']) style.removeProperty(key)
          return
        }
        let accent = '#4f8cff'
        const link = doc.querySelector?.('a')
        if (link !== null && link !== undefined) {
          const color = view.getComputedStyle(link).color
          if (panelLuminance(color) >= 0) accent = color
        }
        const surface = firstOpaqueSurface(panel.parentElement, view)
        style.setProperty('--tmm-bg', surface !== null ? surface.color : '#ffffff')
        style.setProperty('--tmm-bg-elev', '#ffffff')
        style.setProperty('--tmm-bg-hover', 'rgba(15,23,42,.06)')
        style.setProperty('--tmm-border', 'rgba(15,23,42,.14)')
        style.setProperty('--tmm-text', view.getComputedStyle(doc.body).color)
        style.setProperty('--tmm-text-dim', 'rgba(15,23,42,.66)')
        style.setProperty('--tmm-text-faint', 'rgba(15,23,42,.45)')
        style.setProperty('--tmm-accent', accent)
        style.setProperty('--tmm-accent-soft', 'rgba(79,140,255,.10)')
      }

      /**
       * The mounted panel's tab-switch setters, installed by TopicsMemoryPanel
       * and uninstalled with it. activateTab stays a factory-scope function so
       * every tab module can deep-link into a sibling tab without prop drilling.
       */
      let mountedPanelSwitch: ((id: string, params?: TabActivateParams) => void) | null = null

      /** Minimal cross-tab navigation (T13): no-op while no panel is mounted or the id is unknown. */
      function activateTab(id: string, params?: TabActivateParams): void {
        if (TABS.some(tab => tab.id === id)) mountedPanelSwitch?.(id, params)
      }

      /** The runtime surface handed to every tab module (types in src/client/shared.ts). */
      const tabContext: TabContext = {
        h,
        React,
        fetchPanelData,
        strokeIcon,
        iconSize: sizeOf,
        activateTab,
      }

      /** The thin five-tab registry (order and labels = the approved prototype). */
      const TABS: readonly TabRegistration[] = [
        createTopicsTab(tabContext),
        createStatsTab(tabContext),
        createConfigTab(tabContext),
        createGraphTab(tabContext),
        createPipelineTab(tabContext),
      ]

      /** Keep a scoped root element aligned with the host light/dark theme. */
      function useHostThemeEffect(rootRef: { current: PanelThemeTarget | null }): void {
        React.useEffect(() => {
          const el = rootRef.current
          if (el === null) return
          applyHostTheme(el)
          const doc = (globalThis as { document?: PanelDocument }).document
          const view = doc?.defaultView
          const observerCtor = doc === undefined || view === undefined || view === null ? undefined : view.MutationObserver
          const onThemeChange = (): void => { applyHostTheme(el) }
          const cleanupMq = view?.matchMedia?.('(prefers-color-scheme: dark)')
          if (cleanupMq?.addEventListener !== undefined) cleanupMq.addEventListener('change', onThemeChange)
          if (doc === undefined || view === undefined || view === null || typeof observerCtor !== 'function') {
            return () => { cleanupMq?.removeEventListener?.('change', onThemeChange) }
          }
          const observer = new observerCtor(onThemeChange)
          observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'data-ds-theme-source'] })
          observer.observe(doc.body, { attributes: true, attributeFilter: ['class', 'data-ds-dark-theme'] })
          return () => {
            observer.disconnect()
            cleanupMq?.removeEventListener?.('change', onThemeChange)
          }
        }, [])
      }

      /** The panel page: topbar + five switchable tabs, each loading through the shared RPC wrapper. */
      function TopicsMemoryPanel(props: { connection: PanelConnection }) {
        const [active, setActive] = React.useState(TABS[0]!.id)
        /** Deep-locate params for the tab mounted by activateTab; cleared on manual nav clicks. */
        const [activateParams, setActivateParams] = React.useState<TabActivateParams | undefined>(undefined)
        const rootRef = React.useRef<PanelThemeTarget | null>(null)
        React.useEffect(() => {
          mountedPanelSwitch = (id, params) => {
            setActivateParams(params)
            setActive(id)
          }
          return () => { mountedPanelSwitch = null }
        }, [])
        // Host theme sync: sample on mount (the plugin-level effect runs before
        // any panel exists), resample when the host flips its theme setting
        // (data-ds-theme-source / class) or the OS scheme changes under `system`.
        useHostThemeEffect(rootRef)
        return h('div', { className: 'tmm-panel', ref: rootRef },
          h('header', { className: 'tmm-topbar' },
            h('div', { className: 'tmm-title' }, h(PanelIcon, { size: 16 }), h('h1', { className: 'tmm-h1' }, PANEL_LABEL)),
          ),
          h('nav', { className: 'tmm-tabs', role: 'tablist', 'aria-label': 'topics-memory 面板页签' },
            ...TABS.map(tab => h('button', {
              key: tab.id, type: 'button', role: 'tab',
              'aria-selected': active === tab.id ? 'true' : 'false',
              className: active === tab.id ? 'tmm-tab tmm-tab-active' : 'tmm-tab',
              onClick: () => { setActivateParams(undefined); setActive(tab.id) },
            }, h(tab.icon, { size: 14 }), h('span', null, tab.label))),
          ),
          h('div', { className: 'tmm-body' },
            ...TABS.filter(tab => tab.id === active).map(tab =>
              h(TabErrorBoundary, { key: tab.id },
                h(tab.render, { key: tab.id, tab, connection: props.connection, params: activateParams }))),
          ),
        )
      }

      /** Required browser services; configForms is bound lazily so older hosts keep the panel. */
      const inject = ['slots', 'connection']

      /**
       * Register the navigation entry, the main panel, and the Plugin Detail `设置` view.
       * @param ctx - browser services (`slots`/`connection` guaranteed by the inject list).
       */
      function apply(ctx: PanelClientContext): void {
        let sidebarVisible = true
        let sidebarDisposed = false
        let sidebarMounted = false
        let sidebarInjectDispose: (() => void) | null = null
        let sidebarEntryDispose: (() => void) | null = null

        function mountSidebar(): void {
          if (sidebarDisposed || sidebarMounted) return
          sidebarMounted = true
          const returned = ctx.slots.inject('sidebar.panellist', () => {
            if (sidebarDisposed || !sidebarVisible) return
            const dispose = ctx.slots.register(
              { name: 'sidebar.panellist', id: PANEL_ID, label: PANEL_LABEL, order: PANEL_ORDER },
              PanelIcon,
            )
            sidebarEntryDispose = typeof dispose === 'function' ? dispose : null
            return () => {
              if (sidebarEntryDispose === dispose) sidebarEntryDispose = null
              if (typeof dispose === 'function') dispose()
            }
          })
          sidebarInjectDispose = typeof returned === 'function' ? (returned as () => void) : null
        }

        function unmountSidebar(): void {
          sidebarMounted = false
          const inj = sidebarInjectDispose
          sidebarInjectDispose = null
          const entry = sidebarEntryDispose
          sidebarEntryDispose = null
          if (typeof inj === 'function') inj()
          else if (typeof entry === 'function') entry()
        }

        function syncSidebarVisibility(visible: boolean): void {
          sidebarVisible = visible
          if (visible) mountSidebar()
          else unmountSidebar()
        }

        const onConfigWritten = (changes: readonly { key: string; value: string | number | boolean }[]): void => {
          for (const change of changes) {
            if (change.key === 'showInSidebar' && typeof change.value === 'boolean') {
              syncSidebarVisibility(change.value)
            }
          }
        }
        tabContext.onConfigWritten = onConfigWritten
        ctx.effect(() => () => {
          sidebarDisposed = true
          unmountSidebar()
          if (tabContext.onConfigWritten === onConfigWritten) tabContext.onConfigWritten = undefined
        }, 'topics-memory: sidebar visibility')

        // Bind the host settings transport only from the dynamic inject scope.
        // Keeping it out of the static inject list lets the raw settings-wire
        // fallback serve hosts without ui-settings instead of blocking the panel.
        ctx.inject?.(['configForms'], scope => {
          scope.effect(() => {
            const configForms = scope.configForms
            tabContext.configForms = configForms
            const form = configForms?.get?.(SETTINGS_NAMESPACE)
            const readVisible = (): boolean => {
              const snap = form?.getSnapshot?.()
              if (snap?.status === 'error') return true
              return snap?.value?.showInSidebar !== false
            }
            syncSidebarVisibility(readVisible())
            const unsubscribe = form?.subscribe?.(() => {
              syncSidebarVisibility(readVisible())
            })
            return () => {
              unsubscribe?.()
              if (tabContext.configForms === configForms) tabContext.configForms = undefined
              if (!sidebarDisposed) syncSidebarVisibility(true)
            }
          }, 'topics-memory: config forms')
        })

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

        const configTab = TABS.find(tab => tab.id === 'config')!
        function PluginBundleConfig(props: { view?: string; form?: unknown } | undefined) {
          const rootRef = React.useRef<PanelThemeTarget | null>(null)
          useHostThemeEffect(rootRef)
          if (props?.view === 'summary') return null
          const layout = ctx.get?.('layout') as { selectPanel?: (panelId: string) => void } | undefined
          const onOpenPanel = typeof layout?.selectPanel === 'function'
            ? () => { layout.selectPanel!(PANEL_ID) }
            : undefined
          return h('div', { className: 'tmm-panel tmm-embedded', ref: rootRef },
            h(TabErrorBoundary, { key: 'bundle-config' },
              h(configTab.render, {
                key: 'bundle-config',
                tab: configTab,
                connection: ctx.connection,
                embedded: true,
                onOpenPanel,
              })))
        }

        // Host theme following lives in each mounted root's effect: it samples
        // on mount and resamples on host theme-class flips.
        // `slots.inject` rather than a bare `register`: the slot owners
        // (ui-layout `main`, ui-plugin-manager `plugins.bundle.config`,
        // ui-sidebar `sidebar.panellist`) declare their slots when they mount,
        // which can follow this activation.
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID },
          () => h(TopicsMemoryPanel, { connection: ctx.connection }),
        ))
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
          { name: 'plugins.bundle.config', key: PACKAGE },
          PluginBundleConfig,
        ))
        // Default fail-open mount when configForms is absent or still loading.
        if (sidebarVisible) mountSidebar()
      }

      return { inject, apply }
    },
  })
})()
