# Architecture

`copilot-memory-wiki` is a Git-backed, two-tier knowledge system driven by GitHub Copilot SDK lifecycle hooks. It automatically captures coding decisions and patterns from conversation sessions and organises them into a queryable local knowledge base — with optional fall-through to a global cross-project treasure root.

---

## System Overview

```
┌─────────────────────────────────────────────────────────────┐
│                     GitHub Copilot Chat                      │
│  (onSessionStart / onSessionEnd / slash commands)            │
└────────────────────────┬────────────────────────────────────┘
                         │ SDK lifecycle hooks
                         ▼
┌────────────────────────────────────────────────────────────┐
│                    src/wrapper.ts                           │
│           buildSessionConfig(WrapperDeps)                   │
└──┬──────────────────────┬────────────────────────────┬─────┘
   │ onSessionStart        │ slash commands              │ onSessionEnd
   ▼                       ▼                             ▼
inject context         execScript(...)           spawnDetached(
into system prompt                                 aha-flush.js
                                                   --promote)
                                                       │
                         ┌─────────────────────────────▼──────┐
                         │   AHA PIPELINE (capture/)           │
                         │  buffer → classify → detect →       │
                         │  linker → writeDryRun               │
                         └─────────────────────────────┬───────┘
                                                       │ _dryrun/<date>/
                                                       ▼
                         ┌─────────────────────────────────────┐
                         │   PROMOTER (compile/promoter.ts)    │
                         │   gates: mode, pid, citations        │
                         └─────────────────────────────┬───────┘
                                                       │
                         ┌─────────────────────────────▼───────┐
                         │        LOCAL KNOWLEDGE STORE         │
                         │     .llm-wiki/knowledge/             │
                         └─────────────────────────────┬───────┘
                                                       │ query fallback
                         ┌─────────────────────────────▼───────┐
                         │        GLOBAL TREASURE ROOT          │
                         │     ~/uV/treasure/knowledge/         │
                         └─────────────────────────────────────┘
```

---

## Directory Layout

```
.llm-wiki/
├── src/
│   ├── wrapper.ts              # SDK integration entrypoint
│   ├── cli/
│   │   ├── main.ts             # Unified `wiki` CLI (Commander)
│   │   └── ui.ts               # chalk/ora colour & spinner helpers
│   ├── capture/                # Session buffer I/O, Aha detection, pipeline
│   ├── compile/                # Linker (scoring) + Promoter (knowledge write)
│   ├── lint/                   # knowledge-lint, hot-tier management
│   ├── reports/                # SPATE report builder & renderer
│   ├── scripts/                # Standalone script entry-points
│   │   ├── wiki-init.ts        # wiki init [--root]
│   │   ├── query.ts            # wiki query <question>
│   │   ├── flush.ts            # wiki flush --transcript / --inbox
│   │   ├── lint.ts             # wiki lint [--strict]
│   │   └── …                   # compile, learn, ingest, aha-flush, …
│   └── lib/                    # Shared utilities
│       ├── config.ts           # WikiConfig schema + loadConfig()
│       ├── multi-index.ts      # Two-tier query: local → root fallback
│       ├── treasure-root.ts    # resolveTreasureRoot / scaffoldTreasureRoot
│       ├── knowledge-index.ts  # buildKnowledgeIndex()
│       └── …                   # wiki-root, provenance, copilot, …
├── _dryrun/                    # Staging area: <date>/aha-<sid>-<pid>.md
├── knowledge/                  # Promoted, validated local articles
│   ├── concepts/
│   ├── decisions/
│   ├── patterns/
│   ├── pitfalls/
│   ├── learned/
│   ├── connections/
│   ├── qa/
│   ├── index.md                # Compiled article index
│   └── hot.md                  # Hot-tier tracker
├── daily/
│   ├── .session-buffers/       # <sid>.jsonl — raw captures per session
│   └── <YYYY-MM-DD>-spate.md  # Daily SPATE report
├── inbox/                      # Externally ingested files (pre-compile)
├── docs/                       # This documentation
│   └── api/                    # TypeDoc-generated API reference
├── tests/                      # Vitest unit + integration tests (48 files)
├── smoke-p1.sh … smoke-p7.sh   # End-to-end smoke suites
├── typedoc.json                # API doc generation config
└── wiki.config.json            # Local configuration (see docs/CONFIG.md)
```

