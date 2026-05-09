# Agent Memory

A universal, cross-session memory layer for AI coding agents. Every interaction with Claude Code, Codex CLI, Gemini CLI, GitHub Copilot, and other tools is captured into a local SQLite database and auto-injected at session start so agents never start from zero.

## What It Solves

AI coding agents forget everything between sessions. Agent Memory captures the history of every agent across every session into a single searchable SQLite database. At the start of each new session, a compact XML summary is injected so any agent immediately knows:

- What sessions ran recently (which agent, which branch, what the first prompt was)
- Which tools were used most (Edit, Bash, Search…)
- How to search the full history for any keyword

## Architecture

```
<projectRoot>/
  .harness                               ← project identity (gitignored)
  .llm-wiki/
    agents/
      memory.db                          ← SQLite: sessions + events + FTS5 + watermarks
    src/agents/
      types.ts                           ← TypeScript interfaces
      memory-db.ts                       ← AgentMemoryDB class
      collect.ts                         ← orchestrate all adapters
      query.ts                           ← searchFts, recentSessions, topToolCalls
      context.ts                         ← buildMemoryContext → XML string
      adapters/
        claude-adapter.ts                ← ~/.claude/projects/<hash>/*.jsonl
        codex-adapter.ts                 ← ~/.codex/sessions/**/*.jsonl
        gemini-adapter.ts                ← ~/.gemini/antigravity/brain/<uuid>/
        copilot-adapter.ts               ← .llm-wiki/daily/.session-buffers/
    src/scripts/
      memory-init.ts                     ← init .harness + DB
      memory-collect.ts                  ← run all adapters
      memory-query.ts                    ← FTS5 keyword search
      memory-sessions.ts                 ← list recent sessions
      memory-context.ts                  ← print XML context block
```

## Database Schema

### `memory_sessions`

| Column | Type | Description |
|---|---|---|
| `id` | TEXT PK | Session UUID |
| `agent` | TEXT | `claude`, `codex`, `gemini`, `copilot` |
| `project_id` | TEXT | From `.harness` — links to project |
| `project_path` | TEXT | Absolute path at start of session |
| `started_at` | INTEGER | Unix ms |
| `ended_at` | INTEGER | Unix ms (nullable) |
| `git_branch` | TEXT | Branch name (nullable) |
| `git_commit` | TEXT | Commit SHA (nullable) |
| `model` | TEXT | Model used (nullable) |
| `first_prompt` | TEXT | First user message (capped 500 chars) |

### `memory_events`

| Column | Type | Description |
|---|---|---|
| `id` | INTEGER PK | Auto-increment |
| `session_id` | TEXT FK | Links to `memory_sessions` |
| `seq` | INTEGER | Event order within session |
| `ts` | INTEGER | Unix ms |
| `kind` | TEXT | See EventKind below |
| `content` | TEXT | Main text (≤ 8000 chars) |
| `tool_name` | TEXT | For tool_call / tool_result |
| `tool_input` | TEXT | Tool arguments (≤ 4000 chars) |
| `tool_output` | TEXT | Tool response (≤ 4000 chars) |
| `thinking` | TEXT | Agent reasoning (≤ 4000 chars) |

### EventKind values

| Kind | Meaning |
|---|---|
| `user_message` | Prompt from the user |
| `assistant_message` | Agent text response |
| `tool_call` | Agent invoking a tool |
| `tool_result` | Tool returning output |
| `thinking` | Extended thinking block |
| `system` | System / meta event |

### `memory_fts`

FTS5 virtual table over `content`, `tool_name`, `tool_input`, `tool_output`, `thinking`. Populated automatically via INSERT/DELETE triggers on `memory_events`. Supports full-text search with `MATCH` queries.

### `memory_watermarks`

Per-adapter, per-project watermarks that track ingestion progress so repeated `memory:collect` runs only process new data.

## Session Start Injection

When a Copilot session starts, `session-start.ts` checks for a `.harness` file and injects a `<agent_memory>` XML block as the first part of `additionalContext`:

