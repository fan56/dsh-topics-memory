/**
 * 配置 (config) tab of the topics-memory web panel — one module of the
 * five-way tab split (T6b 切片②b / T11 切片⑦).
 *
 * Owns everything tab-specific: the nav icon, the registry entry, the T6
 * enter-tab load + manual refresh wiring, the safe editable form and the
 * read-only table for every other CONFIG_KEYS entry. No runtime imports: the
 * build splices this module's compiled body into lib/client.js, so the browser
 * artifact remains a classic script.
 */

import type { ConfigSettingOp, PanelConnection, TabContext, TabLoadState, TabRegistration } from './shared.ts'

const SETTINGS_NAMESPACE = 'dsh-topics-memory'

/**
 * Safe write whitelist. These keys only tune retrieval/injection already
 * exposed by the approved prototype; they do not choose storage, models,
 * network endpoints, credentials, or background lanes. `repo` and
 * `autoInject` deliberately stay read-only until the host invalidate seam is
 * wired (T1: both require service.invalidate after a settings write).
 */
const EDITABLE_CONFIG_KEYS = [
  'showInSidebar',
  'totalBudget',
  'topK',
  'perTopicBudget',
  'matchThreshold',
  'injectMode',
  'graphDepth',
  'recencyWindowDays',
  'usageBoost',
  'injectDedup',
  'suppressEcho',
  'zeroOpenDecay',
] as const

type EditableConfigKey = (typeof EDITABLE_CONFIG_KEYS)[number]
type ConfigPrimitive = string | number | boolean
type ConfigDraftValue = string | boolean

interface EditableConfigSpec {
  key: EditableConfigKey
  kind: 'string' | 'number' | 'boolean'
  min?: number
  max?: number
  step?: number
  integer?: boolean
  hint: string
}

/** UI guardrails; host schema remains authoritative for persisted values. */
const EDITABLE_CONFIG_SPECS: readonly EditableConfigSpec[] = [
  { key: 'showInSidebar', kind: 'boolean', hint: '在左侧边栏显示「主题记忆」入口；关闭后仍可在插件详情页打开面板' },
  { key: 'totalBudget', kind: 'number', min: 0, step: 1, integer: true, hint: '注入总 token 预算' },
  { key: 'topK', kind: 'number', min: 0, max: 4, step: 1, integer: true, hint: '每轮注入条目上限（≤4）' },
  { key: 'perTopicBudget', kind: 'number', min: 0, step: 1, integer: true, hint: '单条目截断 token 数' },
  { key: 'matchThreshold', kind: 'number', min: 0, max: 1, step: 0.01, hint: '注入分数阈值（见统计 tab near-miss 分桶）' },
  { key: 'injectMode', kind: 'string', hint: 'pointer=只给指引链接，digest=正文摘要' },
  { key: 'graphDepth', kind: 'number', min: 0, step: 1, integer: true, hint: 'depends 图扩展跳数；0 关闭' },
  { key: 'recencyWindowDays', kind: 'number', min: 0, step: 1, integer: true, hint: '近期加权的天数窗口' },
  { key: 'usageBoost', kind: 'number', min: 0, max: 0.2, step: 0.01, hint: '使用加成；0 关闭，上限 0.2' },
  { key: 'injectDedup', kind: 'boolean', hint: '跳过同一会话已注入条目' },
  { key: 'suppressEcho', kind: 'boolean', hint: '跳过当前会话自身蒸馏内容的回声注入' },
  { key: 'zeroOpenDecay', kind: 'boolean', hint: '零打开高频条目降权' },
]

const EDITABLE_CONFIG_KEY_SET: ReadonlySet<string> = new Set(EDITABLE_CONFIG_KEYS)
const GRID_EDITABLE_SPECS: readonly EditableConfigSpec[] = EDITABLE_CONFIG_SPECS.filter(spec => spec.key !== 'showInSidebar')

interface ConfigKeyRow {
  key: string
  displayKey: string
  type: 'string' | 'number' | 'boolean'
  defaultValue: ConfigPrimitive
  value: ConfigPrimitive
  choices: readonly string[] | null
  group?: string | null
  warning?: string | null
}

interface ConfigData {
  keyCount: number
  keys: ConfigKeyRow[]
}

interface ConfigChange {
  key: EditableConfigKey
  value: ConfigPrimitive
  type: EditableConfigSpec['kind']
}

type ConfigTabContext = TabContext

function isConfigRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isConfigPrimitive(value: unknown): value is ConfigPrimitive {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

function configDisplayKey(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

/** Decode the T6 config route without trusting arbitrary RPC data into controls. */
export function parseConfigData(input: unknown): ConfigData | null {
  if (!isConfigRecord(input) || !Array.isArray(input.keys)) return null
  const keys: ConfigKeyRow[] = []
  for (const candidate of input.keys) {
    if (!isConfigRecord(candidate)) return null
    const key = candidate.key
    const type = candidate.type
    const defaultValue = candidate.defaultValue
    const value = candidate.value
    if (typeof key !== 'string' || (type !== 'string' && type !== 'number' && type !== 'boolean')) return null
    if (!isConfigPrimitive(defaultValue) || !isConfigPrimitive(value)) return null
    if (typeof defaultValue !== type || typeof value !== type) return null
    const rawChoices = candidate.choices
    if (rawChoices !== null && rawChoices !== undefined) {
      if (!Array.isArray(rawChoices) || !rawChoices.every(choice => typeof choice === 'string')) return null
    }
    keys.push({
      key,
      displayKey: typeof candidate.displayKey === 'string' ? candidate.displayKey : configDisplayKey(key),
      type,
      defaultValue,
      value,
      choices: rawChoices == null ? null : [...rawChoices] as string[],
      group: typeof candidate.group === 'string' ? candidate.group : null,
      warning: typeof candidate.warning === 'string' ? candidate.warning : null,
    })
  }
  if (keys.length === 0 || configCandidateCount(input.keyCount) !== keys.length) return null
  return { keyCount: keys.length, keys }
}

function configCandidateCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

function configFormatValue(value: ConfigPrimitive): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'string') return value === '' ? "''" : value
  return String(value)
}

function draftsFromData(data: ConfigData): Record<string, ConfigDraftValue> {
  const drafts: Record<string, ConfigDraftValue> = {}
  for (const spec of EDITABLE_CONFIG_SPECS) {
    const row = data.keys.find(candidate => candidate.key === spec.key)
    if (row === undefined || row.type !== spec.kind) continue
    drafts[spec.key] = spec.kind === 'number' ? String(row.value) : row.value as ConfigDraftValue
  }
  return drafts
}

function draftMatchesServerValue(spec: EditableConfigSpec, draft: ConfigDraftValue, row: ConfigKeyRow): boolean {
  if (row.type !== spec.kind) return false
  if (spec.kind === 'number') {
    if (typeof draft !== 'string' || draft.trim() === '') return false
    const value = Number(draft)
    return Number.isFinite(value) && value === row.value
  }
  return draft === row.value
}

/** Keep rejected drafts, but clear keys the host now reports as already applied. */
export function reconcileConfigDrafts(
  data: ConfigData,
  drafts: Readonly<Record<string, ConfigDraftValue>>,
  dirtyKeys: ReadonlySet<string>,
): { drafts: Record<string, ConfigDraftValue>; dirtyKeys: ReadonlySet<string>; confirmed: ConfigKeyRow[] } {
  const nextDrafts = draftsFromData(data)
  const nextDirty = new Set<string>()
  const confirmed: ConfigKeyRow[] = []
  for (const key of dirtyKeys) {
    const spec = EDITABLE_CONFIG_SPECS.find(candidate => candidate.key === key)
    const row = data.keys.find(candidate => candidate.key === key)
    const draft = drafts[key]
    if (spec !== undefined && row !== undefined && draft !== undefined && draftMatchesServerValue(spec, draft, row)) {
      confirmed.push(row)
      continue
    }
    nextDirty.add(key)
    if (draft !== undefined) nextDrafts[key] = draft
  }
  return { drafts: nextDrafts, dirtyKeys: nextDirty, confirmed }
}

function validateDraft(
  spec: EditableConfigSpec,
  raw: ConfigDraftValue,
  row: ConfigKeyRow | undefined,
): { ok: true; value: ConfigPrimitive } | { ok: false; error: string } {
  const label = configDisplayKey(spec.key)
  if (row === undefined) return { ok: false, error: `${label} 不在 config 路由返回中` }
  if (row.type !== spec.kind) return { ok: false, error: `${label} 类型与 config 路由不一致` }
  if (spec.kind === 'boolean') {
    return typeof raw === 'boolean' ? { ok: true, value: raw } : { ok: false, error: `${label} 需要 on|off` }
  }
  if (spec.kind === 'string') {
    if (row.choices === null || !row.choices.includes(raw as string)) {
      return { ok: false, error: `${label} 取值 ${row.choices?.join('|') ?? '无效'}` }
    }
    return { ok: true, value: raw as string }
  }
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, error: `${label} 需要数值` }
  const value = Number(raw)
  if (!Number.isFinite(value)) return { ok: false, error: `${label} 需要有限数值` }
  if (spec.integer && !Number.isSafeInteger(value)) return { ok: false, error: `${label} 需要安全整数` }
  if (spec.min !== undefined && value < spec.min) return { ok: false, error: `${label} 不能小于 ${spec.min}` }
  if (spec.max !== undefined && value > spec.max) return { ok: false, error: `${label} 不能大于 ${spec.max}` }
  return { ok: true, value }
}

