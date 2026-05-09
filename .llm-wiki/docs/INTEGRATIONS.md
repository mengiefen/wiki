# Integrations Overview

`copilot-memory-wiki` connects to AI coding agents through two surfaces:

| Surface | When to use | Entry point |
|---|---|---|
| **Node.js SDK** | Running the wiki as a headless Copilot session | `src/wrapper.ts` |
| **JSON Hooks** | VS Code Copilot extension, Claude Code, Codex, Zed AI | `src/hooks/dispatch.ts` |

Both surfaces share the same six hook handlers. The JSON Hooks surface is **agent-agnostic** — any tool that can pipe JSON to a subprocess and read JSON from stdout can integrate.

---

## The two surfaces

### Surface A — Node.js SDK (`wrapper.ts`)

Requires the `@github/copilot-sdk` package. Starts a real headless Copilot session with full context injection, slash commands, and background compilation.

```
node .llm-wiki/dist/wrapper.js
```

Full guide: [GitHub Copilot SDK Integration](integrations/github-copilot-sdk.md)

---

### Surface B — JSON Hooks (`dispatch.ts`)

A generic subprocess endpoint. The agent calls:

```bash
echo '<json-payload>' | node .llm-wiki/dist/hooks/dispatch.js <eventName>
```

Output (if any) is written to stdout as JSON and consumed by the agent.

This endpoint handles all six hook events:

| Event | What it does |
|---|---|
| `sessionStart` | Returns wiki context (`hot.md` + today's log + `index.md`) as `additionalContext` |
| `sessionEnd` | Spawns `aha-flush.js --promote` in the background |
| `userPromptSubmitted` | Appends the prompt to the session buffer |
| `preToolUse` | Blocks catastrophic shell commands (deny list) |
| `postToolUse` | Appends tool result to the session buffer; fires watermark flush if threshold reached |
| `errorOccurred` | No-op (logs internally) |

Full hook reference: [Hooks Reference](HOOKS.md)

---

## LLM Provider Guides

The wiki uses a provider-agnostic LLM layer (`WikiLLMProvider`). Each provider
is an isolated adapter that can be wired in via `wiki.config.json`.

| Provider | `provider` key | SDK/binary | Guide |
|---|---|---|---|
| **GitHub Copilot SDK** | `copilot` | `@github/copilot-sdk` | [github-copilot-provider.md](integrations/github-copilot-provider.md) |
| **Claude Code Agent SDK** | `claude_code` | `@anthropic-ai/claude-agent-sdk` | [claude-code-agent-sdk.md](integrations/claude-code-agent-sdk.md) |
| **Gemini CLI** | `gemini_cli` | `gemini` binary | [gemini-cli-provider.md](integrations/gemini-cli-provider.md) |
| **Pi Coding Agent** | `pi` | `@mariozechner/pi-coding-agent` | [pi-provider.md](integrations/pi-provider.md) |
| **Gemini API** | `gemini` | `@google/genai` SDK | *(direct API, no guide needed)* |
| **Llama.cpp** | `llama_cpp` | `llama.cpp` binary | *(local model, see DEVELOPER.md)* |

### Choosing a provider

| Use case | Recommended provider |
|---|---|
| Compile + query headless sessions | `copilot` (with wiki hooks) |
| Deep code analysis, file refactoring | `claude_code` (full agentic loop) |
| Tasks requiring extended thinking | `pi` (thinking levels off→xhigh) |
| Fast, cost-effective headless queries | `gemini_cli` (gemini-2.5-flash) |
| Offline / air-gapped environments | `llama_cpp` (local model) |

---

## Per-Agent Hook Setup Guides

| Agent | Integration type | Guide |
|---|---|---|
| GitHub Copilot (SDK session) | Node.js SDK | [github-copilot-sdk.md](integrations/github-copilot-sdk.md) |
| GitHub Copilot (VS Code / CLI) | JSON Hooks | [github-copilot-json-hooks.md](integrations/github-copilot-json-hooks.md) |
| Claude Code | JSON Hooks via `.claude/settings.json` | [claude-code.md](integrations/claude-code.md) |
| Zed AI | AGENTS.md context + JSON Hooks | [zed-ai.md](integrations/zed-ai.md) |
| OpenAI Codex CLI | JSON Hooks via `codex.md` / `~/.codex/` | [codex.md](integrations/codex.md) |

---

## Slash Commands & Skills

All slash commands (`/wiki-query`, `/wiki-lint`, `/wiki-flush`, etc.) and how to add your own: [Skills & Slash Commands](SKILLS.md)

---

## `AGENTS.md` — the cross-agent contract

`.llm-wiki/AGENTS.md` is the single source of truth that tells **any** LLM how the wiki is structured. All agents read it at session start (via context injection or as a context file). Keep it accurate and committed.

It covers:
- Directory layout
- Article types and frontmatter conventions
- Wikilink format rules
- All available operations and slash commands
- Rules for the compiler LLM

When adding a new agent integration, verify it reads `AGENTS.md` at session start.
