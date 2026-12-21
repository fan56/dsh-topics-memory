# 配置与参考

dsh-topics-memory 技术参考：全部配置键与默认值、`/topics` 命令族、模型工具、web 面板、可选 jev 决策层、环境变量与已知边界。事实与 `fan56/dsh-topics-memory` 远端 `main` 分支一致（核实日期 2026-12-22）。

## 配置（`topics` 设置条目）

首次配置交给 `/topics onboard`；日常微调用 `/topics set <key> <value>`。在 dsh 0.1.7+ 上两者都写设置页 `dsh-topics-memory` 条目（profile patch），**全部键 volatile**：改动即时生效，无需重启。从 0.1.7 之前升级：旧 `settings.yaml` 里的顶层 `topics:` 段会在下次插件 boot 时一次性自动迁入新条目（审计档：`~/.dsh/storages/dsh-topics-memory/legacy-import.json`）。

Schema 在 `src/config.ts`，共 **38 个键**。全表：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `repo` | `""`（local-only） | GitHub 同步仓 `owner/name`；建议 `dsh-topics-data`；置空回 local-only |
| `autoInject` | `true` | 每轮注入总开关 |
| `injectDedup` | `true` | 会话级注入去重：本会话已实际注入过的 Topic 不重注（会话结束清空注册表；被预算丢弃的仍可注入；被去重占用的 topK 名额不回填）——ADR 0012 |
| `suppressEcho` | `true` | 蒸馏回声抑制：本会话蒸馏出的 Topic 不回注同会话（provenance 记入 observations 日志的 `sessionId → distilledInto`） |
| `topK` | `4` | 每轮最多注入的 Topic 数 |
| `perTopicBudget` | `300` | 单 Topic 摘要 token 预算 |
| `totalBudget` | `1500` | 每轮注入总预算（digest 模式） |
| `matchThreshold` | `0.3` | 命中阈值；按 `/topics stats` 的 near-miss 证据调 |
| `tagBoost` | `0.15` | tag 命中加成（多次命中的总上限也为此值） |
| `injectMode` | `pointer` | 注入形态：`pointer`（轻指针，单条 ≤80 token，`topic_open` 拉全文；总预算上界锁 600）／`digest`（完整摘要渲染，per-topic 300 / 总 1500） |
| `qualityLane` | `sampled` | 慢道质量 lane：`off`／`sampled`（1/3 轮触发）／`always`；`turn/end` 产出、下一轮注入消费（消费即清），子代理会话写死不跑 |
| `graphDepth` | `2` | `depends` 图双向游走深度（0 关闭） |
| `recencyWindowDays` | `7` | 近因加分窗口（+0.2） |
| `autoObserve` | `true` | 每轮自动抓原子观察 |
| `includeSubagents` | `false` | 注入与观察是否作用于子代理会话（ADR 0011；0.7.0 起默认 off） |
| `observationMaxChars` | `2000` | 每侧每轮观察截断长度 |
| `distillProvider` | `""` | 蒸馏 lane 模型路由——provider id；provider 与 model 都设置才启用蒸馏。`/topics set distill-provider` 不带值且有 ask UI + 可用模型路由时会弹选择面板 |
| `distillModel` | `""` | 蒸馏 lane 模型。`distill-model` 支持 `provider model` / `provider/model` 混写，自动拆成两个键 |
| `distillEveryTurns` | `5` | 长 session 每 N 轮触发一次蒸馏 |
| `distillOnSessionEnd` | `true` | session 结束时蒸馏一次 |
| `distillBatchSize` | `40` | 每次蒸馏模型调用携带的观察条数。遇输出上限（`max-tokens`）失败自动减半重试（下限 5）；缩小状态跨 run 保持，直到插件重载或配置变更——重设同值不触发复位 |
| `distillMaxModelCalls` | `8` | 单次蒸馏 run 的模型调用预算，含 ops 未回显有效 `observed_ids` 时的纠错重试（至多一次）；已成功的批次照常保留 mark（部分前进） |
| `consolidateCadence` | `daily` | 整理 lane 节拍：`daily`／`3d`／`7d`／`off`。会话启动时检查 `meta/consolidate-state.json`，到期即在后台跑 LLM 园丁（复用蒸馏模型路由）；调用失败不推进节拍，下次启动重试 |
| `deprecatedTtlDays` | `15` | deprecated 条目超过 N 天在会话启动时自动删除（本地规则不依赖模型，逐条 git commit 可回溯）；`0` 关闭清扫 |
| `usageBoost` | `0.15` | 使用加成（ADR 0015）：近 30 天被注入命中/点开过的 Topic 检索加分（计入门槛分、帽 0.2、零词面相关不加）；`0` 关闭 |
| `zeroOpenDecay` | `false` | 零打开衰减：零打开高频 slug（滚动 30 天内真正渲染注入 ≥5 次、`topic_open` 全期 0 次）的命中分在阈值裁剪前减半；见下文小节 |
| `pushDebounceSeconds` | `45` | GitHub 模式去抖推送间隔 |
| `jevEnabled` | `false` | System One 决策层总开关（实验）：`false` = 零行为变化——见 jev 一节 |
| `jevBackend` | `zen` | 决策端点：`zen`（免费）／`native`／`go`（OpenCode Go）／`openrouter` |
| `jevModel` | `""` | 版本钉定的决策模型；空 = 调用时按 backend 解析（`jev-1.13-free`／`jev-1.13.0`／`jev-1.14`／`typesafe/jev-1.13`）——升级是显式动作 |
| `jevTimeoutMs` | `3000` | 单次决策请求超时；单发不重试 |
| `jevSecretFile` | `""` | 出网 secret gate 的外部清单路径；热更换路径即重读 |
| `jevLayaFallback` | `false` | 本地 laya 陪跑：每次 jev 调用并发一路 laya 请求。**纯遥测——laya 永不接管决策**；见 laya 小节 |
| `jevLayaUrl` | `http://127.0.0.1:8000/v1/systemone` | 陪跑用的 laya-serve 端点 |
| `embeddingProvider` | `""` | 语义重排（A4）的本地 embedding provider：`""` = 整个语义层关闭（纯词法）；`ollama` = 本地 ollama embed API。v1 不提供远程 provider——远程 embedding 永不进快道 |
| `embeddingModel` | `""` | embedding 模型；空 = provider 默认（ollama → `nomic-embed-text`） |
| `packageMode` | `off` | 注入包总门（A 线）：`off`（逐字节等同旧行为）／`shadow`（只算账 + 旁路台账，不进上下文）／`on`（启用） |
| `lessonInject` | `off` | Lesson 注入门（B2）：`off`／`shadow`（双重计算进 `meta/lesson-shadow.jsonl`，不进上下文）／`on`（已确立 lesson 注入）。这里只有注入侧——lesson 闭环归 improveLoop 门 |

