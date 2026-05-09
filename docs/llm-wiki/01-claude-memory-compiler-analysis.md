# claude-memory-compiler — Technical Analysis

> Source: https://github.com/coleam00/claude-memory-compiler  
> Author: Cole Medin  
> Adapted from: Karpathy's LLM Knowledge Base gist  
> Language: Python 100% | Stars: 893 | Forks: 233  
> **Important:** Designed for **Claude Code** — uses Claude-specific hooks and the Claude Agent SDK

---

## Summary

`claude-memory-compiler` takes Karpathy's LLM Wiki pattern and applies it to a specific data source: **your own conversations with Claude Code**. Instead of clipping web articles, the raw data is your conversation transcripts. Hooks auto-capture sessions, an LLM extracts the important stuff, and a compiler organizes everything into structured knowledge articles.

---

## The Compiler Analogy

```
daily/          = source code    (your conversations - the raw material)
LLM             = compiler       (extracts and organizes knowledge)
knowledge/      = executable     (structured, queryable knowledge base)
lint            = test suite     (health checks for consistency)
queries         = runtime        (using the knowledge)
```

---

## Architecture

### Three-Layer Architecture

#### Layer 1: `daily/` — Conversation Logs (Immutable Source)
```
daily/
├── 2026-04-01.md
├── 2026-04-02.md
└── ...
```

Each file format:
```markdown
# Daily Log: YYYY-MM-DD

## Sessions

### Session (HH:MM) - Brief Title

**Context:** What the user was working on.

**Key Exchanges:**
- User asked about X, assistant explained Y
- Decided to use Z approach because...

**Decisions Made:**
- Chose library X over Y because...

**Lessons Learned:**
- Always do X before Y to avoid...

**Action Items:**
- [ ] Follow up on X
```

#### Layer 2: `knowledge/` — Compiled Knowledge (LLM-Owned)
```
knowledge/
├── index.md              # Master catalog - every article with one-line summary
├── log.md                # Append-only chronological build log
├── concepts/             # Atomic knowledge articles
├── connections/          # Cross-cutting insights linking 2+ concepts
└── qa/                   # Filed query answers (compounding knowledge)
```

#### Layer 3: `AGENTS.md` — The Schema
The document that tells the LLM how to compile and maintain the knowledge base. This is the "compiler specification."

---

## Article Formats

### Concept Articles (`knowledge/concepts/`)
```yaml
---
title: "Concept Name"
aliases: [alternate-name, abbreviation]
tags: [domain, topic]
sources:
  - "daily/2026-04-01.md"
  - "daily/2026-04-03.md"
created: 2026-04-01
updated: 2026-04-03
---
```

Body structure: Core explanation → Key Points → Details → Related Concepts (wikilinks) → Sources

### Connection Articles (`knowledge/connections/`)
Cross-cutting synthesis linking 2+ concepts. Created when a conversation reveals a non-obvious relationship.

```yaml
---
title: "Connection: X and Y"
connects:
  - "concepts/concept-x"
  - "concepts/concept-y"
sources:
  - "daily/2026-04-04.md"
created: 2026-04-04
updated: 2026-04-04
---
```

### Q&A Articles (`knowledge/qa/`)
Filed answers from queries. Every complex question answered can be permanently stored, making future queries smarter.

```yaml
---
title: "Q: Original Question"
question: "The exact question asked"
consulted:
  - "concepts/article-1"
  - "concepts/article-2"
filed: 2026-04-05
---
```

---

## Core Operations

### 1. Compile (`daily/` → `knowledge/`)
1. Read the daily log file
2. Read `knowledge/index.md` to understand current knowledge state
3. Read existing articles that may need updating
4. For each piece of knowledge:
   - If existing concept covers this → **UPDATE** it, add daily log as source
   - If new topic → **CREATE** new `concepts/` article
5. If log reveals non-obvious connection → **CREATE** a `connections/` article
6. **UPDATE** `knowledge/index.md` with new/modified entries
7. **APPEND** to `knowledge/log.md`

> A single daily log may touch **3–10 knowledge articles**

### 2. Query (Index-Guided, No RAG)
1. Read `knowledge/index.md` (the master catalog)
2. Identify 3–10 relevant articles from the index
3. Read those articles in full
4. Synthesize answer with `[[wikilink]]` citations
5. Optionally file as `knowledge/qa/` article with `--file-back`

**Why no RAG:** At personal KB scale (50–500 articles), the LLM reading a structured index outperforms cosine similarity. The LLM understands intent; embeddings find similar words.

### 3. Lint (7 Health Checks)
| Check | Type | Description |
|-------|------|-------------|
| Broken links | Structural | `[[wikilinks]]` pointing to non-existent articles |
| Orphan pages | Structural | Articles with zero inbound links |
| Orphan sources | Structural | Daily logs not yet compiled |
| Stale articles | Structural | Source log changed since article was last compiled |
| Missing backlinks | Structural | A links to B but B doesn't link back to A |
| Sparse articles | Structural | Under 200 words, likely incomplete |
| Contradictions | LLM | Conflicting claims across articles |

