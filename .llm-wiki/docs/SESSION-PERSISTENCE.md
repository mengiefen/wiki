# Session Persistence & Compile Resume

Long `wiki compile` runs are vulnerable to context-window compaction. When an
AI agent's context fills up mid-compile, it loses track of which articles were
written, which failed, and what decisions were made. The session persistence
layer solves this by recording every event to a SQLite database during the
compile lifecycle and making that history available as an XML snapshot that any
provider can inject into the next session.

---

## How it works

### 1. SQLite event store (`session-db.ts`)

When `wiki compile` starts it opens (or resumes) a session in
`<wikiRoot>/.llm-wiki-session.db`. Every meaningful event during the compile
run is written there:

| Event type | When recorded | Priority |
|---|---|---|
| `article_write` | After a successful article write | 2 (normal) |
| `article_error` | After a failed article write | 1 (keep longest) |
| `article_skip` | When an article is skipped | 3 (evict first) |
| `decision` | When a decision is logged via `recordDecision()` | 1 |
| `error` | General compile errors (e.g. JSON parse failure) | 1 |

The database is capped at **1000 events** (FIFO, priority-weighted). Low-priority
events like skips evict first; errors and decisions survive longest. A
deduplication window of 5 prevents identical consecutive events from flooding
the store.

### 2. XML snapshot builder (`session-snapshot.ts`)

At any point a snapshot can be generated from the stored events. The output is
a compact XML document using the same envelope as the
[context-mode](../inspirations/context-mode/) project — intentional, so resume
prompt instructions work across both tools:

```xml
<session_resume events="42" compact_count="1" generated_at="2026-05-08T00:32:18.000Z">

<files queries="auth.md,billing.md">
  <file path="knowledge/concepts/auth.md" op="write×3" />
  <file path="knowledge/concepts/billing.md" op="error×1 write×1" />
</files>

<errors queries="JSON parse,LLM timeout">
  <error>JSON parse failed: Unexpected token (run 2)</error>
  <error>LLM timeout on billing.md</error>
</errors>

<decisions queries="REST over GraphQL,chunker limit">
  <decision>Use REST not GraphQL for the public API</decision>
</decisions>

<task_state queries="compile,pending">
  <pending>knowledge/concepts/payments.md</pending>
  <pending>knowledge/patterns/retry.md</pending>
</task_state>

</session_resume>
```

### 3. Compile lifecycle wiring (`compile.ts`)

`runCompile()` calls `startCompileSession(wikiRoot)` at startup and wraps the
article write loop:

```
compile starts
  └─ startCompileSession(wikiRoot) → ICompileSession
      ├─ article write OK  → session.recordArticle(path, "written")
      ├─ article write ERR → session.recordError(msg) + session.recordArticle(path, "error")
      └─ JSON parse failure → session.recordError(msg) [thrown; session stays open]
  └─ compile finishes → session.complete()
```

When the run completes the session is marked `completed_at`. An incomplete
session (context compaction, crash, kill) stays open — the next compile run
picks it up via `ensureSession()`, which reuses any open session for the same
`wikiRoot`.

### 4. Provider injection

All three providers that accept a `wikiRoot` option read the latest resume
snapshot on every call and prepend it to the system prompt as a
`=== COMPILE RESUME ===` block alongside the wiki index and project memory:

```
=== WIKI INDEX (read-only context) ===
...
=== END WIKI INDEX ===

=== PROJECT MEMORY ===
...
=== END PROJECT MEMORY ===

=== COMPILE RESUME ===
<session_resume events="42" compact_count="1" ...>
  ...
</session_resume>
=== END COMPILE RESUME ===
```

The agent wakes up knowing exactly what it had already done before compaction.

---

## Database location

```
<wikiRoot>/.llm-wiki-session.db
```

Listed in `.llm-wiki/.gitignore`. Never commit this file.

---

## Optional dependency

`better-sqlite3` is an **optional** dependency. When the native module is not
installed (or fails to load), all session APIs silently no-op:

- `startCompileSession()` returns a `NoopCompileSession` stub
- `readResumeSnapshot()` returns `""`
- Providers inject nothing extra

No compile run fails because of a missing SQLite module.

---

## `--resume` CLI flag

