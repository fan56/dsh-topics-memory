/**
 * Host-side exact `/api` route skeleton for the web panel (T5 切片①).
 *
 * The client half (src/client.ts) mounts the `topics-memory` navigation entry
 * and panel; its data tabs will read through these exact Connection Fetch
 * routes. 切片① only stands up the registration seam: every endpoint answers
 * 501 (not implemented), so the client can probe the wire without risking a
 * wrong-shaped payload while the data slices are pending.
 *
 * Exact routes ride the `/api` channel's Host/Origin and authentication fence
 * but bypass the Gateway access check — only the owner principal reaches them
 * (deepseek-harness-pr packages/client/connection/src/rpc-host.ts:143-186;
 * third-party precedent @aiwayds/dsh-subagent-registry src/presets-rpc.ts).
 * All endpoints take POST with a buffered body — the shape
 * `ctx.connection.rpc.call('/api', …)` produces — so the future client caller
 * needs no protocol change.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only side-effect import: dsh-client-connection augments the cordis
// Context with `ctx.connection`, whose `fetch.register` is the exact-route
// registrar this module drives. No runtime import — the host provides the
// service (same move as the dsh-skill type-import note in index.ts).
import type {} from '@deepseek-ai/dsh-client-connection'

/** Path prefix every panel endpoint lives under. */
export const PANEL_API_PREFIX = '/api/topics-memory'

/** Endpoints the panel's data tabs read; order mirrors the tab order (配置 tab rides the settings wire, not a route). */
export const PANEL_ENDPOINTS = ['topics', 'stats', 'graph', 'pipeline'] as const

export type PanelEndpoint = (typeof PANEL_ENDPOINTS)[number]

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

/**
 * Register the stub routes. Fired through `ctx.inject(['connection'], …)` in
 * index.ts: the service may mount after apply(). Two graceful skips, both
 * documented by the suite's mock contract (`inject: (_deps, cb) => cb({})`):
 * bare test harnesses fire inject callbacks immediately with a seam-less
 * context, and a host without the connection service has no `/api` channel to
 * register on — either way nothing consumes these routes, so skip instead of
 * failing activation. A REAL duplicate-path registration still throws loud
 * (connection service contract), so a second apply() on the same ctx fails
 * visibly instead of silently shadowing the first seam.
 */
export function registerPanelRpc(ctx: Context): void {
  const connection = (ctx as unknown as { connection?: ConnectionFetchRegistrar }).connection
  if (connection?.fetch?.register === undefined) return
  for (const endpoint of PANEL_ENDPOINTS) {
    const path = `${PANEL_API_PREFIX}/${endpoint}`
    connection.fetch.register({
      path,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch() {
        return Response.json(
          {
            error: 'not_implemented',
            endpoint: path,
            message: 'T5 切片①骨架：exact route 已注册，数据面未实现',
          },
          { status: 501 },
        )
      },
    })
  }
}
