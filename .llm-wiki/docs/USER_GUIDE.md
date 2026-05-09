# User Guide

`copilot-memory-wiki` turns every GitHub Copilot Chat session into a growing knowledge base. Decisions, patterns, and lessons are captured automatically and made searchable across all your codebases.

---

## Quick Start

```bash
# 1. Initialise the global treasure root (once, on your machine)
wiki init --root

# 2. Initialise a local wiki in your codebase
cd /projects/myapp
wiki init

# 3. Start a Copilot Chat session — knowledge is captured automatically.

# 4. Query what you know
wiki query "how do frozen dataclasses work?"

# 5. Check quality
wiki lint
```

---

## How It Works

### Automatic Capture

On every session end the `onSessionEnd` hook fires automatically. It spawns the AHA pipeline in the background:

```
aha-flush.js --session <sessionId> --promote
```

This:
1. Reads the raw session buffer from `daily/.session-buffers/<sid>.jsonl`
2. Classifies the session mode (`fix`, `feature`, `research`, `debug`)
3. Extracts "aha moments" — decisions, error fixes, novel patterns
4. Scores wikilinks against the existing knowledge index
5. Writes dry-run files to `_dryrun/<date>/`
6. Promotes eligible `fix`/`feature` candidates to `knowledge/`

No action is required from you.

---

## The `wiki` CLI

All features are available through the unified `wiki` command. Run `wiki --help` to see all commands.

For a full command reference see [CLI Reference](CLI.md).

### Common workflows

```bash
# Search knowledge — local first, falls back to global treasure root
wiki query "what is ports-first design?"

# Record a learning manually
wiki learn react "useEffect cleanup prevents memory leaks in strict mode"

# Import an external doc into the next compile run
wiki ingest /tmp/notes.md

# Compile pending logs into articles
wiki compile

# Quality gate — strict mode for CI
wiki lint --structural-only --strict

# Daily summary
wiki report
```

---

## Slash Commands

All commands are available in Copilot Chat by prefixing with `/`.

---

### `/wiki-flush [session-id]`

Manually trigger a session flush and promote eligible candidates.

- **What it does:** Spawns `aha-flush.js --session <id> --promote` in the background.
- **When to use:** When you want to force-capture the current session without waiting for it to end.
- **Output:** `[wiki-flush] flushing session <id>…`

---

### `/wiki-lint`

Run the knowledge-base quality gate.

- **What it does:** Executes the full structural lint (provenance drift, type validity, wikilink format, orphan detection).
- **Checks include:**
  - `invalid-type` / `invalid-lifecycle`
  - `provenance-drift` — fails if `(inferred + ambiguous) / total > 40%`
  - `global-scope-drift` — fails if `scope: global` article has drift > **20%**
  - `hot-tier` — enforces the configured `maxHot` limit
- **Example output:** `✓ knowledge/ clean` or a list of violations

---

### `/wiki-report`

Print today's SPATE summary.

- **What it does:** Streams the Markdown SPATE report to chat.
- **Covers:** Session count, knowledge entry totals by type, lint violations, promoted candidates.
- **File output:** Also written to `daily/<YYYY-MM-DD>-spate.md`.

---

### `/wiki-query <term>`

Search the knowledge base using the local-first, root-fallback engine.

- **What it does:** Queries the local `knowledge/index.md` first. Falls back to `~/uV/treasure/knowledge/index.md` if not found locally.
- **Output labels:** `[local]` or `[root]` prefix indicates which tier answered.
- **Usage:** `/wiki-query ports-first design`

---

### `/wiki-learn <area> "<text>"`

Append a validated learning to a topic file.

- **What it does:** Appends `text` to `knowledge/learned/<area>.md`, creating the file if needed.
- **Usage:** `/wiki-learn pattern "Always use frozen dataclasses for domain value objects"`

---

### `/wiki-ingest <path>`

Import an external Markdown file into the inbox.

