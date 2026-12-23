/**
 * `/topics` slash command family — status | stats | list | show | history |
 * sync | config | set. Registered through the shared dsh-commands registry
 * as an optional peer (vault pattern): hosts without it still load the plugin.
 *
 * @module commands
 */

import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import type { TopicsService } from './service.ts'
import type { DistillResult } from './distill.ts'
import type { ConsolidateResult } from './consolidate.ts'
import { serializeTopicDoc, slugify, firstParagraph } from './okf.ts'
import { buildGraph, renderGraphHtml } from './viz.ts'
import { CONFIG_KEYS, displayKey, type ConfigKey, type TopicsConfigValue, parseConfigValue } from './config.ts'
import { reloadSecrets } from './jev/gate.ts'
import { aggregateStats, aggregateOpenPanel, ZERO_OPEN_MIN_INJECTIONS } from './ilog.ts'
import { aggregateUptake, ZERO_UPTAKE_MIN_INJECTIONS } from './uptake.ts'
import {
  askDistillSingle,
  createOnboardHandler,
  llmDirectoryNotice,
  makePanel,
  parseDistillInput,
  pickLlmDirectory,
  type AskServiceResolver,
  type AskServiceShape,
  type LlmDirectoryResolver,
  type LlmDirectoryShape,
  type MutateFn,
} from './onboard.ts'

/**
 * Manual `/topics distill` trigger, wired by the host (index.ts owns the lane
 * instance). Returns the lane's own result shape; rejections surface through
 * the command's normal error path.
 */
export type ManualDistill = (invocation: CommandInvocation) => Promise<DistillResult>

/**
 * Manual `/topics consolidate` trigger, wired by the host (index.ts owns the
 * lane instance). Bypasses the cadence gate; the lane's own in-flight guard
 * still applies.
 */
export type ManualConsolidate = (invocation: CommandInvocation) => Promise<ConsolidateResult>

import type { MountedUiSurface } from './ui-surface.ts'
export const HELP = [
  'dsh-topics-memory — OKF topic 记忆（本地 bundle，git 可追溯，可选 GitHub 同步）',
  '  /topics onboard             交互式配置向导（ask-user 面板逐项问答；无 UI 环境逐条输入）',
  '  /topics status              bundle 健康：topic 数、观察积压、冲突、同步状态',
  '  /topics ui | panel          打开 Topics Memory TUI 面板（无 TUI 表面时回退至 status）',
  '  /topics distill             手动触发一次蒸馏（观察池 → Topic，输出 marked/created/updated/gc 摘要）',
  '  /topics consolidate         手动触发一次整理（合并重复/晋升 stable/废弃过时/刷新元数据，无视 cadence 立即跑）',
  '  /topics stats               注入统计：hit rate、open rate、注入 vs 打开、near-miss 分布与调参建议',
  '  /topics list                列出全部 Topic',
  '  /topics show <slug>         查看一个 Topic 全文（含反向引用）',
  '  /topics history <slug>      一个 Topic 的结论变更史（git log）',
  '  /topics graph               生成关系图网页并在浏览器打开',
  '  /topics sync [pull|push]    GitHub 模式：手动拉取/推送（默认模式自动）',
  '  /topics config              查看当前配置',
  '  /topics set <key> <value>   修改配置；key: ' + CONFIG_KEYS.join(' | '),
  '  （distill-provider / distill-model 不带 value 且有 ask UI + 可用模型路由时弹选择面板；distill-model 支持 "provider model" 混写自动拆分）',
  '',
  '凭据：$GITHUB_TOKEN 或已登录的 gh CLI；登录不在本插件职责内。',
].join('\n')

export function buildTopicsCommand(service: TopicsService, mutate: MutateFn, resolveAsk: AskServiceResolver = () => undefined, resolveLlm: LlmDirectoryResolver = () => [], distillNow?: ManualDistill, consolidateNow?: ManualConsolidate, uiSurface?: MountedUiSurface): CommandDefinition {
  const onboard = createOnboardHandler(service, mutate, undefined, resolveAsk, resolveLlm)
  return {
    name: 'topics',
    description: 'OKF topic 记忆：onboard | distill | consolidate | status | ui | stats | list | show | history | graph | sync | config | set',
    input: { hint: '[onboard | distill | consolidate | status | ui | stats | list | show <slug> | history <slug> | graph | sync [pull|push] | config | set <key> <value>]' },
    handler: (invocation) => handle(invocation, service, mutate, onboard, resolveAsk, resolveLlm, distillNow, consolidateNow, uiSurface),
  }
}

