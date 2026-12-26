<div align="center">
  <img src="icon.svg" width="72" height="72" alt="dsh-topics-memory 图标">

  # dsh-topics-memory

  **给 LLM agent 的主题记忆——记忆是编辑出来的，不是攒出来的。一个 topic 只记四件事：从什么问题开始、得出什么结论、影响什么、依赖什么；过程不是记忆。**

  [![npm version](https://img.shields.io/npm/v/@aiwayds/dsh-topics-memory.svg?label=npm)](https://www.npmjs.com/package/@aiwayds/dsh-topics-memory)
  [![requires dsh](https://img.shields.io/badge/dsh-%3E%3D0.3.0--rc.1-2A7BFF.svg)](https://github.com/deepseek-ai/deepseek-harness)

  [English](README.md) | 简体中文
</div>

<div align="center">
  <h3>觉得有用？<a href="https://github.com/fan56/dsh-topics-memory/stargazers">去 GitHub 点个 Star</a><br>关注作者<a href="https://xhslink.cn/o/Qf1iWPJZiM">小红书</a></h3>
</div>

## 亮点

- **记忆是编辑出来的。** 一个 topic 只记四件事——起始问题、当前结论、影响面、依赖项。讨论、试错、绕过的弯路一概不记：只有经得起蒸馏的结论才进 bundle。
- **每条结论可追溯。** 一次结论变更 = 一个 git commit。`git log`——或 `topic_history` 工具与 `/topics history`——直接回答「这条结论什么时候、为什么、怎么改的」。
- **local-first，零配置。** 默认 local-only 模式：bundle 落在 `~/.dsh/topics/`，不要凭据、不要账号。配一个键即可经私有 GitHub 仓同步（单库单 `main`，写穿 + 去抖推送）。
- **注入热路径永不调 LLM。** 每轮输入做词法匹配（CJK bigram + 词 + tag 加权 + `depends` 图游走），毫秒级；零命中零注入；注入按预算切片（pointer 模式默认每轮至多 600 token）。
- **调参看证据，不拍脑袋。** 每轮落注入日志；`/topics stats` 给出 hit rate、open rate、uptake 下界（注入指针里的标识符有没有真的出现在模型自己写的内容里）、near-miss 分布和具体调参建议。
- **一条命令完成接入。** `/topics onboard` 在 dsh 原生 ask-user 面板上走完 模式 / 仓库 / 蒸馏模型 / 注入档位 / 自动观察 五个决定——末步确认才写入。
- **知识连成图。** `depends` 有向边加正文 `[[wikilink]]` 构成一张图；一次命中带入一个相关子图。`/topics graph` 生成可拖拽的关系图网页；web 面板「主题记忆」用五个页签看 Topics、统计、配置和 pipeline 健康。
- **观察与整理都在后台。** 主模型干活时随手 `topic_observe` 记原子观察；后台 lane 按你定的节奏把它们蒸馏成正式 topic，整理环节合并重复、废弃过时——每次变更独立成 commit，可回滚。

## 演示

约 4 分钟的完整流程：topic 沉淀、蒸馏、注入在真实会话里跑起来。

https://github.com/user-attachments/assets/6e9b346d-2ec9-4148-ae62-7087797d3188

## 安装

要求 **dsh >= 0.3.0-rc.1（<0.4.0）**——`package.json` 的 peer 依赖区间。复制一条命令即可。

```bash
dsh plugin --profile <你的profile> add @aiwayds/dsh-topics-memory
```

装完重启 dsh，然后跑 `/topics onboard`——五个决定的配置向导。从 0.5.x 的 `dsh-llmwiki-memory` 升级：装新包、移除旧包即可，首次启动自动迁移数据目录与已调配置（细节见[配置文档](docs/configuration.zh.md)）。

## 开启

| 你想要 | 怎么做 |
|---|---|
| 本地记起来就行 | 安装，重启，`/topics onboard` → 选 **local-only**——此后 bundle 就在 `~/.dsh/topics/` |
| 跨机同步 | `/topics onboard` → 选 **GitHub**，或之后 `/topics set repo <owner/name>`（建议仓库名 `dsh-topics-data`）；凭据走 `$GITHUB_TOKEN` 或已登录的 `gh` CLI |
| 正常干活 | 说「记住…」让模型沉淀 topic；`/topics status` 看健康，`/topics stats` 看注入证据，`/topics graph` 看关系图 |

## 更多细节

- **全部配置键与默认值、`/topics` 命令族、五个模型工具、web 面板、可选 jev 决策层、环境变量与已知边界**——[简体中文](docs/configuration.zh.md) · [English](docs/configuration.md)
- **领域术语表**——[CONTEXT.md](CONTEXT.md) · **设计决策**——[docs/adr/](docs/adr/)
- **随包 skill**——`dsh-topics-memory-config`（按需加载的配置指南）与 `dsh-topics-memory-laya`（可选 laya 本地陪跑的安装配置）

<div align="center">
  <h3>觉得有用？<a href="https://github.com/fan56/dsh-topics-memory/stargazers">去 GitHub 点个 Star</a><br>关注作者<a href="https://xhslink.cn/o/Qf1iWPJZiM">小红书</a></h3>
</div>

---

本项目基于 [Apache 2.0-NC 许可证](./LICENSE) 发布（标识：LicenseRef-Apache-2.0-NC；NC 指 No Claude，不是 Non-Commercial）。该许可证为 source-available 许可，不是 OSI 认可的开源许可证。许可证文本取自 [try-works/apachenc](https://github.com/try-works/apachenc)，仅删去了其中可选的自动化代理提示段。Copyright 2026 fan56。
