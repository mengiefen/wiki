# PRD: Hierarchical Knowledge System

**Status**: Draft  
**Date**: 2026-05-01  
**Author**: Engineering  

---

## 1. Problem Statement

Today the `llm-wiki` plugin captures knowledge per-codebase inside `.llm-wiki/knowledge/`. There is no way for a developer working across multiple repositories to:

- Share reusable insights (patterns, decisions, pitfalls) across all projects.
- Allow a coding agent to fall back to proven global knowledge when no local article answers the query.
- Bootstrap a new codebase's local wiki with root-level context without copy-pasting files.

This means every new repository starts from zero and hard-won cross-project learnings live nowhere accessible.

---

## 2. Goal

Introduce a **two-tier knowledge hierarchy**:

| Tier | Location | Scope | Who writes |
|---|---|---|---|
| **Root (global)** | `~/uV/treasure/` | All codebases | Human curator promotes from local |
| **Local (per-codebase)** | `.llm-wiki/knowledge/` | Current repo only | Agent auto-promotes on session end |

An agent query searches **local first**, then falls back to **root** with a codebase filter. No query ever misses.

---

## 3. Users

- **Developer / AI Agent** — the primary consumer. Queries knowledge during coding sessions.
- **Human curator** — reviews local promotions and elevates cross-cutting articles to root.

---

## 4. Requirements

### 4.1 Root Knowledge Store

| ID | Requirement |
|---|---|
| R1 | Root store lives at `~/uV/treasure/` by default (configurable via `WIKI_TREASURE_ROOT` env var or `wiki.config.json`). |
| R2 | Root store structure mirrors local `knowledge/`: subdirs `concepts/`, `decisions/`, `patterns/`, `pitfalls/`, `learned/`. |
| R3 | Root store has its own `knowledge/index.md` built by the same compile pipeline. |
| R4 | Root store is **read-only** from the agent's perspective. Only the human can promote articles into it. |
| R5 | Root store is **not** inside any repository — it is a user-level directory (`~/uV/treasure/`). |

### 4.2 Local Knowledge Store

| ID | Requirement |
|---|---|
| R6 | Every codebase with `.llm-wiki/` has its own `knowledge/` directory (exists today). |
| R7 | Local articles may declare `scope: local` (default) or `scope: global` (candidate for root promotion) in frontmatter. |
| R8 | The local lint gate (`/wiki-lint`) checks that `scope: global` articles meet a stricter provenance threshold (≤ 20% drift, not 40%). |

### 4.3 Query: Local-First with Root Fallback

| ID | Requirement |
|---|---|
| R9 | `/wiki-query <term>` searches local `knowledge/index.md` first. |
| R10 | If no match found locally, the same query runs against root `~/uV/treasure/knowledge/index.md`. |
| R11 | Results are labelled: `[local]` or `[root]` so the agent knows the provenance. |
| R12 | Root results may optionally be filtered by a `codebase:` tag in the root article frontmatter (e.g. `codebase: [python, fastapi]`). |
| R13 | The fallback is **opt-out**: set `query.rootFallback: false` in `wiki.config.json` to disable. |

### 4.4 Initialisation CLI

| ID | Requirement |
|---|---|
| R14 | `wiki init` command scaffolds a new codebase's `.llm-wiki/` folder with correct structure and a `wiki.config.json` pointed at the root store. |
| R15 | `wiki init --root` scaffolds the root treasure store at `~/uV/treasure/` (idempotent — safe to re-run). |
| R16 | `wiki init` prints a clear success/error summary. |
| R17 | Both commands are usable standalone: `node dist/scripts/wiki-init.js [--root]`. |

### 4.5 Attractive CLI Output

| ID | Requirement |
|---|---|
| R18 | All CLI scripts use **`commander`** for consistent argument parsing and auto-generated `--help`. |
| R19 | Output uses **`chalk`** for coloured labels: green for success, yellow for warnings, red for errors. |
| R20 | Long-running operations (compile, flush, init) show an **`ora`** spinner with elapsed time. |
| R21 | Each command exits with code `0` on success, `1` on fatal error, `2` on lint violations with `--strict`. |

---

## 5. Non-Requirements (Out of Scope)

