# GitHub Copilot — Hooks, Agents, Skills, Instructions: Research Reference

> Sources: GitHub Copilot Docs, Context7 `/websites/github_en_copilot`, Customization Cheat Sheet  
> Date: April 2026  
> Focus: Everything relevant for building a Copilot-native LLM Wiki memory system

---

## Overview: Customization Taxonomy

GitHub Copilot offers 7 customization primitives, each with different scope and activation:

| Feature | Activation | Location | Purpose |
|---------|-----------|----------|---------|
| **Custom instructions** | Automatic | `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `AGENTS.md`, UI | Always-on context that applies to every interaction |
| **Prompt files** | Manual (referenced in chat) | `.github/prompts/*.prompt.md` | Reusable standalone prompt templates with input variables |
| **Custom agents** | Manual (agent dropdown/CLI) | `.github/agents/AGENT-NAME.md` | Specialist persona with own instructions, tool restrictions, context |
| **Subagents** | Automatic / referenced in prompt | N/A (runtime process) | Separate agent spawned to handle delegated work in isolated context |
| **Agent skills** | Automatic (when relevant to task) | `.github/skills/<name>/SKILL.md` | Folder of instructions + scripts + resources loaded when relevant |
| **Hooks** | Automatic (lifecycle events) | `.github/hooks/*.json` | Shell commands that execute at specific agent workflow points |
| **MCP servers** | Automatic / ask by tool name | `mcp.json` (path varies by IDE) | Connection to external systems, APIs, databases |

---

## 1. Hooks — Deep Reference

### What are Hooks?
Hooks are **custom shell commands** that execute **deterministically** at specific points in an agent's workflow. Unlike LLM-driven customizations, hooks run guaranteed — every time the event fires.

**Use cases:**
- Run a formatter after every file edit
- Approve or deny tool executions
- Prevent credential leaks with secret scanning
- Log audit trails
- Inject knowledge/context into sessions (our use case)
- Trigger background compilation processes

### Hook Configuration Format

Files are loaded automatically from `.github/hooks/*.json` in your repository.

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      {
        "type": "command",
        "bash": "your-bash-command",
        "powershell": "your-powershell-command",
        "cwd": "optional/working/directory",
        "env": { "VAR": "value" },
        "timeoutSec": 30
      }
    ]
  }
}
```

### Command Hook Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | `"command"` | Yes | Must be `"command"` |
| `bash` | string | One of bash/powershell | Shell command for Unix/macOS |
| `powershell` | string | One of bash/powershell | Shell command for Windows |
| `cwd` | string | No | Working directory (relative to repo root or absolute) |
| `env` | object | No | Environment variables to set (supports variable expansion) |
| `timeoutSec` | number | No | Timeout in seconds. Default: 30 |

### Supported Hook Events

| Event | Description |
|-------|-------------|
| `sessionStart` | Fires when a new agent session begins |
| `userPromptSubmitted` | Fires when user submits a prompt |
| `preToolUse` | Fires before a tool is executed (can approve/deny) |
| `postToolUse` | Fires after a tool completes |
| `sessionEnd` | Fires when the session ends |

### IDE Support for Hooks

| Surface | Support |
|---------|---------|
| VS Code | Preview (P) |
| JetBrains | Not supported |
| Copilot CLI | Supported (✓) |
| GitHub.com | Supported (✓) |

> Hooks are currently in preview for VS Code but fully supported in Copilot CLI and on GitHub.com.

### Example: Audit Trail Hooks
```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [{"type": "command", "bash": "./audit/log-session-start.sh"}],
    "userPromptSubmitted": [{"type": "command", "bash": "./audit/log-prompt.sh"}],
    "preToolUse": [{"type": "command", "bash": "./audit/log-tool-use.sh"}],
    "postToolUse": [{"type": "command", "bash": "./audit/log-tool-result.sh"}],
    "sessionEnd": [{"type": "command", "bash": "./audit/log-session-end.sh"}]
  }
}
```

### Example: Memory Injection on Session Start
```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      {
        "type": "command",
        "bash": "uv run python .github/llm-wiki/hooks/session-start.py",
        "cwd": ".",
        "timeoutSec": 15
      }
    ],
    "sessionEnd": [
      {
        "type": "command",
        "bash": "uv run python .github/llm-wiki/hooks/session-end.py",
        "cwd": ".",
        "timeoutSec": 10
      }
    ]
  }
}
```

---

## 2. Copilot SDK — Hook Integration (TypeScript)

The `@github/copilot-sdk` provides a programmatic interface for building integrations. For a Python-first repo, the relevant SDK hooks for session lifecycle are:

### Session Hooks via SDK
```typescript
import { CopilotClient } from "@github/copilot-sdk";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
    hooks: {
        onSessionStart: async (input, invocation) => { /* ... */ },
        onUserPromptSubmitted: async (input, invocation) => { /* ... */ },
        onPreToolUse: async (input, invocation) => {
            // Can return: { permissionDecision: "allow" } or { permissionDecision: "deny" }
            return { permissionDecision: "allow" };
        },
        onPostToolUse: async (input, invocation) => { /* ... */ },
        onSessionEnd: async (input, invocation) => { /* ... */ },
    },
    onPermissionRequest: async () => ({ kind: "approved" }),
});
```

### Hook Input Object Properties

`onSessionStart` input:
- `timestamp` — Unix timestamp when event fired
- invocation provides: `sessionId`

`onPreToolUse` input:
- `timestamp`
- `toolName` — name of the tool being called
- `toolArgs` — arguments passed to the tool

`onPostToolUse` input:
- `timestamp`
- `toolName`
- `toolResult` — what the tool returned

`onUserPromptSubmitted` input:
- `timestamp`
- `prompt` — the user's text

---

## 3. Custom Instructions

### Types of Custom Instructions

#### Repo-Wide Instructions
`.github/copilot-instructions.md` — applies to all Copilot interactions in the repository.

```markdown
# Project: CDD Desk Agent