async function handle(invocation: CommandInvocation, service: TopicsService, mutate: MutateFn, onboard: (args: string[], invocation: CommandInvocation) => Promise<CommandResult>, resolveAsk: AskServiceResolver, resolveLlm: LlmDirectoryResolver, distillNow?: ManualDistill, consolidateNow?: ManualConsolidate, uiSurface?: MountedUiSurface): Promise<CommandResult> {
  const raw = invocation.rawInput.trim()
  const [action = '', ...rest] = raw.split(/\s+/)
  try {
    switch (action) {
      case '':
        return ok(HELP)
      case 'onboard':
        return await onboard(rest, invocation)
      case 'status':
        return ok(await renderStatus(service))
      case 'ui':
      case 'panel':
        if (uiSurface?.active) {
          uiSurface.openPanel()
          return ok('已打开 Topics Memory 面板。')
        }
        return ok(await renderStatus(service))
      case 'distill':
        return await doDistill(service, invocation, distillNow)
      case 'consolidate':
        return await doConsolidate(service, invocation, consolidateNow)
      case 'stats':
        return ok(await renderStats(service))
      case 'list':
        return ok(await renderList(service))
      case 'show':
        return await renderShow(service, rest[0])
      case 'history':
        return await renderHistory(service, rest[0])
      case 'graph':
        return await doGraph(service)
      case 'sync':
        return await doSync(service, rest[0])
      case 'config':
        return ok(renderConfig(service.cfg))
      case 'set':
        return await doSet(service, rest, mutate, resolveAsk, resolveLlm, invocation)
      default:
        return fail(`未知子动作 “${action}”。\n\n${HELP}`)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return fail(`topics ${action} 失败：${message}`)
  }
}

function ok(text: string): CommandResult {
  return { kind: 'success', text }
}

function fail(text: string): CommandResult {
  return { kind: 'error', text }
}

async function renderStatus(service: TopicsService): Promise<string> {
  const s = await service.store.status()
  const cfg = service.cfg
  const rows: [string, string][] = [
    ['模式', service.githubMode ? `github（${cell(cfg.repo)}）` : 'local-only'],
    ['Topics', `${s.topicCount}（draft ${s.byStatus.draft} / stable ${s.byStatus.stable} / deprecated ${s.byStatus.deprecated}）`],
    ['观察积压', `${s.observationsPending} 未蒸馏 / ${s.observationsTotal} 总量`],
    ['冲突', s.conflicts.length === 0 ? '无' : s.conflicts.map((c) => cell(c)).join('、')],
    ['损坏文件', s.broken.length === 0 ? '无' : s.broken.map((b) => cell(b)).join('、')],
    ['git', s.git ? `是（HEAD ${s.head?.slice(0, 10) ?? '??'}）` : '否'],
    ['注入', cfg.autoInject ? `${cfg.injectMode === 'digest' ? 'digest' : 'pointer'} 模式（topK ${cfg.topK}，预算 ${cfg.injectMode === 'digest' ? cfg.totalBudget : Math.min(cfg.totalBudget, 600)} tok，阈值 ${cfg.matchThreshold}）` : '关'],
    ['注入去重', cfg.injectDedup ? '开（同会话已注入的 Topic 不重注）' : '关'],
    ['慢道', cfg.qualityLane === 'off' ? '关' : cfg.qualityLane === 'always' ? `每轮（${cfg.distillProvider}/${cfg.distillModel}）` : `采样 1/3（${cfg.distillProvider}/${cfg.distillModel}）`],
    ['蒸馏', cfg.distillProvider !== '' && cfg.distillModel !== '' ? `${cfg.distillProvider}/${cfg.distillModel}，每 ${cfg.distillEveryTurns} 轮` : '未配置模型（/topics set distill-provider / distill-model）'],
    ['整理', cadenceLabel(cfg.consolidateCadence) + (cfg.consolidateCadence === 'off' ? '' : `（复用蒸馏模型，/topics consolidate 立即跑）`)],
  ]
  // Last lane outcome (distill-state summary) — what "checkable via
  // /topics status" promises; absent until the first run of this bundle.
  const lastRun = await service.store.readDistillState()
  if (lastRun !== undefined) {
    const outcome =
      lastRun.ok === true
        ? `标记 ${String(lastRun.marked ?? 0)} 条观察`
        : `失败（${String(lastRun.reason ?? 'unknown')}）`
    const gc = typeof lastRun.gcDropped === 'number' && lastRun.gcDropped > 0 ? `，GC 回收 ${lastRun.gcDropped}` : ''
    rows.push(['最近蒸馏', `${outcome}${gc} @ ${cell(String(lastRun.at ?? '').slice(0, 19).replace('T', ' '))}`])
  }
  // Fast-lane heartbeat (0.17.0): pair "observer lane recorded recently"
  // with "no injection round for >48h" — exactly the asymmetry a silent
  // fast-lane death produces (the 0.1.5-rc.2 claim-order incident shape).
  // With autoInject off there is no fast lane to be stale.
  if (cfg.autoInject) {
    const HOUR = 3_600_000
    const hb = await service.store.readLaneHeartbeat()
    const stamp = (iso: string): string => cell(iso.slice(0, 19).replace('T', ' '))
    const ago = (ms: number): string => {
      const h = ms / HOUR
      if (!Number.isFinite(h)) return ''
      return h < 1 ? `${Math.max(1, Math.round(h * 60))} 分钟前` : h < 48 ? `${Math.round(h)}h 前` : `${Math.round(h / 24)} 天前`
    }
    const lastAt = hb.lastInjectionAt
    const fastIdleMs = lastAt !== undefined ? Date.now() - Date.parse(lastAt) : Number.POSITIVE_INFINITY
    const obsAgeMs = hb.lastObservationAt !== undefined ? Date.now() - Date.parse(hb.lastObservationAt) : Number.POSITIVE_INFINITY
    const obsRecent = obsAgeMs < 24 * HOUR
    if (lastAt === undefined) {
      rows.push(['快道心跳', obsRecent ? `⚠️ 从未注入，但观察 lane ${ago(obsAgeMs)}仍在记录——快道疑似静默死亡` : '从未注入'])
    } else if (fastIdleMs > 48 * HOUR && obsRecent) {
      rows.push(['快道心跳', `⚠️ ${stamp(lastAt)}（${ago(fastIdleMs)}）无注入轮次，而观察 lane ${ago(obsAgeMs)}仍在记录——快道疑似静默死亡`])
    } else {
      const since = ago(fastIdleMs)
      rows.push(['快道心跳', `${stamp(lastAt)}${since === '' ? '' : `（${since}）`}`])
    }
  }
  const lastConsolidate = await service.store.readConsolidateState()
  if (lastConsolidate !== undefined) {
    const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0)
    const counts = [
      `合并 ${count(lastConsolidate.merged)}`,
      `晋升 ${count(lastConsolidate.promoted)}`,
      `废弃 ${count(lastConsolidate.deprecated)}`,
      `刷新 ${count(lastConsolidate.refreshed)}`,
    ].join('/')
    rows.push([
      '最近整理',
      `${counts} @ ${cell(String(lastConsolidate.at ?? '').slice(0, 19).replace('T', ' '))}${lastConsolidate.ok === false && lastConsolidate.detail ? `（${String(lastConsolidate.detail).slice(0, 80)}）` : ''}`,
    ])
  }
  if (service.sync !== undefined) {
    rows.push(['上次推送', cell(String(service.sync.lastPushAt ?? '从未'))])
    if (service.sync.lastError !== '') rows.push(['同步错误', cell(service.sync.lastError.split('\n').at(-1) ?? '')])
  }
  return [
    `dsh-topics-memory @ ${s.root}`,
    '',
    '| 字段 | 值 |',
    '| --- | --- |',
    ...rows.map(([k, v]) => `| ${k} | ${v} |`),
  ].join('\n')
}

