# OpenAI Codex CLI Integration

[OpenAI Codex CLI](https://github.com/openai/codex) is OpenAI's agentic coding
tool. It reads `AGENTS.md` for codebase context and supports shell hooks that
map directly to the wiki's JSON hook endpoint.

---

## Prerequisites

- Codex CLI installed (`npm install -g @openai/codex` or via OpenAI's installer)
- Node.js ≥ 22
- `.llm-wiki/` initialised and built:

```bash
wiki init
cd .llm-wiki && npm run build
```

---

## Surface 1 — `AGENTS.md` Context

Codex reads `AGENTS.md` in the project root at the start of each session.
The wiki's `.llm-wiki/AGENTS.md` contains the full contract — but Codex looks
in the project root, not inside `.llm-wiki/`.

Create `AGENTS.md` in your **project root**:

```markdown
# Project Agent Instructions

## Knowledge Base

This project uses a wiki at `.llm-wiki/`. Before working on any feature:
1. Read `.llm-wiki/knowledge/hot.md` for the most relevant articles
2. Read `.llm-wiki/knowledge/index.md` for the full catalog

**Full wiki schema and operations:** see `.llm-wiki/AGENTS.md`

## Recording learnings

After completing any significant work:
```bash
node .llm-wiki/dist/scripts/learn.js <area> "<what you learned>"
```

## Querying the wiki

```bash
node .llm-wiki/dist/scripts/query.js "question here"
```
```

---

## Surface 2 — Shell Hooks (`~/.codex/config.yaml`)

Codex supports lifecycle hooks in `~/.codex/config.yaml` (user-global) or
`codex.yaml` (project-local):

```yaml
# ~/.codex/config.yaml  (or project-local: codex.yaml)

hooks:
  post_tool_call:
    - command: >
        echo "$CODEX_TOOL_OUTPUT_JSON" |
        WIKI_ROOT="$PWD/.llm-wiki"
        node "$PWD/.llm-wiki/dist/hooks/dispatch.js" postToolUse
    - when: always

  session_end:
    - command: >
        echo '{"timestamp":0,"cwd":"'"$PWD"'","sessionId":"codex","reason":"complete"}' |
        WIKI_ROOT="$PWD/.llm-wiki"
        node "$PWD/.llm-wiki/dist/hooks/dispatch.js" sessionEnd
    - when: always
```

> **Note:** The exact hook names and environment variables depend on the Codex
> CLI version. Check `codex --help hooks` or the
> [Codex CLI documentation](https://github.com/openai/codex) for the current
> hook API. The JSON payload shapes the wiki expects are documented in
> [Hooks Reference](../HOOKS.md).

---

## Surface 3 — `codex.md` Instructions

Codex also reads `codex.md` (or `CODEX.md`) for per-project instructions.
Add wiki-awareness there:

```markdown
## Wiki Instructions

Read `.llm-wiki/knowledge/hot.md` and `.llm-wiki/knowledge/index.md` at the
start of every task. After completing a task, run:

```bash
node .llm-wiki/dist/scripts/learn.js <area> "<what was learned>"
```

Use `node .llm-wiki/dist/scripts/query.js "<question>"` to search the wiki
before implementing anything that might already be documented.
```

---

## Recommended Workflow with Codex

### Before starting a task

```bash
# See what's known about this area
wiki query "how do we handle authentication in this codebase?"

# Check recent learnings
cat .llm-wiki/knowledge/learned/architecture.md
```

### During the task

Codex's `postToolUse` hook (if configured) automatically logs tool calls to
the session buffer.

### After the task

```bash
# Record specific learnings
wiki learn testing "always use frozen fixtures for database tests"

# Flush and promote if hooks aren't auto-configured
wiki compile
```

### Querying mid-task

```bash
wiki query "what's the pattern for adding a new API endpoint?"
```

---

## Pre-Tool Guard

If you configure `preToolUse`, the wiki will block:
- `rm -rf /` — root filesystem deletion
- `git push --force origin main` — force-push to main

The guard is conservative — it only blocks the explicit deny list.

---

## Environment Variable Reference

| Variable | Purpose | Example |
|---|---|---|
| `WIKI_ROOT` | Points dispatch.js to the wiki root | `WIKI_ROOT=.llm-wiki` |
| `CODEX_TOOL_OUTPUT_JSON` | Passed by Codex to post-tool hooks | Set automatically |

---

## Limitations

| Feature | Status |
|---|---|
| `sessionStart` context injection | ✅ Via `AGENTS.md` / `codex.md` (static) |
| `sessionEnd` flush | ✅ Via `session_end` hook or manual |
| `preToolUse` guard | ✅ Via `pre_tool_call` hook |
| `postToolUse` buffer logging | ✅ Via `post_tool_call` hook |
| Slash commands | ❌ Not applicable (use CLI) |
| Live context injection | ⚠️ Static files only |

All wiki operations are available through the `wiki` CLI regardless of hook
configuration. See [CLI Reference](../CLI.md).