- **What it does:** Copies `<path>` into `inbox/` for inclusion in the next compile run.
- **Usage:** `/wiki-ingest /tmp/notes.md`

---

### `/wiki-update`

Trigger a background compilation of pending daily logs and inbox files.

- **What it does:** Spawns `compile.js` in the background.
- **Output:** `Wiki compilation started in background.`

---

### `/wiki-auto-flush`

Internal alias used by the session lifecycle — prefer `/wiki-flush` for manual use.

---

## Two-Tier Knowledge System

The wiki operates across two tiers:

```
Local wiki (.llm-wiki/knowledge/)
    ↓  local-first query
Global treasure root (~/uV/treasure/knowledge/)
    ↓  fallback when local has no answer
```

### Local wiki

- Lives inside each codebase at `.llm-wiki/knowledge/`.
- Contains codebase-specific decisions, patterns, and lessons.
- Written to automatically by the AHA pipeline.

### Global treasure root

- Lives at `~/uV/treasure/` (or your `WIKI_TREASURE_ROOT`).
- Contains cross-project insights shared across all codebases.
- **Read-only from the agent's perspective** — only you (the human curator) promote articles to it.
- Initialise once with `wiki init --root`.

### Promoting to the treasure root

1. Mark an article with `scope: global` in its frontmatter.
2. Run `wiki lint` — the stricter 20% drift gate flags articles that aren't trustworthy enough.
3. Fix any drift violations by improving `sources:` and the provenance block.
4. Manually copy the article to `~/uV/treasure/knowledge/<subdir>/`.
5. Rebuild the root index: `wiki compile` (pointed at the treasure root).

---

## Scoped Articles

Add `scope: global` to any article you intend to promote to the treasure root:

```yaml
---
title: "Ports-First Design"
type: pattern
lifecycle: active
scope: global
sources:
  - daily/2026-04-29.md
provenance:
  extracted: 90
  inferred: 8
  ambiguous: 2
---
```

The lint gate then applies the stricter **20% drift threshold** to this article. A `scope: local` (or missing `scope`) article uses the standard 40% threshold.

See [Knowledge Format](KNOWLEDGE-FORMAT.md) for the full frontmatter schema.

---

## Query Behaviour

When you run `wiki query "question"` (or `/wiki-query question`):

1. The local `knowledge/index.md` is searched first.
2. If the LLM finds a relevant answer → returns `[local] answer`.
3. If not covered locally and `rootFallback` is enabled → searches the treasure root.
4. If the treasure root covers it → returns `[root] answer`.
5. If neither → returns `not found in local or root knowledge`.

**Disable root fallback** for a codebase by adding to `wiki.config.json`:

```jsonc
{ "query": { "rootFallback": false } }
```

---

## Configuration

Copy `wiki.config.example.json` to `wiki.config.json` and edit as needed. Full reference: [Config Reference](CONFIG.md).

The most common overrides:

```jsonc
{
  "flush": { "onSessionEnd": false },        // disable auto-capture
  "query": { "rootFallback": false },        // local-only queries
  "linker": { "strategies": ["alias", "ner", "co-occurrence"] }, // enable NER
  "root": { "path": "/data/shared/treasure" } // custom treasure root
}
```

---

## npm Scripts Reference

| Script | Purpose |
|---|---|
| `npm run wiki` | Alias for `wiki` CLI entry point |
| `npm run wiki:aha-flush` | Direct AHA session flush |
| `npm run wiki:flush` | Manual transcript → daily log flush |
| `npm run wiki:compile` | Compile pending logs |
| `npm run wiki:query` | Query the knowledge base |
| `npm run wiki:lint` | Run quality checks |
| `npm run wiki:ingest` | Import an external file |
| `npm run wiki:learn` | Append a learning |
| `npm run docs` | Regenerate TypeDoc API reference |
| `npm test` | Run the full Vitest test suite |
| `npm run build` | Compile TypeScript → `dist/` |