/**
 * `/topics distill` — one manual distill run over the current observation pool.
 * The empty-pool case answers immediately without touching the lane; the
 * summary mirrors the distill state fields (ok / marked / created / updated /
 * gc dropped / reason) so what the user sees is what the state file records.
 */
/** Human-readable cadence for status/consolidate output. */
function cadenceLabel(value: string): string {
  switch (value) {
    case 'daily':
      return '每天'
    case '3d':
      return '每 3 天'
    case '7d':
      return '每 7 天'
    default:
      return '关'
  }
}

/**
 * `/topics consolidate` — one manual run of the consolidation lane (LLM
 * gardener over the existing pool). Bypasses the cadence gate; the lane's
 * own in-flight guard dedups a concurrent automatic run. Output mirrors the
 * lane's actions with per-op reasons so the user can eyeball (and git-revert)
 * what the model decided.
 */
async function doConsolidate(service: TopicsService, invocation: CommandInvocation, consolidateNow: ManualConsolidate | undefined): Promise<CommandResult> {
  if (consolidateNow === undefined) return fail('整理 lane 未接线（宿主未提供手动整理触发器）')
  const cfg = service.cfg
  if (cfg.distillProvider === '' || cfg.distillModel === '') {
    return fail('整理复用蒸馏模型路由：请先 /topics set distill-provider 与 distill-model。')
  }
  const result = await consolidateNow(invocation)
  if (!result.ok) {
    const reasonNote =
      result.reason === 'no-clusters'
        ? '没有找到可能相近的 topic 候选簇（词面上没有疑似重复/相关对）'
        : result.reason === 'no-model'
          ? '蒸馏模型未配置（/topics set distill-provider / distill-model）'
          : result.reason === 'in-flight'
            ? '已有整理在跑，稍后再试'
            : (result.reason ?? 'unknown')
    return fail(`整理未执行：${reasonNote}${result.detail !== undefined ? `\n   ${result.detail}` : ''}`)
  }
  const lines: string[] = []
  const actions = result.actions ?? []
  const KIND_LABEL: Record<string, string> = { merge: '合并', promote: '晋升', deprecate: '废弃', refresh: '刷新' }
  for (const a of actions) {
    if (a.kind === 'merge' && a.merged !== undefined) {
      lines.push(`- 合并 ${a.merged.map((m) => cell(m)).join('、')} → ${cell(a.slug)}${a.reason !== undefined ? `：${a.reason}` : ''}`)
    } else {
      lines.push(`- ${KIND_LABEL[a.kind] ?? a.kind} ${cell(a.slug)}${a.reason !== undefined ? `：${a.reason}` : ''}`)
    }
  }
  const header = `✅ 整理完成：合并 ${result.merged.length} 组；晋升 ${result.promoted.length}；废弃 ${result.deprecated.length}；刷新 ${result.refreshed.length}${result.droppedOps ? `（丢弃 ${result.droppedOps} 个无效 op）` : ''}${result.detail !== undefined ? `\n   ${result.detail}` : ''}`
  return ok(lines.length === 0 ? header : `${header}\n${lines.join('\n')}\n全部变更已逐条 git commit，可 /topics history <slug> 追溯、git revert 回滚。`)
}

