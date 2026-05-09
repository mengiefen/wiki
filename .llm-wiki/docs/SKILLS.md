# Skills & Slash Commands

`copilot-memory-wiki` registers eight slash commands ("skills") that are
available inside any supported agent session. This document describes each
command, their inputs/outputs, and how to add your own.

---

## Available Slash Commands

All commands are registered in `src/wrapper.ts` → `buildSessionConfig()`.

### `/wiki-query <question>`

Search the knowledge base and return a cited answer.

```
/wiki-query what is ports-first design?
/wiki-query how do frozen dataclasses work in Python?
```

- Queries `knowledge/index.md` with your question.
- The LLM answers using only the index content and cites `[[wikilinks]]`.
- If the question isn't covered, says so explicitly.
- Underlying script: `dist/scripts/query.js`

---

### `/wiki-flush [session-id]`

Manually trigger a session flush and promote eligible candidates.

```
/wiki-flush
/wiki-flush abc123
```

- Spawns `aha-flush.js --session <id> --promote` in the background.
- Writes dry-run files to `_dryrun/<date>/` and promotes `fix`/`feature` candidates to `knowledge/`.
- Exits immediately; flush runs asynchronously.
- Underlying script: `dist/scripts/aha-flush.js`

---

### `/wiki-lint`

Run the full knowledge-base quality gate.

```
/wiki-lint
```

- Executes `aha-lint.js` synchronously and streams the output to chat.
- Checks: provenance drift, type validity, lifecycle validity, hot-tier limit, `scope: global` 20% gate.
- Example output: `[aha-lint] 0 errors in 12 files` or a list of violations.
- Underlying script: `dist/scripts/aha-lint.js`

---

### `/wiki-report`

Print today's SPATE knowledge summary.

```
/wiki-report
```

- Streams the Markdown SPATE report to chat.
- Covers: session count, knowledge entry totals by type, lint violations, promoted candidates.
- Underlying script: `dist/scripts/aha-report.js --stdout`

---

### `/wiki-learn <area> <text>`

Append a validated learning to a topic file.

```
/wiki-learn react "useEffect cleanup prevents memory leaks in strict mode"
/wiki-learn architecture "ports live in domain/ports; adapters import them, never vice versa"
```

- Appends a dated bullet to `knowledge/learned/<area>.md`.
- Creates the file on first use.
- Underlying script: `dist/scripts/learn.js`

---

### `/wiki-ingest <path>`

Import an external Markdown file into the inbox.

```
/wiki-ingest /tmp/meeting-notes.md
/wiki-ingest ~/Downloads/adr-0042.md
```

- Copies the file into `inbox/` with provenance frontmatter.
- Picked up by the next `wiki compile` run.
- Underlying script: `dist/scripts/ingest.js`

---

### `/wiki-update`

Trigger a background compilation of pending daily logs and inbox files.

```
/wiki-update
```

- Spawns `compile.js` in the background.
- Folds daily logs + inbox into structured knowledge articles.
- Output: `Wiki compilation started in background.`
- Underlying script: `dist/scripts/compile.js`

---

### `/wiki-auto-flush`

Low-level alias used internally by the session lifecycle.

```
/wiki-auto-flush
/wiki-auto-flush abc123
```

Identical to `/wiki-flush` but sets `WIKI_INVOKED_BY=memory_flush` instead of `wiki-flush`. Used by the `onSessionEnd` hook for automatic capture. Prefer `/wiki-flush` for manual invocations.

---

## Adding a Custom Slash Command

All commands are registered in `src/wrapper.ts` → `buildSessionConfig()` as entries in the `commands` array.

### Step 1 — Write the underlying function

Create or reuse a function in `src/scripts/`:

```typescript
// src/scripts/my-command.ts
export interface RunMyCommandOptions {
  wikiRoot: string;
  args: string;
  runPrompt?: (p: string) => Promise<string>;
}

export async function runMyCommand(opts: RunMyCommandOptions): Promise<string> {
  // ... your logic here
  return "result text";
}
```

### Step 2 — Register the command in `wrapper.ts`

```typescript
// src/wrapper.ts — inside the commands array
{
  name: "wiki-my-command",
  description: "One-line description shown in /help",
  handler: async (ctx) => {
    const out = execScript("node", [
      join(wikiRoot, "dist/scripts/my-command.js"),
      (ctx.args ?? "").trim(),
    ]);
    if (out) process.stdout.write(out);
  },
},
```

### Step 3 — Add to the CLI (optional)

Wire the same function into `src/cli/main.ts` → `buildProgram()` and `CliDeps`. See [Developer Guide](DEVELOPER.md#adding-a-new-script) for the full pattern.

### Step 4 — Write tests

```typescript
// tests/my-command.test.ts
import { describe, it, expect } from "vitest";
import { runMyCommand } from "../src/scripts/my-command.js";

describe("runMyCommand", () => {
  it("returns expected output", async () => {
    const result = await runMyCommand({
      wikiRoot: "/tmp/test-wiki",
      args: "test args",
    });
    expect(result).toContain("expected");
  });
});
```

### Step 5 — Update `AGENTS.md`

Add an entry to the `## Slash Commands` section of `.llm-wiki/AGENTS.md` so all agents know the new command exists.

---

## Command Context Object

Every handler receives a `ctx` object from the SDK:

```typescript
interface CommandContext {
  /** Raw argument string after the command name */
  args: string;
  /** Full slash command string e.g. "/wiki-query ports-first" */
  command: string;
  /** Command name without slash e.g. "wiki-query" */
  commandName: string;
  /** Current session ID */
  sessionId: string;
}
```

---

## Behaviour Differences Between Surfaces

| Feature | SDK session (`wrapper.ts`) | JSON Hooks (`dispatch.ts`) |
|---|---|---|
| Slash commands | ✅ Full registration via `commands[]` | ❌ Not available (agent-side feature) |
| `sessionStart` context injection | ✅ Via `additionalContext` return | ✅ Via JSON stdout |
| `sessionEnd` flush | ✅ Via SDK `onSessionEnd` hook | ✅ Via JSON hook |
| `preToolUse` guard | ✅ Via SDK hook | ✅ Via JSON hook |
| `postToolUse` buffer logging | ✅ Via SDK hook | ✅ Via JSON hook |
| Watermark flush | ✅ | ✅ |
| Infinite sessions / compaction | ✅ SDK-native | ❌ Not applicable |

For agents that don't support slash commands natively (Claude Code, Zed AI, Codex), the same operations are available via the `wiki` CLI or the `npm run wiki:*` aliases.