布尔键取 `on|off`；`/topics config` 打印当前值；键名匹配宽容（`top_k`、`topK`、`top-k` 都能解析）。

### 零打开衰减（默认关）

`zeroOpenDecay: true` 时，stats 面板「零打开高频」清单里的 slug（滚动 30 天内真正渲染注入 ≥5 次、`topic_open` 全期 0 次）命中分在阈值裁剪前乘 0.5；跌破阈值的候选落入 nearMisses 并带 `zero-open-decay` 标签，注入日志可见原因。默认 `false` 零行为变化；injections/opens 读取失败跳过衰减（fail-open）；`/topics set zero-open-decay on|off` 运行时切换。

## 命令（`/topics …`）

| 命令 | 用途 |
| --- | --- |
| `/topics onboard` | 交互式配置向导：dsh 原生 ask-user 面板逐项问答（模式 / 仓库 / 蒸馏模型 / 注入档位 / 自动观察），末步确认才写入；无 ask-user UI 的环境自动退化为逐条输入 |
| `/topics status` | bundle 健康：topic 数（按状态）、观察积压、冲突、损坏文件、git 状态、注入形态、lane 配置、最近蒸馏/整理结果、快道心跳（>48h 无注入轮而观察 lane 仍在记录时告警）、同步状态 |
| `/topics distill` | 手动触发一次蒸馏 run（复用现有 lane 与 in-flight 守卫；观察池为空时立即返回） |
| `/topics consolidate` | 手动触发一次整理 run（无视 cadence）：LLM 园丁合并重复/晋升 stable/废弃过时/刷新元数据，逐条 git commit 可回滚 |
| `/topics stats` | 注入统计：hit rate、lane 参与拆分、open rate（按指针条目与按 slug 两个口径）、回声抑制计数、Top-N 注入 Topic、按 slug 的注入 vs 打开分桶、零打开清单、uptake 面板（含按会话拆分）、near-miss 直方图 + 调参建议 |
| `/topics list` | 列出全部 Topic，按最近更新排序，封顶 100 条（更早的用 `/topics show` 直达） |
| `/topics show <slug>` | Topic 全文加反向引用（「谁引用了我、怎么引用的」） |
| `/topics history <slug>` | 结论变更史（git log 命令化，封顶 30 条） |
| `/topics graph` | 生成自包含关系图网页（力导向、可拖拽缩放、悬停看结论）到 `meta/graph.html` 并自动在浏览器打开（`DSH_TOPICS_NO_OPEN=1` 跳过打开） |
| `/topics sync [pull\|push]` | GitHub 模式手动拉取/推送（默认自动） |
| `/topics config` | 打印全部 38 个键的当前值 |
| `/topics set <key> <value>` | 修改一个键；`distill-provider` / `distill-model` 不带值且有 ask UI + 可用模型路由时弹选择面板（provider 列表 → 该 provider 的模型目录），任何情况下不会静默清空键 |