async function doDistill(service: TopicsService, invocation: CommandInvocation, distillNow: ManualDistill | undefined): Promise<CommandResult> {
  if (distillNow === undefined) return fail('蒸馏 lane 未接线（宿主未提供手动蒸馏触发器）')
  const pending = await service.store.undistilledObservations(1)
  if (pending.length === 0) return ok('观察池为空（no-observations）：没有未蒸馏的观察，无需触发。')
  const result = await distillNow(invocation)
  if (!result.ok) {
    const reasonNote =
      result.reason === 'no-observations'
        ? '观察池为空（no-observations）'
        : result.reason === 'no-model'
          ? '蒸馏模型未配置（/topics set distill-provider / distill-model）'
          : result.reason === 'in-flight'
            ? '已有蒸馏在跑，稍后再试'
            : (result.reason ?? 'unknown')
    return fail(`蒸馏未产出：${reasonNote}${result.detail !== undefined ? `\n   ${result.detail}` : ''}`)
  }
  const parts = [`标记 ${result.marked} 条观察`, `新建 ${result.created.length} 个 Topic`, `更新 ${result.updated.length} 个 Topic`]
  if (result.gcDropped !== undefined && result.gcDropped > 0) parts.push(`GC 回收 ${result.gcDropped} 条不可处理观察`)
  return ok(`✅ 蒸馏完成：${parts.join('；')}${result.detail !== undefined ? `\n   ${result.detail}` : ''}`)
}

