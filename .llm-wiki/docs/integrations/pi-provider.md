# Pi Coding Agent integration

`PiProvider` wraps `@mariozechner/pi-coding-agent` to run Pi sessions as the
wiki's LLM backend. Pi is a minimal agentic coding harness by Mario Zechner
that supports multiple LLM backends (Anthropic, OpenAI, Google, etc.) via a
unified subscription event model.

Pi exposes thinking as a built-in concept, which makes it a good fit for tasks
that need deep reasoning or multi-step analysis.

---

## Prerequisites

- Node.js ≥ 22
- Pi packages installed:
  ```bash
  npm install @mariozechner/pi-coding-agent @mariozechner/pi-ai
  ```
- API key for the underlying LLM provider (Anthropic, OpenAI, etc.)

---

## Quick start

Minimal `wiki.config.json`:

```json
{
  "llm": {
    "provider": "pi",
    "model": "claude-sonnet-4-5",
    "piProvider": "anthropic"
  }
}
```

Full example:

```json
{
  "llm": {
    "provider": "pi",
    "model": "claude-opus-4-5",
    "piProvider": "anthropic",
    "apiKey": "${ANTHROPIC_API_KEY}",
    "thinkingLevel": "high",
    "noTools": "builtin",
    "tools": ["read", "bash"],
    "cwd": "/path/to/project",
    "timeoutMs": 120000
  }
}
```

---

## Capabilities

| Capability | Value | Notes |
|---|---|---|
| `streaming` | `true` | Yields `text_delta` events from `message_update` events |
| `tools` | `true` | `toolCall` blocks surface as `WikiToolCall` in agent_end messages |
| `thinking` | `true` | Pi's `ThinkingLevel` maps from `PromptCallOptions.thinking` |
| `vision` | `false` | Not wired in this implementation |
| `modelListing` | `false` | Requires disk-based model registry with API keys |
| `caching` | `false` | Managed internally by Pi |

---

## Provider options

### Model and backend

```typescript
piProvider?: string  // Underlying LLM provider. Default: "anthropic"
model?: string       // Model ID within piProvider. Default: "claude-sonnet-4-5"
apiKey?: string      // Runtime API key forwarded to Pi's AuthStorage
```

Pi supports multiple backends. The `piProvider` maps to Pi's provider IDs:

| `piProvider` | Models |
|---|---|
| `"anthropic"` | `claude-opus-4-5`, `claude-sonnet-4-5`, `claude-haiku-4-5` |
| `"openai"` | `gpt-4o`, `gpt-4.1`, `o3-mini` |
| `"google"` | `gemini-2.5-pro`, `gemini-2.5-flash` |
| `"xai"` | `grok-3`, `grok-3-mini` |

Model resolution order:
1. `PromptCallOptions.model` (per-call override)
2. `PiProviderOptions.model`
3. `"claude-sonnet-4-5"` (built-in default)

---

### Thinking levels

Pi's thinking support maps from `PromptCallOptions.thinking`:

```typescript
thinkingLevel?: string  // default thinking level for all calls
// One of: "off" | "minimal" | "low" | "medium" | "high" | "xhigh"
```

Mapping from `PromptCallOptions.thinking`:

| `callOpts.thinking` | Pi thinking level |
|---|---|
| `undefined` | Uses `PiProviderOptions.thinkingLevel` (or `"low"`) |
| `"none"` | `"off"` |
| `"low"` | `"low"` |
| `"medium"` | `"medium"` |
| `"high"` | `"high"` |

When thinking is active, the provider emits `thinking_delta` events in
streaming mode and includes `thinking` blocks in `PromptResult.content`.

```typescript
for await (const event of provider.stream({ messages: [...] })) {
  if (event.type === "thinking_delta") {
    console.log("Thinking:", event.delta);  // Pi's internal reasoning
  } else if (event.type === "text_delta") {
    process.stdout.write(event.delta);
  }
}
```

---

### Tool control

`noTools` disables Pi's built-in tools:

```typescript
noTools?: "all" | "builtin"
// "all"     — disable every tool
// "builtin" — disable only file-system and shell tools
//              (leaves any dynamically-registered tools active)
```

`tools` is an explicit list of built-in tool names to enable:

```typescript
tools?: string[]
// e.g. ["read", "bash"] — enable only read and bash
```

When `tools` is set, it takes precedence over `noTools`. The session starts
with only the listed tools active.

Common Pi built-in tool names:
- `"read"` — read files
- `"write"` — write/create files
- `"edit"` — apply patches
- `"bash"` — run shell commands
- `"list"` — list directory contents
- `"search"` — search in files (grep-like)

Read-only agent:
```typescript
{ noTools: "all", tools: ["read", "list", "search"] }
```

Write-enabled agent:
```typescript
{ tools: ["read", "write", "edit", "bash"] }
```

No tools (prompt-only):
```typescript
{ noTools: "all" }
```

---

### Working directory and timeout

```typescript
cwd?: string       // Working directory for the Pi session. Default: process.cwd()
timeoutMs?: number // Idle timeout applied to session.prompt(). Default: no timeout
```

