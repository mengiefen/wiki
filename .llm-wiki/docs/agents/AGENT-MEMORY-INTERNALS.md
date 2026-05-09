# Agent Memory — TypeScript Internals

Deep-dive into the implementation: type system design, adapter pattern, FTS5 search, and context building.

For the high-level overview and CLI commands see [AGENT-MEMORY.md](./AGENT-MEMORY.md). For setup instructions see [MEMORY-SETUP.md](./MEMORY-SETUP.md).

---

## Type System

### `types.ts` — single source of truth

All interfaces live in `src/agents/types.ts`. Every adapter, the DB class, query helpers, and context builder import from here. No interface is duplicated.

#### Immutable domain objects

All interfaces use `readonly` on every field:

```ts
export interface MemorySession {
  readonly id: string;
  readonly agent: AgentName;
  readonly project_id: string;
  // ...
}

export interface MemoryIngestResult {
  readonly adapter: AgentName;
  readonly sessions_added: number;
  readonly events_added: number;
  readonly skipped: number;
  readonly error?: string;
}
```

`readonly` on `MemoryIngestResult` enforces the contract that adapters **construct** a result object — they never mutate one in place. This is intentional.

#### Adapter counter pattern (TS2540 prevention)

Because `MemoryIngestResult` fields are `readonly`, adapters cannot do `result.sessions_added++`. The correct pattern is mutable local counters with a single return:

```ts
// ✅ Correct
export function ingestClaude(db, config, projectPath): MemoryIngestResult {
  let sessions_added = 0;
  let events_added = 0;
  let skipped = 0;

  // ... process files ...
  sessions_added++;
  events_added++;

  return { adapter: "claude", sessions_added, events_added, skipped };
}

// ❌ Wrong — TS2540: cannot assign to readonly property
const result: MemoryIngestResult = { adapter: "claude", sessions_added: 0, ... };
result.sessions_added++; // TypeScript error
```

This pattern also makes early-return error paths clean:

```ts
if (!existsSync(dir)) {
  return { adapter: "claude", sessions_added, events_added, skipped };
}
// ...
return { adapter: "claude", sessions_added, events_added, skipped, error: "..." };
```

---

## better-sqlite3 Typing

### The TS2709 problem

`@types/better-sqlite3` uses `export = Database` (CommonJS namespace export). The `Database` symbol is simultaneously a constructor namespace and an instance interface. This creates a trap:

```ts
// ❌ Gives you the *namespace*, not the instance type — TS2709
import type Database from "better-sqlite3";
function open(): Database { ... }   // "Cannot use namespace as a type"

// ✅ Gives you the *instance* interface from inside the namespace
import type BetterSqlite3 from "better-sqlite3";
export type Database = BetterSqlite3.Database;
function open(): Database { ... }   // works correctly
```

`BetterSqlite3.Database` is the instance interface declared inside the `BetterSqlite3` namespace. Once this is exported from `sqlite-loader.ts`, all files that `import { Database }` from there get the correct type and the TS2709 / TS7006 cascade disappears.

### `sqlite-loader.ts` exports

```ts
import type BetterSqlite3 from "better-sqlite3";

// Instance interface — use for function parameters and return types
export type Database = BetterSqlite3.Database;

// Constructor type — use when dynamically loading the module
export type DatabaseConstructor = new (path: string, options?: BetterSqlite3.Options) => Database;
```

All other files import `Database` from `sqlite-loader.ts`:

```ts
import type { Database } from "../lib/utils/sqlite-loader.js";
```

---

## FTS5 Search

### Project-scoped queries

Every FTS5 search is scoped to a `project_id`. The search touches only events belonging to sessions from the current project:

```ts
searchFts(projectId: string, query: string, limit: number = 20): FtsResult[]
```

Internally:

```sql
SELECT
  ms.id AS session_id,
  me.id AS event_id,
  snippet(memory_fts, 0, '>>', '<<', '...', 10) AS snippet,
  ms.agent,
  me.ts,
  me.kind,
  me.tool_name,
  me.content,
  me.tool_input,
  me.tool_output
FROM memory_fts
  JOIN memory_events me ON me.id = memory_fts.rowid
  JOIN memory_sessions ms ON ms.id = me.session_id
WHERE memory_fts MATCH ?
  AND ms.project_id = ?
ORDER BY rank
LIMIT ?
```

