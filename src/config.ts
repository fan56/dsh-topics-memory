/**
 * Plugin configuration — the `topics` settings namespace, user-editable in
 * settings.yaml and via `/topics set` (ADR 0006/0007 tunables).
 *
 * @module config
 */

import z from '@deepseek-ai/schemastery'

export const TopicsConfig = z.object({
  /** GitHub repo `owner/name`; empty = local-only mode (ADR 0008). */
  repo: z.string().default('').volatile(),
  /** Master switch for per-turn injection. */
  autoInject: z.boolean().default(true).volatile(),
  /** Show the Topics Memory entry in the left sidebar panel list. */
  showInSidebar: z.boolean().default(true).volatile(),
  /** Skip re-injecting topics already injected earlier in the same session. */
  injectDedup: z.boolean().default(true).volatile(),
  /** Skip re-injecting topics distilled from the CURRENT session's own turns
   *  (蒸馏回声): the conversation already carries that knowledge, so a
   *  pointer is a stale echo at best (2026-09 audit: 3 of 6 useless rounds).
   *  Provenance rides the observations log (sessionId → distilledInto). */
  suppressEcho: z.boolean().default(true).volatile(),
  /** Max topics injected per round (ADR 0006: ≤4). */
  topK: z.number().default(4).volatile(),
  /** Per-topic digest budget in tokens. */
  perTopicBudget: z.number().default(300).volatile(),
  /** Total injection budget in tokens. */
  totalBudget: z.number().default(1500).volatile(),
  /** Retrieval score threshold — tune via /topics stats near-miss evidence. */
  matchThreshold: z.number().default(0.3).volatile(),
  /** Additive boost per tag hit (v4: total cap = this value, was ×3). */
  tagBoost: z.number().default(0.15).volatile(),
  /** Injection shape: pointer (default, ≤600 tok) keeps the legacy digest view. */
  injectMode: z.string().default('pointer').volatile(),
  /** Slow quality lane (v4 §4.2): off | sampled (1/3 of turns) | always. */
  qualityLane: z.string().default('sampled').volatile(),
  /** depends-graph expansion depth (0 disables). */
  graphDepth: z.number().default(2).volatile(),
  /** Days within which a topic counts as recent (+0.2). */
  recencyWindowDays: z.number().default(7).volatile(),
  /** Capture each turn's user/assistant text as raw observations (M2). */
  autoObserve: z.boolean().default(true).volatile(),
  /** Whether injection and observation also engage delegated subagent sessions (ADR 0011).
   *  v4 default flipped to false: one-shot subagent turns diluted the pool.
   *  The slow quality lane never runs for subagents either way (hard guard). */
  includeSubagents: z.boolean().default(false).volatile(),
  /** Max auto-captured chars per side (user/assistant) per turn. */
  observationMaxChars: z.number().default(2000).volatile(),
  /** Background distill cadence: every N turns of a long session. */
  distillEveryTurns: z.number().default(5).volatile(),
  /** Distill once when a session ends. */
  distillOnSessionEnd: z.boolean().default(true).volatile(),
  /** Distill lane model route; both must be set, else distill stays idle. */
  distillProvider: z.string().default('').volatile(),
  distillModel: z.string().default('').volatile(),
  /** Observations per distill model call; auto-halves on output-limit failures (floor 5). */
  distillBatchSize: z.number().default(40).volatile(),
  /** Max model calls per distill run — successful batches keep their marks (partial progress).
   *  Default 8: with the batch loop, one run then drains ~30-40 observations
   *  instead of ~10, which is what makes a real backlog actually shrink. */
  distillMaxModelCalls: z.number().default(8).volatile(),
  /** Consolidation lane (整理) cadence: how often a session start may run the
   *  LLM gardener over the EXISTING pool (merge near-duplicates, promote
   *  settled drafts, deprecate superseded, refresh metadata). Reuses the
   *  distill model route; off disables the lane entirely. */
  consolidateCadence: z.string().default('daily').volatile(),
  /** Deprecated topics older than this many days are dropped at session start
   *  (local TTL sweep, no model; each drop is its own git commit, so history
   *  stays recoverable on the remote). 0 disables the sweep. */
  deprecatedTtlDays: z.number().default(15).volatile(),
  /** UsageBoost (ADR 0015): behavioral bonus for topics injected/opened in
   *  the last 30 days, folded into the gate score — capped at 0.2 and never
   *  granted to zero-lexical candidates; the structural gate still applies.
   *  0 = off. */
  usageBoost: z.number().default(0.15).volatile(),
  /** Zero-open decay (v5, default off): halve the retrieval score of slugs
   *  injected ≥5 times in the rolling 30 days with zero opens ever — the
   *  零打开高频 leaderboard stops out-ranking topics the model actually
   *  reads. false = zero behavior change; the reason tag `zero-open-decay`
   *  rides the hit/near-miss reasons when on. */
  zeroOpenDecay: z.boolean().default(false).volatile(),
  /** Debounced push delay in GitHub mode. */
  pushDebounceSeconds: z.number().default(45).volatile(),
  /** System One decision-model integration (design 2026-09-25), default-off
   *  master switch: false means zero behavior change anywhere (the fast lane
   *  never calls out regardless — hard guard); the usage stats stop with it. */
  jevEnabled: z.boolean().default(false).volatile(),
  /** Decision backend: zen (free, opencode.ai) | native (typesafe
   *  first-party) | go (opencode-go gateway) | openrouter (decisions
   *  protocol). */
  jevBackend: z.string().default('zen').volatile(),
  /** Pinned model id; '' = resolve the backend default at call time
   *  (distillProvider sentinel pattern): jev-1.13-free / jev-1.13.0 /
   *  jev-1.14 / typesafe/jev-1.13 — an upgrade is a deliberate act. */
  jevModel: z.string().default('').volatile(),
  /** Single-request timeout in ms; one AbortSignal, NO retry (the calling
   *  lane's next cadence is the natural retry, fail-open hard-coded). */
  jevTimeoutMs: z.number().default(3000).volatile(),
  /** External secret list for the outbound secret gate (JEV_SECRET_FILE
   *  semantics, design §3.3); swapping the path hot reloads the list. */
  jevSecretFile: z.string().default('').volatile(),
  /** Local laya pace-maker (design §3.4, 09-27): fire a parallel laya call on
   *  every jev request; its verdict is logged for comparison and takes over
   *  ONLY when the primary backend fails (degraded). Default off — zero
   *  behavior change, and laya-serve not running costs a refused connection. */
  jevLayaFallback: z.boolean().default(false).volatile(),
  /** laya-serve systemone endpoint for the pace-maker (default: the local
   *  laya-serve bind from the laya repo's serve mode). */
  jevLayaUrl: z.string().default('http://127.0.0.1:8000/v1/systemone').volatile(),
  /** Local embedding provider (A4 semantic reranker, spec §3.1): ''
   *  sentinel = the whole semantic layer is OFF (pure lexical); 'ollama' =
   *  the local ollama embed API (localhost is the ADR 0017 local exception).
   *  v1 ships no remote provider — a remote embedding may only ever enter a
   *  slow-lane/offline path, never the fast lane (red line ①). */
  embeddingProvider: z.string().default('').volatile(),
  /** Embedding model; '' = provider default (ollama → nomic-embed-text),
   *  same sentinel pattern as distillModel. */
  embeddingModel: z.string().default('').volatile(),
  /** Injection-package master gate (A-line, spec §2/§3): off | shadow | on.
   *  Carries the WHOLE new-behavior surface — query sanitization, the
   *  three-layer package, nearFloor semantic rerank, degradation. off = zero
   *  behavior change anywhere (byte-for-byte legacy); shadow = compute +
   *  bypass-ledger only, nothing lands in context; on = engage. */
  packageMode: z.string().default('off').volatile(),
  /** Lesson injection gate (B2, spec §7 C1 MJ-4): off | shadow | on, default
   *  off. off = established lessons neither inject nor shadow (zero injection-
   *  side behavior); shadow = the lesson priority seat double-computes into
   *  the bypass ledger (meta/lesson-shadow.jsonl), never lands in context;
   *  on = established lessons inject. Only the injection side lives here —
   *  the lesson loop (distill/approval) is the new repo's improveLoop gate. */
  lessonInject: z.string().default('off').volatile(),
})

