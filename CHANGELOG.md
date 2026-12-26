# Changelog

## 0.31.4 (2026-12-23)

- **Fixed**: Align `src/ui-surface.ts` with `@aiwayds/dsh-ui-protocol` v1 (`registerStatus`/`registerPanel`/`updatePanel`/`openPanel`, `type: 'tabs' | 'kv' | 'table' | 'text'`, `SurfaceTone` `warning`/`accent`/`muted`).

## 0.31.3 (2026-12-23)

- **Added: Optional Tier-A `ctx.uiSurface` integration for `dsh-opentui`**: zero-dependency `src/ui-surface.ts` registering status pill `status` and 3-tab panel `overview` (`Topics` / `Health & Stats` / `Config`), `/topics ui|panel` with status-text fallback, `forPlugin('@aiwayds/dsh-topics-memory')` namespace isolation, and Cordis 4-safe property lookup.

## 0.31.0 (2026-12-18)

- **Added: uptake instrumentation — the utility signal the open rate structurally cannot see.** A pointer already carries a usable one-line description, so a model that answers straight from the injected text never calls `topic_open`; open rate therefore measures 「指针不够用」, not 「指针有用」. Every rendered pointer block now gets its **distinctive identifiers** extracted at write time (`hits[].shown`: backticked spans, hyphenated/dotted latin identifiers, `SCREAMING_SNAKE` codes, dates, numbers with units, versions — prose words are deliberately not tokens), minus the ones the triggering user message already carried (`novelty`); the slug, score and status scaffolding of the header are stripped, because the model echoes the slug on every open and counting that would turn the metric back into the open rate. At `turn/end` the plugin scans the text the model actually produced that turn (committed message text **plus tool-call arguments**, capped at 64KB) and settles the match into a new append-only sidecar, `meta/uptake.jsonl`, joined to the round by `injectionId`. A round that transferred nothing still writes its (empty) settlement rather than vanishing, and `turn/start` drops a stale pending so a token can never be attributed across turns.
- **Added: `/topics stats` 「注入有效性（uptake）」** — `有效指针` (`usedEntries / measurableEntries`), `有效 slug`, `零产出轮`, a Top-used topic table, a `零使用高频` list (≥3 measurable injections, 0 transferred) and a **per-session table** (`注入轮 / 可测指针 / 有效 / 有效率`) — the "每个 session 注入多少次、成了几条" cut. The web panel (`/api/topics-memory/*` `stats` route → `aggregateUptake`) renders the same numbers as a card plus a per-session list and the zero-uptake list.
- **Honest limits, stated in the UI**: the denominator counts **only** pointers whose block carried an identifier — a pure-prose pointer cannot be judged either way and stays out instead of counting as a miss; novelty is judged against the turn's user text only (conversation history predates the process, invisible here), so a resumed session under-reports novelty; and a model may use a fact without restating it. Uptake is therefore presented as a **lower bound**, and `hasUptakeData:false` renders 「暂无可测样本」 rather than a fake 0%.
- ADR 0020 (`docs/adr/0020-injection-uptake.md`) records the decision, the denominator discipline and the stated lower-bound limits.
- Scope: **telemetry only** — injection behaviour, budgets, thresholds and scoring are byte-for-byte unchanged; records written by older versions simply carry no `shown` and stay unmeasurable. Cost: one regex pass per rendered block on the hot path; the per-turn scan only runs while a round is pending.
- Tests: 598 → 614 (`test/uptake.test.mjs` 13 unit + aggregate cases, `test/uptake-wiring.test.mjs` 3 end-to-end through the plugin's own event seam: settlement, empty settlement, and the turn/start isolation guard).

## 0.30.1 (2026-12-17)

- **Fixed: the score-band table used a different denominator than the header and read 5–14x higher.** `aggregateOpenPanel().bands` took its numerator from *open records* — any pointer open, all-time, counted per record, and never checked whether the window rendered that slug — over rendered *pointer entries*. `/topics stats` therefore printed 41.7% / 35.9% / 79.3% / 86.8% / 44.8% directly under a headline `open rate` of 6.04%. Bands are now per slug: each rendered slug lands in exactly one band (its highest rendered score in the window), the numerator is the same in-window opened-slug set the header uses, and the denominator is the band's distinct slugs — the column now decomposes the slug rate instead of contradicting the entry rate. Same 12-14→17 snapshot: 0.0% / 3.8% / 6.8% / 21.7% / 5.9% over 7 / 53 / 117 / 92 / 17 slugs (was those percentages over 24 / 131 / 193 / 114 / 29 pointer entries). `指针` stays as a volume column and is no longer a denominator; the gate table renders `—` when a band holds no slug.
- **Added: `open rate（按 slug）` header row.** `slugOpenRate` (distinct opened slugs / distinct rendered slugs, same window) now sits under the entry-based row so both cuts are visible — 6.04% (entry) and 10.20% (slug) on the snapshot. Two new panel fields, `distinctSlugs` and `unscoredSlugs`; the web panel shows the slug rate plus the same per-slug band table. A foot note spells out the grouping rule and reconciles the column with `distinctSlugs`.
- Hit scores that are missing stay out of every band (unchanged behaviour) but are now counted in `unscoredSlugs` and named in the note, so the band column no longer silently loses slugs (18 of 304 on the snapshot).
- Tests: band assertions rewritten to per-slug semantics, the legacy-open case pinned (a source-less open is pointer-family and does enter its band), and a regression test for the shape that produced the inflated numbers — one slug injected 20x at a low score and once at a high score, opened once: 0% in the low band, owned by the high band.

## 0.30.0 (2026-12-17)

- **Fixed: phantom pointers in the injection stats.** `renderedPointers()` never checked `record.injected`, so a round that injected nothing (`injected:false`, `why:below-budget-or-dropped`, no `dropped[]`) still fed its hits into `/topics stats`: the 12-14→17 snapshot counted 37 hits / 11 slugs in `pointerEntries` (550 → 513 corrected), the zero-open list, the `zeroOpenDecay` votes and the Top-N injection counts — `dsh-aiops-…` was its #1 with 15 phantom hits and had never been rendered. `renderedPointers()` now returns `[]` for `injected !== true` (fixes every caller at once); `aggregateStats.topTopics` uses the same rendered-pointers definition (dropped hits included in the exclusion); `attributeOpen()` never attributes a pointer open to an injected:false round. Corrected snapshot figure: `31 / 513 = 6.04%` (was `31 / 550 = 5.64%`).
- **Added: per-hit rendered attribution + injection ids.** New injection records stamp `hits[].rendered` (was this hit's pointer truly rendered?) and `hits[].position` (0-based delivery order, fast then slow; slow items get `position` too) plus a round-level `injectionId`; a pointer open carries it back as `opens[].injectionId` (via `attributeOpen()`). Older records stay valid — all fields optional, `renderedPointers()` remains the fallback for records without the stamp.
- Tests: +8 ilog tests (injected:false guards for renderedPointers / aggregateStats / aggregateZeroOpen / aggregateOpenPanel / attributeOpen; stamp + position; injectionId attribution).

## 0.29.1 (2026-12-15)

- **0.3.0-rc.2 wave**: devDependencies exact pins `0.3.0-rc.1` -> `0.3.0-rc.2` (17 entries); peer ranges unchanged; CI/release host pins, canary PIN and e2e DSH_VERSION moved to `0.3.0-rc.2`; `package-lock.json` regenerated against registry.npmjs.org for the rc.2 closure. Zero runtime/code changes.

## 0.29.0 (2026-12-15)

- **Added: `go` jev backend (OpenCode Go)** — `jevBackend: go` routes the decision layer to `https://opencode.ai/inference/go/systemone/v1/systemone`, default model pinned at `jev-1.14` (matching dsh-orchestrator's go backend). Keys resolve in order: `OPENCODE_GO_API_KEY` env → dsh credentials service ref `OPENCODE_GO_API_KEY` (the same key dsh's opencode-go provider uses, read automatically) → explicit `JEV_KEYCHAIN`. The credentials seam is wired in `apply()` and resolved lazily per call, so an activation-timing gap or a missing/refusing credentials service falls through to the env/keychain path; a missing key still fails closed as `missing_key` before any network activity.
- `jevBackend` validation, `CONFIG_CHOICES`, TS types and `resolveBackend` include `go`; `/topics set jev-backend go` now works. README/README.zh/design doc updated with endpoint, model, key precedence and provisioning.
- Tests: +6 (config enum/parse, go wire shape/auth/model, credentials-ref precedence and fallthrough, rejecting resolver containment, backend table pins).

## 0.27.1 (2026-11-29)

- **Fixed: panel followed computed colors instead of the host's theme setting** — the desktop (macOS) frame paints `body` transparent (`html[data-platform='darwin'] body { background: transparent }`) so window vibrancy shows through, and an `rgba(0,0,0,0)` body misread as a dark host: light-mode desktops got a black panel. The panel now reads the host's actual theme preference — `<html data-ds-theme-source>` (`light` / `dark` / `system`, resolved via `prefers-color-scheme`) — and only falls back to opaque-ancestor surface sampling on hosts without the attribute. Reacts to setting changes and OS scheme flips live. (User-reported on desktop 0.27.0.)

## 0.27.0 (2026-11-28)

- **Added: web profile panel「主题记忆」** — the plugin now contributes a first-class web profile panel via the host's client-seam mechanism (`exports["./client"]` + `dsh.client` registering `sidebar.panellist` + a `main` keyed slot; dsh-subagent-registry precedent). Five tabs, all fed by a new host-side exact `/api/topics-memory/*` route set (owner-only):
  - **Topics** — workspace-grouped list with draft/stable/deprecated badges, per-topic detail (conclusion / impact / depends / backlinks / git-style change history).
  - **统计** — retrieval hit rate, open rate, zero-hit rounds, budget utilization, Top-N injection distribution, near-miss histogram, zero-open list (all computed by the existing ilog pure functions).
  - **配置** — the safe retrieval/injection keys editable (atomic `ConfigFormController.mutate`, settings-wire fallback for hosts without ui-settings), everything else read-only.
  - **Graph** — the depends/link graph with semantic zoom: SVG-viewport projection (spacing expands with scale, radii near-constant), three-level LOD with priority label collision culling, phyllotaxis seeding for large graphs, wheel zoom 0.35–6x anchored at the cursor, background-drag pan, double-click/button reset, 180ms ease-out transitions, HUD + LOD badge. Node click → summary card → "跳转 Topics" deep link.
  - **Pipeline 健康** — observation backlog, last distill/consolidate, fast-lane heartbeat, ledger digest over the 7 pipeline event kinds, broken/conflicts surfacing.
  - Follows the host theme (samples the page surface on mount, resamples on theme-class flips; dark hosts keep the panel's dark defaults). Entry label 主题记忆 (id `topics-memory`, unchanged).
- Host-side panel RPC routes validate payloads per-key (optional keys fall back silently; invalid types/NaN warn and fall back to the default), never return raw `values` (keeps the host's secret redaction contract), and enforce the owner principal on every route.
- Client bundle is a classic script assembled by `scripts/build-client.mjs` with per-tab IIFE isolation, `vm.Script` classic-syntax validation (npm's `node --check` parses `type:module` files as ESM — a false negative), `$`-template-safe seam splicing, and a non-function-export rejection gate.
- Internal: tests 581 → 585+ (client-side escape/zoom/LOD/race coverage incl. real-cordis fiber fixtures), `@deepseek-ai/dsh-client-connection` + `dsh-client-ui-settings` declared as optional peers, sidebar label renamed to 主题记忆 per user review, plus three residual fixes from the delivery review (empty-error fallback, narrow-screen pipeline card spacing, click-suppress hygiene on the off-canvas drag cancel).

## Unreleased

- Added: npm packaged upgrade regression test (pnpm 11 strictDepBuilds, see dsh-subagent-registry#10)

### Changed

- **Changed**: Switch license from Apache-2.0 to Apache 2.0-NC (source-available, No Claude exclusion; see LICENSE).
- devDeps `@deepseek-ai/*` closure ride: `0.2.2-rc.1` → `0.2.2-rc.2` (15 packages: agent, attachment, brand, commands, llm, scope, sandbox, session, settings, skill, system-prompt, timeout, tools, user-approval, util-values; `dsh-invariants` stays `0.2.0-rc.2`). Peer-dependency floors untouched (the host preflight's `includePrerelease` semantics already satisfy the new rc).
- **New devDep `@deepseek-ai/dsh-error` `0.2.2-rc.2`** — the rc.2 closure's first release of this package; `dsh-llm@0.2.2-rc.2` peer-demands it exactly and its `lib/index.js` imports it statically, so under `.npmrc` `legacy-peer-deps=true` (no peer auto-install) the test tree failed with `ERR_MODULE_NOT_FOUND` on the first rc.2 run. Dev-only, pinned to the closure version per the dev-pin-rides-the-closure precedent. No source change.
- Lockfile re-resolved on the official registry. Full suite against the rc.2 dev closure: tsc check clean, 543 pass / 0 fail / 1 skipped (the corpus-replay test skips by design without a local `~/.dsh/sessions` corpus), real-host smoke boot PASS under dsh `0.2.2-rc.2`.
- devDeps `@deepseek-ai/*` closure ride: `0.2.1-rc.5` → `0.2.2-rc.1` (15 packages: agent, attachment, brand, commands, llm, scope, sandbox, session, settings, skill, system-prompt, timeout, tools, user-approval, util-values; `dsh-invariants` stays `0.2.0-rc.2` — no 0.2.2-rc.1 of it exists on npm). `@deepseek-ai/schemastery` follows the closure `3.18.4` → `3.19.0` (the rc.1 closure peers `~3.19.0`, keeping one copy and one type graph). Peer-dependency floors untouched. ci.yml host resolution is already newest-of(latest/next) with the prerelease-aware comparator; release.yml's leftover `sort -V` pick is now switched to the same compare (see below). Full suite against the rc.1 dev closure: tsc check clean, 543 pass / 0 fail / 1 skipped, real-host smoke boot PASS.
- **release.yml picks the host closure with ci.yml's prerelease-aware compare** — the leftover `sort -V` decision (which ranks an rc above a same-version stable once one lands on `latest`, so the release would ride the older rc after a stable 0.2.x lands on `latest`) is replaced by the same node comparator ci.yml uses, so the release gates against exactly the closure CI installs. Review hardening on top: the rc segments compare NUMERICALLY per dot segment (`rc.10` > `rc.2` — the plain string compare would pick the OLDER rc once an index reaches two digits; latent only, `latest` has always been a stable, and the pre-existing ci.yml copies keep the string form, so the two agree in practice today).
- Add Apache-2.0 LICENSE file (package.json previously declared MIT without license text)

## 0.25.1 - 2026-10-19

- fix: start the boot chain (pull → replay-distill → consolidation → TTL
  sweep → embedding refresh) on a 1.5s unref'd timer instead of
  setImmediate, so the pull's git/DNS child processes never compete with
  the host's first-frame I/O on a cold, network-starved machine (the
  2026-10-19 boot-stall report: the fetch and startup share the same
  constrained threadpool on a flaky VPN). Chain order, single-flight gates
  and failure handling unchanged.

- **0.2.1 wave verification (`chore(deps)`)**: devDependencies `@deepseek-ai/*` host packages re-pinned `0.2.0-rc.2` → `0.2.1-rc.2` (15 of 16; `dsh-invariants` stays at `0.2.0-rc.2` — no 0.2.1 release exists upstream and the rc.2 host closure no longer depends on it). Peer-dependency floors untouched. CI dsh install restored to newest-of(latest/next) runtime resolution (reverting the 2026-10-17 pin). Full suite against the rc.2 dev closure: tsc check clean, 543 pass / 0 fail / 1 skipped, real-host smoke boot PASS.

## 0.25.0 - 2026-10-11

B 线蒸馏 lesson 分支（wayfinder self-improve B2 决议 3①，spec 卷二 §3.1 批量通道的「提炼」环节——lessons 回路的观察经写缝①投喂后在原仓蒸馏 lane 产出 lesson ops。纯数据面增量，无新 config 键：蒸馏产 lesson 不受 `lessonInject` 闸管，闸 off 时 lesson 照产不注入，正是设计；`lessonInject`/`packageMode` 全默认时注入侧行为逐字节不变）：

- **蒸馏输入分流（`feat(distill)`）**：批处理循环按观察来源分流——`feedObservations` 投喂的 `kind:'signal'`+`source:'fed'` 结构化信号观察（排序特征行，无对话原文）进 lesson prompt 分支；普通观察走现行 `SYSTEM_PROMPT` 逐字节不动（分流判定=fed∧signal 精确组合）。混合窗口每次迭代只跑一个子池（topic 子池保有批头优先权，topic lane 的 GC/纠错/停机语义零漂移），另一子池留在池内下轮取。
- **LESSON_PROMPT 分支（`feat(distill)`）**：判定问句「违反它会犯错误吗？」入 prompt——指向可执行行为规则的信号才立 lesson，给不出行动指令的信号批明确输出 `{"ops":[]}` 无教训可立（宁缺勿滥，空结果观察走既有 3 次 GC 不静默丢）；产出只允许 create 的 lesson op（`kind:'lesson'` + title 条件式短句 + triggers 3-8 condition 触发词 + conclusion 祈使句 action + scope `workspace|global`），非 create 形态在 lesson 分支丢弃（lesson 生命周期是审批门领地）；落库经 saveTopic lesson 分支，`confidence:'hint'`+`source:'distilled'` 由 lane 盖章（B4 审批门升 established，`setLessonStatus` 是唯一晋升写路径），scope 缺省落 workspace、global 不记 workspaceId。
- **矛盾自查（基线版，`feat(distill)`）**：lesson 分支 prompt 附带现有 established lessons 的 slug/title/triggers 清单（hint 不入基线——未成规范无可矛盾），候选与已有教训同情境相反做法时输出 `conflictsWith:[slug]`（白名单=基线清单内 slug，幻 slug 不落账）；每条命中落 pipeline-events 新事件 `lesson-conflict-flagged`（detail 含 op/冲突清单/声明数），处置=仍产 hint 草稿、不改任何生命周期状态，新覆旧由 B4 审批门裁决；run detail 增 `conflict-flagged N lesson draft(s)` 注记。
- **lesson op schema 门适配（`feat(distill)`）**：triggers 3-8（与 topic 同款强字段契约）+ conclusion(action) 必填 + scope 枚举校验（缺省不算缺陷——落库默认 workspace，非法值才算）；补问重试一次仍缺丢弃并落账，沿用 `distill-op-invalid`/`distill-op-retry-exhausted` 词汇；observed_ids 桥语义不变——落库后来源观察 markDistilled（distilledInto=lesson slug），纠错重试与 schema 补问均留在对应分支的 prompt 上。
- **测试**：529 → 543（`distill-lesson.test.mjs` 14 例：LESSON_PROMPT 契约/SYSTEM_PROMPT 无 lesson 串扰/分流与混合窗口双子池隔离/lesson frontmatter 落库/consumed 闭环/判定问句空结果/update 形态丢弃/conflictsWith 落账与幻 slug/schema 门三态/observed_ids 纠错留 lesson prompt）；既有 529 例零改动全绿（含 distill/links 的 prompt 断言）。

## 0.24.0 - 2026-10-11

B 线 lesson 数据面 + 双写缝（wayfinder self-improve 图 B2/C1/B4 决议，全部 default off——`lessonInject` 三态总闸 `off|shadow|on` 默认 `off`，关闭且无 lesson 数据时行为与 0.23.0 逐字节一致，守卫测试钉死）：

- **lesson kind 数据面（B2，`feat(okf)`）**：store kind 枚举新增 `lesson`（`type: Lesson`，大小写不敏感识别；`TopicKind`/`topicKindOf` 落 okf、store 重导出对齐 §6.5 锚点）；frontmatter 增 `scope`（`workspace` 默认|`global`，lesson 必带）/`confidence`（`hint` 默认|`established`，**事实源**）/`source`（`distilled|correction|manual`，默认 `manual`，卸载回收按 source≠manual）/`workspaceId`（写入时记 cwd hash，MJ-2；scope=global 时空）。confidence↔status 派生（hint↔draft、established↔stable，`deriveLessonStatus`）；枚举值非法一律降级默认不炸文档（triggers 先例）。lesson 条目与 topic 在 roster 层永久分流（`roster`/`rosterSync` 跳过 lesson；`lessonsSync` 只出 established+scope 过滤后的条目，mtime 缓存与 roster 共享）——lesson 永不借道 topic 词法管线，整理 lane 与 topic_search 不触及。
- **lessonInject 三态总闸（C1 MJ-4/B4 MJ-4，`feat(service)`）**：新键 `lessonInject`（默认 `off`，volatile 热更）。off=established lesson 不注入不 shadow（注入侧零行为）；shadow=lesson 优先席同轮双算落旁路账 `meta/lesson-shadow.jsonl`（package-shadow 同款纪律：独立文件、512KB 紧缩、写失败静默、只特征不含 query 原文），不落上下文；on=注入生效。**注入查询只认 established**（MJ-3：hint 仅供审批队列，永不注入）；命中判据=trigger 通道（triggers 承载 condition，教训不撒背景网）；dedup/suppressEcho 与 topic 同规则；scope 过滤=workspace lesson 的 workspaceId 比对当前 cwd hash（`$DSH_TOPICS_WORKSPACE_ID` 可覆写；scope=global 与缺 workspaceId 的存量条目不过滤）。与 A3 档位组合矩阵（MJ-C）：lessonInject=on 且 packageMode off/shadow（旧平铺形态）时 established lesson 以普通条目位注入（带 `lesson source:x` 标记）；packageMode on 时占直接相关层优先席——`PackageCandidate.prioritySeat`（排序置顶+豁免 ≤2 席帽，仍受预算约束，主层 ≤2 席中命中 lesson 至少 1 席）。ilog 增量字段 `lessonInject`/`lessons`（仅闸开且有命中时出现）。lesson-only 库不被 topic roster 空早退挡住。
- **双写缝（C1 MJ-5，`feat(service)`）**：service 导出两方法，供新仓经宿主进程调用（新仓禁直写 bundle 文件）；均走 store 锁+索引重算，`opts.actor` 必填（空 actor 整调用拒绝），每次调用落 `meta/pipeline-events.jsonl` 审计行（新 kind `seam-observations-fed`/`seam-lesson-status`）：
  - `feedObservations(obs: StructuredObservation[], opts: { actor }): Promise<FeedResult>` —— B1 §2.1 白名单结构化观察（type/at/sessionId/detail 标量特征，对话原文结构上进不来，红线⑤）追加进 observations 流：`kind:'signal'`+`source:'fed'` 来源标记+`by:actor` 审计字段，文本为排序特征行 `[type] k=v`；未知字段剥离、detail 全被剥离（对象走私）整条拒绝、近期尾部（500 条）特征键去重计 duplicates；返回 `{accepted, duplicates, rejected, ids, error?}`。
  - `setLessonStatus(slug, to: 'established'|'deprecated'|'removed', opts: { actor }): Promise<StoreResult>` —— established 翻 confidence（事实源）派生 status=stable；deprecated 翻 status（confidence 不动，deprecatedTtlDays 清扫接管）；**removed=先归档再移出 roster**（字节级拷贝进 bundle 内 `archive/lessons/<slug>-<时间戳>.md` 后删 `topics/<slug>.md`，同一 git commit 可 revert，红线④）；not-found/not-a-lesson/未授权一律拒绝并落审计。
  - 共享类型 `StructuredObservation`/`FeedResult`/`StoreResult` 由本仓 index.ts 导出（C1 决议 3：原仓导出，不抽共享 lib）。
- **saveTopic lesson 入参（`feat(service)`）**：`kind:'lesson'` 切 OKF type 并按 §6.2 盖 lesson frontmatter（scope/confidence/lessonSource/workspaceId，更新保留语义，deprecated 不被 topic_save 静默复活）。
- **测试**：512 → 529（`lesson-seams.test.mjs` 17 例：lesson 往返与派生/roster 分离/默认 off 逐字节守卫（双服务比对）/三态注入与 shadow 旁路账/hint 不注入/scope 过滤/优先席/MJ-C 组合/removed 归档（git name-status 钉 revert 面）/未授权与非法目标拒绝/白名单脱敏与去重/config 键解析）；528 过 / 0 红 / 1 skip 为既有本地语料跳过。

## 0.23.0 - 2026-10-11

A 线注入质量实现（wayfinder self-improve 图决议，全部 default off——`packageMode` 三态总闸 `off|shadow|on` 默认 `off`，关闭时行为与 0.22.0 逐字节一致，守卫测试钉死）：

- **相关性三层信息包（A3，`feat(digest)`）**：`assemblePackage` 纯函数——直接相关（≤2×~120 tok，机器拼 why 行+指令式 topic_open 打开引导+收益预告）/邻域（≤3×~40 tok，图扩展与慢道 picks 带边来源）/弱信号（nearFloor 头部 ≤2 合并一行）；包头一句「为什么是这批」；预算分层装箱总 600 硬顶；琐碎 query 降档双臂（tokenize ≤3 或去空白 ≤16 字且无名词实体）→ 整包跳过 0 tok。pointer/digest 双模式并存，门控在 service 层。
- **语义重排器（A4，`feat(retrieval)`）**：`sanitizeQuery`（剥 code fence/URL/提示符+96 token 上限截断，治 p90=462 的粘贴污染）；`meta/embeddings.json` 本地索引 + `rerankNearFloor`（ollama nomic-embed-text，仅重排 0.20–0.30 带，任何失败原序透传）；`embedQuerySync` 同步 query embed（250ms 硬超时，ADR 0017 本地例外）；boot 期索引校验+增量重建（packageMode 关时零动作）。新增 `embeddingProvider`（v1 仅 `ollama`）/`embeddingModel`/`packageMode` 三键（全 volatile）。
- **慢道全留痕（A4，`feat(quality)`）**：`SlowOutcome` 七态枚举（no-run/no-claim/no-candidates/llm-error/timeout/delivered/expired）贯穿 dispatch/produce/consume/expire 全路径，随 pending 进 ilog `slowOutcome` 字段；produce 静默吞错改为「吞异常+必落 outcome」——治 484 轮零交付不可诊断。
- **管线事件账（A2/A6/A4，`feat(pipeline)`）**：`meta/pipeline-events.jsonl`（jev-log 纪律：字段白名单/512KB 紧缩/写失败静默），kind：slow-lane-outcome / distill-op-invalid / distill-op-retry-exhausted / link-ref-rejected。
- **蒸馏建边+op 硬校验（A2/A6，`feat(distill)`）**：SYSTEM_PROMPT create/update 增 `links` 字段（白名单=已存在 slug∪本批 op slug，非法剔除落账）；create op 的 triggers/description 缺失重试一次仍缺即丢 op 落账（被丢观察走既有纠错路径不静默）；links 落正文 `# Links` 段 wikilinks——既有 bodyLinkSlugs→backlinks→图游走链路自动纳边，零新增边类型。
- **shadow 旁路账（A5，`feat(service)`）**：`packageMode=shadow` 时新旧注入同轮双算，对比落 `meta/package-shadow.jsonl`（特征字段不含 query 原文）。
- **测试**：436 → 507（embedding 客户端 mock 全 outcome/query 清洗 golden/语义重排合成向量+降级/三键 config/三层包 golden 与降档/slowOutcome 全路径定性/pipeline-events 白名单紧缩/distill links 白名单与 schema 门/store links 落库）；default-off 逐字节守卫（双服务 deepEqual）沿用 zeroOpenDecay 家法。

## 0.22.0 - 2026-10-09

注入 vs 打开行为度量三连：open 事件富化、stats 面板与口径修复、零打开衰减调参开关（默认关）。

- **opens 富化（`feat(opens)`）**：`topic_open` 记录新增 `sessionId` / `source`（`pointer|search`）/ `score` / `sinceInjectionMs` —— 归因走廉价注入日志尾部扫描（同会话、48h 窗口内、raw hits 含该 slug 即算 pointer，deduped 也算），旧数据（仅 slug/at）照常读取；归因是遥测，读取失败不阻塞工具。
- **stats 面板（`feat(stats)`）**：`/topics stats` 新增注入 vs 打开面板 —— 口径修复后的 open rate（分母只数真正渲染的指针：deduped/echoed/dropped 剔除、slow 计入、fast+slow 同 slug 每轮一次；分子只计注入窗口内的打开，旧 open 日志不再抬高新窗口的打开率）、per-topic Top-10 表、零打开高频清单、pointer/search 来源拆分、按命中分分桶（`[0.3,0.5)`…`[5,∞)`）的打开率。
- **零打开衰减（`feat(retrieval)`，默认关、配置门控休眠上线）**：新增 `zeroOpenDecay` 键（默认 `false`，volatile 热更，`/topics set zero-open-decay on|off`）—— 滚动 30 天内真正注入 ≥5 次且 opens.jsonl 全期 0 次打开的 slug，命中分在 matchThreshold 裁剪前乘 0.5，reasons 追加 `zero-open-decay`；跌破阈值的候选自然落入 nearMisses 并带标签，日志可见原因。零打开规则抽成单一共享助手（`ilog.aggregateZeroOpen` + `renderedPointers`，stats 面板与打分衰减两消费方共用）；打分侧读 injections 尾部（`ZERO_OPEN_TAIL=500` 行，覆盖 30 天窗）+ opens 全量，mtime 缓存一轮至多读一次，读取失败 fail-open 跳过衰减。动机：24 个「注入 ≥5 次、0 打开」的高频话题长期霸榜，而 score 与打开仅弱相关（阈值 0.3 不动）。
- **测试**：421 → 433（`aggregateZeroOpen`/`renderedPointers` 规则与 30 天窗口边界、面板窗口化零打开清单、`scoreTopic`/`searchTopics` 衰减与 nearMiss 降落、service e2e 默认关逐字节不变 / 开衰减 / 打开一次豁免 / <5 轮 / 窗外不计、config 键解析）；既有用例零改动保持绿。


### 0.2.0-rc.2 地板抬升（勘误归档：该改动实际随 0.22.0 发布——0.22.0 的 peer 地板已是 rc.2，此节 0.22.0 发版时漏切）

raise dsh host floor to 0.2.0-rc.2（peer floors：dsh-tools / dsh-llm / dsh-settings / dsh-skill / dsh-commands / dsh-util-values `>=0.1.7-rc.1` → `>=0.2.0-rc.2`；devDeps 闭包十六包同步钉 0.2.0-rc.2；`package-lock.json` 同步重生成，`npm ci` 兼容）。

- **cordis devDep 4.0.2 → 4.0.4（逼升）**：0.2.0-rc.2 全系 dsh 包 peer 声明 `~4.0.4`，4.0.2 满足不了（0.1.7 波 dsh-llm-net-retry 同款随动）；peer `^4.0.2` 上限不变仍兼容。schemastery 3.18.4 维持。
- **`@deepseek-ai/dsh-sandbox` 钉保留并抬 0.2.0-rc.2（未按拍板删除）**：审计「src 零 import = 未用钉」的判定在 install-graph 层不成立——`dsh-tools@0.2.0-rc.2` 把 dsh-sandbox 声明为 peerDependency 且 `lib/index.js` 顶部无条件 `import { ESCALATION_TARGETS, … } from "@deepseek-ai/dsh-sandbox"`；本仓 `.npmrc` 明确 `auto-install-peers=false`（@deepseek-ai 靠 devDeps 手钉、pnpm 不自动装 peer 的仓规，同 dsh-vault / dsh-model-sync）。实测删钉后所有 import dsh-tools 的测试文件加载期 `ERR_MODULE_NOT_FOUND`（409 例全灭）；恢复钉即全绿。这正是 0.1.7 波加钉的原因（当时 CHANGELOG：「dsh-tools 0.1.7-rc.1 的模块图硬引入」）。
- **测试**：409 例，408 过 / 0 红 / 1 skip（既有本地语料跳过：无 `~/.dsh/sessions` corpus）；真机 smoke 于 0.2.0-rc.2 宿主 scratch profile 装载/移除全通过。

dsh 支持下限抬到 `>= 0.1.7-rc.1`（peer floors：dsh-tools / dsh-llm / dsh-settings / dsh-skill / dsh-commands / dsh-util-values；devDeps 闭包同步钉 0.1.7-rc.1，README 同步）。

- **启动事件单监听**：0.1.7 的 creation transaction 只发一次串行 `agent/created`（payload `{ agent, source: 'startup'|'resume'|'clear'|'compact', signal? }`），`agent/session-start` 已删除且无 shim——0.16.1 的双名注册与 per-session 去重 Set 一并拆除（registry 保证每 entry 恰好一次 announce，`/clear`、compaction 重建的新 entry 合法地重跑启动链；teardown 无需再重新武装）。插件逻辑不依赖旧 source 语义，新枚举天然对齐。
- **boot 兜底（语义：插件初始化永远不能挡死会话启动）**：0.1.7 里串行 `agent/created` 监听器抛错＝该 agent 创建整体回滚。监听器改为「全量且同步」——payload 读取（含 getter/proxy 抛错的敌意 payload）、启动链触发全程 try/catch，失败只 warn 从不外抛、从不返回 thenable；启动链整体（pull → replay 蒸馏 → 整理 cadence → deprecated-TTL 清扫）经 unref 的 `setImmediate` 挪出创建事务——串行派发的其余监听器与 loop start 不再等链路的同步前奏，定时器也不挽留垂死进程。链路内部失败同样只 warn（pull 失败不再静默、链级异常有宿主日志落点），replay 蒸馏与 TTL 清扫照旧 fire-and-forget。
- **模型消息 source 声明**：0.1.7 删除共享 catch-all 的 `'plugin'` message-source kind（MessageSourceMap 改为各生产者在自己模块内 merge 扩展），蒸馏调用改用本插件自声明的 `'topics-memory'` kind；未知 kind 按契约降级为不透明内容，旧宿主渲染不受影响。
- **删除 `@deepseek-ai/dsh-code-runtime` devDep**：src 未使用且 0.1.7-rc.1 该包不存在（404），按拍板直接删除而非抬版；dev 闭包新增 `@deepseek-ai/dsh-sandbox`（dsh-tools 0.1.7-rc.1 的模块图硬引入）。
- **`session.snapshotEvents` 保留**：0.1.7-rc.1 仍在 dsh-session 上；本仓唯一调用点是快道 log 回放的数据源且带投影读数 fallback，迁 SessionMessageProjection 属存量清零专项（地图雾区），不在本次顺手迁移，调用点已注明。
- **settings 迁移（SettingsForms）**：0.1.7 删除运行时 namespace 注册表——`ctx.settings.register()` 不存在导致 apply() 抛 `settingsNs.register is not a function`、插件整体不激活（真实 home 冷启 smoke 抓到）。迁移到官方新形态（同 dsh-cron / dsh-mcp-adapter 拼法）：插件 `export const Config`（= TopicsConfig，26 键全部 `.volatile()`，设置页可编辑且免重启热更），`apply(ctx, config)` 接收活引用（`VolatileRef.get()` 快照读，裸夹具传纯值同核）；`/topics set` 写 `ctx.settings.mutate('dsh-topics-memory', ops)`（ns=profile entry id）。`migrateLegacySettings`（llmwiki→topics 运行时迁移）随之删除：0.1.7 宿主自行一次性导入旧 settings.yaml 后改名，插件级迁移无 API 可依；数据目录 `~/.dsh/llmwiki` 迁移不受影响。schemastery devDep/peer 抬 3.18.2→3.18.4 对齐宿主闭包（3.18.2 类型无 `volatile`）。
- **测试**：315 → 305（新增：敌意 payload 监听器不抛错、`'compact'` 重建重跑链路消费新积压；删除 settings-migration 11 例——被迁移 API 已不存在；dedup/quality/llm-scope/skill 夹具从 `ctx.settings.register` fake 改为 `apply(ctx, overrides)` 直传纯值）；既有启动链用例迁到新枚举（`source: 'startup'/'resume'/'compact'`），双发射去重用例改写为重建语义；夹具 source kind 从已删除的 `'plugin'` 迁到 `'topics-memory'`；1 skip 为既有本地语料跳过。README/README.zh/SKILL.md 配置入口章节同步到设置页条目模型。
- **Plugin Manager 展示元数据**：新增 icon.svg 与 locale/{en,zh}.json（`meta.title`/`meta.description`，官方 readPluginMeta 约定），package.json 声明 `icon` 并将两者入包。
- **旧 settings 段一次性自动迁移（0.1.5→0.1.7 升级无感知）**：0.1.7 宿主把旧 settings.yaml 按「section 名 = entry id」一次性导入并改名 `settings.yaml.imported`，而本插件旧段名是 `topics` ≠ entry id `dsh-topics-memory`——用户的旧配置被静默丢弃。新增 `src/legacy-import.ts`：boot 时读 `settings.yaml.imported`（兜底 `settings.yaml`）的 `topics:` 平铺段（纯函数解析器：只收直接子级标量，剥引号、number/boolean 推断、单行引号包裹的流式 JSON 解析；嵌套块/折叠值保守跳过），仅把「旧值 ≠ 当前生效值」（Volatile ref `.get()` 读）的键经 `ctx.settings.update('dsh-topics-memory', patch)` 写回，成功后落审计档 `~/.dsh/storages/dsh-topics-memory/legacy-import.json`（`{at, outcome, source, imported, skipped}`，outcome 含 imported/no-op/no-legacy/no-section）——marker 已存在则整个迁移跳过（幂等防复活）；update 失败不写 marker 下次 boot 重试；settings seam 不可用不读不写；全程 try/catch 只 warn，绝不影响激活。apply() 改为 async（import 位于函数体末尾，其上全部注册保持同步；cordis 4 将返回的 promise 作为 setup barrier 等待）。测试 +18（`legacy-import.test.mjs`：解析器纯函数 7 例 + fake-seam 导入逻辑 11 例）。
- **System One 决策层（实验，default off）**：慢车道 rerank 换 jev 批量 noul 门控、整理 lane pair 前置过滤、快道词法门 shadow 对账（verdict 只落 decisions.jsonl，不碰 ilog 注入记录）、`meta/decisions.jsonl` 三层埋点（本地 only、脱敏）、secret gate 内嵌（出网前完整 body 扫描，命中不发送）；config 新增 `jev*` 七键（前述五键 + `jevLayaFallback` / `jevLayaUrl`：本地 laya 陪跑，默认关——纯遥测对照（真实负载实测 laya 批内排序与主路一致率 0/14，不接管决策），判定行新增 `backend`/`degraded` 两列），失败一律 fail-open 回退现行为（ADR 0016–0019；设计全文 `docs/design/2026-09-25-system-one-integration.md`）。新增随包 skill `dsh-topics-memory-laya`：laya 陪跑的安装/启动/配置/验证向导。

## 0.17.1 (2026-09-21)

0.17.0 编号跳过（从未发布到 npm），两轮审查修复合并首发：第一轮为快道注入静默死亡修复（原 0.17.0），第二轮为审查跟进（oldfox GO-with-conditions：CONCERN A 积压错位 + CONCERN B 归因语义）。

快道注入静默死亡修复（dsh 0.1.5-rc.2 claim 时序事故，2026-09-21 探针台三向判决定谳）：宿主投影化 inbox 后，`session/event` 派发按注册顺序同步执行——SessionProjectionRegistry 的 eager drive（hooksOrder[0]）先于本插件 handler（hooksOrder[10]），`agent/inbox/spliced` 到达时 `agent.inbox.nextTurn` 已是 post-splice 空窗口，旧契约「live dispatch 先于投影变更」失效，claimed 文本重建恒空 → 静默 return，注入连续数周零轮次而无任何日志痕迹。候选 B（agents 注册表查不到会话）已被探针排除（agentFound=true）。

- **claimed 文本重建改道——会话 log 回放，对监听注册顺序零依赖**：投影读数为空时，折叠 `session.snapshotEvents(0, event.seq)`（当前 splice 之前的日志前缀）里的全部 `agent/inbox/spliced` 条目重建 pre-splice pending 窗口，再按事件坐标（target/start/removedCount）切片。正确性依据（宿主源码核实）：dsh-agent-loop 的 InboxProjector 把 append/prepend/replace/remove/claim/cancel 全部经 `mutate()`，而 `mutate()` 把归一化坐标**连同 inserted 完整消息**append 进会话 log——回放数据源与投影 registry 自身的构建源相同，何时折叠都正确。原语义逐字保留：仅取 `kind:'user'`、文本块抽取规则、start 偏移、next-turn/next-step 目标区分、多消息 `\n` 连接。旧宿主（<0.1.5）上投影读数照旧先行且非空，回放不触发，零行为变化；`agent/inbox/discarded` 侧信道方案已核实不可行（claim 路径 `discardRemoved=false`，discarded 事件只随 cancel 发射）。
- **可观测性——spliced 早退路径低噪声日志**：`agent-missing`（agents() 查不到会话）与 `empty-claimed/<source>`（重建后仍无用户文本，source 标记最后来源 projection / log-replay）经宿主 logger 首次即告警、此后每 50 次汇总一行；canceled/零删除这类常规宿主流仅 `DSH_TOPICS_DEBUG=1` 时记录；autoInject 关闭（用户意图）不记录。本次事故的死因之一就是全路径静默。
- **`/topics status` 快道心跳**：新增「快道心跳」行，显示 `injections.jsonl` 末条轮次时间；当「观察 lane 24h 内仍在记录，但快道 >48h 无轮次（或从未注入）」时输出 stale 警告——同类静默死亡下次 24h 内可见。autoInject 关闭时不渲染该行。
- **测试**：新增 `fast-lane.test.mjs` 9 例（事故形态复现：post-splice 空投影 + log 回放重建、next-turn/next-step 目标隔离、start 偏移、user 过滤、多文本块连接、canceled splice 亦参与折叠、畸形条目降级、seq 截断守卫）；`commands.test.mjs` 增心跳四态（新鲜/陈旧/从未注入/关闭）。

审查跟进（oldfox GO-with-conditions）：CONCERN A（must）积压错位 + CONCERN B（should）归因语义。

- **CONCERN A——event.seq 存在时 log 回放无条件优先**：0.17.0 的门控「投影读数为空才回放」在 next-turn 积压 ≥2 条时错位：post-splice 投影**非空**但左移一位（宿主 `claim()` 恒为 `mutate('next-turn', 0, 1, …)`，取队首一条），claim msg1 会取到残留 msg2 的文本，回放根本不武装。改为：事件带 seq 即先折叠回放且**其裁决为终审**（fold 成功后不再咨询投影——回放切片为空也不降级，否则又把错位残条读进来）；投影读数降级为无 seq 宿主（或 `snapshotEvents` 不可达）的 fallback。这也修正了 0.17.0 commit message 的过度声称「no longer depends on dispatch order at all」——在空门控下该命题不成立（非空投影仍优先），0.17.1 起才真正对派发顺序零依赖。坐标语义对照宿主源码核实（`packages/core/agent/src/inbox.ts`）：`append` 尾插 `start=len`、`claim` 取 `next-turn[0]`，事件形状 `{target, start, removedCount?, inserted, outcome?}` 与插件折叠一致。
- **CONCERN B——claimedSource 按实际来源如实标记**：`log-replay` = 回放产出了裁决（含空裁决）；`projection` = 仅 fallback 路径（无 seq / snapshotEvents 不可达 / fold 失败）实际供文本。旧代码在投影非空时即标 `projection`，即使宿主本应以回放为权威。选择逻辑抽成纯函数 `resolveClaimedText`（handler 内不再内联，可单测）。
- **可观测性——service 层空 roster 早退接上 silentExit**：`retrieveSync` 的三条件早退（autoInject 关 / query 空 / roster 空）不写 ilog 记录且原先全静默（P8 枚举过的静默早退，正是 E2E 空试验台的死因）；`retrieveForTurn` 现以同一低噪声日志器上报 `no-roster`（首次即告警、此后每 50 次一行）。
- **测试**：`fast-lane.test.mjs` 9 → 16 例——积压错位双锚点（批量 insert / 两条独立 append 的 post-splice 非空错位投影，断言取到被 claim 的 msg1 而非残留 msg2）、回放终审不降级、无 seq 与 snapshotEvents 不可达两条 fallback、CONCERN B 归因、经 `resolveClaimedText` 的事故形态复现。

## 0.16.1-next.1 (2026-09-20)

启动链监听面从 `session/event` firehose 迁到 agent bus——会话启动事件只走 agent bus、从不出现在 firehose 上（firehose 只携带 Session.append 类型，此前短暂落地的 firehose 双匹配在真实宿主上永不命中），`sync.pull → store.ensure → boot-replay 蒸馏 → consolidation cadence → deprecated-TTL 清扫`整条启动链由此在 0.1.5 / 0.1.6 宿主上都真实触发，无需抬 dsh 支持下限：

- **agent bus 双监听 + per-session 去重**：为 `agent/session-start`（同步事件，payload `{ agent, source }`，dsh-agent-loop ≤0.1.5 发射）与 `agent/created`（0.1.6-alpha.1 起 B-11 把启动通知并入异步串行 announcement，payload `{ agent, source, signal? }`，弃用旧名）各注册一个监听器。0.1.5-rc.2 的 creation transaction 两个名字都发射，per-session Set 把一对事件折叠为一次启动链；永不发射某个名字的宿主上对应监听器只是从不被调用，零成本。
- **teardown 重新武装**：session teardown 的 cordis 事件（`agent/disposed` / `session/disposed`）清除该 session 的去重条目，resume 场景再次启动时链路重新可触发。
- **防御面**：只有 `{ agent }` 是结构依赖，payload 缺 agent id（畸形）静默 no-op，其余字段防御性处理；对当前 0.1.5-rc.2 主机零行为变化——双发射去重后链路照常只触发一次。
- 测试 293 → 298（全绿；1 skip 为既有的本地语料跳过，与本次无关）。合同测试四例：`agent/created` announce 形态 `{ agent }` 触发 boot-replay、双发射去重只跑一次链 + teardown 重新武装、畸形 payload 静默 no-op、firehose 事件（`turn/start`）不触发链路。

## 0.16.0 (2026-09-14)

### Changed
- `/topics stats` 的 near-miss 分布由逐桶 markdown 表格（常见会话 20+ 行）改为横向 sparkline：刻度行 + 条带行共两行（≤50 列，TUI 不折行），对数刻度（log₁₀(count+1)）保住 200:1 的计数动态范围，区间内的零计数桶画 `·` 保持分数轴连续；阈值数值移入节标题。调参建议（`tuningHint`）仍读原始 histogram，逻辑不变。
- **测试**：新增脱敏 fake 会话回放夹具（`test/fixtures/nearmiss-fake-session.json`，形状取自真实会话、计数扰动、slug 全部虚构），经 `appendInjectionRecord` → `aggregateStats` → `/topics stats` 全链路回放并钉死两行渲染输出；`sync` 用例的 debounce 竞态（全量跑红/单跑绿）由定长 sleep 改为最多 10s 轮询。测试 287 → 293。

## 0.15.0 (2026-09-11)

### Changed
- dsh 支持下限抬到 `>= 0.1.5-rc.2`（peer floors：`dsh-tools` / `dsh-llm` / `dsh-settings` / `dsh-skill` 等；README 同步），closure 随 0.1.5-rc.2 线（dev pins、locks；0.1.5 是 rc.1 的纯版本重钉、代码零差异）。
- 观察器改为从 `assistant/message` 结算事件读取助手文本——firehose 上已无流式 `assistant/chunk` 事件；失败的尝试（`assistant/attempt`）有意跳过：那些文本从未抵达用户。

## 0.14.0 (2026-09-09)

整理 lane（consolidation）——「记忆是编辑出来的不是攒出来的」的后半句落地：蒸馏把观察沉淀成 topic，整理让 LLM 园丁定期修剪已落库的 topic 池本身（2026-09-09 语料审计：136 条中存在一字不差的重复对、同主题碎片化 3~5 条、50 条 draft 无人晋升）：

- **新配置 `consolidate-cadence`（默认 `daily`，取值 off | daily | 3d | 7d）**：会话启动时检查上次整理时间（`meta/consolidate-state.json`），到期即在后台自动跑——不阻塞启动、全局单飞。复用蒸馏模型路由（`distill-provider` / `distill-model`，不新增路由配置），未配蒸馏模型则整条 lane 闲置。模型调用失败不推进时间戳，下次启动自动重试；模型完成评估（含「无需整理」）才记节拍。
- **本地聚类定向投喂**：title/tags 词面 Jaccard（拉丁词 + 中文 2-gram）≥ 0.3 才成候选簇（union-find 连通分量，簇封顶 6 条），模型只看「长得像」的簇——单 run 最多 8 次模型调用，按相似度峰值降序处理，剩余簇留待下个周期。实测本机 136 条语料恰好聚出 5 簇，全部为真重复对。
- **四类动作、越权即弃**：merge（结论并集合并，survivor 存活、被并入条目标 deprecated 并在结论顶部留指向 survivor 的指针行）、promote（draft → stable）、deprecate（status 标记，不删正文）、refresh（仅 title/description/tags/triggers 元数据；**禁止改结论**——重写结论是 merge 的专属路径）。禁止 create；slug 必须逐字来自 bundle，自合并/幽灵 slug/缺结论/越权 refresh 一律丢弃计数，单 run 最多应用 12 个 op。
- **`/topics consolidate` 手动命令**：无视 cadence 立即跑，逐动作输出理由；全部变更走正常 saveTopic 路径逐条 git commit——`/topics history <slug>` 可追溯，`git revert` 即回滚。`/topics status` 新增「整理」行（节拍 + 最近整理结果）。
- **deprecated TTL 清扫（新配置 `deprecated-ttl-days`，默认 `15`，`0` 关闭）**：deprecated 条目超过 N 天在会话启动时自动删除——纯本地规则、不依赖模型路由（蒸馏未配置也照常清扫）。时间基准是 `generated.at`（deprecated 条目落定后无人再动，该戳即"进入废弃的时刻"）；每条删除独立 git commit（消息含废弃日期），远端历史永久可找回；时间戳不可解析的条目跳过不猜。删除发生时打宿主日志列明清单。
- **使用信号回路（ADR 0015，新配置 `usage-boost`，默认 `0.15`，`0` 关闭）**：ilog 里免费积累的行为数据首次反馈回检索——近 30 天被注入命中（1 票）/`topic_open` 点开（3 票）的 Topic 检索加分，计入门槛数字分但三重约束：帽 0.2（低于 0.3 阈值，使用永远不足以单独抬条目过门）、词面分为 0 不加（零相关不靠资历入选）、结构门不豁免（ADR 0014 不变式）。命中条目的 reasons 带 `usage:+n` 回放证据；聚合结果 mtime 缓存，冷启动零影响。动机：命名漂移的常用条目（弱词面、常年 gate 之下）终于能被使用史捞起来。同源统计（`injections30d`/`opens30d`）进整理 lane 簇 payload，prompt 加零使用护栏句——「冷门」是 deprecate/refresh 的支持证据而非充分条件。
- **修 retired 条目仍参与注入（整理语义的硬依赖）**：`roster()` / `rosterSync()` 现在排除 deprecated——此前 deprecated 只是统计口径，命中、排序、注入、depends 图游走照旧，合并退场的旧条目会继续和 survivor 抢注入预算。
- 测试 267 → 282：分簇（重复聚簇/单例丢弃/封顶 6）、cadence 门（off/首跑/未到期/到期）、merge/promote/deprecate/refresh 落盘与指针行、6 类无效 op 丢弃、失败不推进时间戳、单飞去重、roster 排除 deprecated，另有一条真实备份语料（136 条，本地副本、零网络）断言一字不差重复对必落同簇。

## 0.13.1 (2026-09-09)

内置 skill 改名：`dsh-topics-memory` → `dsh-topics-memory-config`（生态统一 `-config` 后缀）。skill 为进程内注册、包外零落盘，升级即自动迁移——更新包并重启 dsh 后新名生效，无手工清理项。

## 0.13.0 (2026-09-08)

随包发布「使用与配置指南」skill（dsh 插件生态统一改造，对齐 dsh-vault / dsh-llm-proxy 同款机制）：

- **内置 skill `dsh-topics-memory`**：`skills/dsh-topics-memory/SKILL.md` 经 `ctx.skills.registerProvider` 随包发布（`inject` 顶层加 `skills` seam），内容为中文使用与配置指南——`topics:` 段全部 23 个键、/topics 命令族速查、`ask_user_question` 首次配置向导（存储模式 / 蒸馏模型路由 / 注入档位 / 自动观察）、pointer/digest 注入形态与排障。模型可按触发词（topics、记忆、蒸馏、llmwiki 等）自动路由读取，用户也能显式唤起。
- **防漂移测试**：`test/skill.test.mjs` 断言 provider 注册形态、frontmatter `description` 与代码内硬编码 `SKILL_DESCRIPTION` 逐字一致（≤500 字符路由预算）、`stripFrontmatter` 的容错语义——指南文案与包内文件不再可能各自漂移。
- **打包与依赖**：`files` 加 `skills`（skill 正文随 npm 包分发）；新增 optional peer `@deepseek-ai/dsh-skill`（`>=0.1.2-rc.1`，devDeps 同步钉版）；现有测试的 mock ctx 补 `skills.registerProvider`。
- **README 修正（en/zh 配置表）**：补齐缺失的 `suppressEcho` / `injectMode` / `qualityLane` 三键；`includeSubagents` 默认值 `true` → `false`（代码自 0.7.0 起即为 false，文档漏改），「已知边界」的同款错误表述一并改正。
## 0.12.0 (2026-09-08)

统计/状态类命令输出全面 markdown 表格化（TUI 对含 GFM 分隔行的命令输出自动切 Markdown 渲染，`/topics list` 的表格已在 0.11.0 验证渲染效果）：

- **`/topics list` 加 `#` 序号列 + 最新优先 + 100 条封顶**：表头变 `| # | Slug | 标题 | 状态 | 标签 | 更新 |`；排序从 slug 序改为 `generated.at` 降序（store 每次写 topic 都重盖该戳，即更新时间；同戳以 slug 稳定）；超过 100 条只显示最新 100 行，末尾以「… 其余 N 个更早的 Topic 未显示（/topics show \<slug\> 直达）」提示，总数仍在表头。
- **`/topics status` 表格化**：`字段/值` 两列表，复合行（draft/stable/deprecated、注入参数、蒸馏路由）语义不变；路径头行与条件行（最近蒸馏 / 上次推送 / 同步错误）保留，仅出错时出现的行仍条件出现。
- **`/topics stats` 表格化**：概览指标进 `指标/值` 表（hit rate、零命中轮、平均命中、预算占用、慢道参与轮、指针打开率、回声抑制，条件行照旧条件出现）；Top-N（Slug/注入次数）与 Near-miss 分布（分数段/次数）各自成表；调参 hint 保留在表外。
- **`/topics history` 表格化**：`Hash/时间/变更/当时的结论` 四列表，无结论以 — 占位，`└` 次行结构并入结论列。
- **`/topics config` 表格化**：`配置项/值` 两列表，键名仍是 displayKey（kebab-case）。
- `/topics show`（文档阅读页）、`/topics graph`（HTML 关系图）、onboard 向导与操作类结果不表格化——它们不是统计清单。
- 测试 262 → 263：list 序号/最新序/截断+溢出提示（102 条夹具，1ms 间隔保证 generated.at 严格递增），status/stats/history 断言随新格式重写。

## 0.11.0 (2026-09-08)

注入价值审计落地（2026-09-08 审计：40% 有帮助率，三大发现各对应一项修复）：

- **修 `topic_open` 的 INVALID_TOOL_OUTPUT（审计发现 #2 的根因）**：宿主工具输出校验把任何含 undefined 值键的对象判为非 lossless JSON；无 description 的 topic 每次 open 都会报错（审计 ②⑦ 的实锤路径）。`openTopic` 现在省略而非以 undefined 传可选字段（description；`topic_history` 的 conclusion 同修），输出以宿主同款 `isJsonValue` 断言钉进测试。
- **`topic_open` slug 归一化（审计 ⑨）**：指针渲染为 `(topics:<slug>)`，模型会整段复制回来当参数；现在经 `unwrapTopicRef` 解包（`topics:` / `topics/` / `.md` 均容错）后再过写路径同款 `slugify` 折叠大小写——只解包不折叠会在大小写敏感的 bundle（Linux）上漏掉已存文件（CI 首轮发版抓到并修复），open 流水记录干净 slug。
- **蒸馏回声抑制（审计发现 #3，新配置 `suppress-echo`，默认 on）**：本会话蒸馏出的 topic 不再回注同会话——provenance 走 observations 日志的 `sessionId → distilledInto`（`TopicsService.echoSlugsSync`，mtime 缓存），快/慢两道都滤，ilog 新增 `echoed` 字段、Top-N 与指针打开率分母均不计回声，`/topics stats` 增「回声抑制」行。
- **慢道 produce 侧排除已携带 slug（审计 dedup×2 空转的根源）**：`dispatch` 新增 `exclude`（会话已注入 ∪ 回声集），候选带先滤后切（过采样 6 补位）——旧路径会把注定被消费侧 dedup 吞掉的候选送进 rerank，白烧一次 aux 调用并产出一个必死的 pending。
- **快慢双包修复**：消费轮中慢道 pick 若恰为快道命中，此前会打包成第二个重复块；现在计入慢道交付（`record.slow` 照记、lane 仍为 mixed）但不再重复渲染。
- **慢道 ttl×1 归因（不改行为）**：pending 产出（turn/end）与下一 spliced 间隔超 10min TTL——交互间隙的正常硬界，非缺陷；过期已入 ilog（`slow-expired-ttl`）。
- **`/topics list` 改 markdown 表格**：列 = Slug（反引号，可直接复制给 show/history）/ 标题 / 状态 / 标签 / 更新（仅日期）；单元格内 `|` 转义、换行拍平，仍按 slug 排序。
- 测试 254 → 262：open 解包/lossless、history lossless、echoSlugsSync 分组与缓存重建、echo 过滤与 ilog、exclude 优先级、慢道 exclude 带过滤、双包单渲染、list 表格精确行断言。

## 0.10.0 (2026-09-08)

退出/启动同步时机改造——消除宿主进出时最长可达数十秒的网络等待（实测本机 git 双程 8s + 退出蒸馏共享 90s 有界窗口）：

- **退出路径本地化**：插件卸载的 disposer 不再执行 `flush()`（pull --rebase + push 全是网络），也不再有退出蒸馏的有界等待；只做一步**本地 meta commit**（observations / injections / distill-state 落盘），窗口从 `EXIT_DISTILL_TIMEOUT_MS = 90s` 收窄为 `EXIT_COMMIT_TIMEOUT_MS = 10s`（只防病理性 git 卡死，正常毫秒级）。被跳过的退出蒸馏改为 fire-and-forget——observations 本就是 write-through 落盘，跑不完也不丢活。
- **启动补推**：`sync.pull()` 在 rebase 成功后检查 `unpushedCount`，>0 即补推——上一次退出推迟的 push 在这里落到远端；失败只记 `lastError`，由后续 debounced flush 或下次启动重试。
- **启动补蒸馏（boot-replay）**：session-start 的 pull 链完成后检查未消化 observations，非空则请求一次蒸馏（`distiller.request` 新增 `boot-replay` 触发原因，含与 observer 回调同构的 trigger-time llm capture）；空池零开销，不健康的模型路由落 distill-state 失败记录。
- 导出常量更名 `EXIT_DISTILL_TIMEOUT_MS` → `EXIT_COMMIT_TIMEOUT_MS`（90_000 → 10_000）。
- **pullRebase 挂上兜底 git 身份**（补全 addAndCommit 已有的既定设计）：rebase 重放本地 commit 需要 committer 身份，无全局 git 配置的环境（CI、新机器）此前会在每次 pull 时失败且冲突列表为空；同时 `sync.pull` 失败信息在无冲突文件时携带 git 输出尾部（原「未知路径」不可诊断）。
- 测试 251 → 254：退出 disposer 不等蒸馏（<慢模型时延即返回）、boot-replay 正（遗留被消化）/反（无积压不发请求）两例、pull 补推（本地领先 + 远端前进 → rebase 后一次推平）；harness 修正为驱动全部 session/event handler（apply 注册两个，此前只驱动第一个）。
- 关联：`docs/design/2026-09-06-sync-robustness-unrelated-history-and-meta.md`（同步健壮性提案）与本次改动正交——该提案管「同步的正确性」（无关历史防御、meta 移出 git），本次管「同步的时机」；退出不再 pull 还顺带减少了 P1 所述静默 abort 死循环的触发点。

## 0.9.0 (2026-09-06)

- depends 双重包裹修复四件套：OKF `unwrapTopicRef` 容错解包（`topics/foo.md` / `[[foo]]` / 包裹一层的引用统一归一）、写路径归一化（`saveTopic`/distill create 落盘前剥包裹）、启动修复（`BundleStore.repairDepends` 扫描存量坏档并回填备份）、冲突标记过滤（`store.setConflicts` 只收 `topics/*.md`，git abort 抓到的 meta 路径不再入 `/topics status`）。
- 检索注入的代码段剥离：inject/digest 渲染不再携带结论正文里的 fenced code block（压预算）。
- 同步健壮性设计提案入库（`docs/design/2026-09-06-sync-robustness-unrelated-history-and-meta.md`，待拍板）。
- 测试 240 → 251。

## 0.8.1 (2026-09-05)

- 退出 flush 纳入有界窗口：卸载时的最终 meta 提交 + 账本 flush 此前是 fire-and-forget，会输给它本要赢的退出竞态；现在与退出蒸馏共享同一个 `settleBounded` 窗口。
- 干净卸载：两份 README 增加「卸载」节（移除命令 + `~/.dsh/topics` / settings 残留清单），boot smoke 增加卸载腿（`dsh plugin remove` 后断言组合树还原），并补上缺失的 `smoke` npm script。

## 0.8.0 (2026-09-03)

- 依赖整体迁到 dsh rc/stable 线（0.1.2-rc.1 闭合，alpha 线退役）：peerDependencies 地板 `dsh-tools`/`dsh-llm`/`dsh-settings`/`dsh-commands`/`dsh-util-values` 由 `>=0.1.2-alpha.4` 提到 `>=0.1.2-rc.1`；devDependencies 15 个 `@deepseek-ai/dsh-*` 精确钉版 `0.1.2-alpha.4` → `0.1.2-rc.1`（cordis/schemastery 不动）。CI 与 release 的 dsh 闭包改为运行时解析 `latest`/`next` 中更新者、永不 `@alpha`（该迁移已在 0.7.0 前的 main 上先行落地，此处一并归档说明）。
- README 支持声明改为 rc/stable-only：`Requires dsh >= 0.1.2-rc.1`，本插件只跟随 dsh RC/stable 线，不再支持 alpha 线（旧声明的「rc 线不再支持」方向相反，已纠正）。

## 0.7.0

双通道注入改造（设计定稿 `docs/design/2026-09-03-dual-channel-injection-v4.md`，ADR 0014，amends 0004/0006/0011）：

- **快道结构门 v0**：数字阈值改作用于 gateScore（剔除 recency），并要求结构证据——强字段（triggers/title/slug）任一命中，或 ≥2 个不同查询词命中正文；tags 不再是强字段。被门挡下的候选以 `gate-blocked` 进 near-misses。tag-boost 总上限 0.45→0.15（共享 tag 不再自行翻阈值，priming 主犯拆除）；recency 降为纯排序 tiebreaker。图扩展豁免结构门。`topic_search` 工具路径不受门限（显式召回优先）。
- **triggers 字段**（OKF 可选 frontmatter）：检索权重最高（×5）、算强字段；distill 的 create ops 产出（prompt 已教）、`topic_save` 可直填、service 更新时保留既有值；旧 bundle 无此字段降级不命中。解析容错：非字符串项过滤而非抛错。
- **pointer 注入形态**（默认）：每条 = `### title [status] (topics:slug score)` + description 一行（缺失回退结论首句），单条 ≤80 tok；总预算 = `min(total-budget, 600)`——旋钮可下调，上界锁 600。`inject-mode: digest` 保留完整旧渲染（300/1500）回退。零命中零注入、injectDedup、预算丢弃不进 registry 等纪律不变。
- **`topic_open` 工具**：按 slug 拉全量结论/待决/建议，首部带 staleness 提示（快照于 generated.at）；调用流水写 `meta/opens.jsonl`，`/topics stats` 增「指针打开率」（opens/注入条目）。
- **慢道质量 lane MVP**（`quality-lane: off | sampled | always`，默认 sampled 1/3）：`turn/end` 触发，数据源只有 observer 的 last-K ring buffer（K=3，深拷贝访问器）；两次串行 aux 调用（复用 distill 路由）——意图查询构建（verbatim priming 从根上消灭，粘贴内容记入 `stripped[]`）→ 词法候选带（关结构门，hits+near-misses）→ LLM 门禁重排放行 0-2 条带 why 行。pending 按 session 存放，下一个 steer message 的 spliced 与快道同预算合并注入，**消费即清**；TTL 10min、turn-lag ≤2、单调用 20s、管线 45s 硬界，过期记 `slow-expired-*`。生命周期：turn/end 产、下一 spliced 消、session/end-seed 与双 disposed 清、turn/start 不动 pending（ADR 0014 生命周期表）。子 agent 会话写死不跑（isDelegated 守卫，不挂 includeSubagents）；distill run in-flight 时让位；sessionLlm 捕获释放守卫纳入慢道 in-flight。
- **shadow 重门**（log-only）：消费时对慢道 picks 按当前输入做词法结构门复判，只记录进 ilog `shadowVerdict` 不拦截（回指短句零强字段命中不被系统性误杀）；P3 数据回填后再议转正。
- **ilog lane 字段族**：`lane: fast|slow|mixed`、`computedAt/consumedAt`（赶上率）、`shadowVerdict[]`、`queryBuild{rawChars,keptChars,stripped[]}`、`slowModel/slowMs`、`slow[]`；`/topics status` 增注入模式与慢道状态行，`/topics stats` 增慢道参与轮与赶上中位时延。
- **doc-unreadable 记账**：命中但文件读不出（解析坏档）的 slug 此前会从 included 与 dropped 双账本消失（v4 设计 §2 疑点），现以 `dropped: [{slug, reason: 'doc-unreadable'}]` 入账。
- **默认值变更**：`includeSubagents` 默认 true → false（ADR 0011 修订；显式配置不受影响）；新增 `inject-mode`（默认 pointer）与 `quality-lane`（默认 sampled）配置键。
- **结构门回放标定**：`scripts/replay-structural-gate.mjs`（只读）遍历存量 injections.jsonl，从 reasons 重构门判定，输出逐条对照与 0.20–0.45 阈值扫描；存量 `tags:` 理由混合 slug+tags 不可拆，按弱字段保守处理。
- ADR 0014 新增（五不变式 + pending 生命周期表 + 结构门/慢道/观测决定）；ADR 0004/0006/0011 标注修订。
- 第四轮 review 修复（APPROVE-WITH-NITS 的七项 P1 全数落地）：`autoInject: off` 时慢道不再产出（否则每个采样轮白烧 2 次 aux 调用、pending 永无人消费）；distill 每轮节拍触发移到 observer turn/end 首个 await 之前（否则 `%15` 撞车场景的慢道让位确定性失效）；慢道管线结算钩子接入 sessionLlm 释放（否则销毁事件落在管线窗口内时捕获条目永久滞留）；消费/过期的 pending 在快道早退路径（roster 清空等）也落 ilog 痕迹（`slow-no-roster`）；过期标记改 `slowExpired` 独立字段——不再被快道恰好注入抢掉可见性，消费过 pending 的轮 `lane` 必落值；`gate-blocked` 的 reasons 随 near-misses 持久化（P3 门槛回放证据）；图扩展衰减改从 gateScore 起算（recency 不得借图通道回流门槛）；manualDistill 的释放守卫统一走共享 helper；测试清理钩子改为容忍在途写盘的重试删除（消灭 `rmSync` ENOTEMPTY 偶发红）。
- 测试 207 → 240：结构门（强/弱字段、recency 界、图扩展豁免、工具路径）、pointer 渲染与预算 clamp、triggers round-trip 与容错、ring buffer K=3、慢道单元（守卫/消费即清/过期/去重/校验/错误遏制）、service 级合并（lane 字段族/shadow/dedup/混合轮/gate-blocked 入账）、index 级 wiring（turn/end 产 → 下一 spliced 消、autoInject off 全关）。

## 0.6.0

- 插件更名：`dsh-llmwiki-memory` → `dsh-topics-memory`（npm 包 `@aiwayds/dsh-llmwiki-memory` → `@aiwayds/dsh-topics-memory`；插件 id、git identity、蒸馏 purpose 标记、关系图标题等同步）。命令族 `/wiki` → `/topics`，settings namespace `llmwiki` → `topics`，数据目录 `~/.dsh/llmwiki` → `~/.dsh/topics`，覆盖环境变量 `DSH_LLMWIKI_HOME` → `DSH_TOPICS_HOME`。OKF 格式的 `[[wikilink]]` 语法与外部项目（zosmaai/pi-llm-wiki、chancelu/dsh-llmwiki 等）提及不受影响。
- 默认数据仓名建议值 `dsh-wiki-memory` → `dsh-topics-data`（延续「数据仓名 ≠ 插件源码仓名」原则，ADR 0002/0009/0013）。
- 发布顺序依赖（ADR 0013）：release.yml 的 `github.repository` gate 改成了新仓名——**必须先 `gh repo rename dsh-topics-memory` 改掉 GitHub 仓名，再推 v\* tag**；改名前推 tag 两个 job 会静默 skip，且已消费的 tag 事件不会因事后改名而重触发（唯一 remedy 是删 tag 重推）。新包发布后对旧包 `npm deprecate @aiwayds/dsh-llmwiki-memory`（message 指向新包名）。
- 一次性自动迁移（ADR 0013，两条路径，均 fail-open）：
  - 数据目录：未设 `$DSH_TOPICS_HOME` 时，若新目录不存在而旧 `~/.dsh/llmwiki` 存在，启动即 rename 旧 → 新；rename 失败回落旧路径继续服务，回落前复查新目录是否已被并发 boot 建出（竞态下必须跟进而非钉死在已被移走的旧路径）。显式设置 `$DSH_TOPICS_HOME` 完全绕过迁移。
  - settings namespace：启动时把旧 `llmwiki` namespace 里用户调过的键（值 ≠ schema 默认值）一次性写入新 `topics` namespace；新 namespace 已有用户配置（含此前迁移结果）即天然幂等不再触发；检测到旧版 dsh-llmwiki-memory 仍在运行（`llmwiki` 已被注册）时打醒目 warn 并跳过迁移，避免双载静默脑裂（ADR 0013）；legacy 读取（注册旧 namespace）与写入的任何异常都只跳过迁移、不影响插件启动。

## 0.5.0 (2026-09-02)

- 吞吐：`distillMaxModelCalls` 默认 3 → 8。预算 3 次时每个 run 只消化 9–14 条观察，清 300 条积压要 20+ 个 run；批循环之下 8 次一轮可消化约 30–40 条（清积压场景的默认值，显式配置不受影响）。
- 观察 GC：被模型实际评估（返回可解析应答）却未被任何 op 消费的观察记一次 failed attempt（`attempts` 计数，store 层 `recordUnconsumed`，与 markDistilled 同一持久化队列），连续 3 次（`OBSERVATION_MAX_ATTEMPTS`）即物理删除（用户已授权删除 lane 明确无法处理的观察数据）。删除数写入 distill-state detail（`gc: dropped N unprocessable observation(s)`）、state 文件 `gcDropped` 字段与 run 结果；删除发生时立即 commit（数据销毁必须 git 可追溯），纯计数沿用 flush 节奏。被消费的观察经 markDistilled 自然退出候选池、不参与计数。
- 会话退出赛跑：插件 disposer 现在等待退出触发的末次蒸馏落盘后再返回——有界等待，上限 90s（挂死的模型调用不会拖住宿主退出；cordis 卸载会 await async disposer）。此前 fire-and-forget 使该路径基本无效：进程退出必然赢下竞速，state 与 marks 常常来不及写。README 已知边界同步更新。
- 新命令 `/wiki distill`：手动触发一次蒸馏 run——复用现有 lane、in-flight 守卫与触发时 llm 捕获（命令所在会话的 agent 作用域实例优先）。输出摘要与 distill state 字段一一对应（标记 N 条 / 新建 X / 更新 Y / GC 回收 Z / reason / detail）；观察池为空直接提示 no-observations、不空跑 lane；未接线、模型未配置、已有 run 在跑均给可读原因。
- 修复蒸馏 100% 失败（NO_ADAPTER 写进 distill-state）的三个根因之一——lane 在无适配器的实例上执行：
  - 触发时按会话捕获真正的 llm 实例（会话事件、`agent/inbox/spliced`、`agent/disposed` payload 在作用域解绑前），按 `sessionId` 传入 lane，并发会话不再互相覆盖。
  - `pickLiveLlm` 预检收紧为「必须探测到匹配路由」：无 `listProviders` 的实例不再被信任（无法证明适配器在场），探测失败仍给可读中文错误（无路由 / 无实例两种场景）。
  - 兜底防线：stream 阶段逃逸的 `NO_ADAPTER`（code 或 message）重抛为可读的双语失败（点名路由与原因），distill-state 不再落裸 `no adapter registered for provider`。
- 修复会话结束触发是死分支：`agent/disposed` 不在 dsh-session 0.1.2-alpha.4 的 `SessionEventMap` 事件全集里，原先挂在 `session/event` 上的 `event.type === 'agent/disposed'` 分支永远不会 fire；`session/end-seed` 只在 restore/resume 时发，被误当「会话结束」。改为订阅真实销毁事件（cordis 独立事件）：`agent/disposed`（payload `{agent}`，AgentRegistry 解绑时发）与 `session/disposed`（payload Session，store detach 时发）都接入 observer 的结束触发（单发去重，两个事件先后到达不重复触发）；`session/end-seed` 回归「恢复边界」语义（重置结束标记，不再触发蒸馏）。注入去重注册表改由真实销毁事件清除。
- 默认 `distillEveryTurns` 20 → 5（实测会话最长 8 轮，旧的每 20 轮 cadence 从未触发；会话结束触发修复后，5 轮给普通会话至少一次会话内蒸馏机会）。
- 修复会话级 llm 捕获的慢性泄漏（常驻宿主进程下 `sessionLlm` 每会话净增一份强引用）：蒸馏 run 结算即释放对应条目，teardown（`agent/disposed` / `session/disposed`）时无 in-flight run 也即时删除；两处删除均带 pending 守卫——不会误删 session-end 蒸馏要用的 payload 捕获，也不会误删本 run 结算窗口内下一轮重新捕获的新条目。
- 修复 YAML round-trip 损坏（生产 3 个 topic 文件各坏 1 行）：块列表项在判定 inline-map 前先做引号感知——成对单/双引号包裹的项视为 quoted 标量并剥离引号，不再被 `- "…: …"` 里的 `: ` 误判成 map；未闭合引号与原有无引号 `- key: value` map 语义不变。补单测覆盖 quoted/round-trip、unquoted-map、未闭合引号容错、全角冒号，以及 `okf.parseTopicDoc` 级别验证含 `id-token: write` 引号列表项的 frontmatter。
- 修复蒸馏批处理活锁（真机实测：每 5 轮精确触发、模型真实执行，但积压 200+ 时单批 40 条观察的 ops 输出超蒸馏模型输出上限，run 失败零 mark → 永远重试同一批判）。runInner 改为有界批循环：
  - 自适应批大小：输出上限失败（finish `max-tokens`/`length`，抛点盖 code 戳 `MAX_TOKENS`）自动减半批次重试（下限 5），同一 run 内即完成「40 败 → 20 成」逃逸，失败批次不再永远占住队头；缩小状态跨 run 保持，配置变更或插件重载才复位（无投机自增，避免每 run 重付一次失败调用）。新配置 `distillBatchSize`（默认 40）。
  - 单 run 模型调用预算：新配置 `distillMaxModelCalls`（默认 3），每次调用（含失败重试）都计数；预算耗尽即停，已成功批次照常 markDistilled，distill state 记 `partial: 已蒸馏标记 N 条观察（K 次模型调用）；…`——部分前进优于零前进。
  - 零消费停机：某批 ops 未消费该批任何观察（head 无法前进，重跑只会重复）即停本轮；`no-ops` / 非 max-tokens 失败同样终止本轮，`no-observations` / `no-ops` / `model-error` / `invalid-output` 语义不变。
- 修复观察零消费缺口（真机实测：蒸馏链路全通但 `marked: 0`、积压零前进——模型返回的 ops 缺失/编造 `observed_ids`，`markDistilled` 无 id 可标，同批观察永远重喂并重复产 topic）：
  - Prompt 硬约束：system prompt 明确要求每个 op 必须带 `observed_ids` 且只能逐字复制本批输入的观察 id（create 填综合依据、update 填修订动因），缺失/为空/含列表外 id 的 op 无效。
  - 执行前清洗：每个 op 的 `observed_ids` 先与本批真实 id 集合求交再执行；清洗后零有效 id 的 op 整体扣住不落 topic（无效 topic 写入正是 marks 无法入账、重跑重复的根源），无效 id 数计入 `filtered N invalid observed_ids`（部分有效时进 run detail）。
  - 一次纠错重试：整批零有效 id 时追加「合法 id 列表 + 逐字回显要求」再调一次模型，计入 `distillMaxModelCalls` 预算（无免预算通道；预算不足直接零消费停机）；重试仍零有效或调用失败 → 走 stalled 停机并在 detail 说明。
- GC 计数语义收紧（审查必改，数据销毁路径）：只有「模型确实给出可解析应答」的批次才计 failed attempt——fedIds 从「取批即记」移到「按 outcome 记」：调用抛错（网络/5xx 的 `model-error`）与输出不可解析（`invalid-output`）的批次不计；输出上限减半重试中尚未评估的批次不计（缩到下限仍溢出、no-ops、stalled、部分消费照常计数）。蒸馏路由未配置时 runInner 入口即以可读 `no-model` 短路（检查放在每次 run 而非接线时，`/wiki set distill-provider` 保持 live 生效）：不取批、不调模型、不记任何 attempt——三个 ECONNREFUSED run 从此不可能物理删除模型从未评估过的数据（此前实测 40 条观察 + 3 次连接拒绝 → 池清零）。
- 会话退出触发与在途 session-end run 互斥：disposer 触发 fake-'dispose' run 前先查 in-flight（`hasAnyPending`），有 run 在跑即跳过本次——此前真实会话的 agent/disposed 末次蒸馏还在跑时，退出 run 会把同一全局队头批次双份喂给模型（双重评估 + attempt 双计）。
- `/wiki distill` 的 manualDistill 在 request 被 decline（in-flight / 未配置）时同步释放本次捕获的 sessionLlm 条目（原来会留下无 settle hook 的无主条目）。
- `store.appendObservation` 改走全局写队列：与 markDistilled / recordUnconsumed 的整文件重写串行化，消除观察 JSONL 的丢更新竞态。
- `/wiki status` 新增「最近蒸馏」摘要行（读 distill-state：成功显示标记数/GC 回收数/时间，失败带 reason）——此前 README 声称 status 可查 distill-state 而 renderStatus 并未读取，属失实声明，现已成真。

- 适配 dsh 宿主 0.1.2-alpha.3，放弃 rc 线兼容（peer 要求 `dsh-llm`/`dsh-tools`/`dsh-settings`/`dsh-commands`/`dsh-util-values` >= 0.1.2-alpha.3；`cordis` ^4.0.2、`schemastery` ^3.18.2；devDeps 精确钉 alpha.3 闭包）：
  - settings 命名空间改字面量 `'llmwiki'`（dsh-settings 0.1.2-alpha.3 删除了模块级 `settingsNamespace()`，注册改类型级品牌校验）；运行时不再 require dsh-settings。
  - 蒸馏 lane 的 LLM seam 对齐 alpha.3 `GenerateOptions`：`deepFreeze` 改从 `@deepseek-ai/dsh-util-values` 动态导入（dsh-llm 不再转发导出）；`purpose` 是封闭联合（仅 `compaction`/`session-title`）与 `sessionId` 为 `Branded<'SessionId'>`（loop 请求路由/回放游标语义），后台蒸馏调用均不再传，插件内 `ModelRequest` seam 保持不变；9d03334 的蒸馏候选预检（pickLiveLlm）与防御性 finish 兼容原样保留，选出的路由走修好的调用形态。
  - observer 对非文本内容块（alpha.3 起子代理后续消息可带 image 块）显式按 text 过滤，并补测试锁定。
  - CI/Release 的真宿主 smoke 改装 `@deepseek-ai/dsh@alpha`（滚动 dist-tag）。
- Known limitation：观察 JSONL 的读取窗口是最新 2000 条，markDistilled / recordUnconsumed 的整文件重写只覆盖窗口内记录——窗口外的历史行会在重写时被截断（存量问题，本批不修）。
- distill-state 写入失败不再被静默吞掉：写入错误追加进 run 结果 detail（`/wiki distill` 输出立即可见）——marks 与 state 写入相互独立，此前写失败时消化照常、state 文件却停在旧值，看起来像「手动 run 从不写 state」。

## 0.3.0 (2026-09-01)

- 蒸馏模型 ask-user 选择流：`/wiki onboard` 的蒸馏一步拆成两问——先问 provider（选项来自 `llm.listProviders()` 的活路由 + 「暂不启用蒸馏（跳过）」，每题 ≤10 个 option），答完再问该 provider 的 model（`llm.listModels()` 目录取前 8，detail 注明共 N 个、Other 手输兜底；provider→model 有依赖，两次独立 ask）。答案写入 pending 批量，经 `resolveModelInfo` 预校验：NO_ADAPTER 阻断并在面板上提示重选（有界重试），非 NO_ADAPTER 失败（模型目录外，可能仍可用）则警告放行（确认面板 detail 标注 ⚠️）。ask 面板或可用模型路由缺失的环境整体退回原文本向导（零新路径）。
- `/wiki set` 交互式设置蒸馏路由：`/wiki set distill-provider` / `distill-model` 不带值且有 ask UI + 可用 llm 目录时弹对应单题面板（distill-model 先读当前 distill-provider 作为目录来源，未配 provider 提示先配）；带值仍走文本路径；取消/空答案零写入。面板选项与 onboard 主流程同级预校验（provider 须在活路由表中，model 经 `resolveModelInfo`——NO_ADAPTER 阻断重选，目录外警告放行）；面板不可用时返回错误提示、不再静默清空键值。
- 修复 `/wiki set distill-model` 混写脏值根源：值形如 `provider model`（空格）或 `provider/model`（斜杠）时自动拆分并同时写入 `distill-provider` + `distill-model` 两个键（输出明确说明写了两个键），纯 model 名只写 `distill-model`；`distill-provider` 只接受单段（拒绝空格/斜杠）。拆分覆盖已有的不同 distill-provider 时输出 ⚠️ 覆盖提示。
- 蒸馏选择面板的 llm 目录改为双源候选：`/wiki onboard` 与 `/wiki set` 依次探测会话级捕获实例与 apply 时 root 实例（与蒸馏 lane 共用同一 probe walker），取第一个 `listProviders()` 非空的实例——root 无适配器不再挡住可用的会话实例；均不可用时按场景提示（无可达实例→「本机未检测到可用模型路由」；有实例但列表空→「llm 服务在，但本机没有已启用的模型 provider」）。
- 修复蒸馏 lane 在已释放会话作用域上的死实例调用：调 stream 前对候选实例（`llmRef.scoped` → `llmRef.root`）做廉价预校验——`listProviders()` 含 route.provider 的第一个实例胜出，作用域已释放（访问即抛）或不含该路由的实例跳过；全部不可用时不再把裸 NO_ADAPTER 写进 distill-state，而是记为 `model-error` 并按场景给可读中文 detail：有实例但均不含该路由→「distill-provider «X» 没有匹配的模型路由（检查拼写或本机 provider 配置），等待下次会话启动重试」；无可达实例→「没有可用的模型服务实例」。
- 防御性兼容 `BlockAssembler.finish` 的字符串/对象两种形状：本机各 dsh-llm 副本与 harness 源码 assembler.ts:185-188 均为 `{kind:'stop'}` 对象，裸字符串形状未在任何已知版本观测到；此兼容未见实际触发，仅防御未来形状漂移。
- 会话级注入去重：新增 `inject-dedup`（默认开）——同会话已实际注入过的 Topic 不再重注（runtime-context 快照与旧内容逐字节相同时不追加、一变旧快照留底，重注近乎纯冗余）。只有真正装箱进上下文的 slug 才记入会话注册表，被 total-budget 丢弃的不算（预算够时仍会注入）；注册表跨轮存活，仅 session/end-seed 与 agent/disposed 清除。被去重挡下的轮次记录 `injected: false` + `why: 'dedup'`，新增可选字段 `deduped` 列出被挡 slug；`/wiki stats` 的 Top-N 不再把被去重的 slug 计入注入数。`/wiki status` 注入旁新增去重状态行。已知取舍：topK 名额被去重占用时不 backfill（不从 near-miss 补位），见 ADR 0012。

## 0.2.1 (2026-09-01)

- 子代理开关：新增 `include-subagents`（默认开，ADR 0011）——wiki 的注入与观察默认同样作用于子代理会话；设为 off 恢复 0.2.0 的隔离语义（子代理不注入、不观察、不触发蒸馏）。topic 工具不受开关影响。

## 0.2.0 (2026-09-01)

- 子代理隔离：delegation depth > 0 的子代理会话不注入、不被观察、不触发蒸馏——记忆职责归父会话；topic 工具仍在全局层，子代理显式 `topic_save` 不拦（写入走串行队列，与父会话并发安全）。
- 配置向导：`/wiki onboard` 直接进入 dsh 原生 ask-user 交互——三块面板（存储模式 → 批量问答：仓库/蒸馏模型/注入档位/自动观察 → 确认写入），跳过=保持现状、关面板=零写入、末步确认才批量 mutate settings；默认仓建议名 `dsh-wiki-memory`（`gh api` 自动探测登录名）。依赖只有 `ctx.userQuestions` seam——TUI 面板 / 浏览器会话 / 飞书卡与 dsh-ask-router 多端竞答自动适配；无 provider 的环境退化为逐条输入向导。
- 默认远端仓库名定为 `dsh-wiki-memory`（ADR 0002/0008 文字同步更正）——原来的 `dsh-llmwiki-memory` 与插件源码仓同名，开同步会撞车。
- 关系可视化：`/wiki graph` 生成自包含 HTML 关系图（手写力导向 SVG、零外部依赖、离线可用）并自动在浏览器打开——状态配色、度数定节点大小、实线 depends/虚线正文链接、拖拽/缩放/平移、悬停高亮邻居与结论详情、搜索与 tag 过滤。
- 知识连接增强：正文 `[[wikilink]]` 与 markdown 链接解析为图边，参与检索的双向图游走；每次写入自动重建 `meta/backlinks.json`；`/wiki show` 追加「反向引用」段（via depends/link）。

## 0.1.0 (2026-08-31)

首个里程碑版本：M1 记忆闭环 + M2 自动 Observer。

### M1 — 记忆闭环

- OKF v0.2 严格合规的 Topic 文档模型（`type: Topic` + Topic Profile：`depends`/`open_questions`/`impact` frontmatter，`# Conclusion`/`# Recommendations` 正文约定，provenance/trust/lifecycle 三族字段）。
- 本地 Bundle（`~/.dsh/llmwiki/`）：一 Topic 一文件、自动 `index.md`、零依赖 YAML 子集、写穿式 git commit（一次结论变更 = 一个 commit）。
- 免 LLM 热路径检索：CJK bigram 分词 + containment 评分 + tag 加权 + `depends` 图游走 + 近因加分；conflicted Topic 降权。
- 同轮注入（`agent/inbox/spliced` seam）：per-topic 摘要 ≤300 token、top-K ≤4、总预算 ≤1.5k，无命中零注入，静态工具教学进 systemPrompt、易变内容走 context 通道。
- Injection Log + `/wiki stats`：hit rate、top-N、near-miss 分布、阈值调参建议。
- GitHub 同步（可选）：单库单 Bundle 单 main，session start 拉取、写穿去抖推送、rebase 冲突标记降权等人解；凭据 `$GITHUB_TOKEN` → `gh auth token`。
- 工具 `topic_save`/`topic_observe`/`topic_search`/`topic_history`；命令 `/wiki status|stats|list|show|history|sync|config|set`。

### M2 — 自动 Observer

- 会话观察：每轮 turn/end 把用户/助手文本捕获为原子观察（尺寸上限可配，可关）。
- 蒸馏 lane：session end + 每 N 轮触发（单飞去重），`ctx.llm.stream` 调用可配模型路由，观察批量蒸馏为 create/update 操作，未消费观察保持待蒸馏。
