# Gemini CLI provider

`GeminiCliProvider` wraps the `gemini` CLI binary in headless subprocess mode
(`--output-format stream-json`). It parses the NDJSON stream and exposes the
same `WikiLLMProvider` interface as all other providers.

Unlike the direct `gemini` provider (which uses `@google/genai` SDK), this one
reuses whatever auth you've already configured (`gemini login`), can drive the
CLI's built-in agentic loop, and supports all CLI flags including sandboxing,
policies, and MCP server allow-lists.

---

## Prerequisites

- Node.js ≥ 22
- Gemini CLI installed and authenticated:
  ```bash
  npm install -g @google/gemini-cli   # or: brew install gemini-cli
  gemini                               # interactive OAuth login once
  ```
- Or set `GEMINI_API_KEY` to skip OAuth.

---

## Quick start

Minimal `wiki.config.json`:

```json
{
  "llm": {
    "provider": "gemini_cli",
    "model": "gemini-2.5-flash"
  }
}
```

Full agentic example:

```json
{
  "llm": {
    "provider": "gemini_cli",
    "model": "gemini-2.5-pro",
    "approvalMode": "yolo",
    "allowedMcpServerNames": ["docs-server", "search-server"],
    "extensions": ["git", "shell"],
    "includeDirectories": ["/shared/docs"],
    "sandbox": false,
    "timeoutMs": 120000
  }
}
```

---

## Capabilities

| Capability | Value | Notes |
|---|---|---|
| `streaming` | `true` | Yields `text_delta` events from NDJSON delta lines |
| `tools` | `false` | Gemini CLI manages its own tool set |
| `thinking` | `false` | Not surfaced in `stream-json` output |
| `vision` | `false` | Not wired in this implementation |
| `modelListing` | `false` | CLI does not expose model listing via subprocess |
| `caching` | `false` | Managed internally by the CLI |

---

## Provider options

### Model

```typescript
model?: string  // default: "gemini-2.5-flash"
```

Passed as `-m <model>` to the CLI. Model resolution order:
1. `PromptCallOptions.model` (per-call override)
2. `GeminiCliProviderOptions.model`
3. `"gemini-2.5-flash"` (built-in default)

Available models: `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-2.0-flash`,
`gemini-1.5-pro`. Check `gemini --help` for the current list.

---

### Approval mode

```typescript
approvalMode?: "default" | "auto_edit" | "yolo" | "plan"
```

Controls how the CLI handles tool-use approvals. Passed as
`--approval-mode <mode>`. When set, the legacy `-y` flag is omitted.

| Mode | Behaviour |
|---|---|
| `"default"` | Interactive approval for each tool use |
| `"auto_edit"` | Auto-approve edits but confirm destructive actions |
| `"yolo"` | Approve everything automatically |
| `"plan"` | Show planned actions, require manual approval before executing |

When `approvalMode` is not set, the legacy `-y` flag is used (approve all).

---

### Sandboxing and policy

```typescript
sandbox?: boolean     // Enable --sandbox (process-level sandboxing)
policy?: string       // Path to a policy file. Passed as --policy <path>
adminPolicy?: string  // Admin-level policy. Passed as --admin-policy <path>
```

Policy files are YAML/JSON files that restrict what the agent may do
(e.g. block file writes outside a certain directory). See the Gemini CLI
documentation for the policy file format.

---

### MCP servers

The Gemini CLI connects to MCP servers configured in `~/.gemini/settings.json`,
not via a CLI flag. `allowedMcpServerNames` controls which already-configured
servers the agent is allowed to use in a given session.

Step 1: configure servers in `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "docs-server": {
      "command": "node",
      "args": ["./mcp/docs-server.js"],
      "cwd": "/project"
    },
    "search-server": {
      "url": "https://search.example.com/mcp"
    }
  }
}
```

Step 2: allow specific servers per session:

```typescript
allowedMcpServerNames?: string[]
// Passed as --allowed-mcp-server-names docs-server,search-server
```

```json
{
  "llm": {
    "provider": "gemini_cli",
    "allowedMcpServerNames": ["docs-server", "search-server"]
  }
}
```

`allowedMcpServerNames` is a filter on already-configured servers. It does not
configure new servers. All MCP server definitions must exist in
`~/.gemini/settings.json` (or the project-local equivalent).

---

### CLI extensions

```typescript
extensions?: string[]
// Passed as --extensions ext1,ext2,...
```

CLI extensions add capabilities to the Gemini CLI agent. Built-in extensions
include `git`, `shell`, `filesystem`. Run `gemini --list-extensions` to see
what's available.

---

### Session continuity

```typescript
resume?: "latest" | string | number
// --resume latest  → resume the most recent session
// --resume 3       → resume session index 3
// --resume <uuid>  → resume by session UUID

sessionId?: string
// --session-id <id>  → assign an explicit ID to this session
```

---

### Directory context

```typescript
includeDirectories?: string[]
// Each entry produces: --include-directories <dir>
// Adds directories to the agent's file context
```

---

### Wiki context injection