Structural checks are free. LLM contradictions check costs ~$0.15–0.25.

---

## Hook System (Claude Code-Specific)

### Configuration: `.claude/settings.json`
```json
{
  "hooks": {
    "SessionStart": [
      { "matcher": "", "hooks": [{ "type": "command", "command": "uv run python hooks/session-start.py", "timeout": 15 }] }
    ],
    "PreCompact": [
      { "matcher": "", "hooks": [{ "type": "command", "command": "uv run python hooks/pre-compact.py", "timeout": 10 }] }
    ],
    "SessionEnd": [
      { "matcher": "", "hooks": [{ "type": "command", "command": "uv run python hooks/session-end.py", "timeout": 10 }] }
    ]
  }
}
```

### Hook Details

#### `session-start.py` (SessionStart)
- Pure local I/O, no API calls, runs in under 1 second
- Reads `knowledge/index.md` and the most recent daily log
- Outputs JSON to stdout: `{"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "..."}}`
- Claude sees the knowledge base index at the **start of every session**
- Max context: 20,000 characters

#### `session-end.py` (SessionEnd)
- Reads hook input from stdin (JSON with `session_id`, `transcript_path`, `cwd`)
- Copies raw JSONL transcript to a temp file (no parsing in the hook — keeps it fast)
- Spawns `flush.py` as a **fully detached background process**
- Recursion guard: exits immediately if `CLAUDE_INVOKED_BY` env var is set

