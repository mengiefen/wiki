# Zed AI Integration

[Zed](https://zed.dev) is a high-performance code editor with built-in AI
assistant features. The wiki integrates with Zed through two mechanisms:

1. **`AGENTS.md` context file** — injected automatically by Zed's AI assistant
2. **JSON hooks via Zed Tasks** — manual or triggered task execution

---

## Prerequisites

- Zed editor (v0.140+ with AI assistant)
- Node.js ≥ 22 on the system PATH
- `.llm-wiki/` initialised and built:

```bash
wiki init
cd .llm-wiki && npm run build
```

---

## Surface 1 — `AGENTS.md` Context Injection

Zed's AI assistant reads `AGENTS.md` in the project root as a context file.
The wiki's `AGENTS.md` (at `.llm-wiki/AGENTS.md`) contains the full contract
for how the wiki works.

### Setup

Create or update `AGENTS.md` in your **project root** (not inside `.llm-wiki/`)
to reference the wiki:

```markdown
# Project Agent Instructions

## Knowledge Base

This project maintains a local wiki at `.llm-wiki/`.

**Before answering questions about architecture, decisions, or patterns:**
1. Read `.llm-wiki/knowledge/hot.md` for the top articles
2. Read `.llm-wiki/knowledge/index.md` for the full catalog

**To record a learning during this session:**
```bash
node .llm-wiki/dist/scripts/learn.js <area> "<text>"
```

**Full wiki contract:** see `.llm-wiki/AGENTS.md`
```

Zed injects this file at the start of each assistant context window.

---

## Surface 2 — Zed Tasks (JSON Hooks)

Zed supports custom tasks defined in `.zed/tasks.json`. These can call the
wiki's hook endpoint directly.

### `.zed/tasks.json`

```json
[
  {
    "label": "Wiki: Flush Session",
    "command": "node",
    "args": [".llm-wiki/dist/hooks/dispatch.js", "sessionEnd"],
    "env": {
      "WIKI_ROOT": ".llm-wiki"
    },
    "use_new_terminal": false,
    "allow_concurrent_runs": false,
    "stdin": "{\"timestamp\": 0, \"cwd\": \"$ZED_WORKTREE_ROOT\", \"sessionId\": \"zed-manual\", \"reason\": \"complete\"}"
  },
  {
    "label": "Wiki: Query",
    "command": "node",
    "args": [
      ".llm-wiki/dist/scripts/query.js",
      "$ZED_SELECTED_TEXT"
    ],
    "env": {
      "WIKI_ROOT": ".llm-wiki"
    },
    "use_new_terminal": true
  },
  {
    "label": "Wiki: Lint",
    "command": "node",
    "args": [".llm-wiki/dist/scripts/aha-lint.js"],
    "env": { "WIKI_ROOT": ".llm-wiki" },
    "use_new_terminal": true
  },
  {
    "label": "Wiki: Compile",
    "command": "node",
    "args": [".llm-wiki/dist/scripts/compile.js"],
    "env": { "WIKI_ROOT": ".llm-wiki" },
    "use_new_terminal": false
  }
]
```

Run tasks from **View → Tasks** or bind to keyboard shortcuts in `keymap.json`.

---

## Surface 3 — Zed Slash Extensions (advanced)

Zed's slash commands (`/file`, `/selection`, etc.) are extensible via
[Zed Extensions](https://github.com/zed-industries/extensions). A custom
extension can expose `/wiki-query`, `/wiki-lint`, etc. as native Zed assistant
slash commands.

This is a community contribution opportunity. The extension would shell out to
the `wiki` CLI for each command. See the
[Zed Extension documentation](https://github.com/zed-industries/extensions/blob/main/docs/extensions.md)
for the extension authoring guide.

**Until an extension exists**, use these workarounds:

| Slash command equivalent | Zed workflow |
|---|---|
| `/wiki-query <term>` | Run "Wiki: Query" task with text selected |
| `/wiki-lint` | Run "Wiki: Lint" task |
| `/wiki-update` | Run "Wiki: Compile" task |
| `/wiki-flush` | Run "Wiki: Flush Session" task |

---

## Recommended Workflow with Zed

### During a session

Work normally in Zed. The session buffer is **not** automatically populated
(no persistent hooks in Zed without a running extension). Use the Zed Tasks
or the `wiki` CLI at key moments:

```bash
# After completing a significant feature
wiki learn architecture "Ports must be defined before adapters"

# To record a session's context manually
wiki flush --inbox
```

### At session end

Run the "Wiki: Flush Session" task from the Zed task palette, or:

```bash
wiki compile
```

### Querying the wiki

Select text in the editor and run the "Wiki: Query" task to search against
the selected text, or use the CLI directly:

```bash
wiki query "what is the adapter pattern we use here?"
```

---

## Keyboard Shortcuts (optional)

Add to `~/.config/zed/keymap.json`:

```json
[
  {
    "context": "Workspace",
    "bindings": {
      "ctrl-shift-w": "task::Spawn { task_name: 'Wiki: Flush Session' }",
      "ctrl-shift-q": "task::Spawn { task_name: 'Wiki: Query' }"
    }
  }
]
```

---

## Limitations

| Feature | Status |
|---|---|
| `sessionStart` context injection | ✅ Via `AGENTS.md` (static) |
| `sessionEnd` automatic flush | ⚠️ Manual (task) or CLI |
| `preToolUse` guard | ❌ Not applicable (Zed manages tools) |
| `postToolUse` buffer logging | ❌ Not applicable |
| Slash commands | ⚠️ Via tasks / CLI (extension opportunity) |
| Watermark flush | ❌ Not applicable |

The context injection and CLI workflows give full wiki functionality. Automatic
capture requires either an extension or manual task invocation.