async function renderStats(service: TopicsService): Promise<string> {
  const records = await service.store.readInjectionRecords()
  const stats = aggregateStats(records)
  if (records.length === 0) return '还没有注入记录 —— 用起来之后这里会有 hit rate / top-N / near-miss 分布。'
  const lines = [
    `注入统计（最近 ${records.length} 轮）：`,
    '',
    '| 指标 | 值 |',
    '| --- | --- |',
    `| hit rate | ${(stats.hitRate * 100).toFixed(1)}%（${stats.injectedRounds}/${stats.rounds} 轮注入） |`,
    `| 零命中轮 | ${stats.zeroHitRounds} |`,
    `| 平均命中 | ${stats.avgHitsPerRound} 条/轮 |`,
    `| 平均预算占用 | ${stats.avgBudgetUtilization} tok |`,
  ]
  // v4 lane split — how much of the injection traffic each lane carries.
  const slowRounds = records.filter((r) => r.lane === 'slow' || r.lane === 'mixed').length
  if (slowRounds > 0) {
    const consumed = records.filter((r) => r.consumedAt !== undefined && r.computedAt !== undefined)
    let medianLag = ''
    if (consumed.length > 0) {
      const lags = consumed
        .map((r) => Math.max(0, Date.parse(r.consumedAt as string) - Date.parse(r.computedAt as string)))
        .sort((a, b) => a - b)
      medianLag = `，赶上中位时延 ${(lags[Math.floor(lags.length / 2)] / 1000).toFixed(1)}s`
    }
    lines.push(`| 慢道参与轮 | ${slowRounds}（快 ${records.length - slowRounds} / 慢或混合 ${slowRounds}${medianLag}） |`)
  }
  // Injection-vs-open metrics (v5): the denominator counts only pointers
  // that truly rendered (deduped/echoed/dropped all excluded, slow pointers
  // included) and the numerator only counts DISTINCT slugs from that
  // rendered set opened inside the injection window — search opens and
  // never-rendered slugs cannot inflate the rate.
  const opens = await service.store.readOpenRecords()
  const panel = aggregateOpenPanel(records, opens)
  lines.push(`| open rate | ${(panel.openRate * 100).toFixed(1)}%（${panel.opensInWindow} 个被打开指针 / ${panel.pointerEntries} 条注入指针） |`)
  lines.push(`| open rate（按 slug） | ${(panel.slugOpenRate * 100).toFixed(1)}%（${panel.opensInWindow} 个被打开 slug / ${panel.distinctSlugs} 个注入 slug） |`)
  const echoedCount = records.reduce((acc, r) => acc + (r.echoed?.length ?? 0), 0)
  if (echoedCount > 0) {
    lines.push(`| 回声抑制 | ${echoedCount} 次（本会话蒸馏出的 topic 不回注） |`)
  }
  if (stats.topTopics.length > 0) {
    lines.push('', 'Top-N 被注入 Topic：', '', '| Slug | 注入次数 |', '| --- | --- |')
    for (const t of stats.topTopics.slice(0, 5)) lines.push(`| \`${cell(t.slug)}\` | ${t.count} |`)
  }
  // ---- 注入 vs 打开 panel ----
  // Per-topic cut: what the header's windowed rate cannot show — which
  // topics the model actually bothers to open (wide-scope slug attribution).
  if (panel.topics.length > 0) {
    lines.push(
      '',
      '注入 vs 打开（Top-10，注入=真正渲染的指针；打开按 slug 归因，全窗口）：',
      '',
      '| Topic | 注入 | 打开 | 打开率 |',
      '| --- | --- | --- | --- |',
      ...panel.topics.map((t) => `| \`${cell(t.slug)}\` | ${t.injections} | ${t.opens} | ${(t.openRate * 100).toFixed(1)}% |`),
    )
  }
  if (panel.zeroOpenTotal > 0) {
    const shown = panel.zeroOpen.map((z) => `\`${cell(z.slug)}\``).join('、')
    const more = panel.zeroOpenTotal > panel.zeroOpen.length ? `（共 ${panel.zeroOpenTotal} 个）` : ''
    lines.push('', `零打开高频（注入 ≥${ZERO_OPEN_MIN_INJECTIONS}、打开 0）：${shown}${more}`)
  }
  lines.push('', panel.hasSourceData ? `打开来源：pointer ${panel.pointerOpens} / search ${panel.searchOpens}` : '打开来源：暂无来源数据（需新版本 open 记录）')
  if (panel.pointerEntries > 0) {
    lines.push('', '| 分桶 | 指针 | slug | 打开 slug | 打开率 |', '| --- | --- | --- | --- | --- |')
    for (const b of panel.bands) {
      lines.push(`| ${b.label} | ${b.pointers} | ${b.slugs} | ${b.openedSlugs} | ${b.slugs === 0 ? '—' : `${(b.openRate * 100).toFixed(1)}%`} |`)
    }
    const unscored = panel.unscoredSlugs > 0 ? `，另有 ${panel.unscoredSlugs} 个 slug 的命中无分数未进桶` : ''
    lines.push('', `注：按每个 slug 在窗口内的最高分归桶（一个 slug 只进一个桶；${panel.distinctSlugs} 个注入 slug = 各桶之和${unscored}）。\`指针\` 列只是该桶的量，不是分母——所以桶内打开率与上表「按 slug」同口径，与「open rate」不同分母。`)
  }
  // ---- Uptake (ADR 0020) — the utility cut the open rate cannot see ----
  // A pointer is answerable on its own, so "did the model open it" measures
  // 「指针不够用」, never 「指针有用」. Uptake asks the orthogonal question:
  // did a distinctive identifier that existed ONLY in the injected block
  // turn up in what the model wrote afterwards?
  const uptake = aggregateUptake(records, await service.store.readUptakeRecords())
  if (uptake.hasUptakeData) {
    lines.push(
      '',
      '注入有效性（uptake：模型自己写出的指针标识符占比，与是否打开无关）：',
      '',
      '| 指标 | 值 |',
      '| --- | --- |',
      `| 有效指针 | ${(uptake.rate * 100).toFixed(1)}%（${uptake.usedEntries} 条有用 / ${uptake.measurableEntries} 条可测） |`,
      `| 有效 slug | ${(uptake.slugRate * 100).toFixed(1)}%（${uptake.usedSlugs} 个被用过 / ${uptake.measurableSlugs} 个可测） |`,
      `| 零产出轮 | ${uptake.wastedRounds} / ${uptake.measurableRounds} 轮（注入了但一条标识符都没落进输出） |`,
    )
    if (uptake.topUsed.length > 0) {
      lines.push('', 'Top 有效 Topic：', '', '| Slug | 可测 | 有用 | 有效率 |', '| --- | --- | --- | --- |')
      for (const t of uptake.topUsed.slice(0, 5)) lines.push(`| \`${cell(t.slug)}\` | ${t.entries} | ${t.used} | ${(t.rate * 100).toFixed(1)}% |`)
    }
    if (uptake.zeroUptakeTotal > 0) {
      const shown = uptake.zeroUptake.map((z) => `\`${cell(z.slug)}\``).join('、')
      const more = uptake.zeroUptakeTotal > uptake.zeroUptake.length ? `（共 ${uptake.zeroUptakeTotal} 个）` : ''
      lines.push('', `零使用高频（注入 ≥${ZERO_UPTAKE_MIN_INJECTIONS}、产出 0）：${shown}${more}`)
    }
    if (uptake.sessions.length > 0) {
      lines.push('', '按会话（注入多少次、成了几条）：', '', '| 会话 | 注入轮 | 可测指针 | 有效 | 有效率 |', '| --- | --- | --- | --- | --- |')
      for (const s of uptake.sessions.slice(0, 8)) {
        const label = s.sessionId === '' ? '（无 sessionId）' : `\`${cell(shortId(s.sessionId))}\``
        lines.push(`| ${label} | ${s.rounds} | ${s.entries} | ${s.used} | ${(s.rate * 100).toFixed(1)}% |`)
      }
      if (uptake.sessions.length > 8) lines.push('', `另有 ${uptake.sessions.length - 8} 个会话未列出。`)
    }
    lines.push(
      '',
      '注：分母只算「块里带标识符」的渲染指针——纯散文的指针无法判定，既不算用上也不算浪费。novelty 只按本轮用户输入扣除（对话历史在进程外不可见），所以这是**下界**。',
    )
  } else {
    lines.push('', '注入有效性（uptake）：暂无可测样本 —— 新版注入记录会给每条渲染指针打 `shown` 标识符，turn 结束后结算写入 `meta/uptake.jsonl`。')
  }
  if (stats.nearMissHistogram.length > 0) {
    lines.push(
      '',
      `Near-miss 分布（低于阈值 ${service.cfg.matchThreshold.toFixed(2)} 或被结构门挡下，对数刻度）：`,
      '',
      '```',
      ...renderNearMissSparkline(stats.nearMissHistogram),
      '```',
    )
    const hint = tuningHint(stats, service.cfg.matchThreshold)
    if (hint !== undefined) lines.push('', `💡 ${hint}`)
  }
  return lines.join('\n')
}

