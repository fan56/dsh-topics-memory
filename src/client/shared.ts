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

export type ReactElementType = string | ((props: never) => unknown) | (new (props: never) => unknown)

/** Minimal React surface this bundle uses, through the runtime `require('react')`. */
export interface ReactApi {
  createElement(
    type: ReactElementType,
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

/** Browser services this bundle's apply needs (`configForms` is bound lazily when available). */
export interface PanelClientContext {
  slots: SlotsService
  connection: PanelConnection
  effect(effect: () => (() => void) | void, name?: string): unknown
  /** Optional Cordis service lookup (used to invoke `layout.selectPanel` when present). */
  get?(key: string): unknown
  /** Cordis dynamic dependency seam; the panel stays mounted while configForms is absent. */
  inject?(
    deps: readonly string[],
    callback: (ctx: PanelClientContext & { configForms: ConfigFormsService }) => void,
  ): unknown
}

/** The DOM slice the scoped-stylesheet injection and host-theme sampling use, read off `globalThis` (tsconfig has no DOM lib). */
export interface PanelDocument {
  head: { append(node: unknown): void }
  createElement(tag: string): { dataset: Record<string, string>; textContent: string; append(...nodes: unknown[]): void; remove(): void }
  body: unknown
  documentElement: unknown
  defaultView?: {
    getComputedStyle(element: unknown): { backgroundColor: string; color: string }
    matchMedia?(query: string): {
      matches: boolean
      addEventListener?(type: 'change', listener: () => void): void
      removeEventListener?(type: 'change', listener: () => void): void
    }
    MutationObserver?: new (callback: () => void) => {
      observe(target: unknown, options: { attributes?: boolean; attributeFilter?: string[]; childList?: boolean; subtree?: boolean }): void
      disconnect(): void
    }
  }
  querySelector?(selector: string): { style: { setProperty(key: string, value: string): void; removeProperty(key: string): void } } | null
}

/** One tab's data-loading shell state; concrete content belongs to each tab module. */
export interface TabLoadState {
  status: 'loading' | 'ready' | 'error'
  data?: unknown
  error?: string
}

/**
 * One host settings form: the queued-field-write face of the settings domain's
 * `ConfigForm` (dsh-client-ui-settings). The config tab writes its whitelisted
 * keys through it when present; absence falls back to the raw settings wire.
 */
/** One scalar settings operation accepted by the host ConfigForm controller. */
export type ConfigSettingOp =
  | { op: 'set'; path: readonly string[]; value: string | number | boolean }
  | { op: 'unset'; path: readonly string[] }

export interface ConfigFormSnapshotLike {
  status?: string
  value?: Record<string, unknown> | undefined
  revision?: number | undefined
  writable?: boolean
}

export interface ConfigFormLike {
  set?(field: string, value: unknown): Promise<boolean>
  /** One queued, revision-fenced namespace mutation (host config-form.ts:129). */
  mutate(ops: readonly ConfigSettingOp[], expectedRevision?: number): Promise<boolean>
  /** Live snapshot of this settings namespace when provided by ui-settings. */
  getSnapshot?(): ConfigFormSnapshotLike
  /** Observe snapshot replacements; returns an unsubscribe callback. */
  subscribe?(listener: () => void): () => void
}

/** Host settings transport service (`configForms`, injected by the shell's apply). */
export interface ConfigFormsService {
  get(entryId: string): ConfigFormLike | null | undefined
}

/** Cross-tab deep-locate params the shell forwards to the activated tab's initial mount (T13). */
export type TabActivateParams = Record<string, unknown>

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
  /**
   * The tab body component; T6's enter-tab load + manual-refresh wiring lives
   * in each tab module. `params` carries the activateTab deep-locate payload
   * (e.g. `{ topicId }`) on the mount caused by a cross-tab activation.
   */
  render(props: {
    tab: TabRegistration
    connection: PanelConnection
    params?: TabActivateParams
    /** True when hosted inside Plugin Detail `plugins.bundle.config` (no nested scroll or duplicate title). */
    embedded?: boolean
    /** Optional action to open the main Topics Memory panel (e.g. via `layout.selectPanel`). */
    onOpenPanel?: () => void
  }): unknown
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
  /**
   * Minimal cross-tab navigation (T13): switch the panel to `id` and forward
   * `params` to that tab's initial mount. No-op while no panel is mounted or
   * the id is unknown.
   */
  activateTab(id: string, params?: TabActivateParams): void
  /**
   * Host settings forms, bound by apply after the factory assembles this
   * object (the service arrives with the apply context). Optional here so
   * the factory-scope literal stays valid; the config tab falls back to the
   * raw settings wire while it is unset.
   */
  configForms?: ConfigFormsService
  /**
   * Notified by the config tab after a raw settings/mutate RPC fallback write
   * succeeds, so the shell's reactive sidebar visibility stays live even when
   * `configForms` is unavailable.
   */
  onConfigWritten?: (changes: readonly { key: string; value: string | number | boolean }[]) => void
}
