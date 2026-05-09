# Claude Code agent SDK

`ClaudeCodeProvider` uses `@anthropic-ai/claude-agent-sdk` to run the Claude
Code agentic loop as the wiki's LLM backend. This is not a direct API call; it
drives the full agent process, giving the model access to file tools (Read,
Write, Edit), shell (Bash), web search, and any MCP servers you configure.

---

## Prerequisites

- Node.js ≥ 22
- Claude Code CLI installed and authenticated:
  ```bash
  npm install -g @anthropic-ai/claude-code
  claude login
  ```
- `@anthropic-ai/claude-agent-sdk` (installed with `@anthropic-ai/claude-code`,
  or separately):
  ```bash
  npm install @anthropic-ai/claude-agent-sdk
  ```

---

## Quick start

Minimal `wiki.config.json`:

```json
{
  "llm": {
    "provider": "claude_code",
    "model": "claude-sonnet-4-5"
  }
}
```

Full example with all options:

```json
{
  "llm": {
    "provider": "claude_code",
    "model": "claude-opus-4-5",
    "permissionMode": "bypassPermissions",
    "maxTurns": 20,
    "cwd": "/path/to/project",
    "additionalDirectories": ["/shared/docs"],
    "allowedTools": ["Read", "Write", "Bash", "WebSearch"],
    "disallowedTools": ["WebFetch"],
    "tools": { "type": "preset", "preset": "claude_code" },
    "includePartialMessages": true,
    "mcpServers": {
      "docs-server": {
        "command": "node",
        "args": ["./mcp/docs-server.js"]
      },
      "remote-api": {
        "type": "http",
        "url": "https://api.example.com/mcp"
      }
    }
  }
}
```

---

## Capabilities

| Capability | Value | Notes |
|---|---|---|
| `streaming` | `true` | Yields `text_delta` events as assistant turns arrive |
| `tools` | `true` | `tool_use` blocks appear as `WikiToolCall` in content |
| `thinking` | `false` | Not exposed through the Agent SDK message stream |
| `vision` | `false` | Not wired yet |
| `modelListing` | `false` | SDK does not expose model listing |
| `caching` | `false` | Managed internally by the SDK |

---

## Provider options

All options work in `wiki.config.json` under `llm.*` and in the constructor
when using the provider directly in code.

### Model

```typescript
model?: string  // default: "claude-sonnet-4-5"
```

Resolution order per call:
1. `options.model` in `PromptCallOptions` (per-call override)
2. `ClaudeCodeProviderOptions.model` (from `wiki.config.json`)
3. `"claude-sonnet-4-5"`

---

### Permission mode

```typescript
permissionMode?: "default" | "acceptEdits" | "bypassPermissions" | "dontAsk" | "plan" | "auto"
// default: "bypassPermissions"
```

Controls whether the agent asks permission before each tool call.
`"bypassPermissions"` is the right default for headless/scripted use.

The SDK requires `allowDangerouslySkipPermissions: true` alongside
`"bypassPermissions"`. The provider sets this automatically, so you don't
have to remember it. These two configs behave identically:

```typescript
new ClaudeCodeProvider({ permissionMode: "bypassPermissions" })
new ClaudeCodeProvider({ permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true })
```

For supervised interactive sessions:
```typescript
new ClaudeCodeProvider({ permissionMode: "default" })
```

---

### Tool control

Three options work together to shape what the agent can call.

`allowedTools` — approve these tools without prompting:
```typescript
allowedTools?: string[]
// e.g. ["Read", "Write", "Bash", "WebSearch", "TodoRead", "TodoWrite"]
```

`disallowedTools` — remove these from the agent's context entirely:
```typescript
disallowedTools?: string[]
// e.g. ["WebFetch", "computer"]
```

`tools` — the base set of built-in tools loaded at session start:
```typescript
tools?: string[] | { type: "preset"; preset: "claude_code" }
// [] disables all built-ins
// { type: "preset", preset: "claude_code" } loads the full Claude Code set (default)
// string[] — explicit list of built-in tool names to load
```

Some useful combinations:
```typescript
// Read-only: can read files, no writes or shell
{ allowedTools: ["Read", "WebSearch", "TodoRead"], disallowedTools: ["Write", "Edit", "Bash"] }

// Shell-heavy
{ tools: { type: "preset", preset: "claude_code" }, allowedTools: ["Bash", "Read", "Write"] }

// MCP-only: disable all built-ins, let MCP servers provide everything
{ tools: [] }
```

---

### MCP servers

Pass MCP servers directly into the agent process. The agent calls their tools
with no client-side handler needed.

```typescript
mcpServers?: Record<string, ClaudeCodeMcpServerConfig>
```

Stdio (local process):
```typescript
mcpServers: {
  "my-server": {
    command: "node",
    args: ["./mcp/server.js"],
    env: { API_KEY: process.env.MY_API_KEY }
  }
}
```

SSE remote:
```typescript
mcpServers: {
  "remote-sse": {
    type: "sse",
    url: "https://mcp.example.com/sse",
    headers: { Authorization: "Bearer token" }
  }
}
```

HTTP remote:
```typescript
mcpServers: {
  "remote-http": {
    type: "http",
    url: "https://mcp.example.com",
    headers: { "X-API-Key": "key" }
  }
}
```