export type TopicsConfigValue = {
  repo: string
  autoInject: boolean
  /** Show the Topics Memory entry in the left sidebar panel list. Optional in
   *  this TS view for compatibility; CONFIG_DEFAULTS supplies `true`. */
  showInSidebar?: boolean
  injectDedup: boolean
  suppressEcho: boolean
  topK: number
  perTopicBudget: number
  totalBudget: number
  matchThreshold: number
  tagBoost: number
  injectMode: string
  qualityLane: string
  graphDepth: number
  recencyWindowDays: number
  autoObserve: boolean
  includeSubagents: boolean
  observationMaxChars: number
  distillEveryTurns: number
  distillOnSessionEnd: boolean
  distillProvider: string
  distillModel: string
  distillBatchSize: number
  distillMaxModelCalls: number
  consolidateCadence: string
  deprecatedTtlDays: number
  usageBoost: number
  /** Zero-open decay (v5). Optional in this TS view only (same sentinel
   *  pattern as the jev keys): optional in this TS view for compatibility;
   *  CONFIG_DEFAULTS supplies the runtime fallback (false). */
  zeroOpenDecay?: boolean
  pushDebounceSeconds: number
  /** System One integration keys (design 2026-09-25 §4). Optional in this TS
   *  view only: optional in this TS view for compatibility; CONFIG_DEFAULTS
   *  supplies the runtime fallback on real hosts and bare harnesses. */
  jevEnabled?: boolean
  jevBackend?: 'zen' | 'native' | 'go' | 'openrouter'
  jevModel?: string
  jevTimeoutMs?: number
  jevSecretFile?: string
  jevLayaFallback?: boolean
  jevLayaUrl?: string
  /** Injection-quality line keys (spec §7). Optional in this TS view only
   *  (same sentinel pattern as the jev keys): CONFIG_DEFAULTS supplies the
   *  runtime fallback ('' / '' / 'off' = every new behavior zeroed). */
  embeddingProvider?: string
  embeddingModel?: string
  packageMode?: 'off' | 'shadow' | 'on'
  /** Lesson injection gate (B2). Optional in this TS view only (sentinel
   *  pattern as above) — consumers treat undefined as 'off'. */
  lessonInject?: 'off' | 'shadow' | 'on'
}