```xml
<agent_memory project="cdd-agent" generated="2026-05-08T10:00:00.000Z">
  <recent_sessions count="5">
    <session agent="claude" id="aabbccdd-12" started="2026-05-07T18:00:00.000Z" branch="main">
      Refactor auth module and add JWT refresh
    </session>
    <session agent="codex" id="11223344-56" started="2026-05-06T09:30:00.000Z" branch="feature/payments">
      Implement Stripe webhook handler
    </session>
  </recent_sessions>
  <top_tool_calls>
    <tool name="Edit" count="47" last="2026-05-07" sample="app/adapters/llm.py"/>
    <tool name="Bash" count="32" last="2026-05-07" sample="uv run pytest -v"/>
  </top_tool_calls>
  <hint>Run npm run memory:query in .llm-wiki/ for full history search.</hint>
</agent_memory>
```

The block is capped at 3000 characters. Sessions are trimmed one-by-one until it fits. All values are XML-escaped.

## Adapter Details

### Claude Code (`claude-adapter.ts`)

Reads `~/.claude/projects/<hash>/*.jsonl` — one file per session. Each line is a JSONL record with `type`, `sessionId`, `cwd`, `gitBranch`, and `message.content[]`.

Mapped event kinds:
- `type=user` → `user_message`
- `type=assistant` content blocks: `text` → `assistant_message`, `tool_use` → `tool_call`, `thinking` → `thinking`

Skipped types: `attachment`, `queue-operation`, `permission-mode`, `file-history-snapshot`, `last-prompt`, `system`.

Watermark: last processed filename (lexicographic).

### Codex CLI (`codex-adapter.ts`)

Reads `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` via `collectJsonlFiles()` which recurses into year/month/day subdirectories. Only ingests sessions whose `cwd` matches the project path.

Mapped types: `session_meta` → session upsert, `event_msg` → `user_message`/`assistant_message`, `response_item` → `tool_call`/`tool_result`.

Watermark: relative path from sessions dir (YYYY/MM/DD/filename — lexicographically sortable).

### Gemini (`gemini-adapter.ts`)

Reads `~/.gemini/antigravity/brain/<uuid>/` directories. Each UUID is a Gemini session. Project name is resolved via `~/.gemini/projects.json` (a path→name map).

Ingests `.metadata.json` for `started_at`, then `.md` and `.resolved` files as `assistant_message` events.

Watermark: JSON array of processed UUIDs (different pattern since dirs have no chronological naming).

### Copilot (`copilot-adapter.ts`)

Reads `.llm-wiki/daily/.session-buffers/<sessionId>.jsonl` — files written by the session buffer in this wiki.

Mapped kinds: `kind=prompt` → `user_message`, `kind=tool` → `tool_call`.

Watermark: last processed filename.

## CLI Commands

| Command | Description |
|---|---|
| `npm run memory:init` | Initialise `.harness` + create DB |
| `npm run memory:collect` | Ingest new events from all agents |
| `npm run memory:sessions` | List recent sessions (table) |
| `npm run memory:query -- <terms>` | FTS5 keyword search |
| `npm run memory:context` | Print session-start XML block |

## Design Decisions

**Single SQLite file** — portable, no server needed, travels with the repo.

**WAL mode** — allows concurrent reads while a collect run is writing.

**FTS5 triggers** — no manual maintenance; INSERT/DELETE on events keeps the FTS index in sync.

**Watermarks** — repeated `memory:collect` runs are safe and cheap; only new events are processed.

**Content caps** — `content` ≤ 8000 chars, `tool_input`/`tool_output`/`thinking` ≤ 4000 chars. Silent truncation keeps the DB manageable without throwing.

**XML escaping** — all values interpolated into the context block are escaped (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`).

**Graceful degradation** — if `better-sqlite3` is not available (e.g., on a machine where it isn't installed), all memory features silently skip rather than crash the session.

## Adding a New Adapter

1. Add the new agent name to `AgentName` in `types.ts`.
2. Create `src/agents/adapters/<name>-adapter.ts` that exports `ingest<Name>(db, config, ...)`.
3. Register it in `src/agents/collect.ts`.
4. Add tests in `tests/agents/<name>-adapter.test.ts`.

All adapters follow the same contract:
- Accept an open `AgentMemoryDB`, a `MemoryConfig`, and a path.
- Call `db.upsertSession()` and `db.insertEvent()` for each ingested record.
- Use `db.getWatermark()` and `db.upsertWatermark()` to avoid reprocessing.
- Return a `MemoryIngestResult` (`adapter`, `sessions_added`, `events_added`, `skipped`, `error?`).

For implementation details — type patterns, watermark strategies, the `better-sqlite3` typing fix, and FTS5 search internals — see [AGENT-MEMORY-INTERNALS.md](./AGENT-MEMORY-INTERNALS.md).