---

## Layer-by-Layer Description

### Layer 1 — SDK Wiring (`src/wrapper.ts`)

`buildSessionConfig(deps: WrapperDeps): SessionConfig` is the single entrypoint to the Copilot SDK. It wires three lifecycle events:

| Hook | Action |
|---|---|
| `onSessionStart` | Calls `buildAdditionalContext()` to inject the wiki summary into the Copilot system prompt |
| `onSessionEnd` | Spawns `aha-flush.js --session <sid> --promote` in a detached background process |
| Watermark (tool count) | Triggers a mid-session background flush when `watermarkToolCount` is reached |

All side effects (`spawn`, `execScript`, `readContext`, `writeTranscript`) are injected via `WrapperDeps`, making the entire wiring unit-testable.

---

### Layer 2 — Capture Pipeline (`src/capture/`)

```
readBuffer(wikiRoot, sid)
    → classify(buffer): Mode          [research | debug | fix | feature]
    → detect(buffer, mode): AhaCandidate[]
    → scoreCandidates(evidence, index, opts)
    → writeDryRun(...)                → _dryrun/<date>/aha-<sid>-<pid>.md
```

**Key design:** The pipeline is entirely deterministic. No LLM calls are made. Every candidate is scored with a fixed algorithm.

#### `classify.ts` — Mode Detection

Scans the session buffer for dominant signal types. Returns the `Mode` that best characterises the session (`fix`, `feature`, `research`, `debug`).

#### `aha-detect.ts` — Candidate Extraction

Emits `AhaCandidate[]` from a session buffer. Four signal types:

| Signal | Trigger |
|---|---|
| `error_to_fix` | Failing tool call followed by a successful one of the same family |
| `decision_verb` | Prompt containing "decided", "chose", "agreed", "resolved" etc. |
| `novel_term` | CamelCase or hyphenated term in a successful tool output |
| `test_pass_after_fail` | Test-runner failure followed by test-runner success |

Quality gate: evidence shorter than 20 characters is dropped.

#### `pipeline.ts` — Orchestrator

`runAhaPipeline(wikiRoot, sessionId, opts)` wires all capture steps and returns a `PipelineResult`.

---

### Layer 3 — Compile (`src/compile/`)

#### `linker.ts` — Wikilink Scoring

`scoreCandidates(evidence, index, options)` assigns a link confidence score to each knowledge entry using up to three configurable strategies:

| Strategy | Method | Base Score |
|---|---|---|
| `alias` | Exact slug / alias match | 96 / 88 |
| `ner` | Named-entity regex on normalised terms | 78 |
| `co-occurrence` | Jaccard-like token overlap | ≤ 80 |

`decideLink(score)` maps scores to actions: `auto` (≥ 95), `auto-flag` (≥ 85), `review` (≥ 70), `skip` (< 70).

#### `promoter.ts` — Knowledge Writer

`promoteDryRunFile(wikiRoot, dryRunPath, index?)` promotes a dry-run candidate to `knowledge/` after passing four gates:

1. Frontmatter parses cleanly.
2. `mode` ∈ `["fix", "feature"]`.
3. `pid` is present and matches `^[A-Za-z0-9_-]+$`.
4. All `[[wikilinks]]` resolve in the current index.

---

### Layer 4 — Lint (`src/lint/`)

#### `knowledge-lint.ts`

Enforces article quality rules with a scope-aware provenance drift gate:

| Rule | Scope | Threshold |
|---|---|---|
| `invalid-type` | All | `type` ∈ `{concept,decision,pattern,pitfall}` |
| `invalid-lifecycle` | All | `lifecycle` ∈ `{draft,active,archived}` if present |
| `provenance-drift` | `scope: local` or unset | drift ≤ 40% |
| `global-scope-drift` | `scope: global` | drift ≤ **20%** |

