---
title: LLM Wiki Architecture
tags:
  - wiki
  - architecture
  - knowledge-base
sources:
  - inbox/wiki-implementation.md
  - inbox/auto-capture-hooks.md
  - daily/2026-04-30.md
  - inbox/obsidian-setup.md
  - inbox/react-context-api.md
  - inbox/react-query-v5.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

The `.llm-wiki/` self-maintaining knowledge base comprises four modular subsystems: a wrapper (session config + SDK integration), pure-CLI scripts, SDK hooks for context injection, and shared libraries for provenance and authentication. All LLM-backed scripts authenticate via existing `gh auth login` session—no separate API keys or per-call billing.

## Key Points

- **Wrapper** (`src/wrapper.ts`) wires SDK session config: `onSessionStart` (inject hot/today/index), `onSessionEnd` (spawn flush subprocess), approveAll permissions, and slash commands
- **Scripts** (`src/scripts/*.ts`) are pure-CLI tools safe to invoke outside wrapper sessions: `flush`, `compile`, `query`, `lint`, `ingest`, `learn`
- **Hooks** (`src/hooks/session-start.ts`, `session-end.ts`) build tiered context and spawn detached LLM synthesis; decouples processing from session lifecycle
- **Shared lib** (`copilot.ts`, `provenance.ts`, `wiki-root.ts`, `process.ts`, `manifest.ts`) provides single SDK touchpoint, path resolution, and utility functions
- Authentication reuses `gh auth login` session; no extra keys or per-call billing beyond user's Copilot subscription
- Eight CLI commands implement the core workflow: pure-CLI tools (learn, ingest, lint-structural) vs. LLM-driven (lint, flush, compile, query)

## Details

### Architecture Layers

**Wrapper** — Session-oriented entry point.
- Wires SDK hooks for automated context injection and transcript flushing
- Approves all CLI permissions upfront
- Registers slash-command handlers
- Spawns detached subprocess for `flush.js --transcript` on session end

**Scripts** — Modular pure-CLI tools.
- Each script is standalone; safe to invoke from any cwd
- `flush.js` synthesizes inbox / transcripts → daily logs
- `compile.js` produces concept articles from daily logs + inbox
- `query.js` answers questions with index-guided retrieval and citations
- `lint.js` runs 6 structural checks + 1 optional LLM check
- `ingest.js` copies external files → inbox with provenance frontmatter
- `learn.js` appends TELOS bullets to daily log

**Hooks** — SDK integration.
- `onSessionStart`: Read `hot.md`, today's daily log, and `index.md`; build additional-context blob
- `onSessionEnd`: Fetch session messages; write transcript to temp file; spawn detached `flush.js --transcript` subprocess
- Detached subprocess prevents LLM processing from blocking session exit

**Shared lib** — Utilities.
- `copilot.ts`: Single SDK touchpoint via `runHeadlessPrompt`
- `provenance.ts`: Manages source attribution chain (external → inbox → daily → concept)
- `wiki-root.ts`: Resolves wiki root from `import.meta.url` so scripts work from any cwd
- `process.ts`, `manifest.ts`: Subprocess spawning and metadata

### Session Lifecycle: End-to-End Flow

1. User runs `npm run wiki`
2. `node dist/wrapper.js` starts SDK session with hooks attached
3. CLI commands execute within session context (e.g., `/wiki-query`, `/wiki-learn`, `/wiki-ingest`)
4. Session ends; `onSessionEnd` hook fires
5. Messages fetched from session history; written to `daily/.tmp-<sessionId>.json`
6. Detached `flush.js --transcript` spawned in background
7. Background LLM synthesizes transcript into daily-log block
8. Daily log persisted; next `compile.js --all` picks it up and produces concept articles

### Known Limitations

**VS Code IDE Chat:** Auto-flush only works in standalone `npm run wiki` sessions, not native VS Code Copilot Chat integrations. Workaround: manually invoke `/wiki-learn` or `/wiki-ingest` from IDE chat.

**Index updates for qa/ entries:** Compile prompt does not auto-update `index.md` when new `qa/` entries are created. Lint check (orphans) catches this; manual `index.md` edit or prompt strengthening is needed.

**hot.md access-frequency:** Currently LLM-judgment-driven; no true frequency ranking. True ranking requires implementing an `.access.json` counter in `query.js`.

## Timeline

- **2026-04-30:** End-to-end verification completed. Documented wrapper architecture, pure-CLI script design, SDK hooks for tiered context injection, and detached subprocess pattern for background synthesis. Identified VS Code IDE Chat as known gap; VS Code extensions cannot hook into Copilot chat lifecycle. Verified 3.2 KB transcript captured → flushed → synthesized → compiled.

## Related

- [[sdk-lifecycle-hooks]]
- [[provenance-chain]]
- [[article-conventions]]
- [[wiki-lint-checks]]
- [[wiki-command-taxonomy]]
