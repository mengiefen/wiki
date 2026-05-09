# GitHub Copilot SDK provider

`CopilotProvider` uses `@github/copilot-sdk` to drive headless Copilot
sessions as the wiki's LLM backend.

This is separate from `wrapper.ts`, which runs the full wiki session with
slash commands. `CopilotProvider` is what wiki scripts (compile, query, etc.)
use when they need an LLM call.

Two interaction modes are available:

- `complete()` — single shot via `session.sendAndWait()`
- `stream()` — event-driven via `session.send()` + `session.on()`, with
  automatic fallback to complete-then-emit when the SDK version is older

---

## Prerequisites

- Node.js ≥ 22
- `@github/copilot-sdk` installed:
  ```bash
  npm install @github/copilot-sdk
  ```
- A GitHub account with an active Copilot subscription

---

## Quick start

Minimal `wiki.config.json`:

```json
{
  "llm": {
    "provider": "copilot",
    "model": "gpt-4.1"
  }
}
```

Full example with all options:

```json
{
  "llm": {
    "provider": "copilot",
    "model": "gpt-4.1",
    "availableTools": ["GitHub_ReadFile", "GitHub_CreateFile"],
    "excludedTools": ["GitHub_DeleteFile"],
    "workingDirectory": "/path/to/project",
    "enableConfigDiscovery": true,
    "skillDirectories": [".github/skills"],
    "mcpServers": {
      "docs": {
        "type": "stdio",
        "command": "node",
        "args": ["./mcp/docs-server.js"]
      },
      "remote-api": {
        "type": "http",
        "url": "https://api.example.com/mcp",
        "headers": { "Authorization": "Bearer token" }
      }
    }
  }
}
```

---

## Capabilities

| Capability | Value | Notes |
|---|---|---|
| `streaming` | `true` | Native `session.on("assistant.message_delta")` when SDK ≥ 0.3.0 |
| `tools` | `false` | Tool calls are provider-managed; no `WikiTool` handler needed |
| `thinking` | `false` | Not exposed by the Copilot SDK |
| `vision` | `false` | Not wired yet |
| `modelListing` | `true` | `client.listModels()` returns `WikiModelInfo[]` |
| `caching` | `false` | Managed internally by the SDK |

---

## Provider options

### Model

```typescript
// wiki.config.json
{ "llm": { "model": "gpt-4.1" } }
```

Model is passed to `createSession({ model })` on each call.

---

### Tool control

`availableTools` is an allow-list. When set, only those tools are available
and `excludedTools` is ignored.

```typescript
availableTools?: string[]
// e.g. ["GitHub_ReadFile", "GitHub_CreateFile", "GitHub_UpdateFile"]
```

`excludedTools` is a deny-list. All other tools stay available.

```typescript
excludedTools?: string[]
// e.g. ["GitHub_DeleteFile", "GitHub_PushFiles"]
```

Common tool names in `@github/copilot-sdk`:
- `GitHub_ReadFile`, `GitHub_CreateFile`, `GitHub_UpdateFile`, `GitHub_DeleteFile`
- `GitHub_GetPullRequest`, `GitHub_CreatePullRequest`
- `GitHub_CreateIssue`, `GitHub_GetIssue`
- `GitHub_SearchCode`, `GitHub_SearchRepositories`
- `GitHub_RunWorkflow`
- `Terminal_RunCommand`

Tool names are case-sensitive. Use the exact form from the SDK docs.

---

### MCP servers

Injects MCP servers into the session. The Copilot agent calls their tools
directly, with no client-side handler required.

```typescript
mcpServers?: Record<string, CopilotMCPServerConfig>
```

Stdio (local process):
```typescript
mcpServers: {
  "local-docs": {
    type: "local",    // "stdio" is an alias; "local" is the canonical type
    command: "node",
    args: ["./mcp/docs.js"],
    env: { DOCS_PATH: "/project/docs" },
    cwd: "/project",
    tools: ["*"],     // enable all tools on this server
    timeout: 30_000   // optional: per-server request timeout in ms
  }
}
```

HTTP or SSE remote:
```typescript
mcpServers: {
  "remote-search": {
    type: "http",  // or "sse"
    url: "https://search.example.com/mcp",
    headers: { "X-API-Key": process.env.SEARCH_API_KEY },
    tools: ["search", "lookup"],  // only allow specific tools
    timeout: 10_000
  }
}
```

Config discovery merges `.mcp.json` or `.vscode/mcp.json` from the working
directory into `mcpServers` automatically:

```typescript
enableConfigDiscovery: true,
workingDirectory: "/path/to/project"
```

---

### Working directory, skills, and wiki root

```typescript
workingDirectory?: string   // Tool operations are relative to this. Default: process.cwd()
skillDirectories?: string[] // Load built-in skills from these directories
wikiRoot?: string           // Path to the wiki root (enables wiki index + compile resume injection)
```

