# GitHub Copilot — JSON Hooks Integration

This guide covers wiring `copilot-memory-wiki` into **GitHub Copilot's JSON
hooks** system. This is the integration for:

- **VS Code Copilot extension** (workspace or user hooks config)
- **GitHub CLI Copilot** (`gh copilot` with hooks support)
- Any context where the full Node.js SDK session is not available

JSON hooks call a subprocess and exchange payloads via stdin/stdout.

---

## Prerequisites

- Node.js ≥ 22
- `.llm-wiki/` initialised and built: `wiki init && npm run build`
- GitHub Copilot extension for VS Code (v1.x with hooks support), or GitHub CLI with Copilot extension

---

## How JSON Hooks Work

The wiki's generic hook endpoint is `dist/hooks/dispatch.js`:

```bash
# Copilot calls this automatically — shown for clarity
echo '{"timestamp":1746050000,"cwd":"/projects/myapp","sessionId":"abc","source":"new"}' \
  | WIKI_ROOT=/projects/myapp/.llm-wiki \
    node /projects/myapp/.llm-wiki/dist/hooks/dispatch.js sessionStart
```

Output (JSON) is written to stdout and consumed by Copilot.

---

## VS Code Workspace Configuration

Add to `.vscode/settings.json` (or user `settings.json`):

```jsonc
{
  "github.copilot.advanced": {
    "hooks": {
      "sessionStart": {
        "command": "node",
        "args": [
          "${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js",
          "sessionStart"
        ],
        "env": {
          "WIKI_ROOT": "${workspaceFolder}/.llm-wiki"
        }
      },
      "sessionEnd": {
        "command": "node",
        "args": [
          "${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js",
          "sessionEnd"
        ],
        "env": {
          "WIKI_ROOT": "${workspaceFolder}/.llm-wiki"
        }
      },
      "userPromptSubmitted": {
        "command": "node",
        "args": [
          "${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js",
          "userPromptSubmitted"
        ],
        "env": {
          "WIKI_ROOT": "${workspaceFolder}/.llm-wiki"
        }
      },
      "preToolUse": {
        "command": "node",
        "args": [
          "${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js",
          "preToolUse"
        ],
        "env": {
          "WIKI_ROOT": "${workspaceFolder}/.llm-wiki"
        }
      },
      "postToolUse": {
        "command": "node",
        "args": [
          "${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js",
          "postToolUse"
        ],
        "env": {
          "WIKI_ROOT": "${workspaceFolder}/.llm-wiki"
        }
      }
    }
  }
}
```

> **Tip:** Register only the hooks you need. At minimum, `sessionStart` (for
> context injection) and `sessionEnd` (for automatic capture) are recommended.

---

## Minimal Configuration (context + capture only)

If you only want wiki context injected at session start and automatic knowledge
capture at session end:

```jsonc
{
  "github.copilot.advanced": {
    "hooks": {
      "sessionStart": {
        "command": "node",
        "args": ["${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js", "sessionStart"],
        "env": { "WIKI_ROOT": "${workspaceFolder}/.llm-wiki" }
      },
      "sessionEnd": {
        "command": "node",
        "args": ["${workspaceFolder}/.llm-wiki/dist/hooks/dispatch.js", "sessionEnd"],
        "env": { "WIKI_ROOT": "${workspaceFolder}/.llm-wiki" }
      }
    }
  }
}
```

---

## GitHub Copilot CLI Hooks

For `gh copilot` with hooks support, add to `~/.config/github-copilot/hooks.json`
(or the project-local equivalent):

```json
{
  "hooks": {
    "sessionStart": "node /path/to/.llm-wiki/dist/hooks/dispatch.js sessionStart",
    "sessionEnd":   "node /path/to/.llm-wiki/dist/hooks/dispatch.js sessionEnd",
    "postToolUse":  "node /path/to/.llm-wiki/dist/hooks/dispatch.js postToolUse"
  }
}
```

Set `WIKI_ROOT` via your shell profile or prepend it to each command.

---

## What Each Hook Does

| Hook | Why register it |
|---|---|
| `sessionStart` | Injects `hot.md` + daily log + `index.md` into the system prompt |
| `sessionEnd` | Captures the session buffer and promotes knowledge automatically |
| `userPromptSubmitted` | Logs your prompts to the session buffer for richer extraction |
| `preToolUse` | Blocks catastrophic shell commands (deny list) |
| `postToolUse` | Logs tool results to the buffer; triggers watermark flush |

See [Hooks Reference](../HOOKS.md) for full payload documentation.

---

## Testing the Hook Wiring

After configuration, test each hook manually:

```bash
# Test sessionStart — should print JSON with additionalContext
echo '{"timestamp":1746050000,"cwd":"'$(pwd)'","source":"new","sessionId":"test"}' \
  | WIKI_ROOT="$(pwd)/.llm-wiki" \
    node .llm-wiki/dist/hooks/dispatch.js sessionStart

# Test sessionEnd — should exit 0 with no output (flush spawned in background)
echo '{"timestamp":1746050000,"cwd":"'$(pwd)'","sessionId":"test","reason":"complete"}' \
  | WIKI_ROOT="$(pwd)/.llm-wiki" \
    node .llm-wiki/dist/hooks/dispatch.js sessionEnd
```

---

## Slash Commands in VS Code

When using the JSON hooks integration (not the full SDK session), slash commands
are **not** available — they require the SDK `commands[]` registration.

Use the `wiki` CLI instead:

```bash
wiki query "ports-first design"   # equivalent to /wiki-query
wiki lint                          # equivalent to /wiki-lint
wiki report                        # equivalent to /wiki-report
```

All operations are available through the CLI. See [CLI Reference](../CLI.md).
