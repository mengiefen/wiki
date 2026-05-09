# Agent Memory — Detailed Implementation Plan

> TypeScript implementation inside `.llm-wiki/`. All code lives under
> `.llm-wiki/src/agents/`. Storage: SQLite at `.llm-wiki/agents/agent-memory.db`.
> Project identity: `.harness` JSON at the git root.

---

## 1. Problem Statement

AI coding agents have no cross-session, cross-tool memory. Every time a new
Claude Code, Codex CLI, or Gemini session starts, it has zero knowledge of
what any previous agent did on the same project yesterday, last week, or an
hour ago on a different tool.

The harness captures every session from every agent into one local SQLite
database, then injects a compact summary into every new session's startup
context — so the agent "wakes up" informed.

---

## 2. Confirmed Native Storage Formats (verified on this machine)

### Claude Code
**Path:** `~/.claude/projects/<path-hash>/*.jsonl`
**Hash rule:** replace every `/` in the absolute project path with `-`
(e.g. `/Users/menge/uV/personal/active/cdd-agent` →
`-Users-menge-uV-personal-active-cdd-agent`)

Each `.jsonl` file is one session. Each line is a JSON object:

```json
{
  "type": "user" | "assistant" | "attachment" | "system" |
          "queue-operation" | "permission-mode" | "file-history-snapshot" | "last-prompt",
  "uuid": "...",
  "parentUuid": "..." | null,
  "sessionId": "...",
  "timestamp": "2026-05-01T09:19:18.902Z",
  "cwd": "/absolute/path/to/project",
  "gitBranch": "main",
  "isSidechain": false,
  "message": {
    "role": "user" | "assistant",
    "content": [
      { "type": "text", "text": "..." },
      { "type": "tool_use", "id": "...", "name": "Edit", "input": { ... } },
      { "type": "tool_result", "tool_use_id": "...", "content": "..." },
      { "type": "thinking", "thinking": "..." }
    ]
  }
}
```

**Relevant types to ingest:**
- `user` → `user_message` event (message.content text blocks)
- `assistant` → `assistant_message` + `tool_call` events (content arrays)
- `attachment` type=`hook_success` → skip (internal hook data)
- `permission-mode`, `queue-operation`, `last-prompt`, `file-history-snapshot` → skip

### Codex CLI
**Path:** `~/.codex/sessions/YYYY/MM/DD/rollout-<ISO>-<uuid>.jsonl`

Each line:
```json
{
  "timestamp": "2026-02-19T21:48:49.715Z",
  "type": "session_meta" | "response_item" | "event_msg" | "turn_context",
  "payload": { ... }
}
```

**Payload shapes by type:**

| `type` | `payload.type` | Maps to |
|---|---|---|
| `session_meta` | — | `MemorySession` (payload: id, cwd, model_provider, git) |
| `event_msg` | `user_message` | `user_message` event |
| `event_msg` | `agent_message` | `assistant_message` event |
| `event_msg` | `agent_reasoning` | `thinking` event |
| `response_item` | `function_call` | `tool_call` event |
| `response_item` | `function_call_output` | `tool_result` event |
| `response_item` | `custom_tool_call` | `tool_call` event |
| `response_item` | `reasoning` | `thinking` event |
| `event_msg` | `task_started` / `task_complete` / `token_count` | skip |

**Cross-reference:** `~/.codex/state_5.sqlite` threads table has `git_branch`,
`git_sha`, `first_user_message`, `title` — join on `id = session_id`.
Filter sessions by `cwd = project_path`.

### Gemini CLI / Antigravity
**Path:** `~/.gemini/antigravity/brain/<uuid>/`

Each UUID directory is one session. Contents are markdown files:
- `implementation_plan.md` — primary assistant output
- `*.resolved` — resolved context overlays
- `*.metadata.json` — timestamps

**Projects registry:** `~/.gemini/projects.json`
```json
{ "projects": { "/path/to/project": "project-name" } }
```
Use this to match sessions to the current project path.

Each brain directory → one `MemorySession` with all markdown files
ingested as `assistant_message` events.

### GitHub Copilot
**Path:** `.llm-wiki/inbox/` — JSONL files written by `src/capture/buffer.ts`

The buffer already captures `tool_call` and `tool_result` events per session.
`copilot-adapter.ts` reads those files and maps them to `MemoryEvent` rows.

---

## 3. File Structure

