# Agent Memory — Setup Guide

Get the Agent Memory system running in your project in under 5 minutes.

## Prerequisites

- Node.js 18+ with `better-sqlite3` in `optionalDependencies` (already present in this wiki)
- The project must be a Git repository or have a `.git` folder at its root

## 1. Initialise

From anywhere inside your project:

```bash
cd .llm-wiki
npm run memory:init
```

This creates two things:
- `.harness` at the project root — identifies the project and points to the DB
- `.llm-wiki/agents/memory.db` — the SQLite memory database

Both are gitignored automatically.

The `.harness` file looks like:

```json
{
  "project_id":   "cdd-agent",
  "project_name": "CDD Desk — Legal Research Agent",
  "memory_db":    ".llm-wiki/agents/memory.db",
  "created_at":   "2026-05-08",
  "version":      1
}
```

## 2. Collect Agent History

Run this once to ingest everything, then again whenever you want to sync recent sessions:

```bash
cd .llm-wiki
npm run memory:collect
```

Output:

```
  ✓ claude       3 sessions,   1,247 events
  ✓ codex        1 session,      312 events
  ✓ gemini       0 sessions,       0 events  (no history found)
  ✓ copilot      8 sessions,   2,891 events
  ──────────────────────────────────────────────────────
  Total          12 sessions,  4,450 events
```

Re-running is safe — watermarks ensure only new events are processed.

## 3. Verify the Context Block

Preview what will be injected at the next session start:

```bash
cd .llm-wiki
npm run memory:context
```

Output:

```xml
<agent_memory project="cdd-agent" generated="2026-05-08T10:30:00.000Z">
  <recent_sessions count="5">
    <session agent="claude" id="aabbccdd-12" started="2026-05-07T18:00:00.000Z" branch="main">
      Refactor auth module and add JWT refresh
    </session>
    ...
  </recent_sessions>
  <top_tool_calls>
    <tool name="Edit" count="47" last="2026-05-07" sample="app/adapters/llm.py"/>
    ...
  </top_tool_calls>
  <hint>Run npm run memory:query in .llm-wiki/ for full history search.</hint>
</agent_memory>
```

## 4. Search History

```bash
cd .llm-wiki
npm run memory:query -- pgvector schema
```

Output:

```
Found 3 result(s) for "pgvector schema":

  [2026-05-07 18:12] claude   assistant_message
    Added the vector column to the embeddings table and updated the search query to...

  [2026-05-06 09:45] codex    tool_call          (Edit)
    app/adapters/database/models/embeddings.py

  ...
```

## 5. List Recent Sessions

```bash
cd .llm-wiki
npm run memory:sessions
# or with a limit
npm run memory:sessions -- 10
```

## Automatic Session Injection

Once `.harness` and `memory.db` exist, **no further action is needed**. Every new Copilot session automatically receives the `<agent_memory>` block as part of its `additionalContext`.

The session-start handler:
1. Walks up from the wiki root looking for `.harness` (max 3 levels)
2. Opens the memory DB read-only
3. Builds the XML block (capped at 3000 chars)
4. Prepends it before `hot.md`, `daily/<date>.md`, and `index.md`

## Keeping History Fresh

Add `memory:collect` to your daily workflow or pre-session script:

```bash
# In .llm-wiki, add to wiki:session-start or similar:
npm run memory:collect -- --quiet
```

Or run it manually whenever you want to sync recent agent history before starting a new session.

## Supported Agents

| Agent | History Location | Notes |
|---|---|---|
| **Claude Code** | `~/.claude/projects/<hash>/*.jsonl` | Full message + tool call history |
| **Codex CLI** | `~/.codex/sessions/YYYY/MM/DD/*.jsonl` | Filtered by `cwd` match |
| **Gemini** | `~/.gemini/antigravity/brain/<uuid>/` | Markdown + metadata files |
| **Copilot** | `.llm-wiki/daily/.session-buffers/*.jsonl` | Buffer files from this wiki |

## Troubleshooting

**`better-sqlite3 not available`** — install the optional dependency:
```bash
cd .llm-wiki && npm install
```

**`No .harness file found`** — run `npm run memory:init` from inside `.llm-wiki/`.

**`Memory DB not found`** — run `npm run memory:collect` to create and populate the DB.

**No results from a specific agent** — check that the agent's history directory exists (e.g., `~/.claude/projects/` for Claude Code). If the directory is empty, the agent hasn't saved any sessions yet.

**Re-initialising a project** — safe to run `memory:init` again. It is idempotent and will not overwrite an existing `.harness` or re-create the DB schema.
