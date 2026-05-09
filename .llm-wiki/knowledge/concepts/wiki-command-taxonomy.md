---
title: Wiki Command Taxonomy
tags:
  - wiki
  - cli
  - commands
sources:
  - inbox/wiki-implementation.md
  - daily/2026-04-30.md
  - inbox/auto-capture-hooks.md
  - inbox/obsidian-setup.md
  - inbox/react-context-api.md
  - inbox/react-query-v5.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

The wiki system provides eight CLI commands organized into two categories: pure-CLI tools (safe to invoke anywhere) and LLM-driven tools (require Copilot session). Each command is a focused, modular script that can be chained or invoked independently.

## Key Points

- **Pure-CLI tools** (learn, ingest, lint-structural): No LLM calls; safe to invoke outside wrapper sessions
- **LLM-driven tools** (lint, flush, compile, query): Require valid Copilot session; may call LLM for synthesis or retrieval
- All scripts are stateless; each call is independent unless output is explicitly piped or files are manually edited
- Slash-command handlers (e.g., `/wiki-query`, `/wiki-learn`) in the wrapper map CLI tools to SDK-integrated commands
- Each tool follows a single-responsibility principle: learning appends facts, ingestion brings external sources into the system, synthesis produces concept articles, retrieval answers questions

## Details

### Pure-CLI Tools

| Command | Purpose | Input | Output | LLM? |
|---|---|---|---|---|
| `learn <area> "<text>"` | Append TELOS bullet to today's daily log | Text fact | Updated daily log | No |
| `ingest <path>` | Copy external file → inbox with provenance | File path | `inbox/<basename>` with frontmatter | No |
| `lint --structural-only` | Run 6 fast checks | knowledge/ tree | Pass/fail report | No |

**Example:**
```bash
npm run wiki-learn tools "FastAPI enables high-performance async APIs via Uvicorn"
npm run wiki-ingest /tmp/my-guide.md
npm run wiki-lint --structural-only
```

### LLM-Driven Tools

| Command | Purpose | Input | Output | LLM Call |
|---|---|---|---|---|
| `flush --inbox` | Synthesize inbox entries → daily log | `inbox/*.md` | `daily/<date>.json` block | Yes |
| `flush --transcript <path>` | Synthesize session transcript → daily log | Transcript JSON | `daily/.tmp-<sessionId>.json` | Yes |
| `lint` | Run 6 structural + 1 LLM contradiction check | knowledge/ tree | Pass/fail + contradiction report | Yes |
| `compile [--all]` | Synthesize daily logs + inbox → concept articles | `daily/*.json`, `inbox/*.md` | New/updated `concepts/*.md` articles + `index.md` | Yes |
| `query "..." [--file-back]` | Answer question with index-guided retrieval and citations | Question string | Markdown answer with `[[wikilinks]]` and source citations | Yes |

**Example:**
```bash
npm run wiki-flush --inbox
npm run wiki-compile --all
npm run wiki-query "How does the provenance chain work?" --file-back
npm run wiki-lint
```

### Integration via Wrapper

The wrapper (`npm run wiki`) starts a headless SDK session and registers slash-command handlers:

| Slash Command | Calls | Behavior |
|---|---|---|
| `/wiki-learn <area> "<text>"` | `learn.js` | Appends to today's daily log inside session |
| `/wiki-ingest <path>` | `ingest.js` | Copies file → inbox |
| `/wiki-query "..." [--file-back]` | `query.js` | Answers question with citations |
| `/wiki-compile` | `compile.js` | Synthesizes pending daily logs → articles |
| `/wiki-lint` | `lint.js --structural-only` | Quick validation |

### Lifecycle: Session Workflow

1. Start session: `npm run wiki`
2. Execute commands: `/wiki-learn`, `/wiki-ingest`, `/wiki-query`, etc. (all stay in memory)
3. End session: exit or `Ctrl+C`
4. `onSessionEnd` hook fires; `flush.js --transcript` spawned in background
5. Background synthesis produces daily log from session messages
6. Next `npm run wiki compile --all` picks up new daily logs and produces articles

## Timeline

- **2026-04-30:** Documented eight commands organized by LLM requirement. Verified all pure-CLI tools work outside wrapper sessions. Documented wrapper slash-command integration and session lifecycle. Clarified that all scripts are stateless and can be invoked independently or within a session.

## Related

- [[llm-wiki-architecture]]
- [[sdk-lifecycle-hooks]]
- [[article-conventions]]