export const CONFIG_DEFAULTS: TopicsConfigValue = {
  repo: '',
  autoInject: true,
  showInSidebar: true,
  injectDedup: true,
  suppressEcho: true,
  topK: 4,
  perTopicBudget: 300,
  totalBudget: 1500,
  matchThreshold: 0.3,
  tagBoost: 0.15,
  injectMode: 'pointer',
  qualityLane: 'sampled',
  graphDepth: 2,
  recencyWindowDays: 7,
  autoObserve: true,
  includeSubagents: false,
  observationMaxChars: 2000,
  distillEveryTurns: 5,
  distillOnSessionEnd: true,
  distillProvider: '',
  distillModel: '',
  distillBatchSize: 40,
  distillMaxModelCalls: 8,
  consolidateCadence: 'daily',
  deprecatedTtlDays: 15,
  usageBoost: 0.15,
  zeroOpenDecay: false,
  pushDebounceSeconds: 45,
  jevEnabled: false,
  jevBackend: 'zen',
  jevModel: '',
  jevTimeoutMs: 3000,
  jevSecretFile: '',
  jevLayaFallback: false,
  jevLayaUrl: 'http://127.0.0.1:8000/v1/systemone',
  embeddingProvider: '',
  embeddingModel: '',
  packageMode: 'off',
  lessonInject: 'off',
}

/** String-valued enums accepted by parseConfigValue; booleans render as on/off. */
export const CONFIG_CHOICES: Partial<Record<ConfigKey, readonly string[]>> = {
  injectMode: ['pointer', 'digest'],
  qualityLane: ['off', 'sampled', 'always'],
  consolidateCadence: ['off', 'daily', '3d', '7d'],
  jevBackend: ['zen', 'native', 'go', 'openrouter'],
  embeddingProvider: ['', 'ollama'],
  packageMode: ['off', 'shadow', 'on'],
  lessonInject: ['off', 'shadow', 'on'],
}