export function tuningHint(stats: ReturnType<typeof aggregateStats>, threshold: number): string | undefined {
  // A dense band just below the threshold with zero overflow above it means
  // the threshold, not the corpus, is the bottleneck.
  const justBelow = stats.nearMissHistogram.filter((b) => Number(b.bucket.split('–')[0]) >= threshold - 0.15 && Number(b.bucket.split('–')[0]) < threshold)
  const justBelowCount = justBelow.reduce((acc, b) => acc + b.count, 0)
  if (stats.rounds >= 20 && justBelowCount >= stats.rounds * 0.3 && stats.hitRate < 0.5) {
    return `near-miss 集中在阈值 ${threshold} 下方（${justBelowCount} 次），可尝试 /topics set match-threshold ${(Math.max(0.05, threshold - 0.1)).toFixed(2)}`
  }
  return undefined
}

const SPARK_LEVELS = '▁▂▃▄▅▆▇█'
const SPARK_EMPTY = '·'
/** Columns per histogram bucket; 2 keeps a 25-bucket range at 50 cols so the
 *  TUI renders both lines without wrapping. */
const SPARK_COLS_PER_BUCKET = 2
/** Axis tick every 0.30 score units. */
const SPARK_TICK_STEP = 0.3
/** Bucket width of the histogram built by nmBucket() in ilog.ts. */
const SPARK_BUCKET_WIDTH = 0.05

/**
 * Render the near-miss histogram as a two-line horizontal sparkline: tick
 * labels over a log-scaled (count+1) strip, so a live session's 200:1 count
 * range stays legible. Zero-count buckets inside the observed range draw as
 * '·' to keep the score axis honest. Returns [] for empty or unparsable input.
 */
export function renderNearMissSparkline(buckets: { bucket: string; count: number }[]): string[] {
  const starts = buckets.map((b) => Number(b.bucket.split('–')[0]))
  if (buckets.length === 0 || starts.some((s) => Number.isNaN(s))) return []
  const first = Math.min(...starts)
  const last = Math.max(...starts)
  const n = Math.round((last - first) / SPARK_BUCKET_WIDTH) + 1
  const counts = new Array<number>(n).fill(0)
  for (let i = 0; i < buckets.length; i++) {
    counts[Math.round((starts[i] - first) / SPARK_BUCKET_WIDTH)] += buckets[i].count
  }
  const max = Math.max(...counts)
  const denom = Math.log10(max + 1)
  const strip = counts
    .map((c) => (c === 0 || denom === 0 ? SPARK_EMPTY : SPARK_LEVELS[Math.round((Math.log10(c + 1) / denom) * (SPARK_LEVELS.length - 1))]))
    .map((ch) => ch.repeat(SPARK_COLS_PER_BUCKET))
    .join('')
  const width = n * SPARK_COLS_PER_BUCKET
  const line = new Array<string>(width).fill(' ')
  const used = new Array<boolean>(width).fill(false)
  const put = (at: number, label: string) => {
    if (at < 0 || at + label.length > width) return
    if (used.slice(at, at + label.length).some(Boolean)) return
    for (let k = 0; k < label.length; k++) {
      line[at + k] = label[k]
      used[at + k] = true
    }
  }
  for (let i = 0; ; i += Math.round(SPARK_TICK_STEP / SPARK_BUCKET_WIDTH)) {
    if (i > 0 && i >= n - 2) break
    put(i * SPARK_COLS_PER_BUCKET, (first + i * SPARK_BUCKET_WIDTH).toFixed(2))
  }
  put(width - 4, (first + n * SPARK_BUCKET_WIDTH).toFixed(2))
  return [line.join('').replace(/ +$/, ''), strip]
}

/** /topics list caps the table at this many newest topics. */
const LIST_LIMIT = 100

async function renderList(service: TopicsService): Promise<string> {
  const metas = await service.store.listTopics()
  if (metas.length === 0) return 'Bundle 里还没有 Topic —— 在会话里让我记点什么，或 /topics set 配置好蒸馏。'
  // Newest first, capped: with a large bundle the table is for scanning
  // recent work, not an exhaustive roster — /topics show <slug> reaches any
  // topic the cap hides. (store.ts re-stamps generated.at on every topic
  // write, so it IS the updated-at time; the slug tiebreak keeps same-stamp
  // rows stable.)
  metas.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt) || a.slug.localeCompare(b.slug))
  const shown = metas.slice(0, LIST_LIMIT)
  const lines = [
    `共 ${metas.length} 个 Topic（按最近更新排序）：`,
    '',
    '| # | Slug | 标题 | 状态 | 标签 | 更新 |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  shown.forEach((m, i) => {
    const tags = m.tags.length > 0 ? m.tags.map((t) => `#${cell(t)}`).join(' ') : '—'
    lines.push(`| ${i + 1} | \`${cell(m.slug)}\` | ${cell(m.title)} | ${m.status} | ${tags} | ${cell(m.generatedAt.slice(0, 10))} |`)
  })
  if (metas.length > shown.length) {
    lines.push('', `… 其余 ${metas.length - shown.length} 个更早的 Topic 未显示（/topics show <slug> 直达）。`)
  }
  return lines.join('\n')
}