The `MATCH` query has special characters (`"`, `*`, `^`) sanitised before execution to prevent FTS5 syntax errors on raw user input:

```ts
const safeQuery = query.replace(/["*^]/g, " ").trim();
if (!safeQuery) return [];
```

### `query.ts` — thin wrappers

`src/agents/query.ts` provides free functions that delegate to `AgentMemoryDB` methods. These exist so scripts and hooks don't need to import the full class:

```ts
export function searchFts(
  db: AgentMemoryDB,
  projectId: string,
  query: string,
  limit = 20,
): FtsResult[] {
  return db.searchFts(projectId, query, limit);
}
```

### `FtsResult` fields

`FtsResult` carries the full event payload so callers can display meaningful results without a second query:

```ts
export interface FtsResult {
  readonly session_id: string;
  readonly event_id: number;
  readonly snippet: string;       // FTS5-highlighted excerpt
  readonly agent: AgentName;
  readonly ts: number;
  readonly kind: string;          // EventKind
  readonly tool_name?: string;
  readonly content?: string;
  readonly tool_input?: string;
  readonly tool_output?: string;
}
```

---

## Adapters

### Content block type narrowing (Claude)

Claude's JSONL format uses a `ContentBlock` union:

```ts
type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; name: string; id: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string | ContentBlock[] }
  | { type: "thinking"; thinking: string }
  | { type: string; [key: string]: unknown };  // catch-all
```

The catch-all makes TypeScript widening problematic — after `if (block.type === "text")`, the `text` field resolves to `string | unknown`. Fix: narrow to the exact variant with `Extract` or a direct cast:

```ts
// ✅ Using Extract
if (rawBlock.type === "text") {
  const b = rawBlock as Extract<ContentBlock, { type: "text" }>;
  if (b.text) {
    db.insertEvent({ ..., content: b.text });
  }
}
```

This is explicit and safe because we already checked `rawBlock.type === "text"`.

### Watermark strategies

Each adapter uses a different watermark value depending on the source format:

| Adapter | `last_file` value | Why |
|---|---|---|
| Claude | Filename (UUID v4 `.jsonl`) | Lexicographic sort equals chronological order |
| Codex | `YYYY/MM/DD/filename` relative path | Date-prefixed path is lexicographically sortable |
| Gemini | Filename (`session-YYYY-MM-DDTHH-MM-<hash>.json`) | ISO-prefixed filename is lexicographically sortable |
| Copilot | Filename (session-buffer `.jsonl`) | Same as Claude — lex-sort works |

### Row type annotations in `memory-db.ts`

When `this.db.prepare<P, R>().all()` is called, TypeScript infers `R[]` for the result. But if the `Database` type was wrong (TS2709), `.prepare()` returned `any` and the map callback became `(r) => ...` with implicit `any`. After the `sqlite-loader.ts` fix, explicit row type annotations act as a safeguard and documentation:

```ts
interface Row {
  id: string;
  agent: string;
  project_id: string;
  // ...
}

return rows.map((r: Row) => ({ ... }));
```

---

## Context Builder

### `buildMemoryContext()` output format

`src/agents/context.ts` generates an `<agent_memory>` XML block capped at `maxChars` (default 3000):

```xml
<agent_memory project="my-project" generated="2026-05-08T18:30:00.000Z">
  <recent_sessions count="5">
    <session agent="claude" id="aabbcc-12" started="2026-05-07T18:00:00.000Z" branch="main">
      Refactor authentication module
    </session>
  </recent_sessions>
  <top_tool_calls>
    <tool name="Edit" count="47" last="2026-05-07" sample="app/auth.py"/>
    <tool name="Bash" count="32" last="2026-05-07" sample="uv run pytest"/>
  </top_tool_calls>
  <hint>Run npm run memory:query in .llm-wiki/ for full history search.</hint>
</agent_memory>
```

### Overflow trimming strategy

If the full block exceeds `maxChars`, sessions are removed one-by-one from the end (oldest first, since they are returned most-recent-first) until it fits. This preserves the most recent context:

```
attempt with all sessions → too long
  → trim 1 session → still too long
  → trim 2 sessions → fits ✓
```

