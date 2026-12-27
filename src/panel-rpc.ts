/**
 * Host-side exact `/api` routes for the web panel (T6 切片②).
 *
 * Five read-only endpoints reuse the live BundleStore / TopicsService / ilog
 * pure aggregates / viz builder / pipeline ledger created by the plugin. The
 * Connection caller posts a `client-request` envelope, so each handler mirrors
 * the registry precedent: validate the envelope and method, then answer with a
 * correlated `server-response` envelope.
 *
 * Exact routes ride the `/api` channel's Host/Origin and authentication fence
 * but bypass the Gateway access check — only the owner principal reaches them
 * (deepseek-harness-pr packages/client/connection/src/rpc-host.ts:143-186;
 * third-party precedent @aiwayds/dsh-subagent-registry src/presets-rpc.ts).
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only side-effect import: dsh-client-connection augments the cordis
// Context with `ctx.connection`, whose `fetch.register` is the exact-route
// registrar this module drives. The runtime schema is imported lazily below,
// matching the registry precedent and avoiding a hard runtime dependency.
import type {} from '@deepseek-ai/dsh-client-connection'
import type { BundleStore } from './store.ts'
import type { TopicsService } from './service.ts'
import {
  aggregateOpenPanel,
  aggregateStats,
  aggregateUsage,
  aggregateZeroOpen,
  USAGE_WINDOW_DAYS,
} from './ilog.ts'
import { aggregateUptake } from './uptake.ts'
import { buildGraph } from './viz.ts'
import {
  CONFIG_CHOICES,
  CONFIG_DEFAULTS,
  CONFIG_KEYS,
  displayKey,
  type ConfigKey,
  type TopicsConfigValue,
} from './config.ts'
import {
  PIPELINE_EVENT_KINDS,
  readPipelineEvents,
  summarizePipelineEvents,
} from './pipeline-events.ts'

/** Path prefix every panel endpoint lives under. */
export const PANEL_API_PREFIX = '/api/topics-memory'

/** Endpoints the panel's five data tabs read. */
export const PANEL_ENDPOINTS = ['topics', 'stats', 'graph', 'pipeline', 'config'] as const

export type PanelEndpoint = (typeof PANEL_ENDPOINTS)[number]

/** Live plugin data every route reads; no route owns a second store/service. */
export interface PanelRpcData {
  store: BundleStore
  service: TopicsService
  getConfig: () => TopicsConfigValue
}

/** The exact-route registrar slice of the connection service this module drives. */
interface ConnectionFetchRegistrar {
  fetch: {
    register(route: {
      path: string
      methods: readonly string[]
      requestBody: 'buffered'
      fetch(request: Request): Promise<Response>
    }): void
  }
}

class PanelRpcError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'PanelRpcError'
    this.code = code
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

interface ClientRequestEnvelope {
  type: 'client-request'
  rpcId: string
  method: string
  payload: unknown
}

interface ClientRequestSchema {
  safeParse(value: unknown):
    | { success: true; data: ClientRequestEnvelope }
    | { success: false }
}

let clientRequestSchemaPromise: Promise<ClientRequestSchema> | undefined

function loadClientRequestSchema(): Promise<ClientRequestSchema> {
  clientRequestSchemaPromise ??= import('@deepseek-ai/dsh-client-connection')
    .then(module => module.clientRequestSchema as ClientRequestSchema)
    .catch((error: unknown) => {
      clientRequestSchemaPromise = undefined
      throw error
    })
  return clientRequestSchemaPromise
}

/** Structural equivalent used when the optional host schema package is not resolvable. */
export function parseClientRequestFallback(raw: unknown, expectedMethod: string):
  | { success: true; data: ClientRequestEnvelope }
  | { success: false } {
  if (!isRecord(raw) || raw.type !== 'client-request' || typeof raw.rpcId !== 'string' || raw.rpcId.trim() === '') {
    return { success: false }
  }
  if (typeof raw.method !== 'string' || raw.method !== expectedMethod) return { success: false }
  return {
    success: true,
    data: { type: 'client-request', rpcId: raw.rpcId, method: raw.method, payload: raw.payload },
  }
}

let fallbackWarned = false