When `wikiRoot` is set, every session automatically injects the wiki index,
project memory files, and any active compile resume snapshot as `additionalContext`.
See [Wiki context injection](#wiki-context-injection) below.

---

## Streaming

### Native streaming (SDK ≥ 0.3.0)

When `session.send()` and `session.on()` are available, `stream()` uses them.
The session is created with `streaming: true`. Events are bridged from SDK
callbacks to the `AsyncGenerator`:

```
session.send({ prompt })
  "assistant.message_delta"  →  text_delta
  "external_tool.requested"  →  tool_call_done  (client-registered tools only)
  "session.idle"             →  done signal
```

```typescript
for await (const event of provider.stream({ messages: [...] })) {
  switch (event.type) {
    case "text_delta":
      process.stdout.write(event.delta);
      break;
    case "tool_call_done":
      console.log("Tool:", event.toolCall.name, event.toolCall.arguments);
      break;
    case "done":
      console.log("Stop reason:", event.result.stopReason);
      break;
    case "error":
      console.error(event.result.errorMessage);
      break;
  }
}
```

### Fallback streaming

On older SDK versions without `send()` / `on()`, `stream()` calls
`sendAndWait()` and emits the complete text as a single `text_delta`.
Callers see the same event types either way.

### Non-streaming

```typescript
const result = await provider.complete({
  messages: [{ role: "user", content: "..." }]
});
console.log(result.text);
```

---

## Tool events

The Copilot SDK distinguishes two categories of tool execution:

**Provider-managed tools** (built-in and MCP server tools) run inside the agent.
The SDK emits `"tool.execution_start"` and `"tool.execution_complete"` for these.
You can observe them, but the agent handles execution. No client response is needed.

**Client-registered external tools** (added via `defineTool()`) run in the client
process. The SDK emits `"external_tool.requested"` when the agent wants to call
one of these, and the client must respond via `session.respondToExternalTool()`.
The provider converts this event to a `tool_call_done` stream event:

```typescript
{
  type: "tool_call_done",
  contentIndex: number,
  toolCall: {
    type: "tool_call",
    id: string,       // toolCallId from the SDK event
    name: string,     // toolName
    arguments: Record<string, unknown>
  },
  partial: PromptResult
}
```

The final `done` event's `result.content` includes all tool calls as
`WikiToolCall` blocks alongside text. `result.stopReason` is `"tool_use"`
when there were tool calls but no text in the response.

---

## Model listing

```typescript
const models = await provider.listModels();
// [
//   { id: "gpt-4.1", name: "GPT-4.1", contextWindow: 128000, input: ["text"] },
//   { id: "gpt-4o", name: "GPT-4o", contextWindow: 128000, input: ["text","image"] },
// ]
```

`listModels()` starts and stops the SDK client on its own, so it's safe to
call without an open session.

---

## Wiki context injection

When `wikiRoot` is set, every `createSession` call receives an `onSessionStart`
hook that builds an `additionalContext` block containing three sections:

| Section | Content | Cap |
|---|---|---|
| `=== WIKI INDEX ===` | `knowledge/index.md` | 32 KB |
| `=== PROJECT MEMORY ===` | Convention files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Copilot instructions) | 3 results |
| `=== COMPILE RESUME ===` | XML resume snapshot from `.llm-wiki-session.db` | Only injected when an incomplete compile session exists |

```typescript
new CopilotProvider({
  wikiRoot: ".llm-wiki",
  availableTools: ["GitHub_ReadFile"],
})
```

The compile resume snapshot lets the agent pick up a long `wiki compile` run
after context-window compaction without starting from scratch. See
[Session Persistence](../SESSION-PERSISTENCE.md) for full details.

The `=== COMPILE RESUME ===` section is omitted when:
- No compile session exists for `wikiRoot`
- The last session completed normally
- `better-sqlite3` is not installed

---

## Usage in code

```typescript
import { CopilotProvider } from "./.llm-wiki/dist/lib/providers/copilot-provider.js";

const provider = new CopilotProvider({
  availableTools: ["GitHub_ReadFile", "GitHub_SearchCode"],
  mcpServers: {
    "project-docs": { type: "stdio", command: "node", args: ["./mcp/docs.js"] }
  },
  workingDirectory: process.cwd(),
  enableConfigDiscovery: true,
});

for await (const event of provider.stream({
  messages: [{ role: "user", content: "Find all files that import from auth.ts" }]
})) {
  if (event.type === "text_delta") process.stdout.write(event.delta);
  if (event.type === "tool_call_done") console.log("Tool:", event.toolCall.name);
  if (event.type === "done") console.log("\nStop:", event.result.stopReason);
}
```

---

## Testing without real Copilot

Minimal fake for `complete()`:

```typescript
import type { CopilotClientLike, CopilotSessionLike } from "./copilot-provider.js";

const fakeSession: CopilotSessionLike = {
  sendAndWait: async () => ({ data: { content: "wiki answer" } }),
  disconnect: async () => {},
};

const fakeClient: CopilotClientLike = {
  start: async () => {},
  stop: async () => {},
  createSession: async () => fakeSession,
};

const provider = new CopilotProvider({ clientFactory: () => fakeClient });
```

Fake with native streaming events:

```typescript
const fakeSession: CopilotSessionLike = {
  sendAndWait: async () => ({ data: { content: "" } }),
  disconnect: async () => {},
  send: async () => {
    setImmediate(() => {
      handlers["assistant.message_delta"]?.forEach(h =>
        h({ type: "assistant.message_delta", data: { deltaContent: "streaming text" } })
      );
      handlers["session.idle"]?.forEach(h => h({ type: "session.idle" }));
    });
    return "req-1";
  },
  on: (eventType, handler) => {
    handlers[eventType] ??= [];
    handlers[eventType].push(handler);
    return () => { handlers[eventType] = handlers[eventType].filter(h2 => h2 !== handler); };
  },
};
```

---

## Troubleshooting

**No Copilot subscription.** The SDK authenticates via `gh auth login`. Make
sure your GitHub account has an active Copilot subscription.

**`sendAndWait()` timeout.** Default is 300 seconds. Pass `timeoutMs` in
`PromptCallOptions` to change it.

**`session.on` not available.** Your SDK is older than 0.3.0 and doesn't
support native streaming. The provider falls back automatically. Upgrade to get
real streaming.

**MCP server won't connect.** Try `enableConfigDiscovery: false` to rule out
conflicts with `.mcp.json`. Verify the server process starts cleanly on its own.

**Tool not found.** Names are case-sensitive:
`"GitHub_ReadFile"` not `"github_read_file"`.