/** One markdown table cell: pipes escaped, whitespace flattened. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
}

/** Session ids are UUIDs — the table shows the leading segment only. */
function shortId(id: string): string {
  return id.length <= 8 ? id : `${id.slice(0, 8)}…`
}

async function renderShow(service: TopicsService, slug: string | undefined): Promise<CommandResult> {
  if (slug === undefined || slug === '') return fail('用法：/topics show <slug>')
  const doc = await service.store.readTopic(slug)
  if (doc === undefined) return fail(`Topic “${slug}” 不存在（/topics list 查看）`)
  const text = serializeTopicDoc(doc)
  const backlinks = await service.store.readBacklinks()
  const refs = backlinks[slugify(slug)] ?? []
  if (refs.length === 0) return ok(text)
  const VIA_LABEL: Record<'depends' | 'link', string> = { depends: '依赖', link: '链接' }
  const lines = [
    text,
    '---',
    `反向引用（${refs.length} 条）——改动本条结论时这些 Topic 可能需要跟进：`,
    ...refs.map((r) => `- ${r.slug}（${VIA_LABEL[r.via]}）`),
  ]
  return ok(lines.join('\n'))
}

async function renderHistory(service: TopicsService, slug: string | undefined): Promise<CommandResult> {
  if (slug === undefined || slug === '') return fail('用法：/topics history <slug>')
  const { entries } = await service.history(slug, 30)
  if (entries.length === 0) return fail(`Topic “${slug}” 没有历史（不存在或 bundle 不是 git 仓库）`)
  const lines = [
    `${slug} 的变更史（${entries.length} 条）：`,
    '',
    '| Hash | 时间 | 变更 | 当时的结论 |',
    '| --- | --- | --- | --- |',
  ]
  for (const e of entries) {
    const conclusion = e.conclusion !== undefined && e.conclusion !== '' ? cell(e.conclusion) : '—'
    lines.push(`| \`${cell(e.hash)}\` | ${cell(e.date.slice(0, 19).replace('T', ' '))} | ${cell(e.message)} | ${conclusion} |`)
  }
  return ok(lines.join('\n'))
}

/**
 * /topics graph — render the bundle's relationship graph into a self-contained
 * HTML page and open it in the default browser. Set DSH_TOPICS_NO_OPEN=1 to
 * skip the browser launch (tests, headless use).
 */
async function doGraph(service: TopicsService): Promise<CommandResult> {
  const roster = await service.roster()
  if (roster.length === 0) return fail('Bundle 里还没有 Topic，无从画起（先记点什么）')
  const graph = buildGraph(roster)
  const conclusions: Record<string, string> = {}
  for (const topic of roster) {
    conclusions[topic.slug] = firstParagraph(topic.conclusion)
  }
  const html = renderGraphHtml(graph, { conclusions })
  const file = join(service.store.root, 'meta', 'graph.html')
  await writeFile(file, html, 'utf8')
  const opened = openInBrowser(file)
  const summary = `✅ 关系图已生成：${file}（${graph.nodes.length} 节点 / ${graph.edges.length} 边）` +
    (opened ? '——已在浏览器打开' : '（浏览器未自动打开，手动用浏览器打开该文件即可）')
  return ok(summary)
}

function openInBrowser(file: string): boolean {
  if (process.env.DSH_TOPICS_NO_OPEN === '1') return false
  try {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
    const args = process.platform === 'win32' ? ['/c', 'start', '', file] : [file]
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.unref?.()
    return true
  } catch {
    return false
  }
}

async function doSync(service: TopicsService, direction: string | undefined): Promise<CommandResult> {
  if (!service.githubMode) return fail('当前是 local-only 模式（/topics set repo <owner/name> 启用 GitHub 同步）')
  if (service.sync === undefined) return fail('同步层未就绪')
  if (direction === undefined || direction === 'push') {
    await service.sync.commitMeta()
    const r = await service.sync.flush()
    return r.ok ? ok(`✅ ${r.message}`) : fail(r.message)
  }
  if (direction === 'pull') {
    const r = await service.sync.pull()
    service.invalidate()
    return r.ok ? ok(`✅ ${r.message}`) : fail(r.message)
  }
  return fail('用法：/topics sync [pull|push]')
}

function renderConfig(cfg: TopicsConfigValue): string {
  const lines = [
    '当前配置：',
    '',
    '| 配置项 | 值 |',
    '| --- | --- |',
  ]
  for (const key of CONFIG_KEYS) {
    lines.push(`| ${displayKey(key)} | ${cell(String(cfg[key]))} |`)
  }
  return lines.join('\n')
}

/**
 * One ask-user panel for `/topics set distill-provider|distill-model` without a
 * value. Picks are pre-validated like the onboard wizard (live-route check
 * for providers; resolveModelInfo for models — NO_ADAPTER blocks, off-catalog
 * warns but allows). Cancellation and blank answers write nothing;
 * ASK_CANCELLED / ASK_ABORTED surface as a clean no-write success.
 */