## Architecture
- Clean Architecture: entrypoints → application → domain
- Domain layer: frozen dataclasses, dependency-free
- Ports-first: define interfaces before adapters

## Style
- Google-style docstrings
- uv run for all Python commands
- 100 char line length
```

#### Path-Specific Instructions
`.github/instructions/*.instructions.md` — applies only to matching files.

```markdown
---
applyTo: "app/domain/**"
---
No imports from FastAPI, Pydantic, SQLAlchemy, or any third-party library.
Use only stdlib and project-internal `domain/` imports.
```

#### `AGENTS.md`
Special file recognized by Copilot (and other agents like Codex). Serves as the schema/system prompt for the LLM when working in the repository.

**This is the key file for an LLM Wiki** — it tells the LLM:
- How the wiki is structured
- What conventions to follow
- What workflows to execute for ingest, query, and lint operations

---

## 4. Custom Agents

### Agent File Format (`.agent.md` or `.md`)
```markdown
---
name: readme-creator
description: Agent specializing in creating and improving README files
---

You are a documentation specialist focused on README files. Your scope is limited 
to README files or other related documentation files only - do not modify or analyze 
code files.

Focus on the following instructions:
- Create and update README.md files with clear project descriptions
- Structure README sections logically: overview, installation, usage, contributing
- Write scannable content with proper headings and formatting
```

### Agent File Locations

| Scope | Location |
|-------|----------|
| Repository | `.github/agents/AGENT-NAME.md` |
| Org/Enterprise (private) | `agents/AGENT-NAME.md` in `.github-private` repo |
| User profile | Via UI |

### Invoking Custom Agents
```bash
# CLI — explicit agent selection
copilot --agent=refactor-agent --prompt "Refactor this code block"

# CLI — natural language (Copilot infers the agent)
Use the refactoring agent to refactor this code block

# Interactive session — slash command
/agent
```

### Agent with Tool Restrictions
```typescript
const session = await client.createSession({
    customAgents: [
        {
            name: "security-auditor",
            description: "Security-focused code reviewer",
            prompt: "Focus on OWASP Top 10 vulnerabilities",
            // tools can be restricted per agent
        },
    ],
    agent: "security-auditor",
    onPermissionRequest: async () => ({ kind: "approved" }),
});
```

### Subagents
Subagents are separate agents spawned by the main agent to handle delegated work in **isolated context**. They have their own lifecycle events:

```typescript
// SDK events for tracking subagent execution
session.on((event) => {
    if (event.type === "subagent.started") {
        // event.data: { toolCallId, agentName, agentDisplayName, agentDescription }
    }
    if (event.type === "subagent.completed") {
        // event.data: { toolCallId, agentName, agentDisplayName }
    }
    if (event.type === "subagent.failed") {
        // event.data: { toolCallId, agentName, agentDisplayName, error }
    }
    if (event.type === "subagent.selected") {
        // event.data: { agentName, agentDisplayName, tools: string[] | null }
    }
    if (event.type === "subagent.deselected") {
        // agent returned to default
    }
});
```

---

## 5. Agent Skills

### What Are Skills?
A **skill** is a folder containing instructions, scripts, and resources that Copilot **loads automatically** when it determines the skill is relevant to the current task. They're used for multi-step workflows with bundled assets.

### Skill File Structure
```
.github/skills/<skill-name>/
└── SKILL.md           # Required: instructions for when/how to use the skill
```

Personal skill locations (loaded globally):
```
~/.copilot/skills/<skill-name>/SKILL.md
~/.claude/skills/<skill-name>/SKILL.md     # also checked
~/.agents/skills/<skill-name>/SKILL.md     # also checked
```

### `SKILL.md` Frontmatter Format
```markdown
---
name: github-actions-failure-debugging
description: Guide for debugging failing GitHub Actions workflows. Use this when asked to debug failing GitHub Actions workflows.
---

To debug failing GitHub Actions workflows in a pull request, follow this process:

1. Use the `list_workflow_runs` tool...
2. Use the `summarize_job_log_failures` tool...
```

The `description` field is critical — Copilot uses it to decide when to activate the skill.

### Listing Skills in Interactive Session
```
/skills list
```

---

## 6. MCP Servers

### What is MCP?
Model Context Protocol (MCP) is an open standard for connecting AI models to external data sources and tools. Copilot uses MCP to extend capabilities across all surfaces.

### Configuration
```json
// mcp.json (location varies by IDE — in VS Code: .vscode/mcp.json or user settings)
{
  "servers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/"
    }
  }
}
```

### GitHub MCP Server (Built-In)
The GitHub MCP server provides:
- Automated code-related tasks
- Connect to GitHub APIs (issues, PRs, code, etc.)
- Invoke Copilot cloud agent
- Code scanning (requires GitHub Advanced Security)
- Available in VS Code without local setup (remote access)

### MCP vs Hooks vs Agents

| Need | Use |
|------|-----|
| Access external API/database | MCP server |
| Run shell command at lifecycle point | Hook |
| Specialist persona for specific tasks | Custom agent |
| Reusable multi-step workflow | Skill |
| Always-on project context | Custom instruction |

---

## 7. Key Differences: Claude Code Hooks vs. GitHub Copilot Hooks

| Aspect | Claude Code | GitHub Copilot |
|--------|-------------|----------------|
| Config file | `.claude/settings.json` | `.github/hooks/*.json` |
| Hook naming convention | `PascalCase` (`SessionStart`, `PreCompact`, `SessionEnd`) | `camelCase` (`sessionStart`, `preToolUse`, `postToolUse`, `userPromptSubmitted`, `sessionEnd`) |
| PreCompact hook | ✓ Supported | ✗ Not available (no equivalent) |
| Hook output to LLM | `hookSpecificOutput.additionalContext` in stdout | stdout output passed as additional context |
| Tool permission hooks | Via `PreToolCall` | Via `preToolUse` returning `{ permissionDecision: "allow/deny" }` |
| Recursion guard | `CLAUDE_INVOKED_BY` env var | Must implement custom env var |
| SDK for LLM calls | `claude-agent-sdk` (Python) | `@github/copilot-sdk` (TypeScript) or REST API |
| Transcript access | JSONL file at `transcript_path` | Must build custom logging via `userPromptSubmitted` + `postToolUse` hooks |
| Schema/context file | `CLAUDE.md` or `AGENTS.md` | `AGENTS.md` (natively supported) |

---

## 8. Session Start Injection Pattern (Copilot)

The key mechanism for injecting knowledge base context into every session. In GitHub Copilot hooks, the `sessionStart` hook's stdout is passed as additional context.

```bash
# .github/hooks/memory.json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      {
        "type": "command",
        "bash": "python3 .llm-wiki/hooks/session-start.py",
        "timeoutSec": 15
      }
    ],
    "sessionEnd": [
      {
        "type": "command",
        "bash": "python3 .llm-wiki/hooks/session-end.py",
        "timeoutSec": 30
      }
    ]
  }
}
```

```python
# hooks/session-start.py
# Read knowledge/index.md and inject as context
import json, sys
from pathlib import Path

INDEX = Path("knowledge/index.md")
DAILY_DIR = Path("daily")

if INDEX.exists():
    content = INDEX.read_text()[:20000]  # Context window limit
    # Hook stdout becomes additional context in Copilot session
    print(f"## Knowledge Base Context\n\n{content}")
```

---

## 9. Building a Transcript Logger Without Native JSONL

Since Copilot doesn't expose raw JSONL transcripts like Claude Code does, a custom approach is needed:

### Option A: Hook-Based Logging
Use `userPromptSubmitted` + `postToolUse` + `sessionEnd` hooks to build a log:
```bash
# On userPromptSubmitted: append prompt to daily log
# On sessionEnd: flush the accumulated log
```

### Option B: Copilot SDK Session Listener
```typescript
const session = await client.createSession({
    hooks: {
        onUserPromptSubmitted: async (input) => {
            await appendToLog(`USER: ${input.prompt}\n`);
            return null;
        },
        onPostToolUse: async (input) => {
            await appendToLog(`TOOL ${input.toolName}: ${JSON.stringify(input.toolResult)}\n`);
            return null;
        },
        onSessionEnd: async (input, invocation) => {
            await flushToDailyLog(invocation.sessionId);
            return null;
        },
    },
});
```

### Option C: AGENTS.md Instruction
Instruct the LLM via AGENTS.md to summarize key decisions at session end by asking the user to run a command:
```
# Convention
At the end of every coding session, run: uv run python scripts/flush.py
This compiles your conversation into the knowledge base.
```

This is the simplest approach for Copilot — it relies on human trigger rather than automatic hook capture.

---

## 10. Copilot IDE Surface Support Matrix

| Feature | VS Code | JetBrains | Eclipse | Xcode | Copilot CLI | GitHub.com | Copilot Chat (GitHub.com) |
|---------|---------|-----------|---------|-------|-------------|------------|--------------------------|
| Custom instructions | ✓ | ✓ | P | P | P | ✓ | ✓ |
| Prompt files | ✓ | ✓ | P | ✗ | P | ✗ | ✗ |
| Custom agents | ✓ | ✗ | P | P | P | ✓ | ✓ |
| Subagents | ✓ | ✗ | P | P | P | ✗ | ✓ |
| Agent skills | ✓ | ✗ | P | ✗ | ✗ | ✓ | ✓ |
| **Hooks** | **P** | **✗** | **✗** | **✗** | **✓** | **✓** | **✓** |
| MCP servers | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

> ✓ = supported, ✗ = not supported, P = preview

**For hooks, VS Code is in preview as of April 2026.** For production use, Copilot CLI or GitHub.com cloud agent has full support.

---

## 11. AGENTS.md for GitHub Copilot

`AGENTS.md` at the repo root is recognized by:
- GitHub Copilot (natively, as custom instructions)
- Claude Code
- OpenAI Codex
- Other agent frameworks

This makes it the **ideal schema file** for an LLM Wiki — it works across all supported LLM tooling without any extra configuration.

### How Copilot uses AGENTS.md
- Loaded as system-level context at the start of every Copilot agent session
- Takes precedence over or merges with `.github/copilot-instructions.md`
- Provides the LLM with repo-specific behavioral instructions

### Auto-generate Instructions with Copilot
```
Analyze this codebase and create or update `.github/copilot-instructions.md` to guide AI agents.

Discover essential knowledge for immediate productivity:
- Architecture: major components, service boundaries, data flows, and structural decisions
- Developer workflows: builds, tests, debugging commands
- Project conventions that differ from common practices
- Integration points and cross-component communication

Guidelines:
- Merge intelligently if file exists
- Write ~20-50 concise lines with markdown structure
- Include specific codebase examples
- Focus on THIS project's approaches, not generic advice
```

---

## 12. Summary: What We Can Use for LLM Wiki on Copilot

### What Copilot Gives Us Natively
- ✅ `sessionStart` hook → inject `knowledge/index.md` into every session
- ✅ `sessionEnd` hook → trigger background flush/compile process
- ✅ `userPromptSubmitted` hook → log conversations for daily log
- ✅ `postToolUse` hook → capture tool results for richer context
- ✅ `AGENTS.md` → schema file that works across all LLM tooling
- ✅ Custom agents → specialized `wiki-compiler` and `wiki-query` agents
- ✅ Skills → `llm-wiki-ingest` skill that auto-activates on relevant prompts
- ✅ MCP → could expose wiki as an MCP server for cross-IDE access

### What Requires Custom Building
- ❌ No native `PreCompact` equivalent → must handle via `userPromptSubmitted` logging
- ❌ No raw JSONL transcript access → must implement custom session logging via hooks
- ❌ No built-in `claude-agent-sdk` equivalent for Python → use Copilot SDK (TypeScript) or pure Python scripts using the Gemini API (already used in this project)
- ❌ Hook support in VS Code is still in preview → target Copilot CLI for full hook support
