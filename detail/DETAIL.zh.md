### 觉得有用？[去 GitHub 点个 Star](https://github.com/fan56/dsh-topics-memory/stargazers) · 关注作者[小红书主页](https://xhslink.cn/o/Qf1iWPJZiM)

![功能预览](preview.zh.svg)

给 LLM agent 的主题记忆——记忆是编辑出来的，不是攒出来的：一个 topic 只记四件事（起始问题、当前结论、影响面、依赖项），过程不是记忆。

## 亮点

- **记忆是编辑出来的。** 只有经得起蒸馏的结论才进 bundle；弯路和死胡同被有意忘掉。
- **每条结论可追溯。** 一次结论变更 = 一个 git commit；`topic_history` 与 `/topics history` 把变更史工具化。
- **local-first，零配置。** bundle 落在 `~/.dsh/topics/`；默认 local-only，配一个键即可经私有 GitHub 仓同步（写穿 + 去抖推送）。
- **注入热路径永不调 LLM。** 每轮词法匹配毫秒级；零命中零注入；注入按预算切片（pointer 模式默认每轮至多 600 token）。
- **调参看证据。** `/topics stats` 给出 hit rate、open rate、uptake 下界、near-miss 分布和具体调参建议；web 面板「主题记忆」用五个页签看同一批数据（Topics / 统计 / 配置 / Graph / Pipeline 健康）。
- **一条命令完成接入。** `/topics onboard` 在原生 ask-user 面板走完五个决定；末步确认才写入。
- **观察与整理都在后台。** 原子观察按你定的节奏蒸馏成正式 topic；整理环节合并重复、废弃过时——每次变更独立成 commit。

## 演示

录屏在 GitHub 上：

- [约 4 分钟完整流程：topic 沉淀、蒸馏、注入在真实会话里跑起来](https://github.com/user-attachments/assets/6e9b346d-2ec9-4148-ae62-7087797d3188)

## 安装

要求 dsh >= 0.3.0-rc.1（<0.4.0）。复制一条命令：

```bash
dsh plugin --profile <你的profile> add @aiwayds/dsh-topics-memory
```

装完重启 dsh，然后跑 `/topics onboard`——五个决定的配置向导（模式 / 仓库 / 蒸馏模型 / 注入档位 / 自动观察）。

## 开启

| 你想要 | 怎么做 |
|---|---|
| 本地记起来就行 | `/topics onboard` → 选 **local-only**——此后 bundle 就在 `~/.dsh/topics/` |
| 跨机同步 | `/topics onboard` → 选 **GitHub**，或之后 `/topics set repo <owner/name>`（建议仓库名 `dsh-topics-data`）；凭据走 `$GITHUB_TOKEN` 或已登录的 `gh` CLI |
| 正常干活 | 说「记住…」沉淀 topic；`/topics status` 看健康，`/topics stats` 看注入证据，`/topics graph` 看关系图 |

`/topics set` 改任何键即时生效——全部 38 键与默认值、命令族、五个模型工具、可选 jev 决策层与已知边界见仓库文档：[docs/configuration.zh.md](https://github.com/fan56/dsh-topics-memory/blob/main/docs/configuration.zh.md)。
