/**
 * 配置 (config) tab of the topics-memory web panel — one module of the
 * five-way tab split (T6b 切片②b).
 *
 * Owns everything tab-specific: the nav icon, the registry entry
 * (id / label / title / note / endpoint) and the body T6 wired to the host's
 * real-data Connection RPC wrapper — enter-tab load-once plus a manual refresh
 * button — moved here verbatim from the former shared TabBody so the T11 slice
 * can replace the placeholder rendering (and wire the settings write-back) in
 * THIS file alone, without touching the shell or the other four tabs.
 *
 * Contract (src/client/shared.ts): `createConfigTab` receives the shell's
 * TabContext and returns the TabRegistration the shell's registry lists. No
 * imports beyond types — scripts/build-client.mjs splices this module's
 * compiled body into lib/client.js, so anything beyond `import type` would
 * break the artifact's classic-script contract.
 */

import type { PanelConnection, TabContext, TabLoadState, TabRegistration } from './shared.ts'

/** Body of the 配置 tab: T6 的进 tab 加载 + 手动刷新接线，原样搬移至本文件。 */
function createConfigTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection }) {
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

/** Registry entry of the 配置 tab (label / icon / endpoint = the approved prototype). */
export function createConfigTab(ctx: TabContext): TabRegistration {
  return {
    id: 'config',
    label: '配置',
    icon: props => ctx.strokeIcon(ctx.iconSize(props), [
      ['circle', { cx: 12, cy: 12, r: 3 }],
      ['path', { d: 'M19.4 15a1.6 1.6 0 0 0 .3 1.7l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.7-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.4 1.6 1.6 0 0 0-1.7.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.7 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.4-1 1.6 1.6 0 0 0-.3-1.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.7.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.4 1.6 1.6 0 0 0 1.7-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.7v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1z' }],
    ]),
    title: '面板配置',
    note: 'CONFIG_KEYS 全键的默认值、当前值与枚举已接入；settings wire 写回由 T11 接入。',
    endpoint: 'config',
    render: props => createConfigTabBody(ctx, props),
  }
}