## 模型工具

共五个工具（注册在 `src/tools.ts`）：

| 工具 | 用途 |
|---|---|
| `topic_save` | 沉淀/修订一个 Topic（标题、结论、描述、tag、触发短语、`depends`、未决问题、影响、建议、状态 draft/stable/deprecated）；传 `slug` 即更新 |
| `topic_open` | 打开一个 Topic 全文：结论、未决问题、建议，附陈旧提示——pointer 注入形态的配套工具 |
| `topic_search` | 免 LLM 关键词检索记忆（热路径），`top_k` 默认 8 |
| `topic_observe` | 随手记一条原子观察（decision/finding/constraint/question），等蒸馏 |
| `topic_history` | 某 Topic 的结论变更史，逐 commit（默认 limit 20） |

## Web 面板「主题记忆」（web profile）

插件贡献一个一等 web 面板（侧边栏入口「主题记忆」，id `topics-memory`），五个页签，进页加载 + 手动刷新：

- **Topics**——按工作区分组的列表，带 draft/stable/deprecated 徽标；单 Topic 详情含结论 / 影响 / 依赖 / 反向引用 / git 式变更史。
- **统计**——与 `/topics stats` 同源：hit rate、open rate、零命中轮、预算占用、Top-N 注入分布、near-miss 直方图、零打开清单、uptake 面板。
- **配置**——安全的检索/注入键可编辑；其余只读。
- **Graph**——depends/link 关系图，语义缩放（0.35–6x）、平移、多级 LOD，点节点出摘要卡并可深链跳转 Topics。
- **Pipeline 健康**——观察积压、最近蒸馏/整理、快道心跳、台账摘要、损坏/冲突暴露。

面板跟随宿主主题（浅色/深色；深色宿主沿用面板自带深色调色板）。

## Jev 决策层（System One，实验，默认关）

架在异步 lane 上的可选决策层：慢车道 rerank 候选改批量打分（替换 LLM rerank）、整理 lane 的 merge 候选对在 LLM 园丁接手前先做前置过滤、快道词法门由 turn-end lane 做影子对账。每个判定都过概率门控，任何失败——超时、网络错、坏答案——一律回退到纯本地行为（fail-open 硬编码，无开关键）。注入热路径永不发起远程调用（ADR 0016–0019）。`jevEnabled: false` 即零行为变化（统计随之停止）。

### key 配置

| Backend | key 来源 |
|---|---|
| `zen`（默认，免费） | `JEV_ZEN_API_KEY` env，或 macOS 钥匙串服务 `opencode-zen-inference`（默认回退——零配置） |
| `native` | `TYPESAFE_API_KEY` |
| `go` | `OPENCODE_GO_API_KEY` env → dsh credentials 服务 ref `OPENCODE_GO_API_KEY`（与 dsh 的 opencode-go provider 同一个 Go key，自动读取）→ 显式 `JEV_KEYCHAIN` |
| `openrouter` | `OPENROUTER_API_KEY`；钥匙串服务 `openrouter-inference` 需显式 `JEV_KEYCHAIN` |

