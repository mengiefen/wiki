# LLM Wiki Schema

> The contract that tells any LLM (Copilot, Claude, Codex) how this wiki is
> structured, how to add to it, and how to query it.

## Purpose
This wiki stores durable project knowledge extracted from coding sessions.
Sessions are amnesiac; this wiki is not.

## Layout
```
.llm-wiki/
├── AGENTS.md                   # this file (committed)
├── inbox/                      # raw, unclassified captures (committed or gitignored)
├── daily/                      # session logs YYYY-MM-DD.md (gitignored)
├── knowledge/                  # the compiled, citeable wiki (committed)
│   ├── index.md                # master catalog — the retrieval entrypoint
│   ├── hot.md                  # top-N highest-traffic articles, pre-assembled
│   ├── log.md                  # append-only build log
│   ├── concepts/               # atomic articles (one fact cluster each)
│   ├── connections/            # cross-cutting articles linking 2+ concepts
│   ├── learned/                # per-area append-only LEARNED.md (TELOS)
│   └── qa/                     # filed query answers
├── agents/                     # Agent Memory (gitignored)
│   └── memory.db               # SQLite: all agent sessions + events + FTS5
└── .manifest.json              # per-article hash, used by compile delta
```

## Article Types

### Concept (`knowledge/concepts/<slug>.md`)
Stable, atomic domain knowledge. One concept per file.

### Connection (`knowledge/connections/<slug>.md`)
A cross-cutting insight that links two or more concepts. Created when a
session reveals a non-obvious relationship.

### Q&A (`knowledge/qa/<slug>.md`)
Filed answers from `node dist/scripts/query.js "..." --file-back`. Every
answered question makes the KB smarter.

### Learned / TELOS (`knowledge/learned/<area>.md`)
Per-area, **append-only** quick-capture file holding validated learnings
with ISO dates. Lighter-weight than a concept article — use it during a
session to record a fact you've just confirmed (e.g. `architecture`,
`testing`, `deployment`). Compiler may later promote a learning into a
full concept; the original line stays.

Format:
```markdown
- 2026-04-30 — pgvector requires the extension to be created before any
  vector column DDL is applied.
```
Use `node dist/scripts/learn.js <area> "<text>"` or `/wiki-learn`.

## Frontmatter Conventions
Every compiled article MUST start with YAML frontmatter:
```yaml
---
title: "Concept Name"
aliases: [alternate-name, abbrev]
tags: [domain, topic]
sources:
  - daily/2026-04-29.md
created: 2026-04-29
updated: 2026-04-30
---
```

The `sources:` field is mandatory and provenance-critical — it must list every
daily log or external source that contributed to the article.

## Article Body Conventions
- **Style:** encyclopedia, factual, third-person, concise
- **Headings:** `## Overview`, `## Key Points`, `## Details`, `## Timeline`,
  `## Related`, `## Sources`
- **Timeline:** every article SHOULD include a `## Timeline` section recording
  the evolution of understanding (date — what was learned)
- **File names:** `lowercase-with-hyphens.md`
- **Dates:** ISO 8601 (`YYYY-MM-DD`)

## Wikilinks
Use **Obsidian shortest-path** form:
- OK: `[[ports-first-design]]`
- NO: `[[concepts/ports-first-design.md]]`
- NO: `[concepts/ports-first-design](concepts/ports-first-design.md)`

This lets Obsidian resolve, render and graph them natively, and matches the
shortest-path link convention configured in `.obsidian/app.json`.

## Operations

### Auto-capture: SDK session-end hook

When you run `npm run wiki` and start a headless Copilot session:
- `onSessionStart` injects `hot.md` + today's daily log + `index.md` as `additionalContext`
- `onSessionEnd` automatically calls `flush.js --transcript` with the full session message history

This is the "automatic learning" layer — transcript → daily log → (manual or background) compile.

### Auto-capture: VS Code Copilot Chat hook

When working in VS Code Copilot Chat, the session's transcript is not automatically captured (VS Code chat doesn't expose SDK hooks the same way). **Use either approach to capture it:**

1. **Inside a wiki session** — run `/wiki-auto-flush` (slash command) to parse the latest Copilot Chat transcript, flush it to a daily log, then optionally compile.
   ```
   /wiki-auto-flush
   ```

