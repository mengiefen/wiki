# Context7 Raw Docs: /github/copilot-sdk
**Topic queried:** TypeScript CopilotClient createSession sendAndWait start stop disconnect hooks onSessionStart
**Current version in package.json:** ^0.3.0
**Source:** https://github.com/github/copilot-sdk

---

### Quick Start: Client + Session + sendAndWait

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
    model: "gpt-4.1",
    onPermissionRequest: approveAll, // REQUIRED
});

const response = await session.sendAndWait(
    { prompt: "Hello!" },
    300_000,  // timeout ms — SDK default 60s is too short for compile prompts
);

console.log(response?.data.content);

await session.disconnect();
await client.stop();
```

### Session with onSessionStart hook (wiki-index injection)

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";

const client = new CopilotClient();
const session = await client.createSession({
    model: "gpt-4.1",
    onPermissionRequest: approveAll,
    hooks: {
        onSessionStart: async (input, invocation) => {
            // inject additional context at session start
            return {
                additionalContext: "Project uses TypeScript and React.",
            };
        },
    },
});
```

### Full hooks reference (TypeScript)

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";

const client = new CopilotClient();
const session = await client.createSession({
    model: "gpt-4.1",
    onPermissionRequest: approveAll,
    hooks: {
        onSessionStart: async (input, invocation) => {
            console.log(`Session started in: ${input.cwd}`);
            return { additionalContext: "Project uses TypeScript and React." };
        },
        onPreToolUse: async (input, invocation) => {
            console.log(`Tool called: ${input.toolName}`);
            return { permissionDecision: "allow" };
        },
        onPostToolUse: async (input, invocation) => {
            console.log(`Tool result: ${JSON.stringify(input.toolResult)}`);
            return null;
        },
        onUserPromptSubmitted: async (input, invocation) => {
            if (input.prompt.startsWith("/fix")) {
                return { modifiedPrompt: "Find and fix all errors in the current file" };
            }
            return null;
        },
        onSessionEnd: async (input, invocation) => {
            console.log(`Session ended: ${input.reason}`);
        },
    },
});
```

### onSessionStart hook signature

```typescript
type SessionStartHandler = (
  input: SessionStartHookInput,   // { timestamp, cwd, source, initialPrompt? }
  invocation: HookInvocation      // { sessionId }
) => Promise<SessionStartHookOutput | null | undefined>;

// Output shape
// { additionalContext?: string; modifiedConfig?: object }
```

### Event-based pattern (streaming)

```typescript
const done = new Promise<void>((resolve) => {
    session.on("assistant.message", (event) => {
        console.log(event.data.content);
    });
    session.on("session.idle", () => { resolve(); });
});

await session.send({ prompt: "What is 2+2?" });
await done;
await session.disconnect();
await client.stop();
```

### Key implementation notes for CopilotProvider
- `client.start()` / `client.stop()` manage CLI process lifecycle — always pair in try/finally
- `sendAndWait` second arg is timeout in **milliseconds** (default 60 000 = too short)
- `approveAll` is **required** as `onPermissionRequest` — cannot be omitted
- The wiki-index injection (`additionalContext` via `onSessionStart`) currently lives in
  `src/lib/copilot.ts` and must move into `CopilotProvider`
- Load `@github/copilot-sdk` lazily (`await import(...)`) so the module loads even when
  the package is not installed


---

## Streaming Sessions

```typescript
const session = await client.createSession({
  model: 'gpt-4.1',
  streaming: true,            // enable streaming responses
  onPermissionRequest: approveAll,
});
// Use `await using` (TS 5.2+) for auto-disconnect:
await using session2 = await client.createSession({
  model: 'gpt-4.1',
  onPermissionRequest: approveAll,
});
```

---

## Error Handling with `onErrorOccurred` Hook

```typescript
const session = await client.createSession({
  onPermissionRequest: approveAll,
  hooks: {
    onErrorOccurred: async (input) => {
      // input.errorContext: "model_call" | "tool_execution" | ...
      // input.recoverable: boolean
      if (input.recoverable && input.errorContext === 'model_call') {
        return { errorHandling: 'retry', retryCount: 3, userNotification: 'Retrying…' };
      }
      return { errorHandling: 'abort', userNotification: `Error: ${input.error}` };
    },
  },
});
```

Retry logic is built into the hook — no external retry library needed.  
Rate-limit pattern: check `input.error.includes('rate')` and return `{ errorHandling: 'retry', retryCount: 3 }`.

---

## Models — List & Switch

```typescript
// List available models at client level
const models = await client.listModels();

// Specify model at session creation
const session = await client.createSession({ model: 'gpt-4.1', onPermissionRequest: approveAll });

// Switch model mid-session
await session.setModel('claude-sonnet-4-5');
// or via RPC:
await session.rpc.model.switchTo('claude-sonnet-4-5');

// Query current model
const current = await session.rpc.model.getCurrent();
```

Custom model list (BYOK pattern):

```typescript
const client = new CopilotClient({
  onListModels: () => [
    {
      id: 'my-custom-model',
      name: 'My Custom Model',
      capabilities: {
        supports: { vision: false, reasoningEffort: false },
        limits: { max_context_window_tokens: 128_000 },
      },
    },
  ],
});
```

---

## Full Session Lifecycle Hooks Reference

```typescript
hooks: {
  onSessionStart:        async (input) => ({ additionalContext: '...' }),
  onPreToolUse:          async (input) => ({ permissionDecision: 'allow' }),
  onPostToolUse:         async (input) => ({ additionalContext: '...' }),
  onUserPromptSubmitted: async (input) => ({ modifiedPrompt: '...' }),
  onErrorOccurred:       async (input) => ({ errorHandling: 'retry', retryCount: 3 }),
  onSessionEnd:          async (input) => { console.log('ended:', input.reason); },
}
```