If trimming all sessions still does not fit (very long tool names etc.), the block falls back to a minimal skeleton with just the hint.

### XML escaping

Every string value inserted into the XML is passed through `xmlEscape()`:

```ts
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
```

This prevents malformed XML if, for example, a first_prompt contains `<` or `&`.

---

## Session-Start Integration

`src/hooks/handlers/session-start.ts` injects the memory block before any other context (hot knowledge, daily logs, index). This ensures the agent sees session history first.

### `.harness` file resolution

`loadMemoryConfig(startDir)` walks up from `startDir` looking for a `.harness` file (max 4 levels). This handles the case where `wikiRoot` is a few levels inside the actual project root:

```ts
export async function loadMemoryConfig(
  startDir: string,
): Promise<{ config: MemoryConfig; projectRoot: string } | null> {
  let dir = startDir;
  for (let i = 0; i < 4; i++) {
    const candidate = join(dir, ".harness");
    if (existsSync(candidate)) {
      const config = JSON.parse(readFileSync(candidate, "utf8")) as MemoryConfig;
      return { config, projectRoot: dir };
    }
    const parent = dirname(dir);
    if (parent === dir) break; // reached filesystem root
    dir = parent;
  }
  return null;
}
```

### Graceful SQLite fallback

`buildAgentMemoryXml()` uses `hasSqlite()` before attempting any database operations. If `better-sqlite3` is not installed (e.g., on a fresh dev machine), the function returns `null` and the session-start handler simply skips the memory block:

```ts
async function buildAgentMemoryXml(
  config: MemoryConfig,
  projectRoot: string,
): Promise<string | null> {
  if (!hasSqlite()) return null;
  // ...
}
```

---

---

## Collection Mechanisms

Each agent captures data differently. Understanding the mechanism explains both *what* gets stored and *when*.

| Agent | Mechanism | Path | Format | Timing |
|---|---|---|---|---|
| **Claude Code** | **Batch** (JSONL reader) + **Real-time** (PostToolUse/Stop hook) | `~/.claude/projects/<path-hash>/*.jsonl` | JSONL: `{type, sessionId, timestamp, cwd, gitBranch, message: {role, content[]}}` | Batch on `memory:collect`; live events via hook |
| **Codex CLI** | Batch JSONL reader | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | JSONL: `{timestamp, type, payload: {type, ...}}` | Batch on `memory:collect` |
| **Gemini CLI** | Batch JSON reader | `~/.gemini/tmp/<SHA256(projectPath)>/chats/session-*.json` | Single JSON object: `{sessionId, startTime, lastUpdated, messages: [{type, message, timestamp}]}` | Batch on `memory:collect` |
| **GitHub Copilot** | Buffer hook writing `.session-buffers/` | `.llm-wiki/daily/.session-buffers/<id>.jsonl` | JSONL: `{kind:"prompt"\|"tool", pid, timestamp, ...}` | Near-real-time via Copilot hook buffer |

### Gemini CLI path computation

Gemini CLI (google-gemini/gemini-cli) hashes the absolute project path with SHA-256 to produce the session directory:

```ts
import { createHash } from "node:crypto";

function geminiProjectHash(projectPath: string): string {
  return createHash("sha256").update(path.resolve(projectPath)).digest("hex");
}

// ~/.gemini/tmp/<hash>/chats/session-*.json
```

The session files are named `session-YYYY-MM-DDTHH-MM-<short-hash>.json`, which is lexicographically sortable — the watermark stores the last processed filename.

### Codex CLI field names (verified against real sessions)

The outer `type` field is the record kind; the **inner `payload.type`** is the sub-kind:

```
event_msg + payload.type:
  "user_message"   → payload.message  (the prompt text)
  "agent_message"  → payload.message  (the response text)
  "agent_reasoning"→ payload.text     (chain-of-thought)
  "task_started", "task_complete", "token_count" → skipped

response_item + payload.type:
  "function_call"         → payload.name + payload.arguments (JSON string)
  "function_call_output"  → payload.output
  "custom_tool_call"      → payload.name + payload.input
  "reasoning"             → payload.summary (array of {text} objects)
```

> **Note**: An earlier version of this adapter incorrectly used `payload.subtype`. The real format uses `payload.type`. The field names for message content also differ: `payload.message` for user/agent turns (not `payload.text` or `payload.content`).

