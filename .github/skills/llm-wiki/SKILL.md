---
description: |
  How to operate the project's LLM wiki at .llm-wiki/. Use this skill whenever
  the user asks to ingest a source, query the knowledge base, recompile the
  wiki, run wiki health checks, or capture a learning. Keywords: llm-wiki,
  wiki-query, wiki-update, wiki-lint, wiki-ingest, wiki-learn, knowledge base,
  memory, telos, learned.
---

# LLM Wiki Operations

This project ships a self-maintaining knowledge base under `.llm-wiki/`. It
captures durable knowledge from coding sessions and answers future questions
with citations.

Read [.llm-wiki/AGENTS.md](.llm-wiki/AGENTS.md) for the full schema.

## When to use this skill
- The user mentions "the wiki" or "knowledge base"
- The user asks to import / ingest a document
- The user asks a question that may already be answered (try `/wiki-query` first)
- A coding session produced a non-trivial decision worth preserving — suggest
  `/wiki-update` so it is captured

## Build prerequisite
Compiled scripts live under `.llm-wiki/dist/`. If they are missing:
```bash
cd .llm-wiki && npm install && npm run build
```

## Common operations

### Query the wiki
```bash
node .llm-wiki/dist/scripts/query.js "How do I add a new port?"
```
Add `--file-back` to also save the answer into `knowledge/qa/` so it appears
in the index next time.

### Ingest an external markdown file
```bash
node .llm-wiki/dist/scripts/ingest.js path/to/source.md
```
Or from inside a wrapper session: `/wiki-ingest path/to/source.md`.
Files are copied to `.llm-wiki/inbox/` with provenance frontmatter. The next
`compile` run folds them into knowledge articles.

### Recompile pending captures
```bash
node .llm-wiki/dist/scripts/compile.js          # incremental
node .llm-wiki/dist/scripts/compile.js --all    # force full
```

### Lint
```bash
node .llm-wiki/dist/scripts/lint.js                     # 7 checks
node .llm-wiki/dist/scripts/lint.js --structural-only   # 6 free checks, no LLM
```

### Manual flush (rare)
```bash
node .llm-wiki/dist/scripts/flush.js --inbox            # synthesise inbox -> daily log
```

### Auto-flush latest Copilot Chat session
Capture the most recent VS Code Copilot Chat transcript into the wiki:
```bash
node .llm-wiki/dist/scripts/session-end.js              # auto-detect, flush, and compile
node .llm-wiki/dist/scripts/session-end.js --no-compile # flush only
```
Or from inside a wrapper session: `/wiki-auto-flush`.

### Capture a validated learning (TELOS)
```bash
node .llm-wiki/dist/scripts/learn.js architecture "Ports live in domain/ports; adapters import them, never vice versa."
```
Appends a dated line to `.llm-wiki/knowledge/learned/<area>.md` (creating
the file with frontmatter on first use). Append-only — prior entries are
never rewritten. Use this when you've just confirmed a non-trivial fact
and want to capture it without invoking the compiler.

## Inside a wrapper session
Run `node .llm-wiki/dist/wrapper.js` to start a Copilot session with the wiki
pre-loaded. Slash commands available:

- `/wiki-query <question>`
- `/wiki-update`
- `/wiki-lint`
- `/wiki-ingest <path>`
- `/wiki-learn <area> <text>`
- `/wiki-auto-flush` (capture latest Copilot Chat into daily log)

## Conventions
- Wikilinks are **shortest-path**: `[[ports-first-design]]`, never `[[concepts/ports-first-design.md]]`
- Every article has `sources:` frontmatter pointing to the daily log or inbox
  file that originated each fact
- Articles include a `## Timeline` section recording the evolution of
  understanding — append new dated entries; never rewrite history
- Daily logs (`.llm-wiki/daily/`) are gitignored; only the compiled
  `knowledge/` directory is committed
