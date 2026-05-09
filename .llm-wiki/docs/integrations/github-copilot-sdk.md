# GitHub Copilot — Node.js SDK Integration

This guide covers wiring `copilot-memory-wiki` into a headless Copilot session
using `@github/copilot-sdk`. This is the **richest** integration: full context
injection, all eight slash commands, background compilation, and infinite
sessions with automatic compaction.

---

## Prerequisites

- Node.js ≥ 22
- `@github/copilot-sdk` installed (`npm install @github/copilot-sdk`)
- A GitHub account with Copilot access
- `.llm-wiki/` initialised (`wiki init`)

---

## Quick Start

```bash
# Build the wiki
cd .llm-wiki && npm run build

# Start a headless Copilot session with the wiki wired in
node .llm-wiki/dist/wrapper.js
```

The session starts, wiki context is injected automatically, and all eight
slash commands are available.

---

## How It Works

`src/wrapper.ts` exports `buildSessionConfig(deps: WrapperDeps): SessionConfig`
which constructs the full SDK configuration:

```typescript
import { CopilotClient } from "@github/copilot-sdk";
import { buildSessionConfig, defaultDeps } from "./.llm-wiki/dist/wrapper.js";

const client = new CopilotClient();
await client.start();

const session = await client.createSession(
  buildSessionConfig(defaultDeps(".llm-wiki"))
);
```

### What `buildSessionConfig` wires

| Feature | Implementation |
|---|---|
| `onSessionStart` | Calls `buildAdditionalContext()` — injects `hot.md` + daily log + `index.md` |
| `onSessionEnd` | Spawns `aha-flush.js --session <id> --promote` detached |
| `onPermissionRequest` | `approveAll` — never blocks tool calls at the permission level |
| `infiniteSessions` | `enabled: true`, `backgroundCompactionThreshold: 0.8` |
| Slash commands | All 8 wiki commands registered (see [Skills](../SKILLS.md)) |

---

## Dependency Injection

All side-effects are injected via `WrapperDeps`. This makes the entire wiring
unit-testable — every test stubs `spawn`, `execScript`, etc.

```typescript
export interface WrapperDeps {
  wikiRoot: string;                    // path to .llm-wiki/
  now: () => Date;                     // clock (swap for tests)
  readContext: (args) => string;       // reads hot.md/index.md/daily
  getMessages: () => Promise<unknown[]>;  // fetches session messages
  writeTranscript: (path, messages) => void;
  spawn: (cmd, args, env?) => void;    // detached process spawner
  execScript: (cmd, args) => string;   // synchronous script runner
}
```

Use `defaultDeps(wikiRoot)` for production. Inject stubs for tests:

```typescript
const testDeps: WrapperDeps = {
  wikiRoot: "/tmp/test-wiki",
  now: () => new Date("2026-05-01T00:00:00Z"),
  readContext: () => "# Hot Articles\n…",
  getMessages: async () => [],
  writeTranscript: () => {},
  spawn: (cmd, args, env) => captured.push({ cmd, args, env }),
  execScript: () => "mock output",
};
```

---

## Using `buildWikiHooks` for Custom Sessions

If you're already managing your own `CopilotClient` session and only want the
wiki hooks (not the slash commands), use `buildWikiHooks` from
`src/sdk/attach-hooks.ts`:

```typescript
import { CopilotClient } from "@github/copilot-sdk";
import { buildWikiHooks } from "./.llm-wiki/dist/sdk/attach-hooks.js";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
  // ... your existing config ...
  hooks: buildWikiHooks({
    wikiRoot: ".llm-wiki",
    sessionId: "my-session-id",
  }),
});
```

`buildWikiHooks` returns all five hook handlers:
`onSessionStart`, `onUserPromptSubmitted`, `onPreToolUse`, `onPostToolUse`, `onSessionEnd`.

---

## Context Injection Details

At `sessionStart`, the wiki injects up to **23,000 characters** of context:

```
hot.md          ← top-5 hot articles, pre-assembled (max 5,000 chars)
daily/YYYY-MM-DD.md   ← today's session extractions (max 3,000 chars)
knowledge/index.md    ← full article catalog with wikilinks (max 15,000 chars)
```

The three sections are joined with `\n---\n`. If none of the files exist yet,
`null` is returned and no context is injected.

To adjust the limits, edit the constants in
`src/hooks/handlers/session-start.ts`:

```typescript
const HOT_LIMIT   = 5_000;
const DAILY_LIMIT = 3_000;
const INDEX_LIMIT = 15_000;
```

---

## Infinite Sessions

The wiki enables `infiniteSessions` with `backgroundCompactionThreshold: 0.8`.
When the context window reaches 80% capacity, the SDK automatically compacts
the conversation in the background without interrupting the session.

This is important for long coding sessions where the wiki buffer grows large.

---

## Slash Command Reference

All eight commands are available inside a Copilot session started with `wrapper.js`. See [Skills & Slash Commands](../SKILLS.md) for full documentation.

Quick reference:

```
/wiki-query <question>        Search the knowledge base
/wiki-flush [session-id]      Flush session and promote candidates
/wiki-lint                    Run quality checks
/wiki-report                  Print today's SPATE summary
/wiki-learn <area> <text>     Append a learning
/wiki-ingest <path>           Import an external file
/wiki-update                  Background compilation
/wiki-auto-flush              Internal flush alias
```

---

## Troubleshooting

**`wrapper.js` exits immediately:**
Run `node .llm-wiki/dist/wrapper.js` from the codebase root with `WIKI_ROOT=.llm-wiki` set, or run from inside `.llm-wiki/`.

**No context injected at session start:**
The `knowledge/` directory doesn't exist yet. Run `wiki init` then `wiki compile` after at least one session flush.

**Slash commands not appearing:**
The session config must be passed to `client.createSession()`. Verify `buildSessionConfig` is called and its return value is used.

**`execScript` fails:**
The `dist/` directory must exist. Run `npm run build` from inside `.llm-wiki/`.