### Claude Code real-time hook

`src/agents/hooks/claude-hook.ts` is a Node.js script registered with Claude Code's hooks system. It receives JSON on stdin and writes to memory.db immediately:

```json
// ~/.claude/settings.json or .claude/settings.json (project-local)
{
  "hooks": {
    "PostToolUse": [{ "matcher": "", "hooks": [{ "type": "command",
      "command": "node /path/to/.llm-wiki/dist/agents/hooks/claude-hook.js" }]}],
    "Stop": [{ "hooks": [{ "type": "command",
      "command": "node /path/to/.llm-wiki/dist/agents/hooks/claude-hook.js" }]}],
    "SessionStart": [{ "hooks": [{ "type": "command",
      "command": "node /path/to/.llm-wiki/dist/agents/hooks/claude-hook.js" }]}]
  }
}
```

The hook always exits 0 — it never blocks Claude. The batch JSONL adapter handles historical catch-up; the hook handles live events.

---

## AgentMemoryDB — Real-time API additions

Beyond the core `upsertSession` / `insertEvent` / `searchFts`, three methods support real-time hooks:

```ts
// Get next seq number for a session (for hooks appending events incrementally)
db.nextEventSeq(sessionId: string): number

// Mark a session ended without re-inserting all fields (Stop hook)
db.markSessionEnded(sessionId: string, endedAt: number): void

// Read all events for a session ordered by seq (for tests and debugging)
db.eventsForSession(sessionId: string): MemoryEvent[]
```

---

## Testing Conventions

### Skip guards

All agent memory tests that require SQLite are guarded with `SKIP`:

```ts
const SKIP = !hasSqlite();
```

This means the test suite runs cleanly on machines without native binaries — tests are skipped, not failed.

### In-memory databases

All DB tests use `:memory:` path so no temp files are left behind and tests run fast:

```ts
let db: AgentMemoryDB;
beforeEach(() => { db = new AgentMemoryDB(":memory:"); });
afterEach(() => { db.close(); });
```

### Adapter test pattern

Each adapter test creates a temp directory, writes synthetic source files in the agent's native format (JSONL, directory structure, etc.), runs the ingest function, and asserts on the DB state:

```ts
it("ingests user_message from JSONL session file", () => {
  const line = JSON.stringify({ type: "user", sessionId: "s1", message: { content: "hello" } });
  writeFileSync(join(sessionDir, "abc.jsonl"), line + "\n");

  const result = ingestClaude(db, config, projectPath);

  expect(result.sessions_added).toBe(1);
  expect(result.events_added).toBe(1);
  const events = db.eventsForSession("s1");
  expect(events[0].kind).toBe("user_message");
});
```

---

## File Map

| File | Purpose |
|---|---|
| `src/agents/types.ts` | All TypeScript interfaces |
| `src/agents/memory-db.ts` | `AgentMemoryDB` — schema, CRUD, FTS5, watermarks |
| `src/agents/collect.ts` | `collectAll()` — runs all 4 adapters |
| `src/agents/query.ts` | Free-function wrappers for DB queries |
| `src/agents/context.ts` | `buildMemoryContext()` — generates XML block |
| `src/agents/adapters/claude-adapter.ts` | Claude Code JSONL batch ingestion |
| `src/agents/adapters/codex-adapter.ts` | Codex CLI JSONL ingestion |
| `src/agents/adapters/gemini-adapter.ts` | Gemini CLI JSON session ingestion (`~/.gemini/tmp/<SHA256>/chats/`) |
| `src/agents/adapters/copilot-adapter.ts` | Copilot session-buffer ingestion |
| `src/agents/hooks/claude-hook.ts` | Claude Code real-time PostToolUse/Stop hook script |
| `src/lib/utils/sqlite-loader.ts` | Dynamic `better-sqlite3` loader + correct type exports |
| `src/hooks/handlers/session-start.ts` | Memory injection at Copilot session start |
| `src/scripts/memory-init.ts` | CLI: init project |
| `src/scripts/memory-collect.ts` | CLI: collect from all adapters |
| `src/scripts/memory-query.ts` | CLI: FTS5 search |
| `src/scripts/memory-sessions.ts` | CLI: list sessions |
| `src/scripts/memory-context.ts` | CLI: preview XML block |