async function setDistillInteractive(
  service: TopicsService,
  key: 'distillProvider' | 'distillModel',
  ask: AskServiceShape,
  llm: LlmDirectoryShape,
  mutate: (ops: readonly { op: 'set'; path: string[]; value: unknown }[]) => Promise<void>,
  invocation: CommandInvocation | undefined,
): Promise<CommandResult> {
  const fail = (text: string): CommandResult => ({ kind: 'error', text })
  if (key === 'distillModel' && service.cfg.distillProvider === '') {
    return fail('请先配置 distill-provider 再选模型：/topics set distill-provider（有 UI 时会弹 provider 选择面板）')
  }
  const invocationLike = invocation as { agent?: unknown; signal?: AbortSignal }
  const panel = makePanel(ask, invocationLike.agent, invocationLike.signal)
  const askKey = key === 'distillProvider' ? 'distill-provider' : 'distill-model'
  try {
    const picked = await askDistillSingle(llm, panel, askKey, service.cfg)
    if (picked === undefined) return ok('未选择，配置保持原样。')
    await mutate([{ op: 'set', path: [key], value: picked.value }])
    return ok(`✅ topics.${displayKey(key)} = ${picked.value}${picked.warning === undefined ? '' : `\n⚠️ ${picked.warning}`}`)
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'ASK_CANCELLED' || code === 'ASK_ABORTED') return ok('已取消，未写入任何改动。')
    if (code === 'ASK_MISSING_AGENT') return fail('当前 surface 的 ask-user 需要会话上下文。请改用 /topics set 带值输入。')
    throw error
  }
}

async function doSet(
  service: TopicsService,
  tokens: string[],
  mutate: (ops: readonly { op: 'set'; path: string[]; value: unknown }[]) => Promise<void>,
  resolveAsk: AskServiceResolver = () => undefined,
  resolveLlm: LlmDirectoryResolver = () => [],
  invocation?: CommandInvocation,
): Promise<CommandResult> {
  const [rawKey = '', ...valueParts] = tokens
  const rawValue = valueParts.join(' ').trim()
  const normalized = rawKey.toLowerCase().replace(/[-_]/g, '')
  const key = CONFIG_KEYS.find((k) => k.toLowerCase() === normalized)
  if (key === undefined) {
    return fail(`未知配置项 “${rawKey}”。可选：${CONFIG_KEYS.map(displayKey).join('、')}`)
  }
  // No value → a single-question picker for the two distill route keys when a
  // live UI AND a usable llm directory exist. Every other shape errors out:
  // falling through to the typed path would silently CLEAR the key.
  if ((key === 'distillProvider' || key === 'distillModel') && rawValue === '') {
    const ask = resolveAsk()
    const pick = pickLlmDirectory(resolveLlm())
    if (ask !== undefined && typeof ask.ask === 'function' && pick.kind === 'ok') {
      return setDistillInteractive(service, key, ask, pick.llm, mutate, invocation)
    }
    const reason = llmDirectoryNotice(pick) ?? '当前 surface 没有 ask-user 面板'
    return fail(`${displayKey(key)} 需要一个值（如 /topics set distill-model zai-coding-cn glm-4.7-air），未写入任何改动。选择面板不可用：${reason}`)
  }
  // Mixed "provider model" / "provider/model" values for distill-model split
  // into BOTH keys — the historical root of `distillModel: "prov model"` dirt.
  // Splitting overwrites distill-provider; when that key already held a
  // different provider, say so.
  if (key === 'distillModel' && rawValue !== '' && /[\s/]/.test(rawValue)) {
    const parsed = parseDistillInput(rawValue)
    if ('error' in parsed) return fail(parsed.error)
    const previousProvider = service.cfg.distillProvider
    await mutate([
      { op: 'set', path: ['distillProvider'], value: parsed.provider },
      { op: 'set', path: ['distillModel'], value: parsed.model },
    ])
    const overwrote = previousProvider !== '' && previousProvider !== parsed.provider
    return ok([
      `✅ topics.distill-provider = ${parsed.provider}`,
      `✅ topics.distill-model = ${parsed.model}`,
      '（混写值已拆分写入 distill-provider 与 distill-model 两个键）',
      ...(overwrote ? [`⚠️ 已覆盖原 distill-provider «${previousProvider}»`] : []),
    ].join('\n'))
  }
  if (key === 'distillProvider' && rawValue !== '' && /[\s/]/.test(rawValue)) {
    return fail('distill-provider 只接受单段 provider id（不含空格或斜杠）。混合值请用 /topics set distill-model "provider model" 一次写入两个键。')
  }
  const parsed = parseConfigValue(key, rawValue)
  if (typeof parsed === 'object' && parsed !== null && 'error' in parsed) return fail(parsed.error)
  await mutate([{ op: 'set', path: [key], value: parsed }])
  if (key === 'repo' || key === 'autoInject') service.invalidate()
  if (key === 'jevSecretFile') reloadSecrets(String(parsed)) // hot-swapped list: force re-read
  return ok(`✅ topics.${displayKey(key)} = ${String(parsed)}`)
}