```typescript
wikiRoot?: string
// Path to the wiki root directory (e.g. ".llm-wiki" or "/project/.llm-wiki")
// When set, three blocks are prepended to the system prompt on every call:
//   1. === WIKI INDEX ===        knowledge/index.md (capped at 32 KB)
//   2. === PROJECT MEMORY ===    CLAUDE.md, AGENTS.md, GEMINI.md, etc. (3 results)
//   3. === COMPILE RESUME ===    XML snapshot from .llm-wiki-session.db
//                                (only when an incomplete compile session exists)
```

```json
{
  "llm": {
    "provider": "gemini_cli",
    "model": "gemini-2.5-pro",
    "wikiRoot": ".llm-wiki"
  }
}
```

The compile resume snapshot lets the agent continue a `wiki compile` run that
was interrupted by context-window compaction. See
[Session Persistence](../SESSION-PERSISTENCE.md) for full details.

---

### Environment and binary path

```typescript
geminiPath?: string  // Path to the gemini binary. Default: "gemini" (uses PATH)
cwd?: string         // Working directory for the subprocess
timeoutMs?: number   // Idle timeout in ms. Default: no timeout
env?: Record<string, string | undefined>  // Extra env vars (e.g. GEMINI_API_KEY)
```

---

## CLI invocation

The provider builds a CLI command equivalent to:

```bash
# Without approvalMode (legacy)
gemini -p "<prompt>" -m <model> --output-format stream-json -y --skip-trust [flags...]

# With approvalMode
gemini -p "<prompt>" -m <model> --output-format stream-json --approval-mode <mode> --skip-trust [flags...]
```

Additional flags appended after core flags:
```
--sandbox                              (if sandbox: true)
--policy <path>                        (if policy set)
--admin-policy <path>                  (if adminPolicy set)
--allowed-mcp-server-names a,b,c       (if allowedMcpServerNames set)
--extensions ext1,ext2                 (if extensions set)
--resume <value>                       (if resume set)
--session-id <id>                      (if sessionId set)
--include-directories <dir>            (one per entry in includeDirectories)
```

---

## NDJSON stream format

The CLI emits one JSON object per line. The full set of event types from
`--output-format stream-json` (per official Gemini CLI headless docs):

```jsonl
{"type":"init","session_id":"abc123","model":"gemini-2.5-flash","timestamp":"..."}
{"type":"message","role":"assistant","content":"Hello! ","delta":true}
{"type":"message","role":"assistant","content":"How can I help?","delta":true}
{"type":"tool_use","id":"call_1","name":"read_file","input":{"path":"src/main.ts"}}
{"type":"tool_result","tool_use_id":"call_1","content":"export function main()..."}
{"type":"error","message":"Non-fatal error description"}
{"type":"result","status":"success","stats":{"input_tokens":10,"output_tokens":25,"duration_ms":1200}}
```

`delta: true` lines are streaming chunks — the provider yields each as a
`text_delta` event. `tool_use` and `tool_result` lines record tool activity;
the Gemini agent handles execution internally, so no client response is needed.
The `result` line builds the final `PromptResult` with usage statistics.

---

## Programmatic usage

```typescript
import { GeminiCliProvider } from "./.llm-wiki/dist/lib/providers/gemini-cli-provider.js";

const provider = new GeminiCliProvider({
  model: "gemini-2.5-pro",
  approvalMode: "yolo",
  allowedMcpServerNames: ["docs-server"],
  includeDirectories: ["/project/docs"],
  timeoutMs: 90_000,
});

// Streaming
for await (const event of provider.stream({
  messages: [{ role: "user", content: "Explain the architecture of this codebase." }]
})) {
  if (event.type === "text_delta") process.stdout.write(event.delta);
  if (event.type === "done") console.log("\nUsage:", event.result.usage);
}

// One-shot
const result = await provider.complete({
  messages: [{ role: "user", content: "List all exported functions in src/." }]
});
console.log(result.text);
```

---

## Testing without a real subprocess

Inject a fake `processFactory` to avoid spawning the CLI:

```typescript
import type { GeminiCliLineStream } from "./gemini-cli-provider.js";

function makeStream(lines: string[]): GeminiCliLineStream {
  return Object.assign(
    (async function* () { for (const l of lines) yield l; })(),
    { exitCodePromise: Promise.resolve(0) }
  );
}

const provider = new GeminiCliProvider({
  processFactory: () => makeStream([
    JSON.stringify({ type: "init", session_id: "s1", model: "gemini-2.5-flash" }),
    JSON.stringify({ type: "message", role: "assistant", content: "hello", delta: true }),
    JSON.stringify({ type: "result", status: "success", stats: { input_tokens: 5, output_tokens: 3 } }),
  ]),
});
```

---

## Troubleshooting

**`gemini: command not found`.** Install the CLI with `npm install -g @google/gemini-cli`
or set `geminiPath` to the absolute binary path.

**Authentication failure.** Run `gemini` interactively once to complete OAuth.
Alternatively, pass `GEMINI_API_KEY` via `env`.

**Subprocess timeout.** The default is no timeout. For long operations with many
tool calls, set `timeoutMs` to something in the 120,000–300,000 ms range.

**MCP server not used.** The server name must exactly match an entry in
`~/.gemini/settings.json`. `allowedMcpServerNames` is a filter, not a definition.

**`--approval-mode` not recognised.** Your CLI is older than the version that
added this flag. Either upgrade or omit `approvalMode` to fall back to `-y`.