dsh 会清洗插件环境里匹配 `KEY|PASSWORD|SECRET|TOKEN` 的 ambient 变量，shell 里 export 的 key 到不了插件——请走 profile patch 的 `env:` 块显式透传，或用钥匙串完全避开文件落 key：

```yaml
# ~/.dsh/cordis.patch.yml — 并入你的 profile patch。!!js 表达式让 key 不落文件
# （与 dsh-jev-mcp 同款约定）。
- insert:
    - id: dsh-topics-memory
      name: '@aiwayds/dsh-topics-memory'
      env:
        JEV_ZEN_API_KEY: !!js process.env.JEV_ZEN_API_KEY ?? ''
        # native:     TYPESAFE_API_KEY: !!js process.env.TYPESAFE_API_KEY ?? ''
        # go:         OPENCODE_GO_API_KEY: !!js process.env.OPENCODE_GO_API_KEY ?? ''
        # openrouter: OPENROUTER_API_KEY: !!js process.env.OPENROUTER_API_KEY ?? ''
        #   另加 JEV_KEYCHAIN: 'openrouter-inference'
        #   （zen 无需 JEV_KEYCHAIN——无 env key 时自动读默认钥匙串服务）
```

### 阈值（rerank / merge pair）

采纳 / 记录 / 回退三档（离线 383 例金标语料校准；数值绑定批量协议）。记录档判定只落 decisions.jsonl，不影响行为：

| 缝 | 采纳 | 记录带 | 回退线 |
|---|---|---|---|
| 慢车道 rerank（逐候选） | noul ≥ 0.60 → 进 picks | 0.10 – 0.60 | < 0.10 → 强否决，回退词法行为 |
| 整理 merge（逐对） | noul ≥ 0.50 → 送 LLM | 0.15 – 0.50（仍由 LLM 评估） | < 0.15 → LLM 前剪掉 |

### 失败回退

| 缝 | 失败 / 超时 / 坏答案时 | 旧路径 |
|---|---|---|
| 慢车道 rerank | 本轮回退旧 LLM rerank，picks 照常产出 | 旧 RERANK_PROMPT 路径保留到灰度第 4 步（默认开观察）后移除 |
| 整理前置过滤 | 整簇原样交给 LLM，与今天完全一致 | 无 |
| 快道影子 | 只记录结果，零行为影响 | 无 |

每次调用与判定落 `~/.dsh/topics/meta/decisions.jsonl`——仅本地且脱敏：slug、对哈希、问题类型、概率、延迟与 token 数；绝不存对话原文或结论正文。无独立配置键（随 `jevEnabled: false` 一起停）；`/topics status` 有 30 天摘要行。

### 延迟基准（2026-09-26 实测，Apple M5，typesafe `native` 后端，jev-1.13.0）

用来选 `jevTimeoutMs`。除注明外均为同一 8 候选 shadow 批量：

| 来源 | 形状 | p50 | p90 | max | n |
|---|---|---|---|---|---|
| 空载基准（顺序发） | 8 问批量 | 742 ms | 1290 ms | 1461 ms | 10 |
| 空载基准（顺序发） | 单问 | 367 ms | — | 925 ms | 5 |
| 阈值扫描（09-25） | 20 问批量 | 均值 1760 ms | — | 8470 ms | 16 |
| 真机 headless 轮 | 8 问批量，与主模型流式并发 | 327–5698 ms | — | 10619 ms | 3 |

空载路径远低于 3000 ms 默认线；但真机轮的 shadow 调用与主模型流式共享网络（10.6 s 离群值正是在这个位置观测到）。超时即 fail-open：该批数据丢弃——紧超时损失的是 shadow 数据，不是正确性。保持 3000 默认，除非 `decisions.jsonl` 显示 `timeout` 占比持续 >5%；`zen`、`go` 与 `openrouter` 本次未实测——开启后你自己 decisions.jsonl 的 latency 列就是你网络的真值。

### laya 本地陪跑（实验，默认关）