```
.llm-wiki/
  HARNESS-PLAN.md               ← this file
  agents/
    agent-memory.db                  ← SQLite (gitignored)
  src/
    agents/
      types.ts                  ← all TypeScript types
      harness-db.ts             ← SQLite schema + read/write helpers
      collect.ts                ← orchestrate all adapters
      query.ts                  ← searchFts, recentSessions, topToolCalls
      context.ts                ← buildMemoryContext → XML string
      adapters/
        claude-adapter.ts
        codex-adapter.ts
        gemini-adapter.ts
        copilot-adapter.ts
    hooks/handlers/
      session-start.ts          ← extended (existing file)
    scripts/
      memory-init.ts
      memory-collect.ts
      memory-query.ts
      memory-context.ts
      memory-sessions.ts
```

---

## 4. TypeScript Types (`src/agents/types.ts`)

```typescript
export type AgentName =
  | "claude"
  | "codex"
  | "gemini"
  | "copilot"
  | "cursor"
  | "windsurf"
  | "zed";

export type EventKind =
  | "user_message"
  | "assistant_message"
  | "tool_call"
  | "tool_result"
  | "thinking"
  | "error";

export interface MemorySession {
  readonly id: string;            // agent-native session UUID
  readonly agent: AgentName;
  readonly project_id: string;    // from .harness file
  readonly project_path: string;  // absolute path
  readonly started_at: number;    // unix ms
  readonly ended_at?: number;
  readonly model?: string;
  readonly git_sha?: string;
  readonly git_branch?: string;
  readonly first_prompt?: string;
}

export interface MemoryEvent {
  readonly session_id: string;
  readonly seq: number;
  readonly ts: number;            // unix ms
  readonly kind: EventKind;
  readonly role?: string;         // user | assistant | system
  readonly content?: string;      // plain text content
  readonly tool_name?: string;
  readonly tool_input?: string;   // JSON string
  readonly tool_output?: string;  // JSON string or plain text
  readonly thinking?: string;
}

export interface AdapterWatermark {
  readonly adapter: AgentName;
  readonly last_file: string;
  readonly last_offset: number;
  readonly updated_at: number;    // unix ms
}

export interface MemoryConfig {
  readonly project_id: string;
  readonly project_name: string;
  readonly memory_db: string;    // relative path from project root
  readonly created_at: string;    // ISO date string
  readonly version: number;       // schema version, currently 1
}

export interface MemoryIngestResult {
  readonly adapter: AgentName;
  readonly sessions_added: number;
  readonly events_added: number;
  readonly skipped: number;
}
```

---

## 5. SQLite Schema (`src/memory-db.ts`)

```sql
-- One row per agent session
CREATE TABLE IF NOT EXISTS memory_sessions (
  id           TEXT    PRIMARY KEY,
  agent        TEXT    NOT NULL,
  project_id   TEXT    NOT NULL,
  project_path TEXT    NOT NULL,
  started_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  model        TEXT,
  git_sha      TEXT,
  git_branch   TEXT,
  first_prompt TEXT
);

-- Every captured event
CREATE TABLE IF NOT EXISTS memory_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT    NOT NULL REFERENCES memory_sessions(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  ts          INTEGER NOT NULL,
  kind        TEXT    NOT NULL,
  role        TEXT,
  content     TEXT,
  tool_name   TEXT,
  tool_input  TEXT,
  tool_output TEXT,
  thinking    TEXT
);

CREATE INDEX IF NOT EXISTS idx_events_session ON memory_events(session_id, seq);
CREATE INDEX IF NOT EXISTS idx_events_tool    ON memory_events(tool_name) WHERE tool_name IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_proj  ON memory_sessions(project_id, started_at DESC);

-- FTS5 full-text search
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  content,
  tool_name,
  thinking,
  session_id UNINDEXED,
  event_id   UNINDEXED,
  tokenize   = 'unicode61 remove_diacritics 2'
);

-- Keep FTS5 in sync automatically
CREATE TRIGGER IF NOT EXISTS memory_fts_insert
  AFTER INSERT ON memory_events
BEGIN
  INSERT INTO memory_fts(content, tool_name, thinking, session_id, event_id)
  VALUES (NEW.content, NEW.tool_name, NEW.thinking, NEW.session_id, NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS memory_fts_delete
  AFTER DELETE ON memory_events
BEGIN
  DELETE FROM memory_fts WHERE event_id = OLD.id;
END;

-- Watermarks for incremental sync
CREATE TABLE IF NOT EXISTS memory_watermarks (
  adapter     TEXT    PRIMARY KEY,
  last_file   TEXT    NOT NULL DEFAULT '',
  last_offset INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL
);
```