/** Build only changed, whitelisted, typed `set` operations in stable key order. */
export function buildConfigChanges(
  data: ConfigData,
  drafts: Readonly<Record<string, ConfigDraftValue>>,
  dirtyKeys: ReadonlySet<string>,
): ConfigChange[] {
  const changes: ConfigChange[] = []
  for (const spec of EDITABLE_CONFIG_SPECS) {
    if (!dirtyKeys.has(spec.key)) continue
    const row = data.keys.find(candidate => candidate.key === spec.key)
    const parsed = validateDraft(spec, drafts[spec.key] as ConfigDraftValue, row)
    if (!parsed.ok) throw new Error(parsed.error)
    if (parsed.value !== row?.value) changes.push({ key: spec.key, value: parsed.value, type: spec.kind })
  }
  return changes
}

function assertSafeChange(change: ConfigChange): void {
  const spec = EDITABLE_CONFIG_SPECS.find(candidate => candidate.key === change.key)
  if (spec === undefined || spec.kind !== change.type || typeof change.value !== spec.kind) {
    throw new Error(`拒绝写入非白名单或类型不匹配的配置键：${String(change.key)}`)
  }
  if (spec.kind === 'number') {
    const value = change.value as number
    if (!Number.isFinite(value) || (spec.integer && !Number.isSafeInteger(value))) throw new Error(`${configDisplayKey(spec.key)} 数值无效`)
    if (spec.min !== undefined && value < spec.min) throw new Error(`${configDisplayKey(spec.key)} 小于下限`)
    if (spec.max !== undefined && value > spec.max) throw new Error(`${configDisplayKey(spec.key)} 大于上限`)
  }
  if (spec.kind === 'string' && !['pointer', 'digest'].includes(change.value as string)) {
    throw new Error('inject-mode 取值 pointer|digest')
  }
}

function configErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function settingsRevision(connection: PanelConnection): Promise<number> {
  const result = await connection.rpc.call('/api', 'settings/describe', { args: [] })
  if (!result.ok) throw new Error(result.error.message)
  if (!isConfigRecord(result.value) || result.value.writable !== true || !Array.isArray(result.value.namespaces)) {
    throw new Error('宿主设置当前不可写')
  }
  const namespace = result.value.namespaces.find(candidate =>
    isConfigRecord(candidate) && candidate.ns === SETTINGS_NAMESPACE)
  if (!isConfigRecord(namespace) || typeof namespace.revision !== 'number' || !Number.isFinite(namespace.revision)) {
    throw new Error(`宿主未暴露 ${SETTINGS_NAMESPACE} 设置命名空间`)
  }
  return namespace.revision
}

/**
 * Write all changed keys in one host mutation. ConfigFormController.mutate
 * queues one mutation request; without expectedRevision the first save may not
 * carry a revision fence. The raw settings-wire fallback mirrors the
 * describe → mutate sequence and passes the observed revision explicitly.
 */
export async function writeConfigChanges(
  ctx: ConfigTabContext,
  connection: PanelConnection,
  changes: readonly ConfigChange[],
): Promise<void> {
  for (const change of changes) assertSafeChange(change)
  if (changes.length === 0) return

  const ops: ConfigSettingOp[] = changes.map(change => ({
    op: 'set',
    path: [change.key],
    value: change.value,
  }))
  const configForms = ctx.configForms
  if (configForms !== undefined && typeof configForms.get === 'function') {
    const form = configForms.get(SETTINGS_NAMESPACE)
    if (form != null && typeof form.mutate === 'function') {
      if (!await form.mutate(ops)) {
        throw new Error(`宿主拒绝写入：${changes.map(change => configDisplayKey(change.key)).join('、')}`)
      }
      ctx.onConfigWritten?.(changes)
      return
    }
  }

  const revision = await settingsRevision(connection)
  const result = await connection.rpc.call('/api', 'settings/mutate', {
    args: [SETTINGS_NAMESPACE, ops, revision],
  })
  if (!result.ok) throw new Error(result.error.message)
  if (!isConfigRecord(result.value) || typeof result.value.revision !== 'number' || !Number.isFinite(result.value.revision)) {
    throw new Error('settings/mutate 响应缺少 revision')
  }
  ctx.onConfigWritten?.(changes)
}

