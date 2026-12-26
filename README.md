<div align="center">
  <img src="icon.svg" width="72" height="72" alt="dsh-topics-memory icon">

  # dsh-topics-memory

  **Topic memory for LLM agents — edited, not accumulated. A topic keeps the question that started it, the conclusion it reached, what it impacts and what it depends on; the process is not memory.**

  [![npm version](https://img.shields.io/npm/v/@aiwayds/dsh-topics-memory.svg?label=npm)](https://www.npmjs.com/package/@aiwayds/dsh-topics-memory)
  [![requires dsh](https://img.shields.io/badge/dsh-%3E%3D0.3.0--rc.1-2A7BFF.svg)](https://github.com/deepseek-ai/deepseek-harness)

  [English](README.md) | [简体中文](README.zh.md)
</div>

<div align="center">
  <h3>Found it useful? <a href="https://github.com/fan56/dsh-topics-memory/stargazers">Give it a Star on GitHub</a><br>Follow the author on <a href="https://xhslink.cn/o/Qf1iWPJZiM">Xiaohongshu</a></h3>
</div>

## Highlights

- **Memory is edited, not accumulated.** A topic records exactly four things — the starting question, the current conclusion, the impact, the dependencies. Discussion, dead ends and wrong turns are deliberately not memory: only conclusions that survive distillation make it into the bundle.
- **Every conclusion is traceable.** One conclusion change = one git commit. `git log` — or the `topic_history` tool and `/topics history` — answers "when, why and how did this conclusion change".
- **Local-first, zero config.** Local-only mode by default: the bundle lives at `~/.dsh/topics/`, no credentials, no accounts. Set one key to sync through a private GitHub repo (single repo, single `main`, write-through + debounced push).
- **The injection hot path never calls an LLM.** Per-turn lexical matching (CJK bigrams + words + weighted tags + a `depends` graph walk) runs in milliseconds; zero matches = zero injection; slices are budgeted (pointer mode caps at 600 tokens per turn by default).
- **Tune from evidence, not vibes.** Every turn writes an injection log; `/topics stats` reports hit rate, open rate, an uptake lower bound (did identifiers from the injected pointers actually reappear in what the model wrote?), near-miss distribution and concrete tuning suggestions.
- **Setup in one command.** `/topics onboard` walks you through mode / repo / distill model / injection tier / auto-observe on native ask-user panels — nothing is written until the final confirm.
- **Knowledge stays connected.** `depends` edges plus body `[[wikilinks]]` form one graph; a single hit pulls in a related subgraph. `/topics graph` renders it as a draggable web page, and the web panel 「主题记忆」 shows topics, stats, config and pipeline health in five tabs.
- **Observation and gardening run in the background.** The model jots atomic observations mid-task; a background lane distills them into formal topics on a cadence you control, and a consolidation pass merges duplicates and deprecates stale entries — each change its own commit, revert to roll back.

## Demo

The full flow in about four minutes: topics captured, distilled, and injected in a real session.

https://github.com/user-attachments/assets/8c06cc98-b1ed-402b-9110-4f9a93eb15bc

## Install

Requires **dsh >= 0.3.0-rc.1 (<0.4.0)** — the peer-dependency range in `package.json`. Pick your build and copy one command.

```bash
dsh plugin --profile <your profile> add @aiwayds/dsh-topics-memory
```

Restart dsh after installing, then run `/topics onboard` — the five-decision wizard. Upgrading from the 0.5.x `dsh-llmwiki-memory` package? Install the new name and remove the old one; the first start migrates the data directory and your tuned settings automatically (details in the [configuration doc](docs/configuration.md)).

## Turn it on

| You want | Do this |
|---|---|
| Just remember, locally | Install, restart, `/topics onboard` → pick **local-only** — the bundle lives at `~/.dsh/topics/` from then on |
| Sync across machines | `/topics onboard` → pick **GitHub**, or later `/topics set repo <owner/name>` (suggested repo name: `dsh-topics-data`); credentials come from `$GITHUB_TOKEN` or a logged-in `gh` CLI |
| Work as usual | Say "remember …" to have the model save a topic; `/topics status` for health, `/topics stats` for injection evidence, `/topics graph` for the map |

## More details

- **Every config key and default, the `/topics` command family, the five model tools, the web panel, the optional jev decision layer, env vars and known boundaries** — [English](docs/configuration.md) · [简体中文](docs/configuration.zh.md)
- **Domain glossary** — [CONTEXT.md](CONTEXT.md) · **Design decisions** — [docs/adr/](docs/adr/)
- **Bundled skills** — `dsh-topics-memory-config` (setup & configuration guide the agent loads on demand) and `dsh-topics-memory-laya` (optional local laya pace-maker setup)

<div align="center">
  <h3>Found it useful? <a href="https://github.com/fan56/dsh-topics-memory/stargazers">Give it a Star on GitHub</a><br>Follow the author on <a href="https://xhslink.cn/o/Qf1iWPJZiM">Xiaohongshu</a></h3>
</div>

---

Licensed under the [Apache 2.0-NC License](./LICENSE) (identifier: LicenseRef-Apache-2.0-NC; NC = No Claude, not Non-Commercial). Source-available, not OSI-approved open source. The license text comes from [try-works/apachenc](https://github.com/try-works/apachenc) with its optional automated-agent notice removed. Copyright 2026 fan56.