`jevLayaFallback: true` 且本地跑着 [laya](https://github.com/NandhaKishorM/laya) serve 时，每次 jev 调用并发一路本地 laya 请求。**laya 是纯遥测：永不驱动决策。**真实负载实测批内排序与主路一致率 0/14、绝对分不可用——主路失败时结果保持失败，调用方照旧回退旧路径，与没有陪跑完全一致；价值在并排落账的对照行。整理前置过滤刻意不搭陪跑。laya 没起 = 毫秒级连接拒绝。

laya 安装配置：随包 skill `dsh-topics-memory-laya` 覆盖安装（venv / 国内镜像加速 / checkpoint 下载）、启动 laya-serve、配置 `jevLayaFallback`、用 decisions.jsonl 验证生效。

## 环境变量

| 变量 | 含义 |
| --- | --- |
| `DSH_TOPICS_HOME` | 覆盖 bundle 根目录（默认 `~/.dsh/topics`） |
| `DSH_HOME` | 覆盖派生默认 bundle 根的 dsh home |
| `DSH_TOPICS_NO_OPEN=1` | `/topics graph` 跳过启动浏览器 |
| `GITHUB_TOKEN` | GitHub 同步凭据（或已登录的 `gh` CLI） |
| `JEV_ZEN_API_KEY` / `TYPESAFE_API_KEY` / `OPENCODE_GO_API_KEY` / `OPENROUTER_API_KEY` | jev 各后端 key——见上文 key 配置（shell export 会被清洗；走 patch `env:` 块或钥匙串） |
| `JEV_KEYCHAIN` | 显式钥匙串服务名（`openrouter-inference`；zen 有默认） |
| `JEV_SECRET_FILE` | secret gate 清单语义，与 `jevSecretFile` 同源 |

## 迁移与卸载

**从 0.5.x（`@aiwayds/dsh-llmwiki-memory`）**：安装更名后的新包、移除旧包。首次启动自动迁移：`~/.dsh/llmwiki` 改名为 `~/.dsh/topics`，旧 `llmwiki` namespace 里用户调过的配置值一次性拷入 `topics`。迁移某步失败时插件回落旧路径继续工作。

**卸载**：`dsh plugin --profile <name> remove @aiwayds/dsh-topics-memory`。宿主自动收敛 profile 条目并移除 patch 层。磁盘上有意保留（这是你的记忆本体）：`~/.dsh/topics/`——topic markdown、`meta/`、内嵌 `.git` 完整历史（可能带 `origin` 远端；同步随插件停止）。设置页条目也保留——重装会静默恢复同步（包括已配置的 `repo`）；想干净重来先清空该条目。彻底清除：先备份，再 `rm -rf ~/.dsh/topics`。

## 已知边界

- **子代理默认不参与记忆**（`includeSubagents: false`，0.7.0 起）：委托会话整体跳过——不注入、不观察、不触发蒸馏；topic 工具始终在全局层（子代理显式 `topic_save` 不受开关影响）。跨进程子代理（claude-code/codex 等 provider）本就不加载本插件。
- **退出路径本地化**：插件 disposer 只做一步本地 git commit（meta 侧车文件），不等任何网络——没有 pull、没有 push、没有模型调用（仅保留 10s 兜底防病理性 git 卡死）。退出蒸馏触发 fire-and-forget；已有 session-end run 在跑时整体跳过；跳过不丢活（observations 本就 write-through 落盘，推迟的 push 与被跳过的蒸馏由下次启动回放）。`meta/distill-state.json` 记录每次 lane 的结局，`/topics status` 可查。
- **观察 GC（三振删除）**：被模型实际评估却未被任何 op 消费的观察记一次 failed attempt，连续 3 次即物理删除（逐条 commit 可追溯）。基础设施失败（网络错误、蒸馏路由未配置 → 可读 `no-model` 短路）与输出不可解析豁免；输出上限减半重试中的批次只有到达裁决才计一次。
- **配置读取时机**：`/topics set` 与 profile patch 修改在下次会话启动后生效最稳。
- **蒸馏选模型**：onboard 向导经 `resolveModelInfo` 预校验——provider 无活路由会阻断重选；模型目录外的模型警告但放行。`/topics set` 的选择面板走同一套校验。