export const CONFIG_KEYS = [
  'repo',
  'autoInject',
  'showInSidebar',
  'injectDedup',
  'suppressEcho',
  'topK',
  'perTopicBudget',
  'totalBudget',
  'matchThreshold',
  'tagBoost',
  'injectMode',
  'qualityLane',
  'graphDepth',
  'recencyWindowDays',
  'autoObserve',
  'includeSubagents',
  'observationMaxChars',
  'distillEveryTurns',
  'distillOnSessionEnd',
  'distillProvider',
  'distillModel',
  'distillBatchSize',
  'distillMaxModelCalls',
  'consolidateCadence',
  'deprecatedTtlDays',
  'usageBoost',
  'zeroOpenDecay',
  'pushDebounceSeconds',
  'jevEnabled',
  'jevBackend',
  'jevModel',
  'jevTimeoutMs',
  'jevSecretFile',
  'jevLayaFallback',
  'jevLayaUrl',
  'embeddingProvider',
  'embeddingModel',
  'packageMode',
  'lessonInject',
] as const

export type ConfigKey = (typeof CONFIG_KEYS)[number]

/** CamelCase → dash-display (topK → top-k) for command output. */
export function displayKey(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

/** /topics set <key> <value> — parse the raw string into the typed value. */
export function parseConfigValue(key: ConfigKey, raw: string): boolean | number | string | { error: string } {
  switch (key) {
    case 'repo': {
      if (raw !== '' && !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(raw)) {
        return { error: 'repo 需要形如 owner/name，或留空切换回 local-only 模式' }
      }
      return raw
    }
    case 'autoInject':
    case 'showInSidebar':
    case 'injectDedup':
    case 'suppressEcho':
    case 'autoObserve':
    case 'distillOnSessionEnd':
    case 'includeSubagents':
    case 'jevEnabled':
    case 'zeroOpenDecay': {
      if (raw === 'on' || raw === 'true') return true
      if (raw === 'off' || raw === 'false') return false
      return { error: `${key} 取值 on|off` }
    }
    case 'jevBackend': {
      if (raw === 'zen' || raw === 'native' || raw === 'go' || raw === 'openrouter') return raw
      return { error: 'jev-backend 取值 zen|native|go|openrouter' }
    }
    case 'topK':
    case 'perTopicBudget':
    case 'totalBudget':
    case 'graphDepth':
    case 'recencyWindowDays':
    case 'observationMaxChars':
    case 'distillEveryTurns':
    case 'distillBatchSize':
    case 'distillMaxModelCalls':
    case 'deprecatedTtlDays':
    case 'pushDebounceSeconds':
    case 'jevTimeoutMs': {
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return { error: `${key} 需要非负整数` }
      return n
    }
    case 'injectMode': {
      if (raw === 'pointer' || raw === 'digest') return raw
      return { error: 'inject-mode 取值 pointer|digest' }
    }
    case 'consolidateCadence': {
      if (raw === 'off' || raw === 'daily' || raw === '3d' || raw === '7d') return raw
      return { error: 'consolidate-cadence 取值 off|daily|3d|7d' }
    }
    case 'qualityLane': {
      if (raw === 'off' || raw === 'sampled' || raw === 'always') return raw
      return { error: 'quality-lane 取值 off|sampled|always' }
    }
    case 'matchThreshold':
    case 'tagBoost':
    case 'usageBoost': {
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0) return { error: `${key} 需要非负数` }
      return n
    }
    case 'distillProvider':
    case 'distillModel':
    case 'embeddingModel':
    case 'jevModel':
    case 'jevSecretFile':
    case 'jevLayaUrl':
      return raw
    case 'embeddingProvider': {
      if (raw === '' || raw === 'ollama') return raw
      return { error: 'embedding-provider 仅支持 ollama（留空=语义层关；远程 provider 不进快道）' }
    }
    case 'packageMode': {
      if (raw === 'off' || raw === 'shadow' || raw === 'on') return raw
      return { error: 'package-mode 取值 off|shadow|on' }
    }
    case 'lessonInject': {
      if (raw === 'off' || raw === 'shadow' || raw === 'on') return raw
      return { error: 'lesson-inject 取值 off|shadow|on' }
    }
    case 'jevLayaFallback': {
      if (raw === 'on' || raw === 'true') return true
      if (raw === 'off' || raw === 'false') return false
      return { error: 'jev-laya-fallback 取值 on|off' }
    }
  }
}