function applyChangesToData(data: ConfigData, changes: readonly ConfigChange[]): ConfigData {
  const values = new Map<string, ConfigPrimitive>(changes.map(change => [change.key, change.value]))
  return {
    ...data,
    // A freshly written legal value clears the row's server warning — keeping
    // it would keep claiming the key "已回退默认值" until the next refresh.
    keys: data.keys.map(row => values.has(row.key) ? { ...row, value: values.get(row.key)!, warning: null } : row),
  }
}

/** Scoped prototype styles; injected here so T11 needs no shared-file edit. */
const CONFIG_CSS = `
.tmm-panel .tmm-config{max-width:720px;display:flex;flex-direction:column;gap:16px}
.tmm-panel .tmm-config-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--tmm-text-dim);font-size:12px}
.tmm-panel .tmm-config-note{padding:10px 12px;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius-sm);background:var(--tmm-bg-elev);color:var(--tmm-text-dim);font-size:12px}
.tmm-panel .tmm-config-card{border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);background:var(--tmm-bg-elev);padding:18px}
.tmm-panel .tmm-config-card + .tmm-config-card{margin-top:0}
.tmm-panel .tmm-config-title{display:flex;align-items:center;gap:8px;margin-bottom:14px;color:var(--tmm-text);font-size:14px;font-weight:600}
.tmm-panel .tmm-config-title svg{color:var(--tmm-accent)}
.tmm-panel .tmm-config-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 28px}
.tmm-panel .tmm-config-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.tmm-panel .tmm-config-label{display:flex;align-items:center;gap:8px;color:var(--tmm-text-dim);font-size:12px}
.tmm-panel .tmm-config-label code{padding:1px 7px;border-radius:4px;background:var(--tmm-bg);color:var(--tmm-text);font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.tmm-panel .tmm-config-default{color:var(--tmm-text-faint);font:11px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.tmm-panel .tmm-config-input{width:100%;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius-sm);background:var(--tmm-bg);color:var(--tmm-text);padding:7px 10px;font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.tmm-panel .tmm-config-input:focus{outline:none;border-color:var(--tmm-accent)}
.tmm-panel .tmm-config-input:disabled,.tmm-panel .tmm-config-switch:disabled{opacity:.55;cursor:wait}
.tmm-panel .tmm-config-hint{color:var(--tmm-text-faint);font-size:11px}
.tmm-panel .tmm-config-switch{position:relative;width:38px;height:20px;border:1px solid var(--tmm-border);border-radius:999px;background:var(--tmm-bg);cursor:pointer;transition:background .15s,border-color .15s}
.tmm-panel .tmm-config-switch::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--tmm-text-dim);transition:left .15s,background .15s}
.tmm-panel .tmm-config-switch.is-on{border-color:var(--tmm-accent);background:var(--tmm-accent-soft)}
.tmm-panel .tmm-config-switch.is-on::after{left:20px;background:var(--tmm-accent)}
.tmm-panel .tmm-config-savebar{display:flex;align-items:center;gap:12px;margin-top:16px;padding-top:14px;border-top:1px solid var(--tmm-border)}
.tmm-panel .tmm-config-save{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:var(--tmm-radius-sm);background:var(--tmm-accent);color:#fff;padding:8px 20px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.tmm-panel .tmm-config-save:hover:not(:disabled){filter:brightness(1.1)}
.tmm-panel .tmm-config-save:disabled{cursor:not-allowed;opacity:.45}
.tmm-panel .tmm-config-message{color:var(--tmm-text-dim);font-size:12px}
.tmm-panel .tmm-config-message.is-error{color:#ff6b7a}
.tmm-panel .tmm-config-message.is-saved{color:#54d68a}
.tmm-panel .tmm-config-table-wrap{overflow-x:auto}
.tmm-panel .tmm-config-table{width:100%;border-collapse:collapse;font-size:12px}
.tmm-panel .tmm-config-table th{padding:7px 10px;border-bottom:1px solid var(--tmm-border);color:var(--tmm-text-faint);font-size:11px;font-weight:500;letter-spacing:.5px;text-align:left}
.tmm-panel .tmm-config-table td{padding:7px 10px;border-bottom:1px solid var(--tmm-border);color:var(--tmm-text-dim);vertical-align:top}
.tmm-panel .tmm-config-table tr:hover td{background:var(--tmm-bg-hover)}
.tmm-panel .tmm-config-table td:first-child{color:var(--tmm-text);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.tmm-panel .tmm-config-table code{color:var(--tmm-accent);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.tmm-panel .tmm-config-choices{display:block;margin-top:2px;color:var(--tmm-text-faint);font-size:10px}
.tmm-panel .tmm-config-interface-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.tmm-panel .tmm-config-interface-meta{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 200px}
.tmm-panel .tmm-config-interface-actions{display:flex;align-items:center;gap:10px;flex:none;flex-wrap:wrap}
.tmm-panel .tmm-config-open{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius-sm);background:var(--tmm-bg);color:var(--tmm-text);padding:5px 12px;font:inherit;font-size:12px;cursor:pointer}
.tmm-panel .tmm-config-open:hover{border-color:var(--tmm-accent);color:var(--tmm-accent)}
.tmm-panel .tmm-config-details-summary{display:flex;align-items:center;gap:8px;cursor:pointer;color:var(--tmm-text);font-size:13px;font-weight:600;list-style:none}
.tmm-panel .tmm-config-details-summary::-webkit-details-marker{display:none}
.tmm-panel .tmm-config-details[open] .tmm-config-details-summary{margin-bottom:12px}
.tmm-panel.tmm-embedded{height:auto;overflow:visible;background:transparent}
.tmm-panel.tmm-embedded .tmm-config{max-width:none;gap:12px}
.tmm-panel.tmm-embedded .tmm-config-card{padding:14px 16px}
.tmm-panel.tmm-embedded .tmm-config-form{grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px 20px}
@media(max-width:720px){.tmm-panel .tmm-config-form{grid-template-columns:1fr}.tmm-panel .tmm-config-savebar{align-items:flex-start;flex-direction:column}}
`

