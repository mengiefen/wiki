# Claude Code Integration

[Claude Code](https://docs.anthropic.com/en/docs/claude-code) is Anthropic's
agentic coding tool. It supports lifecycle hooks via `.claude/settings.json`
that map directly to the wiki's JSON hook endpoint.

> **Two integration modes:** This guide covers the **JSON Hooks** integration
> (Claude Code → wiki hooks endpoint). If you want to use Claude Code as the
> wiki's *LLM backend* for compile/query tasks, see
> [Claude Code Agent SDK Provider](claude-code-agent-sdk.md) instead.

---

## Prerequisites

- Claude Code installed (`npm install -g @anthropic-ai/claude-code` or via Anthropic's installer)
- Node.js ≥ 22
- `.llm-wiki/` initialised and built:

```bash
wiki init
cd .llm-wiki && npm run build
```

---

## Hook Configuration

Claude Code reads hooks from:
1. **Project-local:** `.claude/settings.json` (committed — shared with team)
2. **User-global:** `~/.claude/settings.json` (applies to all projects)

### Project-local `.claude/settings.json`

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node .llm-wiki/dist/hooks/dispatch.js preToolUse"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": ".*",
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js postToolUse"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js sessionEnd"
          }
        ]
      }
    ]
  }
}
```

> **Event mapping:** Claude Code uses `PreToolUse`, `PostToolUse`, `Stop`
> (session end) and `UserPromptSubmit`. These map to the wiki's `preToolUse`,
> `postToolUse`, `sessionEnd`, and `userPromptSubmitted` events respectively.

### Full configuration with all hooks

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js userPromptSubmitted"
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js preToolUse"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": ".*",
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js postToolUse"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js sessionEnd"
          }
        ]
      }
    ]
  }
}
```

---

## Context Injection via `CLAUDE.md`

Claude Code reads `CLAUDE.md` at session start for codebase context. To inject
the wiki context:

**Option A — Static `CLAUDE.md` reference:**

Create `CLAUDE.md` (or add to an existing one) in your project root:

```markdown
## Project Knowledge Base

This project uses a local wiki stored in `.llm-wiki/`. The wiki contains:
- `knowledge/index.md` — full article catalog
- `knowledge/hot.md` — top articles (pre-assembled for context)
- `knowledge/learned/` — per-topic validated learnings

Always read `knowledge/hot.md` and `knowledge/index.md` before answering
questions about this codebase's architecture, decisions, or patterns.
```

**Option B — Dynamic context via `sessionStart` hook:**

Claude Code does not currently expose a `SessionStart` hook that returns
`additionalContext`. As a workaround, use a `UserPromptSubmit` hook to prepend
wiki context to the first prompt:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js userPromptSubmitted"
          }
        ]
      }
    ]
  }
}
```

The wiki's `userPromptSubmitted` handler logs the prompt to the session buffer
(used later at `sessionEnd` for knowledge extraction). It does not inject
context into the prompt itself — that remains the role of `CLAUDE.md` + manual
`/read` calls.

---

## Recommended Workflow with Claude Code

### 1. Inject wiki context at the start of a session

Manually ask Claude Code to read the wiki index:

```
Read .llm-wiki/knowledge/hot.md and .llm-wiki/knowledge/index.md for context
on this codebase before we begin.
```

Or add this to your `CLAUDE.md` as an instruction.

### 2. Work normally

The `PostToolUse` hook captures all tool activity automatically.

### 3. Capture knowledge at session end

The `Stop` hook fires `aha-flush.js --promote` automatically. You can also
trigger it manually:

```bash
wiki flush --inbox        # flush anything in inbox/
wiki compile              # compile daily logs to knowledge articles
```

### 4. Query the wiki

```bash
wiki query "how do we handle async state in this codebase?"
```

Or use `/read .llm-wiki/knowledge/index.md` inside the session to browse.

---

## Pre-Tool Guard

The `PreToolUse` hook with `matcher: "Bash"` will block:
- `rm -rf /` (root filesystem deletion)
- `git push --force origin main` (force-push to main)

To disable the guard, remove the `PreToolUse` entry from `.claude/settings.json`.

---

## Testing the Integration

```bash
# Verify hooks are being called
echo '{"timestamp":1746050000,"cwd":"'$(pwd)'","sessionId":"test","reason":"complete"}' \
  | WIKI_ROOT=.llm-wiki node .llm-wiki/dist/hooks/dispatch.js sessionEnd
# → no output (flush spawned in background)

# Verify session buffer is growing during a Claude Code session
ls -la .llm-wiki/daily/.session-buffers/
```