The `scope: global` gate is stricter because global articles are promoted to the shared treasure root and must be highly trustworthy.

#### `hot-tier.ts`

Enforces the `maxHot` limit on `tier: hot` articles. Demotes the oldest files from `hot` → `warm` in-place.

---

### Layer 5 — CLI (`src/cli/`)

#### `ui.ts` — Output Helpers

| Function | Output | Use |
|---|---|---|
| `ok(msg)` | `✓ msg` (green) | Success |
| `warn(msg)` | `⚠ msg` (yellow) | Non-fatal |
| `err(msg)` | `✗ msg` (red) | Error |
| `dim(msg)` | grey text | Paths, counts |
| `spin(text)` | ora spinner | Long operations |

Chalk degrades to plain text under `NO_COLOR=1` or in non-TTY environments. The spinner is silenced (`isSilent: true`) when stdout is not a TTY.

#### `main.ts` — Commander CLI

`buildProgram(deps: CliDeps): Command` creates the full Commander program. All script functions are injected via `CliDeps`, making the entire CLI unit-testable without spawning real processes.

See [CLI Reference](CLI.md) for all commands and flags.

---

### Layer 6 — Two-Tier Knowledge Query (`src/lib/multi-index.ts`)

```
queryWithFallback(opts)
    │
    ├─ 1. runQuery(localWikiRoot)
    │       isHit(answer)?
    │           yes → { tier: "local", formatted: "[local] answer" }
    │
    └─ 2. rootFallback && !hit
              runQuery(treasureRoot)
              isHit(answer)?
                  yes → { tier: "root", formatted: "[root] answer" }
                  no  → { tier: "none", formatted: NOT_FOUND_MESSAGE }
```

`rootFallback` is read from `wiki.config.json → query.rootFallback` (default: `true`). The injectable `loadConfigFn` parameter allows tests to control this without filesystem writes.

---

### Layer 7 — Global Treasure Root (`src/lib/treasure-root.ts`)

The treasure root is a **user-level, read-only-from-agent** knowledge store:

```
~/uV/treasure/          ← default; override with WIKI_TREASURE_ROOT
└── knowledge/
    ├── concepts/
    ├── decisions/
    ├── patterns/
    ├── pitfalls/
    └── learned/
```

`resolveTreasureRoot()` honours: explicit override → `WIKI_TREASURE_ROOT` env → `~/uV/treasure`.

`scaffoldTreasureRoot(path)` creates the directory tree idempotently (safe to call multiple times).

---

## Configuration

All runtime behaviour is controlled by `wiki.config.json` in the wiki root. See [Config Reference](CONFIG.md) for the full schema.

Key sections:

| Section | Controls |
|---|---|
| `flush` | Session-end flush, watermark count |
| `linker` | Wikilink scoring strategies |
| `confirm` | Model used for LLM confirmation prompts |
| `diagnostics` | Error reporting sink |
| `root` | Treasure root path + fallback flag |
| `query` | `rootFallback`, `rootFilter` |

---

## Testing Strategy

**48 test files, 381 tests** — organised by three layers:

| Layer | Examples | Tool |
|---|---|---|
| Unit | `buffer.test.ts`, `linker.test.ts`, `knowledge-lint.test.ts` | Vitest |
| Integration | `cli-main.test.ts` (child-process help), `wiki-init.test.ts` (dist CLI) | Vitest |
| End-to-end | `smoke-p1.sh` … `smoke-p7.sh` | Bash + Node |

All tests are co-located in `tests/`. The underlying script functions (`runFlush`, `runLearn`, etc.) are tested independently of the CLI; `buildProgram(deps)` uses `vi.fn()` stubs to test dispatch without real I/O.

---

## API Reference

Full TypeDoc-generated API reference: [`docs/api/README.md`](api/README.md)

Generated with `npm run docs`.
