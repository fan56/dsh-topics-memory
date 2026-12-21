# Configuration and reference

Technical reference for dsh-topics-memory: every config key and default, the `/topics` command family, the model tools, the web panel, the optional jev decision layer, environment variables and known boundaries. Facts match the remote `main` branch of `fan56/dsh-topics-memory` (verified 2026-12-22).

## Configuration (`topics` settings entry)

First-time setup belongs to `/topics onboard`; day-to-day tuning is `/topics set <key> <value>`. On dsh 0.1.7+ both write the settings-page `dsh-topics-memory` entry (the profile patch), and **every key is volatile**: edits take effect immediately, no restart. Upgrading from a pre-0.1.7 install: a legacy top-level `topics:` section in the old `settings.yaml` is imported once at the next plugin boot (audit record: `~/.dsh/storages/dsh-topics-memory/legacy-import.json`).

The schema lives in `src/config.ts` and defines **38 keys**. Full table:

| Key | Default | Description |
| --- | --- | --- |
| `repo` | `""` (local-only) | GitHub sync repo `owner/name`; suggested `dsh-topics-data`; empty = back to local-only |
| `autoInject` | `true` | Per-turn injection master switch |
| `injectDedup` | `true` | Session-level injection dedup: topics already injected in this session are not re-injected (registry cleared at session end; budget-dropped topics stay injectable; deduped topK slots are NOT backfilled) — ADR 0012 |
| `suppressEcho` | `true` | Distill-echo suppression: topics distilled from the CURRENT session's own turns are not injected back into it (provenance rides the observations log `sessionId → distilledInto`) |
| `topK` | `4` | Max topics injected per turn |
| `perTopicBudget` | `300` | Per-topic digest token budget |
| `totalBudget` | `1500` | Total injection budget per turn (digest mode) |
| `matchThreshold` | `0.3` | Hit threshold; tune from `/topics stats` near-miss evidence |
| `tagBoost` | `0.15` | Additive boost per tag hit (total cap across hits equals this value) |
| `injectMode` | `pointer` | Injection shape: `pointer` (light pointers, ≤80 tokens each, `topic_open` pulls the full text; total budget capped at 600) / `digest` (full digest rendering, per-topic 300 / total 1500) |
| `qualityLane` | `sampled` | Slow quality lane: `off` / `sampled` (1/3 of turns) / `always`; produced at `turn/end`, consumed by the next injection (consume-once), never for subagent sessions |
| `graphDepth` | `2` | `depends` graph walk depth (0 disables) |
| `recencyWindowDays` | `7` | Recency bonus window (+0.2) |
| `autoObserve` | `true` | Capture atomic observations every turn |
| `includeSubagents` | `false` | Whether injection and observation also engage subagent sessions (ADR 0011; off by default since 0.7.0) |
| `observationMaxChars` | `2000` | Per-side per-turn observation truncation |
| `distillProvider` | `""` | Distill lane model route — provider id; both provider and model must be set to enable distill. `/topics set distill-provider` without a value opens a picker panel when an ask UI and a usable model route exist |
| `distillModel` | `""` | Distill lane model. `distill-model` accepts a mixed `provider model` / `provider/model` value and splits it into both keys |
| `distillEveryTurns` | `5` | Distill every N turns of a long session |
| `distillOnSessionEnd` | `true` | Distill once when a session ends |
| `distillBatchSize` | `40` | Observations per distill model call. On an output-limit (`max-tokens`) failure the batch halves automatically (floor 5) and retries; the shrink persists until reload or a config change — setting the same value again does not reset it |
| `distillMaxModelCalls` | `8` | Max model calls per distill run, including the one corrective retry for ops echoing no valid `observed_ids`; already-distilled batches keep their marks (partial progress) |
| `consolidateCadence` | `daily` | Consolidation-lane cadence: `daily` / `3d` / `7d` / `off`. At session start the plugin checks `meta/consolidate-state.json` and, when due, runs the LLM gardener in the background (reusing the distill model route); a failed call never advances the stamp |
| `deprecatedTtlDays` | `15` | Deprecated topics older than N days are dropped at session start (local rule, no model; each drop is its own git commit); `0` disables the sweep |
| `usageBoost` | `0.15` | Usage boost (ADR 0015): topics injected/opened in the last 30 days score higher at retrieval (gate-scoped, capped at 0.2, never granted to zero-lexical candidates); `0` disables |
| `zeroOpenDecay` | `false` | Zero-open decay: halve the retrieval score of zero-open high-frequency slugs (≥5 rendered injections in the rolling 30 days, zero `topic_open` ever) before the threshold cut; see below |
| `pushDebounceSeconds` | `45` | GitHub-mode debounced push interval |
| `jevEnabled` | `false` | System One decision layer master switch (experimental): `false` = zero behavior change — see the jev section below |
| `jevBackend` | `zen` | Decision endpoint: `zen` (free) / `native` / `go` (OpenCode Go) / `openrouter` |
| `jevModel` | `""` | Version-pinned decision model; empty = resolve per backend at call time (`jev-1.13-free` / `jev-1.13.0` / `jev-1.14` / `typesafe/jev-1.13`) — an upgrade is a deliberate act |
| `jevTimeoutMs` | `3000` | Per-request decision timeout; single attempt, no retry |
| `jevSecretFile` | `""` | External secret list for the outbound secret gate; re-read when hot-changed |
| `jevLayaFallback` | `false` | Local laya pace-maker: fire a parallel laya call on every jev request. **Telemetry only — laya never drives a decision**; see the laya section below |
| `jevLayaUrl` | `http://127.0.0.1:8000/v1/systemone` | laya-serve endpoint for the pace-maker |
| `embeddingProvider` | `""` | Local embedding provider for the semantic reranker (A4): `""` = the whole semantic layer is OFF (pure lexical); `ollama` = the local ollama embed API. v1 ships no remote provider — a remote embedding may never enter the fast lane |
| `embeddingModel` | `""` | Embedding model; empty = provider default (ollama → `nomic-embed-text`) |
| `packageMode` | `off` | Injection-package master gate (A-line): `off` (byte-for-byte legacy) / `shadow` (compute + bypass-ledger only, nothing lands in context) / `on` (engage) |
| `lessonInject` | `off` | Lesson injection gate (B2): `off` / `shadow` (double-computes into `meta/lesson-shadow.jsonl`, never lands in context) / `on` (established lessons inject). Only the injection side lives here — the lesson loop belongs to the improveLoop gate |