Multiple servers can run at the same time. Key names are arbitrary strings
the SDK uses to identify each server internally.

---

### Session continuity

The SDK supports resuming a previous session. The `session_id` from a result
comes back in `PromptResult.metadata`:

```typescript
const result = await provider.complete({ messages: [...] });
const sessionId = result.metadata?.sessionId as string;

// Resume on the next call
const continued = await provider.complete(
  { messages: [...] },
  { metadata: { sessionId } }
);
```

---

### Other options

```typescript
cwd?: string           // Working directory. Default: process.cwd()
maxTurns?: number      // Max agentic loop turns. Default: 10
timeoutMs?: number     // Abort timeout in ms. Default: none
includePartialMessages?: boolean  // Emit SDKPartialAssistantMessage events during streaming
additionalDirectories?: string[]  // Extra directories the agent can access
wikiRoot?: string      // Path to the wiki root (enables wiki index + compile resume injection)
```

---

### Wiki context injection

When `wikiRoot` is set, three blocks are prepended to the system prompt on
every call:

| Block | Content | Cap |
|---|---|---|
| `=== WIKI INDEX ===` | `knowledge/index.md` | 32 KB |
| `=== PROJECT MEMORY ===` | `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Copilot instructions | 3 results |
| `=== COMPILE RESUME ===` | XML snapshot from `.llm-wiki-session.db` | Only when an incomplete compile session exists |

```json
{
  "llm": {
    "provider": "claude_code",
    "model": "claude-sonnet-4-5",
    "wikiRoot": ".llm-wiki"
  }
}
```

The compile resume snapshot lets the agent continue a `wiki compile` run
interrupted by context-window compaction. See
[Session Persistence](../SESSION-PERSISTENCE.md) for full details.

## Reading tool calls from results

When the agent calls a tool, `tool_use` blocks show up as `WikiToolCall` entries
in `PromptResult.content` alongside text blocks:

```typescript
const result = await provider.complete({
  messages: [{ role: "user", content: "search src/" }]
});

for (const block of result.content) {
  if (block.type === "text") {
    console.log("Text:", block.text);
  } else if (block.type === "tool_call") {
    console.log("Tool:", block.name, block.arguments);
    // e.g. { name: "Bash", arguments: { command: "grep -r foo src/" } }
  }
}
```

In streaming mode, `tool_call_done` events arrive as the agent works:

```typescript
for await (const event of provider.stream({
  messages: [{ role: "user", content: "list files" }]
})) {
  if (event.type === "text_delta") {
    process.stdout.write(event.delta);
  } else if (event.type === "tool_call_done") {
    console.log("Tool:", event.toolCall.name, event.toolCall.arguments);
  } else if (event.type === "done") {
    console.log("Final:", event.result.text);
  }
}
```

---

## Usage in code

```typescript
import { ClaudeCodeProvider } from "./.llm-wiki/dist/lib/providers/claude-code-provider.js";

const provider = new ClaudeCodeProvider({
  model: "claude-opus-4-5",
  permissionMode: "bypassPermissions",
  allowedTools: ["Read", "Bash", "WebSearch"],
  mcpServers: {
    "docs": { command: "node", args: ["./mcp/docs.js"] }
  },
  additionalDirectories: ["/shared/docs"],
  maxTurns: 15,
  includePartialMessages: true,
});

// One-shot
const result = await provider.complete({
  messages: [{ role: "user", content: "Summarise the architecture of this codebase." }]
});
console.log(result.text);

// Streaming
for await (const event of provider.stream({
  messages: [{ role: "user", content: "Find all TODO comments in src/" }]
})) {
  if (event.type === "text_delta") process.stdout.write(event.delta);
}
```

---

## Testing without the real SDK

Pass a `clientFactory` to avoid hitting the real Claude Code process in tests:

```typescript
import type { ClaudeCodeClientLike, ClaudeCodeResultMessage } from "./claude-code-provider.js";

const fakeClient: ClaudeCodeClientLike = {
  query() {
    return (async function* () {
      yield { type: "assistant", message: { content: [{ type: "text", text: "hello" }] } };
      yield {
        type: "result", subtype: "success", is_error: false,
        result: "hello", session_id: "s1", total_cost_usd: 0,
        usage: { input_tokens: 5, output_tokens: 10 },
      } satisfies ClaudeCodeResultMessage;
    })();
  },
};

const provider = new ClaudeCodeProvider({
  clientFactory: () => Promise.resolve(fakeClient),
});
```

---

## Troubleshooting

**`claude login` required.** Run it once. Credentials go to `~/.claude/`.

**`bypassPermissions` type error in custom code.** Add
`allowDangerouslySkipPermissions: true` explicitly; the provider cannot add it
for you outside its own `buildQuery` path.

**`maxTurns` exceeded.** The agent hit the turn limit before finishing. Raise
`maxTurns` (default: 10) for complex multi-step tasks.

**MCP server not connecting.** The SDK tries to start MCP servers when the
session opens. Check that `command` is on `PATH` and the server process doesn't
crash on startup. Add `env: { DEBUG: "mcp:*" }` to see what's happening.
