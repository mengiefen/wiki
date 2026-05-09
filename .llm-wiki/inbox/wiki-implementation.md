---
sources:
  - external:/tmp/wiki-implementation.md
---

# LLM Wiki Implementation Notes

How the `.llm-wiki/` self-maintaining knowledge base actually works,
captured after end-to-end verification on 2026-04-30.

## Architecture

- **Wrapper** (`src/wrapper.ts`) — SDK-driven session config that wires
  `onSessionStart` (inject hot/today/index), `onSessionEnd` (spawn flush),
  `approveAll` permissions, and 5 slash commands.
- **Scripts** (`src/scripts/*.ts`) — pure-CLI tools, each safe to invoke
  outside a wrapper session: `flush`, `compile`, `query`, `lint`, `ingest`,
  `learn`.
- **Hooks** (`src/hooks/session-start.ts`, `session-end.ts`) — invoked by
  the wrapper; the start hook builds the additional-context blob and the
  end hook spawns a detached flush subprocess.
- **lib** — `copilot.ts` (single SDK touchpoint via `runHeadlessPrompt`),
  `provenance.ts`, `wiki-root.ts` (resolves wiki root from `import.meta.url`
  so scripts work from any cwd), `process.ts`, `manifest.ts`.

## Authentication

All LLM-backed scripts open a headless `CopilotClient` via
`@github/copilot-sdk`. Authentication reuses the existing `gh auth login`
session — no extra API keys, no per-call billing beyond the user's normal
Copilot subscription.

## Provenance Chain

A fact ingested from outside the project flows through these layers, each
adding a `sources:` entry:

1. **External file** → `ingest.js` copies into `inbox/<name>` with
   `sources: [external:/abs/path]` frontmatter
2. **Inbox** → `flush.js --inbox` synthesises into a daily-log block with
   `sources: [inbox/<name>]`
3. **Daily log** → `compile.js` produces a concept article with
   `sources: [daily/<date>.md, inbox/<name>]`

This is the implementation of PRD §10.5 P0 "provenance tags".

## Article Conventions

Every compiled concept article has:
- YAML frontmatter (title, tags, sources, created, updated)
- `## Overview` / `## Key Points` / `## Details` / `## Timeline` / `## Related`
- Wikilinks in `[[shortest-path]]` form
- The `## Timeline` section is append-only — the compile prompt explicitly
  forbids rewriting prior dated entries

## Lint Checks

`lint.js` runs 6 free structural checks plus 1 LLM check:

1. `index-exists` — knowledge/index.md must be present
2. `agents-exists` — AGENTS.md must be present
3. `frontmatter` — every article begins with `---\n`
4. `frontmatter-keys` — title and sources are required
5. `wikilink-format` — body uses `[[basename]]`, never `[[concepts/x.md]]`
   or markdown links to articles
6. `orphans` — every article must be referenced from index.md
7. `contradiction` (LLM) — bundle concept articles, ask Copilot for any
   internal contradictions

`--structural-only` skips the LLM check; default to it for fast feedback.

## Known Limitations

- **Compile prompt does not auto-update `index.md` for new qa/ entries.**
  Lint check #6 (orphans) correctly catches this. Workaround: edit
  `index.md` manually when you use `query --file-back`, or strengthen the
  compile prompt.
- **`hot.md` is currently LLM-judgment driven** rather than access-frequency
  driven. PRD §10.5 P0 calls for "top-N highest-traffic" but there is no
  query log yet. Mitigation: add an `.access.json` counter inside
  `query.js`.
- **Auto-flush does not fire in VS Code Copilot Chat.** It only runs via
  `onSessionEnd` inside the standalone `npm run wiki` SDK wrapper. From
  VS Code, capture happens via explicit `/wiki-learn` or `/wiki-ingest`
  invocations.

## Commands at a Glance

| Command | Purpose | Calls LLM? |
|---|---|---|
| `learn.js <area> "<text>"` | Append TELOS bullet | No |
| `ingest.js <path>` | Copy file → inbox with provenance | No |
| `lint.js --structural-only` | 6 free checks | No |
| `lint.js` | + LLM contradiction check | Yes |
| `flush.js --inbox` | Synthesise inbox → daily | Yes |
| `flush.js --transcript <path>` | Synthesise transcript → daily | Yes |
| `compile.js [--all]` | Daily + inbox → concept articles | Yes |
| `query.js "..." [--file-back]` | Index-guided answer with citations | Yes |

## Testing

- Unit tests at `.llm-wiki/tests/*.test.ts` — 16 files, 65 tests
- All LLM calls are mocked via injectable `runPrompt`/`clientFactory`
  parameters; no test hits real Copilot
- Real Copilot smoke verified end-to-end on 2026-04-30 (snapshot/restore
  pattern documented in repo memory)
