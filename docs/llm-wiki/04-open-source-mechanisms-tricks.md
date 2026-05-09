# Open-Source LLM Wiki: Mechanisms & Tricks for Code Knowledge and Personal Learning

> Research compiled April 2026 — covers community implementations that extend Karpathy's LLM Wiki
> pattern with progress tracking, code-specific learning, and personal growth mechanisms.

---

## Overview

Karpathy's gist sparked an ecosystem of open-source projects that each contribute distinct mechanisms.
This doc catalogs the most valuable tricks, organized by the problem they solve:

1. [Project Directory](#1-project-directory)
2. [Core Mechanisms: Storage & Tracking](#2-core-mechanisms-storage--tracking)
3. [Core Mechanisms: Knowledge Quality](#3-core-mechanisms-knowledge-quality)
4. [Core Mechanisms: Retrieval at Scale](#4-core-mechanisms-retrieval-at-scale)
5. [Code Knowledge Specific Tricks](#5-code-knowledge-specific-tricks)
6. [Personal Learning & Progress Tracking](#6-personal-learning--progress-tracking)
7. [Capture Ergonomics](#7-capture-ergonomics)
8. [Agent Runtime Architecture](#8-agent-runtime-architecture)
9. [Visualization & Navigation](#9-visualization--navigation)
10. [Synthesis Table: What to Steal](#10-synthesis-table-what-to-steal)

---

## 1. Project Directory

| Repo | Language | Stars | Key Angle |
|------|----------|-------|-----------|
| [Ar9av/obsidian-wiki](https://github.com/Ar9av/obsidian-wiki) | Python/Shell | 614 | Agent-skill framework, multi-agent ingest, QMD semantic search |
| [AgriciDaniel/claude-obsidian](https://github.com/AgriciDaniel/claude-obsidian) | Python/Shell | 3.2k | DragonScale extension, hot cache, autoresearch, 11 skills |
| [garrytan/gbrain](https://github.com/garrytan/gbrain) | TypeScript | 11.2k | Always-on signal detector, compiled-truth+timeline, typed graph, 29 skills |
| [yogirk/sparks](https://github.com/yogirk/sparks) | Go | 3 | Go binary runtime separates mechanical from semantic work |
| [doum1004/llmwiki-cli](https://github.com/doum1004/llmwiki-cli) | TypeScript | 31 | Pure CLI storage tool, git auto-commit, d3 graph on GitHub Pages |
| [danielmiessler/Personal_AI_Infrastructure](https://github.com/danielmiessler/Personal_AI_Infrastructure) | TypeScript | 11.8k | TELOS goal files, hot/warm/cold memory tiers, continuous-learning loop |

---

## 2. Core Mechanisms: Storage & Tracking

### 2.1 Delta Tracking via Manifest

**Source:** obsidian-wiki, llmwiki-cli, sparks

The most impactful single mechanism. Instead of re-ingesting the full vault every session, track what
has been processed.

**obsidian-wiki** stores a `.manifest.json` at the vault root:

```json
{
  "sources": {
    "raw/meeting-2026-03-15.md": {
      "ingested_at": "2026-03-15T14:32:00Z",
      "wiki_pages": ["entities/alice.md", "concepts/rate-limiting.md"],
      "hash": "sha256:abc123"
    }
  }
}
```

On next ingest: compute delta (new/changed files only) → process delta → update manifest.

**sparks** uses `sparks.db` (SQLite) with `sparks scan` / `sparks ingest --prepare` / `sparks ingest --finalize`.
The three-step protocol:
1. `--prepare` reads inbox, classifies hints, writes a JSON ingest row
2. Agent reads JSON, creates/updates wiki pages
3. `--finalize` archives, clears inbox, commits

**llmwiki-cli** uses `wiki log append ingest "..."` to keep a chronological activity log per wiki,
plus `wiki index add <path> <summary>` for a searchable master index.

**Trick for code wikis:** Use `git log --since=<last-ingest-date> --name-only` to get the exact file
delta since the last wiki sync. The `wiki-update` skill in obsidian-wiki does exactly this.

---

### 2.2 Compiled Truth + Timeline Pattern

**Source:** gbrain

Every wiki page has two zones separated by `---`:

```markdown
---
type: concept
title: Rate Limiting
tags: [backend, reliability]
---

Token-bucket algorithm: allows burst up to bucket capacity, then steady refill.
Leaky-bucket is smoother but drops bursts. Redis INCR + EXPIRE is idiomatic for
distributed systems.

---

- 2026-01-10: Encountered in payment service, chose token-bucket (PR #412)
- 2026-02-28: Revisited — sliding window counters have better tail latency
- 2026-04-01: Added Redis Lua script to wiki/sources/rate-limit-impl.md
```

**Above the `---`:** compiled truth. Your current best understanding. Gets *rewritten* when new
evidence changes the picture.  
**Below:** timeline. Append-only evidence trail. Never edited, only added to.

This pattern is critical for personal learning: you always see what you *currently believe* (compiled
truth) while the timeline shows *how you got there* — including corrections and mistakes.

---

### 2.3 Provenance Tracking

**Source:** obsidian-wiki

Every claim gets tagged at write time:
- default = `extracted` (came from a source)
- `^[inferred]` = LLM synthesis, not directly in sources
- `^[ambiguous]` = sources disagree

A `provenance:` block in frontmatter summarizes the mix:

```yaml
---
provenance:
  extracted: 70%
  inferred: 25%
  ambiguous: 5%
---
```

`wiki-lint` flags pages drifting into mostly speculation. You always know what the wiki *knows* vs.
what it *guessed*.

---

### 2.4 Git Backend with Auto-Commit

**Source:** llmwiki-cli, claude-obsidian (Obsidian Git plugin)

Two strategies:
1. **llmwiki-cli git backend**: `wiki init --backend git --git-token <pat>` — every write auto-commits
   and pushes to GitHub. GitHub Actions builds a d3-force graph and deploys to Pages.
2. **Obsidian Git plugin**: auto-commits vault every N minutes (configurable). Provides full git
   history of every edit the agent made.

The git log becomes a progress log: you can run `git log --all --oneline` to see the exact sequence
of knowledge additions. For code learning: `git log --grep="ingest" --since="2 weeks ago"` shows
exactly what you've learned in the past two weeks.

---

## 3. Core Mechanisms: Knowledge Quality

### 3.1 Hot Cache (Recent Context)

**Source:** claude-obsidian, danielmiessler/PAI

`wiki/hot.md` is a condensed summary of the most recent N sessions. On session start:
1. Agent reads `hot.md` first (cheap, small)
2. If more context needed, reads `wiki/index.md`
3. Only then drills into specific pages

The hot cache is *updated at session end* via a SessionEnd hook:

```json
{
  "version": 1,
  "hooks": {
    "sessionEnd": {
      "command": "bash hooks/update-hot-cache.sh"
    }
  }
}
```

PAI calls this "hot/warm/cold memory tiers":
- **Hot**: current session context, loaded automatically
- **Warm**: recent sessions, queried on demand  
- **Cold**: full wiki, queried when warm cache misses

**Trick:** The hot cache is the single highest-leverage mechanism. It eliminates the "remind me what
we were doing" problem completely.

---

### 3.2 Tag Taxonomy + Controlled Vocabulary

**Source:** obsidian-wiki

A `_meta/taxonomy.md` file defines canonical tags:

```markdown
# Tag Taxonomy

## Technology
- backend
- frontend
- database
- python
- typescript

## Status
- learning
- mastered
- needs-review

## Domain
- cdd-desk
- rag-pipeline
- auth
```

A `tag-taxonomy` skill audits and normalizes tags across the vault. Prevents tag sprawl (no more
`backend` vs `back-end` vs `server-side`).

---

### 3.3 Cross-Linker: Automated Wikilink Weaving

**Source:** obsidian-wiki

After ingesting new pages, a `cross-linker` skill scans the vault for *unlinked mentions* and inserts
`[[wikilinks]]` automatically. A page that mentions "rate limiting" will get linked to
`[[concepts/rate-limiting]]` even if you didn't manually link it.

No more orphan pages. The knowledge graph wires itself.

---

### 3.4 Audit and Lint (8-Category Health Check)

**Source:** claude-obsidian, obsidian-wiki, gbrain

Standard lint categories:
1. Orphaned pages (no inbound links)
2. Broken wikilinks (target page missing)
3. Stale content (last-updated > N days, source has changed)
4. Contradictions (conflicting claims across pages)
5. Missing frontmatter (required fields absent)
6. Tag violations (tags not in taxonomy)
7. Provenance drift (too much inferred vs extracted)
8. Missing cross-references (concept mentioned but not linked)

Run periodically (weekly or as a hook). The lint report is itself a progress tracking tool: trending
fewer orphans and broken links over time = growing wiki coherence.

---

### 3.5 Wiki Synthesize: Gap Filling

**Source:** obsidian-wiki

The `wiki-synthesize` skill scans the vault for *concepts that are mentioned but never deeply
explored* and generates synthesis pages that connect them. It:
1. Finds concepts referenced 3+ times without a dedicated page
2. Identifies pairs of concepts that should be connected but aren't
3. Scores potential synthesis pages by impact (how many cross-links it would create)

For code learning: after ingesting a codebase, synthesis discovers "hey, you've referenced the
Repository pattern in 5 places but never synthesized what you know about it."

---

## 4. Core Mechanisms: Retrieval at Scale

### 4.1 Tiered Retrieval: Index-First Mode

**Source:** obsidian-wiki, claude-obsidian

The query protocol that keeps cost flat as the vault grows from 50 to 5000 pages:

```
1. Read hot.md (always, cheapest)
2. Read wiki/index.md — titles + 1-2 sentence summaries
3. From index, identify 2-5 relevant pages
4. Read only those pages
5. Answer with citations
```

"quick answer" or "just scan" commands force index-only mode. Only open page bodies when the cheap
pass can't answer.

Every page gets a `summary:` in its frontmatter at write time (1-2 sentences). The index pass reads
only these summaries — the agent never opens the full page body unless needed.

---

### 4.2 QMD Semantic Search (Optional Enhancement)

**Source:** obsidian-wiki

[QMD](https://github.com/tobi/qmd) is a local MCP server that runs lex+vec queries against indexed
collections. When configured:

```bash
qmd index --name wiki /path/to/vault
qmd index --name sources /path/to/source-docs
```

- `wiki-query` runs semantic pass before grep (finds conceptually related pages)
- `wiki-ingest` queries sources before writing (surfaces related work, detects contradictions)

Without QMD: falls back to grep/glob, fully functional. With QMD: concept-level matches that
exact-string search misses.

---

### 4.3 Hybrid Search: Vector + Keyword + RRF

**Source:** gbrain

Keyword alone misses conceptual matches. Vector alone misses exact phrases. RRF (Reciprocal Rank
Fusion) gets both:

```
score = sum(1 / (60 + rank_i)) across each retrieval method
```

gbrain layers ~20 deterministic techniques:
- Multi-query expansion (rephrase question 3 ways via cheap model)
- Intent classifier (entity? temporal? event? general?) routes to best sub-pipeline
- Compiled-truth boost (assessments outrank timeline noise)
- Backlink boost (well-connected entities rank higher)
- Graph traversal (typed relationships answer questions search alone can't)

The key lesson: no single technique is magic. Stack them.

---

### 4.4 Typed Knowledge Graph with Auto-Link Extraction

**Source:** gbrain

Every wiki page write triggers zero-LLM-call graph extraction:

```
Write meeting page mentioning Alice and Acme AI
  → regex extracts entity refs from markdown links + bare slugs
  → typed inference cascade:
    "CEO of X" pattern        → works_at
    "invested in"             → invested_in
    "co-founded"              → founded
    meeting page + person ref → attended
  → backlinks rank well-connected entities higher in search
```

For code knowledge: adapt the typed links to code relationships:
- `implements` (class implements interface)
- `depends_on` (module depends on module)
- `fixed_by` (bug fixed by PR)
- `replaced_by` (old pattern replaced by new)
- `learned_from` (concept learned from source)

---

## 5. Code Knowledge Specific Tricks

### 5.1 wiki-update: Git-Delta Codebase Sync

**Source:** obsidian-wiki

The `wiki-update` skill is the bridge between your codebase and your wiki. From *any* project:

```bash
# In your project repo, inside Claude Code:
/wiki-update
```

What it does:
1. Runs `git log --since=<last-sync> --name-only` to get the file delta
2. Reads changed files
3. Extracts: architecture decisions, patterns discovered, key concepts, trade-offs evaluated
4. Does NOT copy code or dump file listings — *distills* what you'd forget in 3 months
5. Merges into the appropriate wiki pages (creates new if needed)

Next run: checks the same delta, only processes new changes.

---

### 5.2 Claude/Codex History Ingest

**Source:** obsidian-wiki

Mine your agent conversation history for accumulated knowledge:

```bash
/claude-history-ingest   # mines ~/.claude/ sessions
/codex-history-ingest    # mines ~/.codex/ sessions
```

These skills:
1. Scan all conversations from the past N days
2. Extract: concepts discussed, bugs diagnosed, patterns found, decisions made
3. Cross-reference with existing wiki pages
4. Create or update pages with proper provenance tags (inferred vs extracted)

For code learning: every time you've solved a problem with AI assistance, the solution gets
preserved in your wiki — not buried in a scrolling chat history.

---

### 5.3 Cross-Project Power Move

**Source:** claude-obsidian

Share one wiki across all your projects. Add to any project's CLAUDE.md / AGENTS.md:

```markdown
## Wiki Knowledge Base
Path: ~/wiki/vault

When context is needed beyond this project:
1. Read wiki/hot.md first (recent context cache)
2. If not enough, read wiki/index.md
3. Read relevant domain sub-index
4. Only then drill into specific pages

Do NOT read the wiki for general coding questions unrelated to [domain].
```

Your executive assistant, 5 different codebases, and learning notes all draw from the same knowledge
base. A bug you fixed in project A is immediately available to project B's context.

---

### 5.4 Six Wiki Modes for Code

**Source:** claude-obsidian

| Mode | What Gets Filed | Use Case |
|------|----------------|----------|
| B: GitHub | Codebase map, architecture wiki, pattern catalog | Project documentation |
| E: Research | Papers, concepts, library comparisons | Tech research |
| F: Book/Course | Chapter tracker, course notes, exercise solutions | Learning track |
| D: Personal | Bugs you fixed, decisions you made, things to remember | Developer journal |

Modes can be combined. A "learning a new library" vault would combine E + F + D.

---

### 5.5 Skillify: Turn Every Bug Fix into a Durable Skill

**Source:** gbrain

The mental model: every time you fix a recurring problem, it's a symptom that the knowledge doesn't
yet live in a structured form. `skillify` formalizes the fix:

```bash
gbrain skillify scaffold webhook-verify \
  --description "verify ngrok webhooks" \
  --triggers "verify the webhook,check tunnel"
```

Produces 5 stub files: SKILL.md, script stub, unit tests, E2E tests, resolver entry. The 10-item
audit gates completion:
1. SKILL.md exists with correct frontmatter
2. Script exists and runs
3. Unit tests pass
4. E2E tests pass
5. LLM eval fixtures exist
6. Resolver entry present
7. Trigger eval passes
8. `check-resolvable` gate passes
9. Filing audit passes
10. No SKILLIFY_STUB sentinels remain

The result: the bug can't recur because the fix is now a tested, routable, audited skill.

---

## 6. Personal Learning & Progress Tracking

### 6.1 TELOS: Deep Goal Understanding

**Source:** danielmiessler/PAI

10 files that capture who you are and what you're working toward:

| File | Contents |
|------|---------|
| MISSION.md | Your core purpose |
| GOALS.md | Current objectives with deadlines |
| PROJECTS.md | Active projects and their status |
| BELIEFS.md | Principles you operate by |
| MODELS.md | Mental models you rely on |
| STRATEGIES.md | How you approach problems |
| NARRATIVES.md | Stories that drive you |
| **LEARNED.md** | **What you've learned recently** |
| CHALLENGES.md | Current obstacles |
| IDEAS.md | Backlog of ideas |

`LEARNED.md` is the progress tracking file. Every session where the agent learns something new,
it appends to this file. Querying "what have I learned this month?" reads this file first.

---

### 6.2 Always-On Signal Detector

**Source:** gbrain

The highest-leverage progress tracking mechanism in gbrain: a skill that fires on *every message*:

```
Signal arrives (any conversation turn)
  → spawn cheap model in parallel (never blocks)
  → extract: original thinking, entity mentions, concepts discussed
  → append to brain as timestamped signal
  → knowledge compounds on autopilot
```

The brain gets smarter with zero extra effort. You don't have to remember to "save this." The
detector catches it all.

For a Copilot/Gemini adaptation: use a `postToolUse` hook to extract signals after every LLM response.

---

### 6.3 Tiered Entity Enrichment (Learning Momentum)

**Source:** gbrain

Concepts don't all deserve the same depth. Tiered enrichment:

| Tier | Trigger | Action |
|------|---------|--------|
| 3 (stub) | First mention | Create stub page, basic metadata |
| 2 (enriched) | 3 mentions across different sources | Add deeper context, related concepts |
| 1 (full) | Meeting/8+ mentions OR manually upgraded | Full analysis, cross-referenced, synthesized |

For code learning adaptation:
- **Tier 3**: "heard about this library once"
- **Tier 2**: "used it in a project, understand the basics"
- **Tier 1**: "deep understanding, wrote about it, can teach it"

`LEARNED.md` tracks the tier progression. A concept moving from Tier 3 to Tier 1 = measurable
learning progress.

---

### 6.4 Fail-Improve Loop

**Source:** gbrain

gbrain logs every LLM fallback (when a deterministic classifier had to punt to the LLM) and
generates better patterns from the failures:

```
Intent classifier: 87% deterministic, up from 40% in week 1
```

`gbrain doctor` shows the trajectory. For personal learning: this is a concrete metric — the fraction
of things you can handle without looking things up, growing over time.

Adaptation for code wikis:
- Track how many times you had to search external docs vs. answered from your wiki
- Log "wiki hit" vs "wiki miss" on every query
- Weekly summary: "wiki answered X% of queries without external lookup"

---

### 6.5 Weekly Brief: Progress Synthesis

**Source:** sparks, gbrain

**sparks** has `sparks brief --days 7` which produces a weekly synthesis:
- What was captured this week
- What concepts were created/updated
- What topics are getting the most attention
- Suggested synthesis work (gaps to fill)

**gbrain** has a `dream` maintenance cycle (designed to run as a nightly cron):
- Scans all conversations since last dream
- Enriches missing entities
- Fixes broken citations
- Consolidates memory
- Generates a briefing

You wake up and the brain is smarter than when you went to bed.

---

### 6.6 DragonScale Mechanisms (Advanced)

**Source:** claude-obsidian

DragonScale is an opt-in extension with 4 advanced mechanisms:

**Mechanism 1: Log Folds**  
Conversations are stored as *folded logs* — a compressed representation that preserves the reasoning
chain without verbatim transcript. Much more space-efficient than raw conversation history.

**Mechanism 2: Deterministic Page Addresses**  
Every wiki page gets a deterministic address based on content hash. When content changes, the address
changes — like git commits. You can refer to a specific *version* of a concept page.

**Mechanism 3: Semantic Tiling Lint**  
The vault is modeled as semantic tiles. Lint checks that tiles don't overlap (concepts aren't
duplicated) and don't leave gaps (no concept is mentioned but has no tile). A `boundary-score.py`
script scores each page's semantic boundary clarity.

**Mechanism 4: Boundary-First Autoresearch**  
The `/autoresearch` command knows the current semantic boundaries of the wiki. New research is
targeted at *boundaries* (the edges of what you know) rather than the center. You don't waste cycles
re-researching what you already know.

---

## 7. Capture Ergonomics

### 7.1 _raw/ Staging Directory

**Source:** obsidian-wiki, claude-obsidian

The `_raw/` folder is a staging area for unprocessed captures:
- Rough notes
- Clipboard pastes
- Quick voice-memo transcripts
- Web clips (via Obsidian Web Clipper browser extension)

Drop anything here. Next `wiki-ingest` run promotes them to proper wiki pages and removes the
originals. No friction capture → structured knowledge pipeline.

---

### 7.2 Web Clipper → Raw Pipeline

**Source:** claude-obsidian

Install the [Obsidian Web Clipper](https://obsidian.md/clipper) browser extension. One click sends
any web page to `.raw/` in the vault. The next session, `/wiki-ingest` processes all accumulated clips.

Combine with a `sessionStart` hook that auto-ingests `.raw/`:

```json
{
  "version": 1,
  "hooks": {
    "sessionStart": {
      "command": "bash hooks/ingest-raw.sh"
    }
  }
}
```

---

### 7.3 Save Conversation as Wiki Note

**Source:** claude-obsidian

```bash
/save                    # file current conversation with auto-title
/save "Rate Limiting"    # save with specific title (skips naming question)
```

The `/save` skill:
1. Reads the current conversation
2. Extracts key concepts, decisions, and learnings
3. Creates a source page in `wiki/sources/`
4. Cross-references with existing concepts
5. Updates the log and index

---

## 8. Agent Runtime Architecture

### 8.1 Mechanical vs. Semantic Separation

**Source:** sparks

The single most important architectural insight from the community:

**Mechanical work** (doesn't need an LLM):
- Parsing frontmatter
- Hashing files for delta detection
- Detecting orphan links
- Regenerating collection indexes
- Git commits
- Archiving

**Semantic work** (needs an LLM):
- Understanding content
- Deciding what pages to create
- Writing page content
- Synthesizing answers
- Spotting contradictions

**sparks** extracts the mechanical layer into a Go binary. The agent's instructions collapse from
~200 lines of prose to 3 commands:

```
1. sparks ingest --prepare
2. Read its output. Create or update wiki pages for each entry.
3. sparks ingest --finalize
```

For our project: use Python scripts for mechanical work (hashing, manifest, git delta) and reserve
Gemini API calls for semantic work only.

---

### 8.2 Thin Harness, Fat Skills

**Source:** gbrain

The intelligence lives in the skills (SKILL.md files), not the runtime. Each skill is a fat markdown
document that encodes an entire workflow: when to fire, what to check, how to chain with other
skills, what quality bar to enforce.

The runtime just routes to the right skill. The skill encodes all the judgment.

Contrast with: hardcoding workflow logic in the agent system prompt. That couples you to one agent
and makes it impossible to reuse workflows.

---

### 8.3 Durable Background Jobs (Minions Pattern)

**Source:** gbrain

For long-running wiki operations (ingesting 500 source files, nightly dream cycle), don't run in the
foreground conversation. Use a durable job queue:

```
Deterministic (same input → same steps → same output) → Minions (shell jobs)
Judgment (requires assessment or decision) → Sub-agents (LLM)
```

gbrain's implementation: Postgres-native job queue. Everything else: could be as simple as a
`background_tasks` queue writing to SQLite.

The key insight: sub-agents are expensive, slow, and fail. Shell scripts are free, fast, and reliable.
Use the right tool for each layer.

---

### 8.4 RESOLVER.md / AGENTS.md as Skill Dispatcher

**Source:** gbrain, obsidian-wiki

A `RESOLVER.md` (or `AGENTS.md`) maps intent to skill:

```markdown
## Skill Dispatcher

- "ingest this document" → wiki-ingest
- "what do you know about X" → wiki-query
- "fix broken links" → wiki-lint
- "research X topic" → autoresearch
- "save this conversation" → save
```

The agent reads the resolver first (it's small), finds the right skill, then reads only that skill
file. The skill file has the full workflow instructions. No more 2000-line system prompts.

---

## 9. Visualization & Navigation

### 9.1 Graph View: Color-Coded Nodes

**Source:** claude-obsidian, obsidian-wiki

`graph-colorize` skill rewrites `<vault>/.obsidian/graph.json` to color-code by tag, folder, or
visibility. Modes:
- `by-tag` (top 10 tags)
- `by-category` (vault folder structure)
- `by-visibility` (highlight PII or internal-only)
- `combined`
- `custom` (user-supplied mapping)

For code learning: color by `status` tag (learning/mastered/needs-review) gives instant visual
progress map.

---

### 9.2 Local Wiki Viewer (No Obsidian Required)

**Source:** sparks

`sparks view` ships a zero-dependency local wiki viewer in the binary:

```bash
sparks view --open     # opens http://127.0.0.1:3030
```

Three-column layout: left sidebar (navigation by page type), center (serif typography, resolved
wikilinks), right (metadata, tags, backlinks). Broken wikilinks styled distinctly.

---

### 9.3 Graph Export: JSON / GraphML / Neo4j / HTML

**Source:** obsidian-wiki

`wiki-export` turns the vault's wikilink graph into multiple formats:
- `graph.json` (queryable)
- `graph.graphml` (Gephi/yEd)
- `cypher.txt` (Neo4j — relevant for this project)
- `graph.html` (self-contained interactive browser, no server required)

For this CDD project: the Neo4j export format is directly compatible with the existing knowledge
graph infrastructure.

---

### 9.4 Bases Dashboard (Obsidian Native)

**Source:** claude-obsidian, obsidian-wiki

Obsidian's Bases feature (v1.9.10+, August 2025) provides native database views of notes. Better
than Dataview for dashboards — no plugin required, native rendering.

Example: a `wiki/meta/dashboard.base` file that shows:
- All concept pages with their tier, last-updated, and link count
- All sources ingested this month
- All pages with `status: needs-review`
- Progress metrics over time

---

## 10. Synthesis Table: What to Steal

Prioritized by impact-to-complexity ratio for the CDD project:

| Mechanism | Source | Priority | Implementation Complexity |
|-----------|--------|----------|--------------------------|
| **Hot cache (hot.md)** | claude-obsidian | P0 | Low — a markdown file + SessionEnd hook |
| **Delta tracking via manifest** | obsidian-wiki | P0 | Low — hash map in JSON |
| **Compiled truth + timeline pattern** | gbrain | P0 | Low — page format convention |
| **wiki-update (git-delta sync)** | obsidian-wiki | P1 | Medium — git log parsing |
| **Tiered retrieval (index-first)** | obsidian-wiki | P1 | Low — query protocol in AGENTS.md |
| **Cross-project power move** | claude-obsidian | P1 | Low — one snippet in each project's CLAUDE.md |
| **Tag taxonomy** | obsidian-wiki | P1 | Low — a markdown file |
| **TELOS LEARNED.md** | PAI | P1 | Low — a markdown file |
| **History ingest (Claude sessions)** | obsidian-wiki | P2 | Medium — parsing ~/.claude |
| **Signal detector (always-on)** | gbrain | P2 | Medium — postToolUse hook |
| **wiki-synthesize (gap filling)** | obsidian-wiki | P2 | High — semantic analysis skill |
| **DragonScale: boundary-first autoresearch** | claude-obsidian | P2 | High — needs semantic boundary model |
| **Fail-improve loop** | gbrain | P3 | High — requires logging + classifier training |
| **Typed knowledge graph** | gbrain | P3 | High — schema design + extraction rules |
| **Sparks binary (mechanical separation)** | sparks | P3 | High — separate binary, different language |

### Minimum Viable Stack for CDD

If implementing just the highest-ROI mechanisms:

1. `wiki/hot.md` — recent context cache, updated by SessionEnd hook
2. `.manifest.json` — delta tracking so ingest is incremental
3. Compiled truth + timeline page format — captures learning evolution
4. `wiki/index.md` with per-page summaries — cheap first-pass retrieval
5. `LEARNED.md` in AGENTS.md schema — explicit progress tracking
6. `wiki-update` skill — git-delta codebase sync
7. Weekly `wiki-lint` — keeps the graph healthy

This is a 2-3 day implementation that delivers 80% of the value.

---

*References:*
- *[obsidian-wiki](https://github.com/Ar9av/obsidian-wiki) — Ar9av/obsidian-wiki*
- *[claude-obsidian](https://github.com/AgriciDaniel/claude-obsidian) — AgriciDaniel/claude-obsidian*
- *[gbrain](https://github.com/garrytan/gbrain) — garrytan/gbrain*
- *[sparks](https://github.com/yogirk/sparks) — yogirk/sparks*
- *[llmwiki-cli](https://github.com/doum1004/llmwiki-cli) — doum1004/llmwiki-cli*
- *[Personal AI Infrastructure](https://github.com/danielmiessler/Personal_AI_Infrastructure) — danielmiessler/PAI*
