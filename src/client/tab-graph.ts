/**
 * Graph tab of the topics-memory web panel — one module of the five-way tab
 * split (T6b 切片②b).
 *
 * Owns everything tab-specific: the nav icon, the registry entry
 * (id / label / title / note / endpoint) and the body T6 wired to the host's
 * real-data Connection RPC wrapper — enter-tab load-once plus a manual refresh
 * button — moved here verbatim from the former shared TabBody so the T9 slice
 * can replace the placeholder rendering in THIS file alone, without touching
 * the shell or the other four tabs.
 *
 * Contract (src/client/shared.ts): `createGraphTab` receives the shell's
 * TabContext and returns the TabRegistration the shell's registry lists. No
 * imports beyond types — scripts/build-client.mjs splices this module's
 * compiled body into lib/client.js, so anything beyond `import type` would
 * break the artifact's classic-script contract.
 */

import type { PanelConnection, TabContext, TabLoadState, TabRegistration } from './shared.ts'

/** Body of the Graph tab: T6 的进 tab 加载 + 手动刷新接线，原样搬移至本文件。 */
function createGraphTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection }) {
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
      h('code', { className: 'tmm-placeholder-seam' }, `${ctx.panelApiPrefix}/${tab.endpoint}`),
    ),
  )
}

/** Registry entry of the Graph tab (label / icon / endpoint = the approved prototype). */
export function createGraphTab(ctx: TabContext): TabRegistration {
  return {
    id: 'graph',
    label: 'Graph',
    icon: props => ctx.strokeIcon(ctx.iconSize(props), [
      ['circle', { cx: 5, cy: 6, r: 2.5 }],
      ['circle', { cx: 19, cy: 6, r: 2.5 }],
      ['circle', { cx: 12, cy: 18, r: 2.5 }],
      ['path', { d: 'M7 7.5l3.5 8M17 7.5l-3.5 8M7.5 6h9' }],
    ]),
    title: '依赖图',
    note: 'viz.buildGraph 的 nodes / edges / conclusions 已接入；面板内渲染由 T9 接入。',
    endpoint: 'graph',
    render: props => createGraphTabBody(ctx, props),
  }
}