- **Syncing root across machines** — root is local to `~/`. Git or rsync of `~/uV/treasure/` is a user concern.
- **Automatic promotion to root** — the agent never writes to root. Human-only.
- **Network-based knowledge stores** — everything is filesystem-only.
- **Multi-user shared root** — single developer use only.

---

## 6. Technical Design

### 6.1 Config Schema Addition

```jsonc
// wiki.config.json
{
  "root": {
    "path": "~/uV/treasure",        // default; overridden by WIKI_TREASURE_ROOT
    "fallback": true                 // enable root fallback in /wiki-query
  },
  "query": {
    "rootFallback": true,
    "rootFilter": []                 // optional codebase tags to filter root results
  }
}
```

### 6.2 Resolution Priority for `wikiRoot`

```
WIKI_ROOT env var
  └── .llm-wiki/ in codebase  (local knowledge)
        └── wiki.config.json → root.path
              └── WIKI_TREASURE_ROOT env var
                    └── ~/uV/treasure/  (global knowledge)
```

### 6.3 Query Flow

```
/wiki-query <term>
  │
  ├─ 1. buildKnowledgeIndex(localWikiRoot)
  │       → runQuery({ question, index: localIndex })
  │           → hit?  return "[local] <answer>"
  │
  └─ 2. (if no hit and rootFallback=true)
          buildKnowledgeIndex(treasureRoot)
          → runQuery({ question, index: rootIndex, filter: rootFilter })
              → return "[root] <answer>"  or  "not found in local or root knowledge"
```

### 6.4 New Files

| File | Purpose |
|---|---|
| `src/lib/treasure-root.ts` | `resolveTreasureRoot()`, `scaffoldTreasureRoot()`, `treasureRootValid()` |
| `src/lib/multi-index.ts` | `queryWithFallback(term, localRoot, treasureRoot, config)` |
| `src/scripts/wiki-init.ts` | `wiki init` and `wiki init --root` CLI entry |
| `src/cli/ui.ts` | Shared chalk/ora helpers: `success()`, `warn()`, `error()`, `spinner()` |
| `src/cli/main.ts` | Unified `wiki` CLI built with commander, routing all subcommands |

### 6.5 CLI Surface (commander)

```
wiki <command> [options]

Commands:
  init [--root]          Scaffold local .llm-wiki/ or root ~/uV/treasure/
  query <term>           Search knowledge (local-first, root fallback)
  flush [--session <id>] Flush session buffer and promote candidates
  lint [--strict]        Run knowledge-base lint checks
  report                 Print today's SPATE summary
  learn <area> <text>    Append a validated learning
  ingest <path>          Import an external Markdown file
  compile                Compile daily logs into knowledge articles

Options:
  -h, --help             Show help
  -V, --version          Show version
```

---

## 7. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC1 | `wiki init --root` creates `~/uV/treasure/knowledge/{concepts,decisions,patterns,pitfalls,learned}/` and `index.md`. |
| AC2 | `wiki query "frozen dataclass"` returns `[local] …` when a matching article exists locally. |
| AC3 | `wiki query "ports first design"` returns `[root] …` when article exists only in root. |
| AC4 | `wiki query "xyzzy nonsense"` returns a clear "not found in local or root knowledge" message. |
| AC5 | `wiki lint --strict` exits `1` when a `scope: global` article has drift > 20%. |
| AC6 | `wiki --help` prints the full command tree without error. |
| AC7 | All existing slash commands (`/wiki-flush`, `/wiki-lint`, etc.) continue to work unchanged. |

---

## 8. Milestones

| Phase | Deliverables |
|---|---|
| **P0 — Foundation** | Install `commander`, `chalk`, `ora`. Create `src/cli/ui.ts` with colour/spinner primitives. |
| **P1 — Init command** | `src/lib/treasure-root.ts` complete. `wiki init [--root]` scaffolds both tiers. |
| **P2 — Multi-index query** | `src/lib/multi-index.ts` + updated `query.ts` with local-first + root fallback. |
| **P3 — Unified CLI** | `src/cli/main.ts` routes all existing scripts through `commander`. All `npm run wiki:*` aliases replaced by `wiki <subcommand>`. |
| **P4 — Lint scope gate** | `scope: global` articles validated at stricter 20% drift threshold. |
| **P5 — Smoke tests** | `smoke-p7.sh` end-to-end: init root, promote, query fallback, lint scope gate. |
