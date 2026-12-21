### Found it useful? [Give it a Star on GitHub](https://github.com/fan56/dsh-topics-memory/stargazers) · Follow the author on [Xiaohongshu](https://xhslink.cn/o/Qf1iWPJZiM)

![Example feature preview](preview.svg)

Topic memory for LLM agents — edited, not accumulated: a topic keeps the question that started it, the conclusion it reached, what it impacts and what it depends on; the process is not memory.

## Highlights

- **Memory is edited, not accumulated.** Only conclusions that survive distillation make it into the bundle; dead ends and wrong turns are deliberately forgotten.
- **Every conclusion is traceable.** One conclusion change = one git commit; `topic_history` and `/topics history` surface the history as a tool.
- **Local-first, zero config.** The bundle lives at `~/.dsh/topics/`; local-only by default, one key enables sync through a private GitHub repo (write-through + debounced push).
- **The injection hot path never calls an LLM.** Per-turn lexical matching in milliseconds; zero matches = zero injection; budgeted slices (pointer mode caps at 600 tokens per turn by default).
- **Tune from evidence.** `/topics stats` reports hit rate, open rate, an uptake lower bound, near-miss distribution and concrete tuning suggestions; the web panel 「主题记忆」 shows the same in five tabs (topics / stats / config / graph / pipeline health).
- **Setup in one command.** `/topics onboard` walks through the five decisions on native ask-user panels; nothing is written until the final confirm.
- **Background observation and gardening.** Atomic observations distill into formal topics on a cadence you control; a consolidation pass merges duplicates and deprecates stale entries — each change its own commit.

## Demo

The recordings live on GitHub:

- [Full flow in about four minutes: topics captured, distilled, and injected in a real session](https://github.com/user-attachments/assets/8c06cc98-b1ed-402b-9110-4f9a93eb15bc)

## Install

Requires dsh >= 0.3.0-rc.1 (<0.4.0). Copy one command:

```bash
dsh plugin --profile <your profile> add @aiwayds/dsh-topics-memory
```

Restart dsh after installing, then run `/topics onboard` — the five-decision wizard (mode / repo / distill model / injection tier / auto-observe).

## Turn it on

| You want | Do this |
|---|---|
| Just remember, locally | `/topics onboard` → pick **local-only** — the bundle lives at `~/.dsh/topics/` from then on |
| Sync across machines | `/topics onboard` → pick **GitHub**, or later `/topics set repo <owner/name>` (suggested name: `dsh-topics-data`); credentials from `$GITHUB_TOKEN` or a logged-in `gh` CLI |
| Work as usual | Say "remember …" to save a topic; `/topics status` for health, `/topics stats` for injection evidence, `/topics graph` for the map |

Every config key applies immediately after `/topics set` — the full 38-key table, the command family, the five model tools, the optional jev decision layer and known boundaries are documented in the repo: [docs/configuration.md](https://github.com/fan56/dsh-topics-memory/blob/main/docs/configuration.md).