**Public API functions exported from `harness-db.ts`:**

```typescript
openMemoryDb(dbPath: string): Database
initSchema(db: Database): void
sessionExists(db: Database, id: string): boolean
insertSession(db: Database, s: MemorySession): void
insertEvent(db: Database, e: MemoryEvent): number        // returns auto-id
getWatermark(db: Database, adapter: AgentName): AdapterWatermark | null
upsertWatermark(db: Database, w: AdapterWatermark): void
searchFts(db: Database, query: string, limit?: number): FtsResult[]
recentSessions(db: Database, projectId: string, limit?: number): MemorySession[]
topToolCalls(db: Database, projectId: string, limit?: number): ToolCallStat[]
```

---

## 6. Adapters

### 6.1 `claude-adapter.ts`

```
Input:  ~/.claude/projects/<hash>/*.jsonl
Output: MemorySession[] + MemoryEvent[]
```

**Algorithm:**
1. Compute path hash: `projectPath.replaceAll('/', '-')`
2. List all `.jsonl` files in `~/.claude/projects/<hash>/`
3. Load watermark → skip files already fully processed
4. For each new file, read line-by-line:
   - Skip types: `queue-operation`, `permission-mode`, `file-history-snapshot`,
     `last-prompt`, `attachment`
   - On first `user` or `assistant` line: create `MemorySession`
     (id = `sessionId`, cwd = `cwd`, branch = `gitBranch`)
   - `type=user`: extract text content → `user_message` event
   - `type=assistant`: iterate `message.content[]`:
     - `{type:'text'}` → `assistant_message` event
     - `{type:'tool_use'}` → `tool_call` event (tool_name=name, tool_input=JSON(input))
     - `{type:'tool_result'}` → `tool_result` event
     - `{type:'thinking'}` → `thinking` event
5. Update watermark (last filename)

### 6.2 `codex-adapter.ts`

```
Input:  ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
        ~/.codex/state_5.sqlite (read-only, for git metadata)
Output: MemorySession[] + MemoryEvent[]
```

**Algorithm:**
1. Glob `~/.codex/sessions/**/*.jsonl` sorted by mtime
2. Load watermark → skip files with path ≤ last_file
3. For each new file, read line-by-line:
   - `type=session_meta`: create `MemorySession`
     (id = payload.id, cwd = payload.cwd, model = payload.model_provider)
   - Cross-ref `state_5.sqlite` threads table for git_branch, git_sha,
     first_user_message — join on id = session id, handle gracefully if absent
   - `event_msg:user_message` → `user_message`
   - `event_msg:agent_message` → `assistant_message`
   - `event_msg:agent_reasoning` → `thinking`
   - `response_item:function_call` / `custom_tool_call` → `tool_call`
   - `response_item:function_call_output` / `custom_tool_call_output` → `tool_result`
   - `response_item:reasoning` → `thinking`
   - Everything else → skip
4. **Filter:** only ingest sessions where `payload.cwd` starts with `projectPath`
5. Update watermark

### 6.3 `gemini-adapter.ts`

```
Input:  ~/.gemini/antigravity/brain/<uuid>/
        ~/.gemini/projects.json
Output: MemorySession[] + MemoryEvent[]
```

**Algorithm:**
1. Read `projects.json` → find project name matching current `projectPath`
2. Load watermark (set of processed UUIDs stored as `last_file`)
3. List all UUID dirs under `~/.gemini/antigravity/brain/`
4. For each unprocessed UUID dir:
   - Read `*.metadata.json` for `started_at` timestamp
   - Create `MemorySession` (id = UUID, agent = `gemini`)
   - Read each `*.md` and `*.resolved` file as `assistant_message` events
     (content = file content, seq incremented)
5. Update watermark with processed UUIDs (JSON array in `last_file` field)