---

## Tool use in results

When Pi calls tools, `toolCall` blocks from `agent_end` messages surface as
`WikiToolCall` entries in `PromptResult.content`:

```typescript
const result = await provider.complete({ messages: [{ role: "user", content: "list src/" }] });

for (const block of result.content) {
  if (block.type === "text") {
    console.log("Text:", block.text);
  } else if (block.type === "tool_call") {
    console.log("Tool:", block.name, block.arguments);
    // e.g. { name: "list", arguments: { path: "src/" } }
  }
}
```

In streaming mode, `tool_call_done` events are emitted for each tool call:

```typescript
for await (const event of provider.stream({ messages: [...] })) {
  if (event.type === "tool_call_done") {
    console.log("Tool used:", event.toolCall.name, event.toolCall.arguments);
  }
}
```

---

## Pi's event model

Pi uses a subscription-based session model. `PiProvider` abstracts this behind
the standard `WikiLLMProvider` interface:

```
PiProvider.stream()
  ↓ creates session via PiSessionFactory
  ↓ session.subscribe(listener)
  ↓ session.prompt(text)
  ↓
  PiAgentSessionEvent:
    "message_update" → assistantMessageEvent
      "text_delta"      → text_delta WikiStreamEvent
      "thinking_delta"  → thinking_delta WikiStreamEvent
    "agent_end"       → done WikiStreamEvent
      messages[].toolCall blocks → tool_call_done WikiStreamEvents
```

---

## Multi-provider examples

Anthropic with extended thinking:

```json
{
  "llm": {
    "provider": "pi",
    "piProvider": "anthropic",
    "model": "claude-opus-4-5",
    "thinkingLevel": "xhigh",
    "tools": ["read", "bash"],
    "timeoutMs": 180000
  }
}
```

OpenAI without tools:

```json
{
  "llm": {
    "provider": "pi",
    "piProvider": "openai",
    "model": "gpt-4o",
    "noTools": "all"
  }
}
```

Google Gemini via Pi:

```json
{
  "llm": {
    "provider": "pi",
    "piProvider": "google",
    "model": "gemini-2.5-pro",
    "thinkingLevel": "medium",
    "tools": ["read", "search"]
  }
}
```

---

## Programmatic usage

```typescript
import { PiProvider } from "./.llm-wiki/dist/lib/providers/pi-provider.js";

const provider = new PiProvider({
  piProvider: "anthropic",
  model: "claude-opus-4-5",
  thinkingLevel: "high",
  tools: ["read", "bash", "search"],
  cwd: process.cwd(),
  timeoutMs: 120_000,
});

// Streaming with thinking
for await (const event of provider.stream({
  messages: [{ role: "user", content: "Trace how the auth flow works end-to-end." }]
})) {
  switch (event.type) {
    case "thinking_delta":
      process.stderr.write(event.delta);  // Log thinking separately
      break;
    case "text_delta":
      process.stdout.write(event.delta);
      break;
    case "tool_call_done":
      console.log("\n[Tool]", event.toolCall.name, event.toolCall.arguments);
      break;
    case "done":
      console.log("\nDone. Stop reason:", event.result.stopReason);
      break;
  }
}
```

---

## Testing without real Pi calls

Inject a fake `sessionFactory`:

```typescript
import type { PiSessionFactory, PiSessionLike, PiAgentSessionEvent } from "./pi-provider.js";

const fakeSessionFactory: PiSessionFactory = async () => {
  const listeners: Array<(e: PiAgentSessionEvent) => void> = [];

  const session: PiSessionLike = {
    subscribe(listener) {
      listeners.push(listener);
      return () => { listeners.splice(listeners.indexOf(listener), 1); };
    },
    async prompt(_text) {
      listeners.forEach(l => l({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "hello from Pi" }
      }));
      listeners.forEach(l => l({
        type: "agent_end",
        messages: [{
          role: "assistant",
          content: [{ type: "text", text: "hello from Pi" }],
          stopReason: "stop",
          usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15 }
        }]
      }));
    },
    dispose() {},
  };

  return session;
};

const provider = new PiProvider({ sessionFactory: fakeSessionFactory });
```

---

## Troubleshooting

**`@mariozechner/pi-coding-agent` not found.** Install both packages:
```bash
npm install @mariozechner/pi-coding-agent @mariozechner/pi-ai
```

**API key error.** Pi reads API keys from its AuthStorage on disk. Pass
`apiKey` in `PiProviderOptions` to override without touching the disk config.

**Thinking not working.** Check that `piProvider` supports extended thinking.
For Anthropic, `claude-opus-4-5` and `claude-sonnet-4-5` support `thinkingLevel`
up to `"xhigh"`. OpenAI models may not support all thinking levels.

**`noTools` has no effect when `tools` is set.** `tools` takes precedence.
To disable all tools, use `noTools: "all"` without setting `tools`.

**Session hangs.** For long-running analysis tasks, set `timeoutMs` to
120,000–300,000 ms. Without a timeout, a stalled Pi session will block forever.