Boolean keys take `on|off`; `/topics config` prints the current values; keys are matched leniently (`top_k`, `topK`, `top-k` all resolve).

### Zero-open decay (default off)

`zeroOpenDecay: true` halves the hit score of slugs the stats panel lists as zero-open high-frequency — truly rendered ≥5 injections in the rolling 30 days with zero `topic_open` events ever. The decay applies at score finalization, before the match threshold, so a decayed candidate that drops below it lands in nearMisses carrying the `zero-open-decay` reason. Default `false` = zero behavior change; unreadable injection/open logs skip the decay (fail-open). Toggle live: `/topics set zero-open-decay on|off`.

## Commands (`/topics …`)

| Command | What it does |
| --- | --- |
| `/topics onboard` | Interactive setup wizard on dsh-native ask-user panels (mode / repo / distill model / injection tier / auto-observe); typed fallback where no ask-user UI exists; nothing is written until the final confirm |
| `/topics status` | Bundle health: topic count (by status), observation backlog, conflicts, broken files, git state, injection mode, lane config, last distill/consolidate outcomes, fast-lane heartbeat (warns when no injection round ran for >48h while the observer lane is still recording), sync status |
| `/topics distill` | Manually trigger one distill run over the current observation pool (same lane, same in-flight guard; empty pool answers immediately) |
| `/topics consolidate` | Manually trigger one consolidation run (bypasses the cadence gate): the LLM gardener merges duplicates, promotes settled drafts, deprecates superseded entries, refreshes metadata — each change its own git commit |
| `/topics stats` | Injection stats: hit rate, lane split, open rate (entry- and slug-based), echo-suppression count, Top-N injected topics, per-slug injection-vs-open bands, zero-open list, uptake panel (per-session cut), near-miss histogram + tuning hint |
| `/topics list` | List topics, newest first, capped at 100 (show more via `/topics show`) |
| `/topics show <slug>` | Full topic text plus backlinks ("who references me, and how") |
| `/topics history <slug>` | Conclusion change history (git log as a command, capped 30 entries) |
| `/topics graph` | Generate a self-contained relationship-graph web page (force-directed, draggable/zoomable, hover for conclusions) into `meta/graph.html` and open it in the browser (`DSH_TOPICS_NO_OPEN=1` skips the launch) |
| `/topics sync [pull\|push]` | GitHub mode: manual pull/push (automatic by default) |
| `/topics config` | Print all 38 keys with current values |
| `/topics set <key> <value>` | Edit one key; `distill-provider` / `distill-model` without a value open picker panels (provider list → that provider's model catalog) when an ask UI + usable model route exist, and never silently clear the key |

## Model tools

Five tools (registered in `src/tools.ts`):

| Tool | Purpose |
|---|---|
| `topic_save` | Save/revise a Topic (title, conclusion, description, tags, triggers, `depends`, open questions, impact, recommendations, status draft/stable/deprecated); pass `slug` to update |
| `topic_open` | Open one topic in full: conclusion, open questions, recommendations, plus a staleness notice — the companion of pointer-mode injection |
| `topic_search` | LLM-free keyword search over memory (hot path), `top_k` default 8 |
| `topic_observe` | Jot an atomic observation (decision / finding / constraint / question), pending distill |
| `topic_history` | A topic's conclusion change history, commit by commit (default limit 20) |

## Web panel 「主题记忆」 (web profile)

The plugin contributes a first-class web panel (sidebar entry 「主题记忆」, id `topics-memory`) with five tabs, each loaded on entry with a manual refresh:

- **Topics** — workspace-grouped list with draft/stable/deprecated badges; per-topic detail with conclusion / impact / depends / backlinks / git-style change history.
- **统计** — the same numbers as `/topics stats`: hit rate, open rate, zero-hit rounds, budget utilization, Top-N injection distribution, near-miss histogram, zero-open list, uptake panel.
- **配置** — the safe retrieval/injection keys editable; everything else read-only.
- **Graph** — the depends/link graph with semantic zoom (0.35–6x), pan, LOD levels, node click → summary card → deep link into Topics.
- **Pipeline 健康** — observation backlog, last distill/consolidate, fast-lane heartbeat, ledger digest, broken/conflicts surfacing.

The panel follows the host theme (light/dark; dark hosts keep the panel's dark palette).

## Jev decision layer (System One, experimental, default off)

An optional decision layer on the asynchronous lanes: batch-scores slow-lane rerank candidates (replacing the LLM rerank), pre-filters consolidation merge pairs before the LLM gardener, and shadow-audits the fast-lane lexical gate from a turn-end lane. Every verdict is probability-gated, and any failure — timeout, network error, bad answer — falls back to the pure-local behavior (hardcoded fail-open, no switch key). The injection hot path never makes a remote call (ADR 0016–0019). `jevEnabled: false` = zero behavior change (the stats stop with it).

### Keys provisioning

| Backend | Key source |
|---|---|
| `zen` (default, free) | `JEV_ZEN_API_KEY` env, or the macOS keychain service `opencode-zen-inference` (default fallback — zero config) |
| `native` | `TYPESAFE_API_KEY` |
| `go` | `OPENCODE_GO_API_KEY` env → dsh credentials-service ref `OPENCODE_GO_API_KEY` (the same Go key dsh's opencode-go providers use, picked up automatically) → explicit `JEV_KEYCHAIN` |
| `openrouter` | `OPENROUTER_API_KEY`; the keychain service `openrouter-inference` requires an explicit `JEV_KEYCHAIN` |

dsh scrubs ambient `KEY|PASSWORD|SECRET|TOKEN` variables from plugin environments, so a key exported in your shell never reaches the plugin — pass it explicitly through the profile patch `env:` block, or keep it out of files entirely via the keychain:

```yaml
# ~/.dsh/cordis.patch.yml — merge into your profile patch. The !!js
# expression keeps the key out of the file (same convention as dsh-jev-mcp).
- insert:
    - id: dsh-topics-memory
      name: '@aiwayds/dsh-topics-memory'
      env:
        JEV_ZEN_API_KEY: !!js process.env.JEV_ZEN_API_KEY ?? ''
        # native:     TYPESAFE_API_KEY: !!js process.env.TYPESAFE_API_KEY ?? ''
        # go:         OPENCODE_GO_API_KEY: !!js process.env.OPENCODE_GO_API_KEY ?? ''
        # openrouter: OPENROUTER_API_KEY: !!js process.env.OPENROUTER_API_KEY ?? ''
        #   plus JEV_KEYCHAIN: 'openrouter-inference'
        #   (zen needs no JEV_KEYCHAIN — with no env key it reads the
        #   default keychain service 'opencode-zen-inference')
```

### Thresholds

Adopt / record / fallback bands (calibrated offline on a 383-case gold corpus; the numbers are bound to the batch protocol). Record-band verdicts only land in the decision log without affecting behavior:

| Seam | Adopt | Record-only | Fallback line |
|---|---|---|---|
| Slow-lane rerank (per candidate) | noul ≥ 0.60 → enters picks | 0.10 – 0.60 | < 0.10 → strong veto, lexical-gate behavior |
| Consolidation merge (per pair) | noul ≥ 0.50 → pair sent to the LLM | 0.15 – 0.50 (pair still evaluated by the LLM) | < 0.15 → pair cut before the LLM |

### Fallback behavior

| Seam | On failure / timeout / bad answer | Legacy path |
|---|---|---|
| Slow-lane rerank | The round falls back to the old LLM rerank; picks still produced | Old RERANK_PROMPT path kept until rollout step 4 (default-on observation), then removed |
| Consolidation prefilter | The cluster goes to the LLM in full, exactly as today | none |
| Fast-lane shadow | Records the outcome only; zero behavior impact | none |

Every call and verdict lands in `~/.dsh/topics/meta/decisions.jsonl` — local-only and redacted: slugs, pair hashes, question types, probabilities, latency and token counts; never conversation text or conclusion bodies. It has no config key (it stops together with `jevEnabled: false`); `/topics status` shows a 30-day summary line.

### Latency benchmarks (measured 2026-09-26, Apple M5, typesafe `native` backend, jev-1.13.0)

Use them to pick `jevTimeoutMs`. All the same 8-candidate shadow batch unless noted:

| Source | Shape | p50 | p90 | max | n |
|---|---|---|---|---|---|
| Idle benchmark (sequential) | 8-question batch | 742 ms | 1290 ms | 1461 ms | 10 |
| Idle benchmark (sequential) | 1-question | 367 ms | — | 925 ms | 5 |
| Threshold-sweep runs (Sept 25) | 20-question batch | 1760 ms avg | — | 8470 ms | 16 |
| Live headless turns | 8-question batch, concurrent with the main model streaming | 327–5698 ms | — | 10619 ms | 3 |

The idle path sits comfortably under the 3000 ms default, but a live turn's shadow call shares the network with the main model's streaming response (the 10.6 s outlier was observed exactly there). A timeout is fail-open: the batch is dropped, so a tight timeout costs shadow data, never correctness. Keep the 3000 ms default unless `decisions.jsonl` shows a persistent `timeout` share above ~5%; `zen`, `go` and `openrouter` were not measured here — your own decisions.jsonl latency column is the ground truth for your network.

### Local laya pace-maker (experimental, off by default)

With `jevLayaFallback: true` and a local [laya](https://github.com/NandhaKishorM/laya) serve running, every jev call fires a parallel local laya request. **laya is telemetry only: it never drives a decision.** On real queries its within-batch ranking agreed with the primary 0/14 and its absolute scores are unusable, so when the primary fails the result stays failed and the caller falls open to the legacy path exactly as without the pace-maker — the comparison rows logged alongside are the value. The consolidation prefilter deliberately does not ride the pace-maker. laya not running costs a refused connection in milliseconds.

Setting up laya: the bundled skill `dsh-topics-memory-laya` walks through install (venv, mirror acceleration for CN networks, checkpoint download), starting laya-serve, wiring `jevLayaFallback`, and verifying via decisions.jsonl.

## Environment variables

| Variable | Meaning |
| --- | --- |
| `DSH_TOPICS_HOME` | Override the bundle root (default `~/.dsh/topics`) |
| `DSH_HOME` | Override the dsh home the default bundle root is derived from |
| `DSH_TOPICS_NO_OPEN=1` | `/topics graph` skips launching the browser |
| `GITHUB_TOKEN` | GitHub sync credentials (or a logged-in `gh` CLI) |
| `JEV_ZEN_API_KEY` / `TYPESAFE_API_KEY` / `OPENCODE_GO_API_KEY` / `OPENROUTER_API_KEY` | jev backend keys — see provisioning above (shell exports are scrubbed; pass via the patch `env:` block or keychain) |
| `JEV_KEYCHAIN` | Explicit keychain service name (`openrouter-inference`; zen has a default) |
| `JEV_SECRET_FILE` | Secret-gate list semantics mirrored by `jevSecretFile` |

## Migration and uninstall

**From 0.5.x (`@aiwayds/dsh-llmwiki-memory`)**: install the renamed package and remove the old one. On first start the plugin migrates automatically: `~/.dsh/llmwiki` is renamed to `~/.dsh/topics`, and user-tuned values in the old `llmwiki` settings namespace are copied into `topics`. If a migration step fails the plugin falls back to the old locations and keeps working.

**Uninstall**: `dsh plugin --profile <name> remove @aiwayds/dsh-topics-memory`. The host splices the profile entry and drops the patch layer. Kept on disk on purpose (it is your memory): `~/.dsh/topics/` — topics, `meta/`, and the embedded `.git` history (it may carry an `origin` remote; sync stops with the plugin). The settings-page entry stays too — reinstalling silently reactivates sync including any configured `repo`; clear the entry first for a clean start. Purge everything: back up, then `rm -rf ~/.dsh/topics`.

## Known boundaries

- **Subagents are out of memory by default** (`includeSubagents: false` since 0.7.0): delegated sessions are skipped entirely — no injection, no observation, no distill triggers; the topic tools stay on the global layer, so an explicit `topic_save` from a child still lands. Out-of-process subagents (claude-code/codex providers) never load this plugin anyway.
- **Exit is local-only**: the plugin's disposer makes one local git commit of the meta sidecars and never waits on the network — no pull, no push, no model call (only a 10s guard against a pathological git stall). The exit distill trigger is fire-and-forget and skipped while a session-end run is in flight; nothing is lost (observations are write-through; the deferred push and skipped distill are replayed on next boot). `meta/distill-state.json` records each lane's outcome — checkable via `/topics status`.
- **Observation GC (three strikes)**: an observation the model actually evaluated but no op consumed accrues one failed attempt; the third physically deletes it (each deletion its own commit). Infrastructure failures (network errors, unconfigured distill route → readable `no-model` short-circuit) and unparseable output are exempt; a batch mid-shrink on output-limit retries counts only once a verdict is reached.
- **Config read timing**: `/topics set` and profile-patch edits take effect most reliably from the next session start.
- **Picking a distill model**: the onboard wizard pre-validates with `resolveModelInfo` — a provider with no live route blocks and re-asks; an off-catalog model warns but is allowed. The same validation backs the `/topics set` picker panels.