#### `pre-compact.py` (PreCompact)
- Same architecture as `session-end.py`
- Fires **before** Claude Code auto-compacts the context window
- Guards against empty `transcript_path` (known Claude Code bug #13668)
- Critical for long sessions: captures context before summarization discards it

**Why both PreCompact and SessionEnd?** Long-running sessions may trigger multiple auto-compactions before you close. Without PreCompact, intermediate context is lost to summarization before SessionEnd ever fires.

### Background Flush Process (`flush.py`)
Spawned by both hooks as a fully **detached** background process:
- **Windows:** `CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS` flags
- **Mac/Linux:** `start_new_session=True`

What `flush.py` does:
1. Sets `CLAUDE_INVOKED_BY=memory_flush` env var (prevents recursive hook firing)
2. Reads the pre-extracted conversation context from temp `.md` file
3. Skips if context is empty or if same session was flushed within 60 seconds (deduplication)
4. Calls **Claude Agent SDK** (`query()` with `allowed_tools=[]`, `max_turns=2`)
5. Claude decides what's worth saving → returns structured bullet points or `FLUSH_OK`
6. Appends result to `daily/YYYY-MM-DD.md`
7. Cleans up temp context file
8. **End-of-day auto-compilation:** If past 6 PM (`COMPILE_AFTER_HOUR = 18`) and today's daily log has changed (hash comparison against `state.json`) → spawns `compile.py` as another detached background process

### JSONL Transcript Format
Claude Code stores conversations as `.jsonl` files:
```python
entry = json.loads(line)
msg = entry.get("message", {})
role = msg.get("role", "")     # "user" or "assistant"
content = msg.get("content", "")  # string or list of content blocks
# Content can be a string or list of blocks: {"type": "text", "text": "..."}
```

---

## Script Details

### `compile.py`
Uses **Claude Agent SDK** async streaming `query()`:
```python
async for message in query(
    prompt=compile_prompt,
    options=ClaudeAgentOptions(
        cwd=str(ROOT_DIR),
        system_prompt={"type": "preset", "preset": "claude_code"},
        allowed_tools=["Read", "Write", "Edit", "Glob", "Grep"],
        permission_mode="acceptEdits",
        max_turns=30,
    ),
):
```
- `permission_mode="acceptEdits"` auto-approves all file operations
- Incremental: tracks SHA-256 hashes in `state.json`, skips unchanged files
- Cost: ~$0.45–0.65 per daily log

```bash
uv run python scripts/compile.py              # compile new/changed only
uv run python scripts/compile.py --all        # force recompile everything
uv run python scripts/compile.py --file daily/2026-04-01.md
uv run python scripts/compile.py --dry-run
```

### `query.py`
Loads entire knowledge base into context (index + all articles). No RAG.

```bash
uv run python scripts/query.py "What auth patterns do I use?"
uv run python scripts/query.py "What's my error handling strategy?" --file-back
```

With `--file-back`: creates a Q&A article in `knowledge/qa/` and updates index.md and log.md.

### `lint.py`
```bash
uv run python scripts/lint.py                    # all checks
uv run python scripts/lint.py --structural-only  # skip LLM check (free)
```
Reports saved to `reports/lint-YYYY-MM-DD.md`.

---

## State Tracking

`scripts/state.json` tracks:
- `ingested` — map of daily log filenames to SHA-256 hashes, compilation timestamps, and costs
- `query_count` — total queries run
- `last_lint` — timestamp of most recent lint
- `total_cost` — cumulative API cost

`scripts/last-flush.json` tracks flush deduplication (session_id + timestamp). Both are gitignored and regenerated automatically.

---

## Full Project Structure

```
claude-memory-compiler/
├── .claude/
│   └── settings.json         # Claude Code hook configuration
├── AGENTS.md                 # Schema + full technical reference
├── README.md                 # Concise overview + quick start
├── pyproject.toml            # Dependencies (at root so hooks can find it)
├── daily/                    # "Source code" — conversation logs (immutable)
├── knowledge/                # "Executable" — compiled knowledge (LLM-owned)
│   ├── index.md              #   Master catalog — THE retrieval mechanism
│   ├── log.md                #   Append-only build log
│   ├── concepts/             #   Atomic knowledge articles
│   ├── connections/          #   Cross-cutting insights linking 2+ concepts
│   └── qa/                   #   Filed query answers (compounding knowledge)
├── scripts/
│   ├── compile.py            #   Compile daily logs → knowledge articles
│   ├── query.py              #   Ask questions (index-guided, no RAG)
│   ├── lint.py               #   7 health checks
│   ├── flush.py              #   Extract memories from conversations (background)
│   ├── config.py             #   Path constants
│   └── utils.py              #   Shared helpers
├── hooks/
│   ├── session-start.py      #   Injects knowledge into every session
│   ├── session-end.py        #   Extracts conversation → daily log
│   └── pre-compact.py        #   Safety net: captures context before compaction
└── reports/                  # Lint reports (gitignored)
```

---

## Dependencies

```toml
[project]
requires-python = ">=3.12"
dependencies = [
    "claude-agent-sdk>=0.1.29",   # Claude Agent SDK for LLM calls with tool use
    "python-dotenv>=1.0.0",        # Environment variable management
    "tzdata>=2024.1",              # Timezone data
]
```

No separate API key needed — uses Claude Code's built-in credentials at `~/.claude/.credentials.json`.

---

## Cost Reference

| Operation | Cost |
|-----------|------|
| Compile one daily log | $0.45–0.65 |
| Query (no file-back) | ~$0.15–0.25 |
| Query (with file-back) | ~$0.25–0.40 |
| Full lint (with contradictions) | ~$0.15–0.25 |
| Structural lint only | $0.00 |
| Memory flush (per session) | ~$0.02–0.05 |

---

## What's Claude-Specific (Must Be Re-Designed for Copilot)

| Component | Claude Code | GitHub Copilot Equivalent |
|-----------|-------------|--------------------------|
| Hook config | `.claude/settings.json` | `.github/hooks/*.json` |
| Hook events | `SessionStart`, `PreCompact`, `SessionEnd` | `sessionStart`, `preToolUse`, `postToolUse`, `userPromptSubmitted`, `sessionEnd` |
| LLM calls | `claude-agent-sdk` → `query()` | `@github/copilot-sdk` → `createSession()` |
| Credentials | `~/.claude/.credentials.json` | GitHub auth / PAT / IDE extension |
| Schema file | `CLAUDE.md` / `AGENTS.md` | `AGENTS.md` (supported by Copilot natively) |
| Transcript source | `.jsonl` files via `transcript_path` | Hook input via stdin (JSON), or custom logging |
| `permission_mode="acceptEdits"` | Native Claude Code feature | Must implement via `onPermissionRequest` callback |
| Recursion guard | `CLAUDE_INVOKED_BY` env var | Custom env var + guard logic |
| Pre-compact hook | Claude Code specific event | Must adapt to `preToolUse` or session context management |

---

## What Stays the Same

- Three-layer architecture (raw sources / wiki / schema)
- Directory structure: `daily/`, `knowledge/`, `scripts/`
- Article formats (YAML frontmatter + wikilinks + encyclopedia style)
- `index.md` as primary retrieval mechanism (no RAG needed at personal scale)
- `log.md` as append-only build log
- `state.json` for hash-based incremental compilation
- 7 lint checks
- `--file-back` pattern for compounding knowledge from queries
- Obsidian compatibility (pure markdown + `[[wikilinks]]`)

---

## Key Insights for Adaptation

1. **The detached background process pattern is critical** — flush.py must survive after the hook process exits. This needs careful handling in any runtime.

2. **Recursion guard is non-negotiable** — when the LLM calls tools to write knowledge files, those tool calls would trigger hooks again without the guard.

3. **The `index.md`-first query pattern is the core innovation** — everything else is scaffolding. This is what makes it work without a vector database.

4. **Obsidian is the IDE** — keeping the knowledge base as plain markdown with `[[wikilinks]]` is what enables graph view, backlinks, and community plugin ecosystem.

5. **Cost grows with KB size** — the compile operation loads the entire existing KB into context each time. At scale, this becomes expensive and requires incremental strategies.