/**
 * Parse the client-request envelope. Only the optional-schema import is
 * fallible by design — a `safeParse` throw is a broken schema and must
 * surface as io_error instead of silently widening validation to the loose
 * structural fallback.
 */
async function parseClientRequest(
  raw: unknown,
  expectedMethod: string,
  onFallback?: (message: string) => void,
): Promise<ReturnType<typeof parseClientRequestFallback>> {
  let schema: ClientRequestSchema
  try {
    schema = await loadClientRequestSchema()
  } catch {
    if (!fallbackWarned) {
      fallbackWarned = true
      onFallback?.('clientRequestSchema 不可用，topics-memory 面板路由启用结构化兜底校验')
    }
    return parseClientRequestFallback(raw, expectedMethod)
  }
  return schema.safeParse(raw)
}

/** List/read endpoints take no arguments; `{}` is the client wrapper default. */
function requireEmptyPayload(payload: unknown): void {
  if (payload === null || payload === undefined) return
  if (isRecord(payload) && Object.keys(payload).length === 0) return
  throw new PanelRpcError('invalid_input', '该端点不接受参数')
}

/** `topics` is list-only unless the payload names an existing topic slug. */
function topicSlugOf(payload: unknown): string | undefined {
  if (payload === null || payload === undefined) return undefined
  if (!isRecord(payload)) throw new PanelRpcError('invalid_input', 'topics 参数必须是对象')
  for (const key of Object.keys(payload)) {
    if (key !== 'slug') throw new PanelRpcError('invalid_input', `未知 topics 参数：${key}`)
  }
  if (payload.slug === undefined) return undefined
  if (typeof payload.slug !== 'string' || payload.slug.trim() === '') {
    throw new PanelRpcError('invalid_input', 'slug 必须是非空字符串')
  }
  return payload.slug
}

function failureOf(error: unknown): { code: string; message: string; details: Record<string, never> } {
  if (error instanceof PanelRpcError) return { code: error.code, message: error.message, details: {} }
  return {
    code: 'io_error',
    message: error instanceof Error ? error.message : String(error),
    details: {},
  }
}

/** Optional UI grouping metadata surfaced alongside each config key. */
const CONFIG_KEY_GROUPS: Partial<Record<ConfigKey, string>> = {
  showInSidebar: 'interface',
}

/**
 * Register the five real-data routes. Fired through `ctx.inject(['connection'])`
 * in index.ts. A seam-less context skips registration; a real duplicate path
 * still throws from the connection registrar instead of shadowing a route.
 */