function readSidebarVisibleFromForms(ctx: ConfigTabContext): boolean | undefined {
  const form = ctx.configForms?.get?.(SETTINGS_NAMESPACE)
  const snap = form?.getSnapshot?.()
  if (snap === undefined || snap.status === 'error' || snap.value === undefined) return undefined
  if (typeof snap.value.showInSidebar === 'boolean') return snap.value.showInSidebar
  return true
}

/** Body of the 配置 tab: real route data, safe form writes, full read-only table. */
function createConfigTabBody(
  ctx: ConfigTabContext,
  props: {
    tab: TabRegistration
    connection: PanelConnection
    embedded?: boolean
    onOpenPanel?: () => void
  },
) {
  const h = ctx.h
  const React = ctx.React
  const tab = props.tab
  const embedded = props.embedded === true
  const initialSidebar = readSidebarVisibleFromForms(ctx) ?? true
  const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
  const [drafts, setDrafts] = React.useState<Record<string, ConfigDraftValue>>({})
  const [dirtyKeys, setDirtyKeys] = React.useState<ReadonlySet<string>>(new Set())
  const [saveStatus, setSaveStatus] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveMessage, setSaveMessage] = React.useState('')
  const [sidebarVisible, setSidebarVisible] = React.useState<boolean>(initialSidebar)
  const [sidebarStatus, setSidebarStatus] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [sidebarMessage, setSidebarMessage] = React.useState('')
  const mounted = React.useRef(true)
  const requestSeq = React.useRef(0)
  const saving = React.useRef(false)
  const sidebarSaving = React.useRef(false)
  const draftsRef = React.useRef(drafts)
  const dirtyRef = React.useRef(dirtyKeys)
  const dataRef = React.useRef<ConfigData | undefined>(undefined)
  draftsRef.current = drafts
  dirtyRef.current = dirtyKeys

  async function refresh(): Promise<boolean> {
    const seq = ++requestSeq.current
    setState({ status: 'loading' })
    try {
      const data = parseConfigData(await ctx.fetchPanelData(props.connection, tab.endpoint))
      if (data === null) throw new Error('config 路由数据格式不完整')
      if (mounted.current && seq === requestSeq.current) {
        const reconciled = reconcileConfigDrafts(data, draftsRef.current, dirtyRef.current)
        dataRef.current = data
        draftsRef.current = reconciled.drafts
        dirtyRef.current = reconciled.dirtyKeys
        setDrafts(reconciled.drafts)
        setDirtyKeys(reconciled.dirtyKeys)
        const liveSidebar = readSidebarVisibleFromForms(ctx)
        const rowSidebar = data.keys.find(row => row.key === 'showInSidebar')?.value
        if (liveSidebar !== undefined) setSidebarVisible(liveSidebar)
        else if (typeof rowSidebar === 'boolean') setSidebarVisible(rowSidebar)
        setState({ status: 'ready', data })
        return true
      }
    } catch (error) {
      if (mounted.current && seq === requestSeq.current) {
        setState({ status: 'error', error: configErrorMessage(error) })
      }
    }
    return false
  }

  React.useEffect(() => {
    mounted.current = true
    void refresh()
    const form = ctx.configForms?.get?.(SETTINGS_NAMESPACE)
    const unsubscribe = form?.subscribe?.(() => {
      if (!mounted.current) return
      const live = readSidebarVisibleFromForms(ctx)
      if (live !== undefined) setSidebarVisible(live)
    })
    return () => {
      mounted.current = false
      requestSeq.current += 1
      unsubscribe?.()
    }
  }, [])

  React.useEffect(() => {
    const doc = (globalThis as { document?: {
      head: { append(node: unknown): void }
      createElement(tag: string): { dataset: Record<string, string>; textContent: string; remove(): void }
    } }).document
    if (doc === undefined) return
    const style = doc.createElement('style')
    style.dataset.plugin = 'topics-memory-config'
    style.textContent = CONFIG_CSS
    doc.head.append(style)
    return () => { style.remove() }
  }, [])

  function changeDraft(key: EditableConfigKey, value: ConfigDraftValue): void {
    const nextDrafts = { ...draftsRef.current, [key]: value }
    const nextDirty = new Set(dirtyRef.current)
    nextDirty.add(key)
    draftsRef.current = nextDrafts
    dirtyRef.current = nextDirty
    setDrafts(nextDrafts)
    setDirtyKeys(nextDirty)
    setSaveStatus('idle')
    setSaveMessage('')
  }

  async function save(): Promise<void> {
    if (saving.current || state.status !== 'ready') return
    const data = state.data as ConfigData
    let changes: ConfigChange[]
    try {
      changes = buildConfigChanges(data, draftsRef.current, dirtyRef.current)
    } catch (error) {
      setSaveStatus('error')
      setSaveMessage(configErrorMessage(error))
      return
    }
    if (changes.length === 0) {
      dirtyRef.current = new Set()
      setDirtyKeys(new Set())
      setSaveStatus('idle')
      setSaveMessage('没有需要保存的修改')
      return
    }
    saving.current = true
    setSaveStatus('saving')
    setSaveMessage(`正在写入 ${changes.length} 项…`)
    try {
      await writeConfigChanges(ctx, props.connection, changes)
      if (!mounted.current) return
      const nextData = applyChangesToData(data, changes)
      const nextDirty = new Set<string>()
      dataRef.current = nextData
      dirtyRef.current = nextDirty
      setState({ status: 'ready', data: nextData })
      setDirtyKeys(nextDirty)
      setSaveStatus('saved')
      setSaveMessage(`已写入 ${changes.length} 项：${changes.map(change => configDisplayKey(change.key)).join('、')}`)
    } catch (error) {
      if (mounted.current) {
        const submittedKeys = changes.map(change => configDisplayKey(change.key)).join('、')
        const failure = `${configErrorMessage(error)}；本次提交键：${submittedKeys}`
        setSaveStatus('error')
        setSaveMessage(`${failure}；正在刷新核对…`)
        const refreshed = await refresh()
        if (mounted.current) {
          const hostValues = refreshed
            ? changes.map(change => {
              const row = dataRef.current?.keys.find(candidate => candidate.key === change.key)
              return `${configDisplayKey(change.key)}=${row === undefined ? '未知' : configFormatValue(row.value)}`
            }).join('、')
            : ''
          setSaveMessage(`${failure}；${refreshed ? `已刷新核对（宿主当前值：${hostValues}）` : '刷新核对失败'}`)
        }
      }
    } finally {
      saving.current = false
    }
  }

  async function toggleSidebar(): Promise<void> {
    if (sidebarSaving.current) return
    const next = !sidebarVisible
    sidebarSaving.current = true
    setSidebarStatus('saving')
    setSidebarMessage(next ? '正在显示左侧边栏入口…' : '正在隐藏左侧边栏入口…')
    try {
      await writeConfigChanges(ctx, props.connection, [{ key: 'showInSidebar', value: next, type: 'boolean' }])
      if (!mounted.current) return
      setSidebarVisible(next)
      setDrafts({ ...draftsRef.current, showInSidebar: next })
      if (dataRef.current !== undefined) {
        const nextData = applyChangesToData(dataRef.current, [{ key: 'showInSidebar', value: next, type: 'boolean' }])
        dataRef.current = nextData
        setState({ status: 'ready', data: nextData })
      }
      setSidebarStatus('saved')
      setSidebarMessage(next ? '已显示在左侧边栏' : '已从左侧边栏隐藏')
    } catch (error) {
      if (!mounted.current) return
      const live = readSidebarVisibleFromForms(ctx)
      if (live !== undefined) setSidebarVisible(live)
      setSidebarStatus('error')
      setSidebarMessage(`保存失败：${configErrorMessage(error)}`)
    } finally {
      sidebarSaving.current = false
    }
  }

  const sidebarMsgClass = sidebarStatus === 'error'
    ? 'tmm-config-message is-error'
    : sidebarStatus === 'saved' ? 'tmm-config-message is-saved' : 'tmm-config-message'
  const interfaceCard = h('section', { className: 'tmm-config-card', 'aria-labelledby': 'tmm-config-interface-title' },
    h('div', { className: 'tmm-config-interface-row' },
      h('div', { className: 'tmm-config-interface-meta' },
        h('label', { className: 'tmm-config-label', id: 'tmm-config-interface-title', htmlFor: 'tmm-config-showInSidebar' },
          h('code', null, 'show-in-sidebar'),
          h('span', { className: 'tmm-config-default' }, '默认 on'),
        ),
        h('span', { className: 'tmm-config-hint' }, '在左侧边栏显示「主题记忆」入口；关闭后仍可在此打开面板'),
        sidebarMessage === '' ? null : h('span', {
          className: sidebarMsgClass,
          role: sidebarStatus === 'error' ? 'alert' : 'status',
        }, sidebarMessage),
      ),
      h('div', { className: 'tmm-config-interface-actions' },
        typeof props.onOpenPanel === 'function'
          ? h('button', {
              type: 'button',
              className: 'tmm-config-open',
              onClick: () => { props.onOpenPanel?.() },
            }, '打开主题记忆面板')
          : null,
        h('button', {
          id: 'tmm-config-showInSidebar',
          type: 'button',
          role: 'switch',
          'aria-checked': sidebarVisible ? 'true' : 'false',
          'aria-label': 'show-in-sidebar',
          className: `tmm-config-switch${sidebarVisible ? ' is-on' : ''}`,
          disabled: sidebarStatus === 'saving',
          onClick: () => { void toggleSidebar() },
        }),
      ),
    ),
  )

  const statusText = state.status === 'loading'
    ? '加载中…'
    : state.status === 'ready' ? '数据已加载' : '刷新失败'
  const toolbar = h('div', { className: 'tmm-config-toolbar' },
    h('span', { className: `tmm-load-state tmm-load-state-${state.status}` }, statusText),
    h('button', {
      type: 'button',
      className: 'tmm-refresh',
      disabled: state.status === 'loading' || saveStatus === 'saving',
      onClick: () => { void refresh() },
    }, ctx.strokeIcon(14, [['path', { d: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7' }]]), '刷新'),
  )

  const messageClass = saveStatus === 'error'
    ? 'tmm-config-message is-error'
    : saveStatus === 'saved' ? 'tmm-config-message is-saved' : 'tmm-config-message'

  if (state.status !== 'ready') {
    const note = state.status === 'loading'
      ? '加载中…'
      : state.error ?? '未知错误'
    return h('div', { className: 'tmm-config' },
      interfaceCard,
      toolbar,
      h('div', { className: 'tmm-placeholder' },
        embedded ? null : h('h2', { className: 'tmm-placeholder-title' }, tab.title),
        h('p', { className: 'tmm-placeholder-note' }, note),
        saveMessage === '' ? null : h('span', {
          className: messageClass, role: saveStatus === 'error' ? 'alert' : 'status',
        }, saveMessage),
      ),
    )
  }

  const data = state.data as ConfigData
  const editableRows = GRID_EDITABLE_SPECS
    .map(spec => ({ spec, row: data.keys.find(row => row.key === spec.key) }))
    .filter((entry): entry is { spec: EditableConfigSpec; row: ConfigKeyRow } => entry.row !== undefined)
  const readOnlyRows = data.keys.filter(row => !EDITABLE_CONFIG_KEY_SET.has(row.key))
  const warningCount = data.keys.filter(row => row.warning != null).length

  const readOnlyTable = h('div', { className: 'tmm-config-table-wrap' },
    h('table', { className: 'tmm-config-table' },
      h('thead', null, h('tr', null,
        h('th', null, '键名'),
        h('th', null, '类型'),
        h('th', null, '默认值'),
        h('th', null, '当前值'),
      )),
      h('tbody', null, ...readOnlyRows.map(row => h('tr', { key: row.key },
        h('td', null, row.displayKey),
        h('td', null, row.type,
          row.choices === null ? null : h('span', { className: 'tmm-config-choices' }, row.choices.map(choice => choice === '' ? "''" : choice).join(' | ')),
        ),
        h('td', null, h('code', null, configFormatValue(row.defaultValue))),
        h('td', null, h('code', null, configFormatValue(row.value)),
          row.warning == null ? null : h('span', { className: 'tmm-config-choices' }, row.warning)),
      ))),
    ),
  )

  return h('div', { className: 'tmm-config' },
    interfaceCard,
    toolbar,
    h('div', { className: 'tmm-config-note' },
      `共 ${data.keyCount} 键；${EDITABLE_CONFIG_KEYS.length} 个安全键可编辑，其余只读。`,
      warningCount === 0 ? '' : ` ${warningCount} 个异常配置键已回退默认值。`,
      ' repo / autoInject 等运行设置保持只读。',
    ),
    h('section', { className: 'tmm-config-card', 'aria-labelledby': 'tmm-config-editable-title' },
      h('h3', { className: 'tmm-config-title', id: 'tmm-config-editable-title' },
        ctx.strokeIcon(14, [
          ['circle', { cx: 12, cy: 12, r: 3 }],
          ['path', { d: 'M12 5v2M12 17v2M5 12h2M17 12h2' }],
        ]),
        '常用键（可编辑）',
      ),
      h('div', { className: 'tmm-config-form' },
        ...editableRows.map(({ spec, row }) => {
          const value = drafts[spec.key]
          const label = h('label', { className: 'tmm-config-label', htmlFor: `tmm-config-${spec.key}` },
            h('code', null, row.displayKey),
            h('span', { className: 'tmm-config-default' }, `默认 ${configFormatValue(row.defaultValue)}`),
          )
          let control: unknown
          if (spec.kind === 'boolean') {
            control = h('button', {
              id: `tmm-config-${spec.key}`,
              type: 'button',
              role: 'switch',
              'aria-checked': value === true ? 'true' : 'false',
              'aria-label': row.displayKey,
              className: `tmm-config-switch${value === true ? ' is-on' : ''}`,
              disabled: saveStatus === 'saving',
              onClick: () => changeDraft(spec.key, value !== true),
            })
          } else if (spec.kind === 'string') {
            control = h('select', {
              id: `tmm-config-${spec.key}`,
              className: 'tmm-config-input',
              value: String(value ?? row.value),
              disabled: saveStatus === 'saving',
              onChange: (event: { target: { value: string } }) => changeDraft(spec.key, event.target.value),
            }, ...(row.choices ?? []).map(choice => h('option', { key: choice, value: choice }, choice)))
          } else {
            control = h('input', {
              id: `tmm-config-${spec.key}`,
              className: 'tmm-config-input',
              type: 'number',
              value: String(value ?? row.value),
              min: spec.min,
              max: spec.max,
              step: spec.step,
              disabled: saveStatus === 'saving',
              onChange: (event: { target: { value: string } }) => changeDraft(spec.key, event.target.value),
            })
          }
          return h('div', { className: 'tmm-config-field', key: spec.key },
            label,
            control,
            h('span', { className: 'tmm-config-hint' },
              row.warning == null
                ? dirtyKeys.has(spec.key) || saveStatus === 'error'
                  ? `宿主当前 ${configFormatValue(row.value)}；${spec.hint}`
                  : spec.hint
                : `${row.warning}；${spec.hint}`),
          )
        }),
      ),
      h('div', { className: 'tmm-config-savebar' },
        h('button', {
          type: 'button',
          className: 'tmm-config-save',
          disabled: dirtyKeys.size === 0 || saveStatus === 'saving',
          onClick: () => { void save() },
        }, ctx.strokeIcon(14, [
          ['path', { d: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z' }],
          ['path', { d: 'M17 21v-8H7v8M7 3v5h8' }],
        ]), saveStatus === 'saving' ? '保存中…' : '保存修改'),
        saveMessage === '' ? null : h('span', { className: messageClass, role: saveStatus === 'error' ? 'alert' : 'status' }, saveMessage),
      ),
    ),
    embedded
      ? h('section', { className: 'tmm-config-card', 'aria-labelledby': 'tmm-config-readonly-title' },
          h('details', { className: 'tmm-config-details' },
            h('summary', { className: 'tmm-config-details-summary', id: 'tmm-config-readonly-title' },
              ctx.strokeIcon(14, [['path', { d: 'M3 5h18M3 12h18M3 19h18' }]]),
              `其余键（只读，${readOnlyRows.length}）`,
            ),
            readOnlyTable,
          ),
        )
      : h('section', { className: 'tmm-config-card', 'aria-labelledby': 'tmm-config-readonly-title' },
          h('h3', { className: 'tmm-config-title', id: 'tmm-config-readonly-title' },
            ctx.strokeIcon(14, [['path', { d: 'M3 5h18M3 12h18M3 19h18' }]]),
            `其余键（只读，${readOnlyRows.length}）`,
          ),
          readOnlyTable,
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
    note: '全部配置键的默认值、当前值与类型；安全白名单经宿主设置服务写回，其余只读。',
    endpoint: 'config',
    render: props => createConfigTabBody(ctx as ConfigTabContext, props),
  }
}
