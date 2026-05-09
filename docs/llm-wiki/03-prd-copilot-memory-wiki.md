# PRD: Copilot Memory Wiki — LLM Knowledge Base for GitHub Copilot

> **Status:** Planning  
> **Date:** April 2026  
> **Owner:** cdd-agent project  
> **References:**  
> - [Karpathy's LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)  
> - [claude-memory-compiler](https://github.com/coleam00/claude-memory-compiler) (cloned at `docs/dev-docs/llm-wiki/claude-memory-compiler/`)  
> - [GitHub Copilot TypeScript SDK](https://github.com/github/copilot-sdk/blob/main/nodejs/README.md) — v0.3.0 public preview  
> - [GitHub Copilot Customization Cheat Sheet](https://docs.github.com/en/copilot/reference/customization-cheat-sheet)  
> - `docs/dev-docs/llm-wiki/02-github-copilot-hooks-agents-research.md` — full Copilot primitives  
> - `docs/dev-docs/llm-wiki/04-open-source-mechanisms-tricks.md` — community repo research

---

## 1. Problem Statement

Every GitHub Copilot session starts from zero. Decisions made last week, patterns discovered last month, architectural choices and their rationale, gotchas that cost hours to debug — all of it is lost between sessions. The LLM is capable, but amnesiac.

Current workarounds:
- `.github/copilot-instructions.md` can hold static context, but must be manually maintained
- `memories/repo/` in this project holds some notes, but coverage is incomplete and unsearchable
- No mechanism to automatically capture what we learn during coding sessions

The result: repeated explanations, re-discovered mistakes, inconsistent patterns across sessions.

---

## 2. Vision

Build a **self-maintaining knowledge base** that:
- Automatically captures key decisions, patterns, and lessons from Copilot coding sessions
- Compiles those captures into a structured, cross-referenced wiki
- Injects relevant context back into every new session automatically
- Is browsable in Obsidian with graph view and backlinks
- Works natively with GitHub Copilot's customization primitives (hooks, AGENTS.md, skills)
- Does NOT require a vector database or embeddings at current scale

> "Obsidian is the IDE; the LLM is the programmer; the wiki is the codebase." — Karpathy

---

## 3. Target Users

| User | How They Benefit |
|------|-----------------|
| **Developer (human)** | Copilot sessions start with full project context; never re-explains architecture; consistent advice aligned with past decisions |
| **LLM (Copilot)** | Receives a structured index of accumulated knowledge at session start; understands project-specific patterns without re-discovery |
| **Future contributors** | Onboarding is accelerated by browsing the compiled knowledge base in Obsidian |

---

## 4. Non-Goals

- No vector database / embeddings (not needed at personal scale ≤500 articles, per Karpathy's insight)
- No LLM training or fine-tuning
- Not a replacement for `README.md` or architecture docs (those remain human-maintained)
- Not a real-time RAG system — this is an offline-compiled, index-guided retrieval pattern
- Not multi-user or collaborative (single developer focus for v1)

---

## 5. Architecture

Two complementary approaches are supported. **Approach A** uses the JSON hook config (`.github/hooks/memory.json`) — works with any Copilot interface without code. **Approach B** uses the TypeScript SDK (`npm install @github/copilot-sdk`) which unlocks `session.getMessages()` as a richer transcript path, eliminating the need for the incremental prompt-logger hook.

```
╔══════════════════════════════════════════════════════════════╗
║           APPROACH A — JSON Hooks (.github/hooks/)           ║
╚══════════════════════════════════════════════════════════════╝

                          ┌─────────────────────────────────┐
                          │      GitHub Copilot Session       │
                          │                                   │
                          │  ┌─────────────────────────────┐ │
sessionStart hook ───────────▶  knowledge/index.md injected  │ │
                          │  └─────────────────────────────┘ │
                          │                                   │
userPromptSubmitted hook──────▶  append to session log        │
postToolUse hook──────────────▶  capture tool context         │
                          │                                   │
sessionEnd hook ──────────────▶  spawn flush.ts (background)  │
                          └─────────────────────────────────┘

╔══════════════════════════════════════════════════════════════╗
║     APPROACH B — TypeScript SDK (@github/copilot-sdk)        ║
╚══════════════════════════════════════════════════════════════╝

                          ┌─────────────────────────────────┐
                          │      CopilotClient session        │
                          │                                   │
onSessionStart hook ─────────▶  inject hot.md + index.md     │
                          │      (additionalContext)          │
                          │                                   │
onSessionEnd hook ───────────▶  session.getMessages()        │
                          │      → write transcript JSON      │
                          │      → spawn flush.js (detached)  │
                          │                                   │
/wiki-query command ─────────▶  query.ts inline              │
/wiki-update command─────────▶  compile.ts inline            │
                          └─────────────────────────────────┘
                                         │
                                         ▼
                          ┌─────────────────────────────────┐
                          │    flush.ts (background)          │
                          │  Headless CopilotClient session   │
                          │  — no external LLM needed —       │
                          │  → appends to daily/YYYY-MM-DD.md│
                          └─────────────┬───────────────────┘
                                        │  (past 6PM or manual)
                                        ▼
                          ┌─────────────────────────────────┐
                          │    compile.ts (background)        │
                          │  daily/YYYY-MM-DD.md             │
                          │       → knowledge/concepts/      │
                          │       → knowledge/connections/   │
                          │       → knowledge/qa/            │
                          │       → knowledge/index.md       │
                          └─────────────────────────────────┘
                                        │
                                        ▼
                          ┌─────────────────────────────────┐
                          │    Obsidian Vault                 │
                          │  knowledge/ (graph view,         │
                          │  backlinks, search, Dataview)    │
                          └─────────────────────────────────┘
```

---

## 6. Key Differences from `claude-memory-compiler`

| Aspect | claude-memory-compiler | **Copilot Memory Wiki** |
|--------|----------------------|------------------------|
| Target LLM | Claude Code | GitHub Copilot |
| Hook config | `.claude/settings.json` | `.github/hooks/memory.json` |
| Hook events | `SessionStart`, `PreCompact`, `SessionEnd` | `sessionStart`, `userPromptSubmitted`, `postToolUse`, `sessionEnd` (JSON config) **or** TypeScript SDK hooks |
| No PreCompact? | Has it natively | **TS SDK:** `session.getMessages()` retrieves full transcript at session end — no PreCompact needed. JSON fallback: continuous `userPromptSubmitted` logging |
| Transcript access | JSONL file on disk | **TS SDK:** `session.getMessages()` returns structured event array; no file parsing required |
| Session storage | `~/.claude/` | `session.workspace_path` → `~/.copilot/session-state/{session_id}/` |
| Context compaction | `PreCompact` hook | `infiniteSessions` with `backgroundCompactionThreshold: 0.80` (partial equivalent) |
| Slash commands | N/A | `CommandDefinition` — `/wiki-query`, `/wiki-update`, `/wiki-lint`, `/wiki-ingest` |
| LLM for flush/compile | Claude Agent SDK | **Copilot SDK itself** — headless `CopilotClient` session; no external API dependency |
| Schema file | `AGENTS.md` | `AGENTS.md` (same — works with both!) |
| Credentials | `~/.claude/.credentials.json` | `gh auth` / `GITHUB_TOKEN` — whatever Copilot already uses |
| Language | Python | **TypeScript** (`@github/copilot-sdk`) |
| Obsidian | Optional | First-class (mentioned in codebase notes) |

---

## 7. Directory Structure

```
.llm-wiki/                        # Root of the memory system (gitignored data, committed schema)
├── AGENTS.md                     # Schema: tells Copilot how the wiki works (committed)
├── hooks/
│   ├── session-start.ts          # Inject index.md + hot.md at session start
│   ├── session-end.ts            # Spawn background flush
│   └── prompt-logger.ts          # Log prompts + tool results during session (JSON hook fallback)
├── scripts/
│   ├── flush.ts                  # Extract knowledge from session log → daily/ (headless CopilotClient)
│   ├── compile.ts                # Compile daily/ → knowledge/ (headless CopilotClient)
│   ├── query.ts                  # Ask the knowledge base (index-guided)
│   ├── lint.ts                   # 7 health checks
│   ├── config.ts                 # Path constants
│   ├── utils.ts                  # Shared helpers
│   └── state.json                # Hash tracking for incremental compilation (gitignored)
├── daily/                        # Session logs (gitignored OR committed — choice)
│   └── YYYY-MM-DD.md
└── knowledge/                    # Compiled wiki (committed — this is the artifact)
    ├── index.md                  # Master catalog — THE retrieval mechanism
    ├── log.md                    # Append-only build log
    ├── concepts/                 # Atomic knowledge articles
    ├── connections/              # Cross-cutting insights linking 2+ concepts
    └── qa/                       # Filed query answers

.github/hooks/
└── memory.json                   # Copilot hook configuration
```

---

## 8. Core Components

### 8.1 Hook Configuration (`memory.json`)

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      {
        "type": "command",
        "bash": "node .llm-wiki/dist/hooks/session-start.js",
        "cwd": ".",
        "timeoutSec": 10
      }
    ],
    "userPromptSubmitted": [
      {
        "type": "command",
        "bash": "node .llm-wiki/dist/hooks/prompt-logger.js prompt",
        "cwd": ".",
        "env": { "HOOK_EVENT": "prompt" },
        "timeoutSec": 5
      }
    ],
    "sessionEnd": [
      {
        "type": "command",
        "bash": "node .llm-wiki/dist/hooks/session-end.js",
        "cwd": ".",
        "timeoutSec": 30
      }
    ]
  }
}
```

### 8.2 Session Start Hook

Reads `knowledge/index.md` and injects it as context into the Copilot session.

Key design decisions:
- Pure local I/O — no API calls, must complete in <10 seconds
- Truncate to 20,000 characters maximum (context window consideration)
- Prepend the most recent daily log if today's log exists
- Output format: plain text (printed to stdout, passed as additional context by Copilot)

### 8.3 Prompt Logger Hook (Approach A fallback)

Used only with the JSON hooks approach when the SDK wrapper is not running:
- `userPromptSubmitted` → `node prompt-logger.js` appends user message to a temp session log
- `postToolUse` → `node prompt-logger.js` appends tool name + result summary

With Approach B (TypeScript SDK) this hook is **not needed** — `session.getMessages()` in `onSessionEnd` returns the complete structured history in one call.

### 8.3-B TypeScript SDK Session Hook (Approach B — primary)

Install: `npm install @github/copilot-sdk` (requires Node.js 18+, GitHub Copilot CLI)

Authentication: uses existing `gh auth` login or `GITHUB_TOKEN` — **no additional API keys required**.

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";
import { spawnDetached } from "./utils.js";
import { readFileSync, existsSync, writeFileSync } from "fs";
import { join } from "path";

const WIKI_ROOT = ".llm-wiki";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
  onPermissionRequest: approveAll,
  infiniteSessions: {
    enabled: true,
    backgroundCompactionThreshold: 0.80,
  },
  hooks: {
    onSessionStart: async (input) => {
      const parts: string[] = [];
      const hot      = join(WIKI_ROOT, "knowledge/hot.md");
      const todayLog = join(WIKI_ROOT, `daily/${new Date().toISOString().slice(0, 10)}.md`);
      const index    = join(WIKI_ROOT, "knowledge/index.md");
      if (existsSync(hot))      parts.push(readFileSync(hot,      "utf8").slice(0,  5_000));
      if (existsSync(todayLog)) parts.push(readFileSync(todayLog, "utf8").slice(0,  3_000));
      if (existsSync(index))    parts.push(readFileSync(index,    "utf8").slice(0, 15_000));
      return parts.length ? { additionalContext: parts.join("\n---\n") } : null;
    },

    onSessionEnd: async (input, invocation) => {
      const messages = await session.getMessages();
      const transcriptPath = join(WIKI_ROOT, `daily/.tmp-${invocation.sessionId}.json`);
      writeFileSync(transcriptPath, JSON.stringify(messages.map(m => m.data), null, 2));
      spawnDetached("node", [".llm-wiki/dist/scripts/flush.js", "--transcript", transcriptPath], {
        WIKI_INVOKED_BY: "memory_flush",
      });
    },
  },
  commands: [
    {
      name: "wiki-query",
      description: "Query the LLM wiki knowledge base",
      handler: async (ctx) => {
        const { execSync } = await import("child_process");
        console.log(execSync(`node .llm-wiki/dist/scripts/query.js "${ctx.args}"`, { encoding: "utf8" }));
      },
    },
    {
      name: "wiki-update",
      description: "Compile pending daily logs into wiki articles",
      handler: async () => {
        spawnDetached("node", [".llm-wiki/dist/scripts/compile.js"]);
        console.log("Wiki compilation started in background.");
      },
    },
    {
      name: "wiki-lint",
      description: "Run wiki health checks",
      handler: async () => {
        const { execSync } = await import("child_process");
        console.log(execSync("node .llm-wiki/dist/scripts/lint.js", { encoding: "utf8" }));
      },
    },
  ],
});

console.log(`Session workspace: ${session.workspace_path}`);
// => ~/.copilot/session-state/{session_id}/
```

**Key advantages over JSON hooks approach:**

| Feature | JSON Hooks | TypeScript SDK |
|---------|-----------|----------------|
| Transcript capture | Incremental (miss-able) | `session.getMessages()` — 100% reliable |
| Session storage path | Custom temp files | `session.workspace_path` built-in |
| Slash commands | Not available | `CommandDefinition` — `/wiki-query` etc. |
| Context compaction signal | None | `infiniteSessions.backgroundCompactionThreshold` |
| External LLM dependency | None | **None** — flush/compile reuse Copilot auth |
| Setup complexity | Drop 1 JSON file | Compile TS once (`npm run build`) |

### 8.4 Session End Hook

Spawns `flush.ts` (compiled to `flush.js`) as a **fully detached background process** (survives after hook process exits):

```typescript
import { spawn } from "child_process";
import { env } from "process";

export function spawnDetached(cmd: string, args: string[], extraEnv: Record<string,string> = {}) {
  const child = spawn(cmd, args, {
    detached: true,
    stdio: "ignore",
    env: { ...env, ...extraEnv },
  });
  child.unref();  // let parent process exit without waiting
}

// Usage in onSessionEnd:
spawnDetached("node", [".llm-wiki/dist/scripts/flush.js", "--transcript", transcriptPath], {
  WIKI_INVOKED_BY: "memory_flush",
});
```

### 8.5 flush.ts — Knowledge Extractor

Runs as a headless Node.js script using the Copilot TypeScript SDK — **no external LLM API key needed**. Uses whatever Copilot model/auth is already configured.

1. Guards against recursion via `WIKI_INVOKED_BY` env var
2. Reads the session transcript JSON written by `onSessionEnd`
3. Opens a headless `CopilotClient` session and calls `session.send()` with the extraction prompt: *"What are the key decisions, patterns, and lessons from this session?"*
4. Writes structured output to `daily/YYYY-MM-DD.md`
5. After 6 PM local time and if daily log changed → spawns `compile.ts`
6. Deduplication via `state.json` (session_id + timestamp, 60-second window)

```typescript
// flush.ts (simplified)
import { CopilotClient, approveAll } from "@github/copilot-sdk";
import { readFileSync, appendFileSync } from "fs";

if (process.env.WIKI_INVOKED_BY) process.exit(0); // recursion guard

const transcriptArg = process.argv[process.argv.indexOf("--transcript") + 1];
const transcript = readFileSync(transcriptArg, "utf8");

const client = new CopilotClient();
await client.start();
const session = await client.createSession({ onPermissionRequest: approveAll });

await session.send(
  `Extract key decisions, patterns, and lessons from this session transcript.\n` +
  `Format as Markdown with ## Key Decisions, ## Patterns, ## Lessons sections.\n\n` +
  `TRANSCRIPT:\n${transcript}`
);
// collect assistant response and write to daily/YYYY-MM-DD.md
await session.disconnect();
await client.stop();
```

### 8.6 compile.ts — Knowledge Compiler

Also runs as a headless `CopilotClient` session — **zero external dependencies**. Copilot itself synthesises the knowledge:

1. Read `AGENTS.md` (schema)
2. Read `knowledge/index.md` (current state)
3. Read new/changed daily logs (hash-tracked in `state.json`)
4. Open a headless Copilot session; instruct it to extract concepts, update connections, create new articles
5. Write generated article files to `knowledge/`
6. Update `knowledge/index.md` and `knowledge/hot.md`
7. Append to `knowledge/log.md`

**Model choice:** configure via `COPILOT_MODEL` env var (default: whatever the user's Copilot subscription provides). No extra billing beyond normal Copilot usage.

### 8.7 AGENTS.md (Schema)

The key schema file. Tells Copilot:
- How the wiki is structured (three layers, article formats, conventions)
- What to do when asked to ingest a new source
- How to query the knowledge base
- How to run lint checks
- Wikilink format, frontmatter conventions, file naming conventions

`AGENTS.md` is recognized natively by GitHub Copilot, Claude Code, and OpenAI Codex — making this wiki format truly LLM-agnostic.

---

## 9. Article Format Conventions

### Concept Articles (`knowledge/concepts/`)
```yaml
---
title: "Concept Name"
aliases: [alternate, abbrev]
tags: [domain, topic, cdd-agent]
sources:
  - "daily/2026-04-01.md"
created: 2026-04-01
updated: 2026-04-03
---

[2-4 sentence core explanation]

## Key Points
- [Bullet: self-contained facts]

## Details
[Deeper explanation, encyclopedia style]

## Related Concepts
- [[concepts/related]] - How it connects

## Sources
- [[daily/2026-04-01.md]] - Initial discovery
```

### Connection Articles (`knowledge/connections/`)
Cross-cutting synthesis linking 2+ concepts. Created when a session reveals a non-obvious relationship.

### Q&A Articles (`knowledge/qa/`)
Filed answers from queries. Use `query.ts --file-back` to auto-create these. This is the **compounding loop** — every question makes the KB smarter.

### Conventions
- **Wikilinks:** Obsidian-style `[[path/to/article]]` without `.md` extension
- **Style:** Encyclopedia-style, factual, concise, third-person where appropriate
- **Dates:** ISO 8601 (`YYYY-MM-DD`)
- **File naming:** `lowercase-with-hyphens.md`
- **All articles:** must have YAML frontmatter; must link back to source daily logs

---

## 10. Obsidian Integration

The `knowledge/` directory is a valid Obsidian vault — point Obsidian at it to get:
- **Graph view** — see the shape of knowledge; identify hubs and orphans
- **Backlinks panel** — every article shows what links to it
- **Dataview plugin** — query YAML frontmatter for dynamic tables (e.g., all articles tagged `fastapi`)
- **Marp plugin** — generate slide decks from wiki content
- **Web Clipper** — browser extension for clipping articles into `raw/` collection

---

## 10.5 Community Mechanisms to Integrate

Research across 6 open-source LLM wiki implementations (see `04-open-source-mechanisms-tricks.md` for full details) surfaces these high-value mechanisms to adopt:

### P0 — Implement First (< 1 day each)

| Mechanism | Source Repo | Implementation |
|-----------|-------------|----------------|
| **Hot cache** (`hot.md`) | AgriciDaniel/claude-obsidian | Top-20 highest-traffic articles pre-assembled into one file; injected alongside `index.md` at session start. Avoids re-reading 20 files per session. |
| **Delta manifest** (`.manifest.json`) | Ar9av/obsidian-wiki | Per-article hash + last-modified. `compile.ts` only reprocesses changed daily logs. Already partially covered by `state.json` — formalize with full manifest. |
| **Provenance tags** | Ar9av/obsidian-wiki | Every compiled article carries `sources:` frontmatter linking back to specific daily logs. Prevents hallucination drift; enables "show your work" audits. |
| **LEARNED.md** (TELOS) | danielmiessler/PAI | A separate append-only file per project area capturing validated learnings with ISO dates. Simpler than full article format; great for quick-capture during sessions. |

### P1 — Implement in Phase 3+

| Mechanism | Source Repo | Implementation |
|-----------|-------------|----------------|
| **Compiled truth+timeline** page format | garrytan/gbrain | Every concept article gets a `## Timeline` section recording the evolution of understanding. Prevents the LLM from treating stale facts as current. |
| **Tiered retrieval** | Ar9av/obsidian-wiki | Session start injects: (1) `hot.md` always, (2) today's `daily/` log, (3) `index.md` summary — all within a single context window budget. |
| **wiki-update skill** | Ar9av/obsidian-wiki | A `.github/skills/wiki-update/SKILL.md` that triggers `compile.ts` when Copilot detects it has generated novel insights during a session. Git-delta detection. |
| **Inbox protocol** | yogirk/sparks | Unprocessed captures land in `.llm-wiki/inbox/` before classification. Reduces friction during sessions — capture fast, classify later. |
| **Cross-project AGENTS.md snippet** | Multiple | `AGENTS.md` includes a reusable "wiki query" block so any project using this wiki can adopt the same schema. |

### P2 — Consider at Scale (>500 articles)

| Mechanism | Notes |
|-----------|-------|
| `qmd` hybrid BM25/vector search | Drop-in markdown search; avoids RAG infrastructure until truly needed |
| d3-force graph viz | `doum1004/llmwiki-cli` pattern — GitHub Pages auto-publish from `knowledge/` |
| Fail-improve loop | `garrytan/gbrain` — compile.py self-evaluates output quality and re-runs if below threshold |

---

## 11. Enhancements Over claude-memory-compiler

### 11.1 Copilot SDK as the LLM Engine (Zero External Dependencies)
- `flush.ts` and `compile.ts` open a headless `CopilotClient` session to do the LLM work
- Authentication reuses existing `gh auth` login or `GITHUB_TOKEN` — no extra API keys
- No billing beyond normal Copilot subscription
- Provider-agnostic: works with gpt-5, claude-sonnet, or any BYOK model the user has configured
- This makes the wiki **fully portable** — drop `.llm-wiki/` into any repo, `npm install`, done

### 11.2 Domain Knowledge Seeding
Because this wiki is deployed alongside the `cdd-agent` codebase initially, the schema can be pre-seeded with domain knowledge:
- Clean Architecture layer rules
- Known port/adapter patterns
- Legal domain context (CDD, WWFT, AML)
- GraphRAG pipeline specifics
- Performance baselines and test strategies

**The wiki itself is project-agnostic** — the domain knowledge lives in `knowledge/` articles, not in the tool code.

### 11.3 Transcript Capture Without JSONL
Replaces the Claude Code JSONL transcript parsing with the TypeScript SDK's `session.getMessages()` — a single call at session end returns the complete structured history.

### 11.4 Skill for Wiki Operations
A custom skill that Copilot loads when relevant:
```
.github/skills/llm-wiki/SKILL.md
```
This skill tells Copilot how to:
- Ingest a new source into the wiki
- Query the wiki and file answers back
- Run lint and fix detected issues

### 11.5 Multi-Source Support
Not just session transcripts — the wiki can also ingest any text source:
- Markdown docs from any repo
- External articles clipped via Obsidian Web Clipper
- Meeting notes, architecture decisions
- Batch-import via `node .llm-wiki/dist/scripts/ingest.js <file>`

---

## 12. Implementation Phases

### Phase 0: Research & Planning ✓ (current)
- [x] Karpathy's original note documented
- [x] claude-memory-compiler analyzed and cloned
- [x] GitHub Copilot hooks/agents documented
- [x] PRD written

### Phase 1: Foundation
- [ ] Create `.llm-wiki/` directory structure with `inbox/` subdirectory
- [ ] Scaffold TypeScript project: `package.json`, `tsconfig.json`, `@github/copilot-sdk` dependency
- [ ] Write `AGENTS.md` schema
- [ ] Implement `session-start.ts` — tiered injection: `hot.md` + today's daily + `index.md`
- [ ] Seed `knowledge/index.md` + `knowledge/hot.md` with initial entries
- [ ] Test hook injection with Copilot CLI
- [ ] Create `LEARNED.md` per-area captures (P0 — TELOS pattern)

### Phase 2: Capture Pipeline
- **Primary (TS SDK):** `onSessionEnd` calls `session.getMessages()` — no incremental logging needed
- **Fallback (JSON hooks):** `prompt-logger.ts` compiled to `.js` for environments without the SDK wrapper
- [ ] Implement `session-end.ts` — detached child process spawn via `child_process.spawn({ detached: true })`
- [ ] Implement `flush.ts` using headless `CopilotClient` — session → daily log
- [ ] Implement provenance tags in flushed articles (P0 — `sources:` frontmatter)
- [ ] Implement `state.json` deduplication + delta manifest `.manifest.json` (P0)
- [ ] Write recursion guard pattern (`WIKI_INVOKED_BY` env var)
- [ ] Add inbox protocol: unprocessed captures → `.llm-wiki/inbox/` (P1)

### Phase 3: Compilation
- [ ] Implement `compile.ts` using headless `CopilotClient` (no external LLM)
- [ ] Add compiled truth+timeline format to article schema (P1 — `## Timeline` section)
- [ ] Implement `hot.md` refresh in compile output (P0 — top-20 most-accessed articles)
- [ ] Seed initial knowledge base from existing `docs/` content via `ingest.ts`
- [ ] Define all article formats and YAML frontmatter schema

### Phase 4: Query, Lint & Slash Commands
- [ ] Implement `query.ts` — index-guided retrieval, headless Copilot session
- [ ] Implement `lint.ts` — 7 health checks (6 structural, 1 LLM via headless session)
- [ ] Add `--file-back` option to `query.ts`
- [ ] Register `/wiki-query`, `/wiki-update`, `/wiki-lint`, `/wiki-ingest` as `CommandDefinition`s in SDK wrapper

### Phase 5: Skill & Agent
- [ ] Write `.github/skills/llm-wiki/SKILL.md` (incl. wiki-update trigger pattern from P1)
- [ ] Write `.github/agents/wiki-compiler.agent.md`
- [ ] Test Copilot auto-activation of skill on relevant prompts

### Phase 6: Obsidian Setup
- [ ] Point Obsidian vault at `knowledge/`
- [ ] Configure Dataview plugin queries
- [ ] Set up Web Clipper for source ingestion
- [ ] Document Obsidian workflow in `AGENTS.md`

---

## 13. Risks & Mitigations

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Copilot VS Code hooks still in preview — may be unstable | Medium | Use Copilot CLI for hooks; test VS Code separately |
| No `PreCompact` equivalent in Copilot — lose long-session context | **Resolved (TS SDK)** | `session.getMessages()` retrieves full transcript at session end — no partial logging needed. JSON hook fallback: continuous `userPromptSubmitted` logging. `infiniteSessions` compaction events are a partial signal equivalent. |
| External LLM API dependency for flush/compile | **Non-issue** | `flush.ts` and `compile.ts` use headless `CopilotClient` — same auth as the user's Copilot session, zero extra credentials. |
| Gemini API rate limits during compilation | N/A — removed | flush/compile use Copilot SDK; no Gemini dependency |
| Knowledge base grows too large for index-guided retrieval | Low (long-term) | Plan: add `qmd` search or hybrid RAG at ~2,000 articles |
| Compilation produces hallucinated facts | Medium | Strict "cite sources" rules in AGENTS.md; link every claim to daily log |
| Hook invokes itself recursively | Medium | `WIKI_INVOKED_BY` env var guard in all scripts |
| Daily logs contain sensitive data | Low | `.gitignore` daily logs; only commit compiled knowledge |

---

## 14. Success Metrics

| Metric | Target |
|--------|--------|
| Session start includes relevant KB context | 100% of sessions with existing KB |
| Knowledge articles created per week | 5–15 |
| Time to find a past decision | < 30 seconds via Obsidian search |
| Compilation cost per week | $0 extra — uses Copilot subscription |
| LLM repetition of explained concepts | Drops to near zero after 4 weeks |

---

## 15. Open Questions

1. **Where does `daily/` live?** In the repo (committed) or gitignored? Committed enables shared team history; gitignored keeps sensitive conversation context private.

2. **Should `knowledge/` be committed to the repo?** Yes — this is the compiled artifact and should be version-controlled. It evolves with the codebase.

3. **Which model for compile?** Configured via `COPILOT_MODEL` env var. Default is whatever the user's Copilot subscription provides. No extra cost beyond the subscription.

4. **Should we expose `knowledge/` as an MCP server?** Long-term: yes. This would allow any MCP-compatible editor to query the KB. Short-term: overkill.

5. **Should we extend to index `docs/` from the cdd-agent project?** The existing `docs/dev-docs/` folder is rich — batch ingestion would seed a valuable initial KB.

---

## 16. Key Commands (Target CLI Interface)

```bash
# Build the TypeScript scripts once
cd .llm-wiki && npm install && npm run build

# Compile new daily logs into knowledge articles
node .llm-wiki/dist/scripts/compile.js

# Compile everything (force)
node .llm-wiki/dist/scripts/compile.js --all

# Query the knowledge base
node .llm-wiki/dist/scripts/query.js "What is our approach to error handling?"

# Query and file the answer back into the KB
node .llm-wiki/dist/scripts/query.js "How does the RAG pipeline work?" --file-back

# Run health checks (structural only — free)
node .llm-wiki/dist/scripts/lint.js --structural-only

# Run all health checks including LLM contradiction check
node .llm-wiki/dist/scripts/lint.js

# Manual flush (force-capture current session without waiting for session end hook)
node .llm-wiki/dist/scripts/flush.js

# Ingest an external file into the wiki
node .llm-wiki/dist/scripts/ingest.js docs/dev-docs/some-research.md
```

---

## 17. Related Projects & Further Reading

| Resource | Relevance |
|----------|-----------|
| [Karpathy's LLM Wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) | Original pattern — read first |
| `docs/dev-docs/llm-wiki/00-karpathy-llm-wiki-original.md` | Our annotated transcription |
| `docs/dev-docs/llm-wiki/01-claude-memory-compiler-analysis.md` | Reference implementation analysis |
| `docs/dev-docs/llm-wiki/02-github-copilot-hooks-agents-research.md` | Copilot API/hooks research |
| `docs/dev-docs/llm-wiki/claude-memory-compiler/` | Cloned reference implementation |
| [GitHub Copilot Customization Cheat Sheet](https://docs.github.com/en/copilot/reference/customization-cheat-sheet) | Official docs |
| `docs/dev-docs/llm-wiki/04-open-source-mechanisms-tricks.md` | Community repo research — P0/P1/P2 mechanism catalog |
| [github/copilot-sdk TypeScript README](https://github.com/github/copilot-sdk/blob/main/nodejs/README.md) | Full TS SDK API: hooks, `getMessages()`, commands, BYOK |
| [github/copilot-sdk hooks guide](https://github.com/github/copilot-sdk/blob/main/docs/features/hooks.md) | Best practices, use-case patterns for all 6 hook types |
| [Synthadoc](https://github.com/axoviq-ai/synthadoc) | Most production-ready community implementation |
| [sparks](https://github.com/yogirk/sparks) | Go binary for mechanical wiki ops — could replace Python scripts |
| [garrytan/gbrain](https://github.com/garrytan/gbrain) | Compiled truth+timeline format, signal detector, fail-improve loop |
| [danielmiessler/PAI](https://github.com/danielmiessler/PAI) | TELOS files (LEARNED.md), hot/warm/cold memory tiers |
| [qmd](https://github.com/tobi/qmd) | Hybrid BM25/vector search for markdown at scale |