export function registerPanelRpc(ctx: Context, data: PanelRpcData): void {
  const connection = (ctx as unknown as { connection?: ConnectionFetchRegistrar }).connection
  if (connection?.fetch?.register === undefined) return

  const warn = (message: string): void => {
    try {
      const logger = (ctx as unknown as { logger?: { warn?: (m: string) => void; error?: (m: string) => void } }).logger
      const sink = logger?.warn ?? logger?.error
      sink?.call(logger, message)
    } catch {
      // contained — a missing/broken logger must not break the routes
    }
  }

  const handlers: Record<PanelEndpoint, (payload: unknown) => Promise<unknown>> = {
    topics: async (payload) => {
      const slug = topicSlugOf(payload)
      const [topics, backlinks] = await Promise.all([
        data.store.listTopics(),
        data.store.readBacklinks(),
      ])
      if (slug === undefined) return { topics, backlinks }
      if (!topics.some((topic) => topic.slug === slug)) {
        throw new PanelRpcError('not_found', `topic 不存在：${slug}`)
      }
      const topic = await data.store.readTopic(slug)
      if (topic === undefined) throw new PanelRpcError('not_found', `topic 不存在：${slug}`)
      const history = await data.service.history(slug)
      return { topic, backlinks: Object.hasOwn(backlinks, slug) ? backlinks[slug] ?? [] : [], history }
    },
    stats: async (payload) => {
      requireEmptyPayload(payload)
      const [injections, opens, uptake] = await Promise.all([
        data.store.readInjectionRecords(),
        data.store.readOpenRecords(),
        data.store.readUptakeRecords(),
      ])
      const summary = aggregateStats(injections)
      const now = Date.now()
      const usage = [...aggregateUsage(injections, opens, USAGE_WINDOW_DAYS, now).entries()]
        .map(([slug, signal]) => ({ slug, ...signal }))
        .sort((a, b) => b.hits - a.hits || b.opens - a.opens || a.slug.localeCompare(b.slug))
      const zeroOpen = [...aggregateZeroOpen(injections, opens, now).entries()]
        .map(([slug, count]) => ({ slug, injections: count }))
        .sort((a, b) => b.injections - a.injections || a.slug.localeCompare(b.slug))
      return {
        ...summary,
        openPanel: aggregateOpenPanel(injections, opens),
        uptake: aggregateUptake(injections, uptake),
        usage,
        zeroOpen,
        usageWindowDays: USAGE_WINDOW_DAYS,
        sourceCounts: { injections: injections.length, opens: opens.length },
      }
    },
    graph: async (payload) => {
      requireEmptyPayload(payload)
      const roster = await data.service.roster()
      const graph = buildGraph(roster)
      const conclusions = Object.fromEntries(roster.map((topic) => [topic.slug, topic.conclusion]))
      return { ...graph, conclusions }
    },
    pipeline: async (payload) => {
      requireEmptyPayload(payload)
      const [status, heartbeat, distillState, consolidateState, events] = await Promise.all([
        data.store.status(),
        data.store.readLaneHeartbeat(),
        data.store.readDistillState(),
        data.store.readConsolidateState(),
        readPipelineEvents(data.store.root, Number.MAX_SAFE_INTEGER),
      ])
      return {
        status,
        heartbeat,
        distillState: distillState ?? null,
        consolidateState: consolidateState ?? null,
        eventKinds: PIPELINE_EVENT_KINDS,
        ...summarizePipelineEvents(events),
      }
    },
    config: async (payload) => {
      requireEmptyPayload(payload)
      const current = data.getConfig()
      const keys = CONFIG_KEYS.map((key: ConfigKey) => {
        const defaultValue = CONFIG_DEFAULTS[key]
        const rawValue: unknown = current[key]
        const type = typeof defaultValue
        // An absent key (undefined) is "unset", not invalid: fall back to the
        // default silently. Only a present wrong-type / non-finite value warns,
        // otherwise optional keys would spam the panel with false alarms.
        const missing = rawValue === undefined
        const invalid = !missing
          && (typeof rawValue !== type || (type === 'number' && !Number.isFinite(rawValue)))
        const value = missing || invalid ? defaultValue : rawValue as string | number | boolean
        const choices = CONFIG_CHOICES[key] ?? (typeof defaultValue === 'boolean' ? ['on', 'off'] : null)
        return {
          key,
          displayKey: displayKey(key),
          type,
          defaultValue,
          value,
          choices,
          group: CONFIG_KEY_GROUPS[key] ?? 'general',
          warning: invalid ? `配置值类型无效或非有限，已回退默认值 ${displayKey(key)}=${String(defaultValue)}` : null,
        }
      })
      return {
        keyCount: CONFIG_KEYS.length,
        defaults: CONFIG_DEFAULTS,
        keys,
      }
    },
  }

  for (const endpoint of PANEL_ENDPOINTS) {
    const path = `${PANEL_API_PREFIX}/${endpoint}`
    const method = path.slice('/api/'.length)
    connection.fetch.register({
      path,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
          return Response.json({ error: 'unsupported_media_type' }, { status: 415 })
        }
        let raw: unknown
        try {
          raw = await request.json()
        } catch {
          return Response.json({ error: 'invalid_json' }, { status: 400 })
        }
        let rpcId = isRecord(raw) && typeof raw.rpcId === 'string' ? raw.rpcId : undefined
        try {
          const envelope = await parseClientRequest(raw, method, warn)
          if (!envelope.success || envelope.data.method !== method) {
            return Response.json({ error: 'invalid_rpc_envelope' }, { status: 400 })
          }
          rpcId = envelope.data.rpcId
          request.signal.throwIfAborted()
          const value = await handlers[endpoint](envelope.data.payload)
          return Response.json({ type: 'server-response', rpcId, result: { ok: true, value } })
        } catch (error) {
          return Response.json({
            type: 'server-response',
            rpcId,
            result: { ok: false, error: failureOf(error) },
          })
        }
      },
    })
  }
}
