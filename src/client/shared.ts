/**
 * Type-only contract between the web panel shell (src/client.ts) and the five
 * tab modules (src/client/tab-*.ts) — T6b 切片②b.
 *
 * This module has NO runtime output: every import is `import type`, which the
 * compiler erases entirely, so the client artifact stays a classic script
 * after scripts/build-client.mjs splices the compiled tab modules in. The
 * T7-T11 tab slices read their whole surface from here — TabRegistration is
 * what a tab module's factory returns (and what the shell's thin registry
 * lists), TabContext is the runtime surface the shell hands it — and never
 * need to touch src/client.ts.
 */

/** Host-side real-data routes (src/panel-rpc.ts) the five tabs consume. */
export type PanelEndpoint = 'topics' | 'stats' | 'graph' | 'pipeline' | 'config'

export type PanelRpcResult =
  | { ok: true; value: unknown }
  | { ok: false; error: { message: string } }

export interface PanelConnection {
  rpc: {
    call(channel: string, endpoint: string, payload: unknown): Promise<PanelRpcResult>
  }
}

/** The loader facade as the bootstrap queue script installs it. */
export interface ModuleLoader {
  load(entry: { id: string; factory: (require: (specifier: string) => unknown) => unknown }): void
}

/** Minimal React surface this bundle uses, through the runtime `require('react')`. */
export interface ReactApi {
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
export interface SlotsService {
  register(options: Record<string, unknown>, component: unknown): () => void
  inject(slotName: string, factory: () => unknown): unknown
}

/** Browser services this bundle's apply needs (the bundle face exports `inject: ['slots']`). */
export interface PanelClientContext {
  slots: SlotsService
  connection: PanelConnection
  effect(effect: () => (() => void) | void, name?: string): unknown
}

/** The DOM slice the scoped-stylesheet injection uses, read off `globalThis` (tsconfig has no DOM lib). */
export interface PanelDocument {
  head: { append(node: unknown): void }
  createElement(tag: string): { dataset: Record<string, string>; textContent: string; append(...nodes: unknown[]): void; remove(): void }
}

/** One tab's data-loading shell state; concrete content belongs to each tab module. */
export interface TabLoadState {
  status: 'loading' | 'ready' | 'error'
  data?: unknown
  error?: string
}

/** One tab of the panel shell: the registry entry (id / label / render / mount endpoint) plus its nav icon. */
export interface TabRegistration {
  id: string
  label: string
  /** Headline for the not-yet-rendered tab body. */
  title: string
  /** Loading/error/ready copy; concrete content remains each tab slice's job. */
  note: string
  /** Host-side real-data route this tab mounts on (the panel API endpoint). */
  endpoint: PanelEndpoint
  icon: (props: { size?: number } | undefined) => unknown
  /** The tab body component; T6's enter-tab load + manual-refresh wiring lives in each tab module. */
  render(props: { tab: TabRegistration; connection: PanelConnection }): unknown
}

/** The runtime surface the shell passes to every tab module factory (values only — tab modules import types alone). */
export interface TabContext {
  h: ReactApi['createElement']
  React: ReactApi
  /** Authenticated Connection Fetch wrapper shared by all five tabs. */
  fetchPanelData(connection: PanelConnection, endpoint: PanelEndpoint, payload?: unknown): Promise<unknown>
  /** Stroke-icon wrapper shared by every icon in the panel (原型 svg.icon: 1.8 stroke, round caps). */
  strokeIcon(size: number, paths: readonly [tag: string, attrs: Record<string, unknown>][]): unknown
  /** Tab icon size guard: hosts may hand no props at all. */
  iconSize(props: { size?: number } | undefined): number
  /** Host-side real-data route prefix, shown in each tab's seam line. */
  panelApiPrefix: string
}