**Note:** No cwd filtering is possible (Gemini doesn't store cwd in brain dirs).
Use project name match from `projects.json` as proxy.

### 6.4 `copilot-adapter.ts`

```
Input:  <wikiRoot>/inbox/*.jsonl  (written by src/capture/buffer.ts)
Output: MemorySession[] + MemoryEvent[]
```

**Algorithm:**
1. Glob `<wikiRoot>/inbox/*.jsonl` sorted by mtime
2. Load watermark → seek to `last_offset` in `last_file`, then process newer files
3. For each buffer entry (schema from `src/capture/buffer.ts`):
   - Map `tool_call` → `tool_call` event
   - Map `tool_result` → `tool_result` event
   - Map `user_message` → `user_message` event
   - Map `assistant_message` → `assistant_message` event
4. Group by `sessionId` → `MemorySession` rows
5. Update watermark (filename + byte offset)

---

## 7. Collect Orchestrator (`src/agents/collect.ts`)

```typescript
export async function collectAll(
  config: MemoryConfig,
  projectPath: string,
  wikiRoot: string
): Promise<MemoryIngestResult[]>
```

1. Open (or create) `agent-memory.db` at `config.memory_db`
2. Run all 4 adapters in sequence (sequential to avoid watermark race)
3. For each adapter: call `insertSession` + `insertEvent` for new data
4. Update watermarks after each adapter succeeds
5. Return `MemoryIngestResult[]` with counts per adapter

**CLI (`src/scripts/memory-collect.ts`):**
```
Usage: node dist/scripts/memory-collect.js [--project-path <path>]

Output:
  ✓ claude     3 sessions, 1,204 events
  ✓ codex      1 session,    402 events  
  ✓ gemini     2 sessions,    28 events
  ✓ copilot    0 sessions,     0 events  (no buffer yet)
  ─────────────────────────────────────
  Total        6 sessions, 1,634 events ingested
```

---

## 8. Query Layer (`src/agents/query.ts`)

```typescript
// Full-text search via FTS5 MATCH
export function searchFts(
  db: Database,
  query: string,
  limit = 20
): Array<{ session_id: string; event_id: number; snippet: string; agent: string; ts: number }>

// Most recent N sessions for a project
export function recentSessions(
  db: Database,
  projectId: string,
  limit = 10
): MemorySession[]

// Most-used tool calls for a project (name + file path + count)
export function topToolCalls(
  db: Database,
  projectId: string,
  limit = 15
): Array<{ tool_name: string; count: number; last_used: number; sample_input: string }>

// Files most frequently touched by AI agents
export function topEditedFiles(
  db: Database,
  projectId: string,
  limit = 10
): Array<{ file_path: string; edit_count: number; agents: string[] }>
```

**CLI (`src/scripts/memory-query.ts`):**
```
Usage: node dist/scripts/memory-query.js <search-term> [--limit 20]

Example:
  node dist/scripts/memory-query.js "pgvector schema"

Output:
  ┌─ claude  2026-05-07 18:04  session ffcc8433
  │  "...fixed pgvector schema mismatch in alembic migration..."
  │
  └─ codex   2026-05-06 14:22  session 019c77df
     "...blocked on pgvector embedding dimension schema mismatch..."
```

---

## 9. Context Builder (`src/agents/context.ts`)

```typescript
export function buildMemoryContext(
  db: Database,
  projectId: string,
  options?: { sessionLimit?: number; toolLimit?: number; maxChars?: number }
): string
```

Returns an XML block (capped at `maxChars`, default 3000):

```xml
<agent_memory project="cdd-agent" generated="2026-05-08T18:44:31Z">
  <recent_sessions count="5">
    <session agent="claude" id="ffcc8433" started="2026-05-07T18:00Z" branch="main"
             model="claude-opus-4-5">
      Fixed pgvector schema mismatch. Rewrote alembic migration 0003.
      Edited app/adapters/database/models/case_law.py (8x), alembic/versions/0003_*.py (3x).
    </session>
    <session agent="codex" id="019c77df" started="2026-05-06T14:22Z" branch="feat/rag"
             model="openai">
      Attempted hybrid vector+graph retrieval. Blocked: embedding dimension mismatch
      (model outputs 1536, column expects 768). Did not resolve.
    </session>
  </recent_sessions>
  <top_tool_calls>
    <tool name="Edit"   count="47" last="2026-05-07" top_file="app/adapters/database/models/case_law.py"/>
    <tool name="Bash"   count="31" last="2026-05-07" top_cmd="alembic upgrade head"/>
    <tool name="Read"   count="28" last="2026-05-07" top_file="app/main.py"/>
  </top_tool_calls>
  <hint>Run `npm run memory:query -- "topic"` in .llm-wiki/ for semantic history search.</hint>
</agent_memory>
```

**CLI (`src/scripts/memory-context.ts`):**
```
Usage: node dist/scripts/memory-context.js [--project-path <path>]

Prints the XML block to stdout. Agents can pipe this into their context.
```

---

## 10. Session Start Integration (`src/hooks/handlers/session-start.ts`)

**Change:** After building `parts[]` from hot/daily/index, check:

```typescript
// 1. Find .harness at project root (walk up from cwd)
const harnessConfig = loadMemoryConfig(ctx.cwd);
if (harnessConfig) {
  const db = openMemoryDb(resolve(ctx.cwd, harnessConfig.memory_db));
  const xml = buildMemoryContext(db, harnessConfig.project_id, { maxChars: 3000 });
  db.close();
  if (xml) parts.unshift(xml);   // prepend — agent reads this first
}
```

**Why `unshift`:** The harness context is the most immediately actionable
context — "what happened last session" — so it should appear before the
wiki index.

**Graceful degradation:** If `.harness` is missing, `agent-memory.db` doesn't exist,
or `better-sqlite3` is unavailable, the `if` block is silently skipped.
No exception, no crash.

---

## 11. Project Identity File (`.harness`)

Written by `memory-init.ts` at the project git root. **Gitignored.**

```json
{
  "project_id":   "cdd-agent",
  "project_name": "CDD Desk — Legal Research Agent",
  "memory_db":   ".llm-wiki/agents/agent-memory.db",
  "created_at":   "2026-05-08",
  "version":      1
}
```

`memory-init.ts` also:
- Creates `.llm-wiki/agents/` directory
- Appends `.harness` and `.llm-wiki/agents/agent-memory.db` to `.gitignore`
  if that file exists

---

## 12. npm Scripts (`.llm-wiki/package.json`)

```json
{
  "memory:init":     "node dist/scripts/memory-init.js",
  "memory:collect":  "node dist/scripts/memory-collect.js",
  "memory:query":    "node dist/scripts/memory-query.js",
  "memory:context":  "node dist/scripts/memory-context.js",
  "memory:sessions": "node dist/scripts/memory-sessions.js"
}
```

**Developer quickstart (3 commands):**
```bash
cd .llm-wiki
npm run memory:init      # creates .harness + agent-memory.db
npm run memory:collect   # ingests all past sessions
npm run memory:query -- "pgvector"   # search history
```

---

## 13. Task Dependency Graph

```
H0-TYPES
  └── H0-SCHEMA
        ├── H0-INIT
        ├── H1-CLAUDE ──┐
        ├── H1-CODEX  ──┤── H2-COLLECT ──┐
        ├── H1-GEMINI ──┤                 ├── H3-NPM-SCRIPTS ──┬── H4-DOCS-MAIN
        ├── H1-COPILOT──┘                 │                    ├── H4-DOCS-SETUP
        └── H2-QUERY                      │                    └── H4-WIKI-UPDATE
              └── H2-CONTEXT ─────────────┤
                    └── H3-SESSION-START ──┘
```

**Parallel work possible:**
- H1-CLAUDE, H1-CODEX, H1-GEMINI, H1-COPILOT run in parallel (same dependency: H0-SCHEMA)
- H2-QUERY runs in parallel with H1-* adapters
- H4-DOCS-* run in parallel after H3-NPM-SCRIPTS

---

## 14. What's Unlocked After Implementation

| Developer need | Solution |
|---|---|
| "What did I do on this project yesterday?" | `npm run memory:collect && npm run memory:sessions` |
| "Any agent ever touch this file?" | `npm run memory:query -- "filename.py"` |
| "What was decided about auth?" | `npm run memory:query -- "authentication decision"` |
| "New agent session, don't repeat old mistakes" | Auto-injected via session-start.ts |
| "Which files do AI agents keep touching?" | `npm run memory:query` → topEditedFiles |
| "What blocked Codex last time?" | `npm run memory:query -- "blocked error"` |
| "Morning briefing before standup" | `npm run memory:context` |

---

## 15. Non-Goals (out of scope for v1)

- **No vector embeddings** — FTS5 keyword search is sufficient for v1.
  sqlite-vec can be added in v2 for semantic similarity.
- **No real-time watching** — `memory:collect` is a manual command (or cron).
  File watching can be added later.
- **No remote sync** — all data stays local, no cloud storage.
- **No Cursor / Windsurf adapters in v1** — these tools don't expose local
  session history. A wrapper script approach (intercept stdin/stdout) is
  planned for v2.
- **No summarisation pass** — session first_prompt is used as summary proxy.
  LLM-generated summaries per session are a v2 feature.

---

## 16. Files to Gitignore

Add to project root `.gitignore`:
```
.harness
.llm-wiki/agents/agent-memory.db
.llm-wiki/agents/agent-memory.db-shm
.llm-wiki/agents/agent-memory.db-wal
```
