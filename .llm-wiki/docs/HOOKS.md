# Hooks Reference

`copilot-memory-wiki` exposes six hook handlers that capture session activity
and inject wiki context into any AI coding agent.

The handlers live in `src/hooks/handlers/`. They are **pure functions** —
every side-effect is injected and every function is independently tested.

---

## The Generic JSON Hook Endpoint

`dist/hooks/dispatch.js` is the subprocess entry point for any agent that
supports JSON hooks.

**Protocol:**

```
stdin  ← JSON payload (event-specific shape, see below)
argv[2] ← event name
stdout → JSON response (or empty for no-op events)
```

**Usage:**

```bash
# Called by the agent automatically; shown here for clarity
echo '{"timestamp":1746050000,"cwd":"/projects/myapp","sessionId":"abc","source":"new"}' \
  | node .llm-wiki/dist/hooks/dispatch.js sessionStart
```

**Error handling:** Any handler error is swallowed and logged (never crashes the agent). The wiki never blocks the agent.

---

## Hook Events

### `sessionStart`

Fires when a new agent session begins.

**Input payload:**

```jsonc
{
  "timestamp": 1746050000,       // Unix ms
  "cwd": "/projects/myapp",      // working directory
  "source": "new",               // "startup" | "resume" | "new"
  "sessionId": "abc123",         // optional
  "initialPrompt": "..."         // optional — first user message
}
```

**Output:**

```jsonc
{
  "additionalContext": "..."     // injected into the agent's system prompt
}
```

**What it injects** (character-capped for context budget):

| Content | Source | Max chars |
|---|---|---|
| Hot articles | `knowledge/hot.md` | 5,000 |
| Today's daily log | `daily/<YYYY-MM-DD>.md` | 3,000 |
| Knowledge index | `knowledge/index.md` | 15,000 |

Returns `null` when none of these files exist yet.

**Handler:** `src/hooks/handlers/session-start.ts` → `handle(input, ctx)`

---

### `sessionEnd`

Fires when the session ends (any reason).

**Input payload:**

```jsonc
{
  "timestamp": 1746050000,
  "cwd": "/projects/myapp",
  "sessionId": "abc123",
  "reason": "complete"           // "complete" | "error" | "abort" | "timeout" | "user_exit"
}
```

**Output:** `null` (no response needed)

**What it does:**

Spawns `aha-flush.js --session <id> --promote` as a **detached background process**. The agent exits immediately; the flush and promotion run asynchronously.

Skipped if `wiki.config.json` has `flush.onSessionEnd: false`.

Resets the watermark tool count for the session after spawning.

**Handler:** `src/hooks/handlers/session-end.ts` → `handle(input, ctx)`

---

### `userPromptSubmitted`

Fires when the user submits a message.

**Input payload:**

```jsonc
{
  "timestamp": 1746050000,
  "cwd": "/projects/myapp",
  "sessionId": "abc123",
  "prompt": "Add a new endpoint for user registration"
}
```

**Output:** `null`

**What it does:** Appends a `prompt` entry to `daily/.session-buffers/<sessionId>.jsonl`.

**Handler:** `src/hooks/handlers/prompt-logger.ts` → `handle(input, ctx)`

---

### `preToolUse`

Fires **before** the agent executes a tool call. Can block execution.

**Input payload:**

```jsonc
{
  "timestamp": 1746050000,
  "cwd": "/projects/myapp",
  "sessionId": "abc123",
  "toolName": "bash",
  "toolArgs": { "command": "rm -rf /important-dir" }
}
```

**Output:**

```jsonc
// Allow (default — returned for all safe commands)
{}

// Block
{
  "permissionDecision": "deny",
  "permissionDecisionReason": "aha-wiki guard blocked destructive command"
}
```

**Built-in deny patterns:**

| Pattern | What it blocks |
|---|---|
| `rm -rf /` | Root filesystem deletion |
| `git push --force origin main` | Force-push to main branch |
| `git push -f origin main` | Force-push shorthand |

Default is **allow** — only the explicit deny list triggers a block. The wiki never blocks the agent unnecessarily.

**Handler:** `src/hooks/handlers/pre-tool-guard.ts` → `handle(input)`

---

### `postToolUse`

Fires after a tool call completes (success or error).

**Input payload:**

```jsonc
{
  "timestamp": 1746050000,
  "cwd": "/projects/myapp",
  "sessionId": "abc123",
  "toolName": "bash",
  "toolArgs": { "command": "npm test" },
  "toolResult": {
    "resultType": "success",     // "success" | "error"
    "textResultForLlm": "All tests passed."
  }
}
```

**Output:** `null`

**What it does:**

1. Appends a `tool` entry to `daily/.session-buffers/<sessionId>.jsonl`.
2. If `wiki.config.json → flush.watermarkToolCount` is set, increments the session's tool count. When the count reaches the threshold, fires a `sessionEnd` flush and resets the counter.

**Handler:** `src/hooks/handlers/tool-logger.ts` → `handle(input, ctx)`

---

### `errorOccurred`

Fires when the agent encounters an unrecoverable error.

**Input payload:**

```jsonc
{
  "timestamp": 1746050000,
  "cwd": "/projects/myapp",
  "sessionId": "abc123",
  "error": "Model timeout",
  "errorContext": "during compilation step",
  "recoverable": false
}
```

**Output:** `null` (no-op; logged internally)

---

## Extending Hooks

To add a new check or behaviour to an existing hook:

1. Edit the handler in `src/hooks/handlers/<event>.ts`.
2. Add unit tests in `tests/handler-<event>.test.ts`.
3. The change is automatically picked up by both surfaces (SDK and JSON hooks) with no further wiring needed.

To add a **new** hook event:

1. Add the input/output types to `src/lib/hook-events.ts`.
2. Create `src/hooks/handlers/<new-event>.ts` exporting `handle(input, ctx)`.
3. Add the `case` to `dispatch()` in `src/hooks/dispatch.ts`.
4. Wire into `buildWikiHooks()` in `src/sdk/attach-hooks.ts`.
5. Add tests and update this document.

---

## Watermark Flush

When `wiki.config.json → flush.watermarkToolCount` is set to a positive integer, the wiki performs a mid-session flush after every N tool calls:

```jsonc
{ "flush": { "watermarkToolCount": 50 } }
```

This keeps the session buffer bounded during very long sessions and ensures knowledge is captured even if a session never cleanly ends.

The watermark counter is stored in `daily/.watermarks/<sessionId>.txt` and reset after each flush.