Print the current resume snapshot to stdout without running a compile:

```bash
wiki compile --resume
```

**Output when a prior session exists:**

```xml
<session_resume events="31" compact_count="1" generated_at="2026-05-08T00:32:00.000Z">
  ...
</session_resume>
```

**Output when no prior session exists:**

```
(no resume snapshot available)
```

Pipe it into a custom prompt or inspect the current state:

```bash
# Inspect what the agent would see
wiki compile --resume

# Pipe into a custom prompt
wiki compile --resume | cat - my-prompt.md | pbcopy
```

---

## API reference

### `startCompileSession(wikiRoot: string): Promise<ICompileSession>`

Open or resume a compile session for `wikiRoot`. Returns a `RealCompileSession`
when `better-sqlite3` is available, or a `NoopCompileSession` stub otherwise.

```typescript
import { startCompileSession } from "./.llm-wiki/dist/lib/compile-session.js";

const session = await startCompileSession("/path/to/.llm-wiki");
session.recordArticle("knowledge/concepts/auth.md", "written");
session.recordDecision("Use REST not GraphQL for public API");
session.recordError("LLM timed out on billing.md");
session.complete();
```

### `readResumeSnapshot(wikiRoot: string): Promise<string>`

Return the XML snapshot for the latest session. Returns `""` when no session
exists or `better-sqlite3` is unavailable.

```typescript
import { readResumeSnapshot } from "./.llm-wiki/dist/lib/compile-session.js";

const xml = await readResumeSnapshot("/path/to/.llm-wiki");
if (xml) {
  // inject into agent context
}
```

### `ICompileSession`

```typescript
interface ICompileSession {
  /** Record an article operation: written, error, or skipped. */
  recordArticle(path: string, op: "written" | "error" | "skipped"): void;

  /** Record a compile error (JSON parse failure, LLM error, etc.). */
  recordError(message: string): void;

  /** Record a compile-time decision (e.g. "Use REST not GraphQL"). */
  recordDecision(text: string): void;

  /** Return an XML snapshot of the current session state. */
  snapshot(searchTool?: string): string;

  /** Mark this session complete. */
  complete(): void;
}
```

---

## Session ID format

Session IDs are human-readable and unique:

```
<8-char-project-hash>-<ISO-timestamp>-<4-char-random>
```

Example: `a3f8c201-2026-05-08T00-32-18-000Z-k4zq`

The project hash is a SHA-256 prefix of the `wikiRoot` path, so all sessions
for the same wiki root sort together in the database.

---

## Inspecting the database directly

```bash
# List all sessions
sqlite3 .llm-wiki-session.db \
  "SELECT session_id, project_dir, started_at, completed_at FROM session_meta;"

# Count events by type for the latest session
sqlite3 .llm-wiki-session.db \
  "SELECT type, COUNT(*) FROM session_events GROUP BY type ORDER BY COUNT(*) DESC;"

# Show all errors
sqlite3 .llm-wiki-session.db \
  "SELECT data, created_at FROM session_events
   WHERE type = 'error' ORDER BY created_at;"
```

---

## Providers that support wiki injection

| Provider | `wikiRoot` option | Injection type |
|---|---|---|
| `CopilotProvider` | ✓ | `additionalContext` via `onSessionStart` hook |
| `GeminiCliProvider` | ✓ | System prompt prepend on every call |
| `ClaudeCodeProvider` | ✓ | System prompt prepend on every call |
| `GeminiProvider` (direct) | — | Not yet supported |
| `PiProvider` | — | Not yet supported |

All three supported providers inject the same three sections when `wikiRoot` is
set:

1. **Wiki index** — `knowledge/index.md` capped at 32 KB
2. **Project memory** — up to 3 results from `CLAUDE.md`, `AGENTS.md`,
   `GEMINI.md`, and similar convention files (via `auto-memory.ts`)
3. **Compile resume** — XML snapshot when an incomplete session exists

See the individual provider docs for `wikiRoot` configuration:
- [GitHub Copilot SDK provider](integrations/github-copilot-provider.md)
- [Gemini CLI provider](integrations/gemini-cli-provider.md)
- [Claude Code agent SDK provider](integrations/claude-code-agent-sdk.md)