2. **From the CLI** — manually trigger auto-capture of the most recent VS Code Copilot Chat transcript:
   ```bash
   node .llm-wiki/dist/scripts/session-end.js                # auto-detect latest transcript
   node .llm-wiki/dist/scripts/session-end.js --no-compile   # skip compile after flush
   node .llm-wiki/dist/scripts/session-end.js --compile      # compile after flush
   ```

The script auto-detects the latest modified `.jsonl` transcript file under `~/Library/Application Support/Code*/User/workspaceStorage/` (macOS) or Windows/Linux equivalent.

### Manual: Ingest a new external source
```bash
node .llm-wiki/dist/scripts/ingest.js path/to/source.md
```
Drops the file (with provenance) into `.llm-wiki/inbox/`. The next
`compile` run picks it up alongside daily logs.

### Manual: Capture a validated learning (TELOS)
```bash
node .llm-wiki/dist/scripts/learn.js architecture "Ports live in domain/ports; adapters import them, never vice versa."
```
Appends a dated line to `knowledge/learned/architecture.md`, creating the
file (with frontmatter) on first use. Append-only — never rewrites prior
entries.

### Manual: Synthesize daily logs into articles
```bash
node .llm-wiki/dist/scripts/compile.js          # incremental (changed only)
node .llm-wiki/dist/scripts/compile.js --all    # force full recompile
```

This can also be triggered by the `/wiki-update` slash command inside a session.

### Compile pending captures into wiki articles
```bash
node .llm-wiki/dist/scripts/compile.js          # incremental (changed only)
node .llm-wiki/dist/scripts/compile.js --all    # force full recompile
```
Reads daily logs + inbox, asks Copilot (headless) to synthesise articles,
writes `knowledge/concepts/`, refreshes `index.md` and `hot.md`, updates
`.manifest.json`, appends to `log.md`.

### Query the wiki
```bash
node .llm-wiki/dist/scripts/query.js "How do I add a new port?"
node .llm-wiki/dist/scripts/query.js "..." --file-back   # file answer in qa/
```
Index-guided: gives the LLM `index.md` + question, expects an answer with
`[[wikilink]]` citations.

### Lint
```bash
node .llm-wiki/dist/scripts/lint.js                     # all checks
node .llm-wiki/dist/scripts/lint.js --structural-only   # skip LLM check
```

### Flush
```bash
node .llm-wiki/dist/scripts/flush.js --transcript path.json   # from hook
node .llm-wiki/dist/scripts/flush.js --inbox                  # flush inbox/ instead
```

## Slash Commands (inside `node dist/wrapper.js` session)
- `/wiki-query <question>` — query the wiki
- `/wiki-update` — compile pending logs in background
- `/wiki-lint` — health check
- `/wiki-ingest <file>` — import an external source
- `/wiki-learn <area> <text>` — append a TELOS learning

## Rules for the Compiler LLM
1. Cite every claim by linking to `daily/YYYY-MM-DD.md` or the inbox source in
   `sources:` frontmatter. Never invent facts.
2. Prefer updating an existing article over creating a near-duplicate.
3. Preserve `## Timeline` history when updating; append, do not rewrite.
4. Use `[[shortest-path]]` wikilinks in body and index.
5. The index is grouped by category; keep categories stable.

## Agent Memory

Agent Memory is a cross-session, cross-tool history layer that captures every
agent interaction into `.llm-wiki/agents/memory.db` (SQLite + FTS5).

At session start, a compact `<agent_memory>` XML block is automatically
prepended to `additionalContext` so any agent knows what was worked on recently.

### Quick Start
```bash
cd .llm-wiki
npm run memory:init      # once per project
npm run memory:collect   # sync latest agent history
npm run memory:context   # preview what the agent will see
npm run memory:sessions  # list recent sessions table
npm run memory:query -- <terms>   # FTS5 keyword search
```

### Supported agents
- **Claude Code** — `~/.claude/projects/<hash>/*.jsonl`
- **Codex CLI** — `~/.codex/sessions/YYYY/MM/DD/*.jsonl`
- **Gemini** — `~/.gemini/antigravity/brain/<uuid>/`
- **Copilot** — `.llm-wiki/daily/.session-buffers/*.jsonl`

See `docs/agents/AGENT-MEMORY.md` for full schema + adapter docs.
See `docs/agents/MEMORY-SETUP.md` for step-by-step setup.
