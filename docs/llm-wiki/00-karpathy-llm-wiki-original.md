# Karpathy's LLM Wiki — Original Note

> Source: https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f  
> Author: Andrej Karpathy  
> Published: ~April 2026  
> Stars: 5,000+ | Forks: 5,000+

---

## The Core Idea

Most people's experience with LLMs and documents looks like **RAG**: you upload a collection of files, the LLM retrieves relevant chunks at query time, and generates an answer. This works, but the LLM is **rediscovering knowledge from scratch on every question**. There's no accumulation. Ask a subtle question that requires synthesizing five documents, and the LLM has to find and piece together relevant fragments every time.

The idea here is different. Instead of just retrieving from raw documents at query time, **the LLM incrementally builds and maintains a persistent wiki** — a structured, interlinked collection of markdown files that sits between you and the raw sources.

When you add a new source, the LLM:
- Does NOT just index it for later retrieval
- Reads it, extracts the key information, and **integrates it into the existing wiki**
- Updates entity pages, revises topic summaries, notes contradictions with old claims
- Strengthens or challenges the evolving synthesis

The knowledge is **compiled once and then kept current**, not re-derived on every query.

**Key insight:** The wiki is a persistent, compounding artifact. The cross-references are already there. The contradictions have already been flagged. The synthesis already reflects everything you've read.

> "In practice, I have the LLM agent open on one side and Obsidian open on the other. The LLM makes edits based on our conversation, and I browse the results in real time — following links, checking the graph view, reading the updated pages. Obsidian is the IDE; the LLM is the programmer; the wiki is the codebase."

---

## Use Cases

- **Personal:** tracking goals, health, psychology, self-improvement — filing journal entries, articles, podcast notes
- **Research:** going deep on a topic over weeks or months — reading papers, incrementally building a comprehensive wiki
- **Reading a book:** filing each chapter, building pages for characters, themes, plot threads (think fan wikis like Tolkien Gateway — built by you, maintained by LLM)
- **Business/team:** internal wiki maintained by LLMs, fed by Slack threads, meeting transcripts, project documents, customer calls — with humans reviewing updates
- **Competitive analysis, due diligence, trip planning, course notes, hobby deep-dives** — anything where you're accumulating knowledge over time

---

## Architecture (Three Layers)

### Layer 1: Raw Sources
- Your curated collection of source documents: articles, papers, images, data files
- **Immutable** — the LLM reads from them but never modifies them
- This is your source of truth

### Layer 2: The Wiki
- A directory of **LLM-generated markdown files**
- Summaries, entity pages, concept pages, comparisons, an overview, a synthesis
- The LLM **owns this layer entirely**
- Creates pages, updates them when new sources arrive, maintains cross-references, keeps everything consistent
- You read it; the LLM writes it

### Layer 3: The Schema
- A document (e.g., `CLAUDE.md` for Claude Code or `AGENTS.md` for Codex) that tells the LLM:
  - How the wiki is structured
  - What the conventions are
  - What workflows to follow when ingesting sources, answering questions, or maintaining the wiki
- **This is the key configuration file** — it's what makes the LLM a disciplined wiki maintainer rather than a generic chatbot
- You and the LLM co-evolve this over time

---

## Operations

### 1. Ingest
You drop a new source into the raw collection and tell the LLM to process it.

Example flow:
1. LLM reads the source
2. Discusses key takeaways with you
3. Writes a summary page in the wiki
4. Updates the index
5. Updates relevant entity and concept pages across the wiki
6. Appends an entry to the log

> A single source might touch **10-15 wiki pages**.

### 2. Query
You ask questions against the wiki.

- LLM searches for relevant pages, reads them, synthesizes an answer with citations
- Answers can be: markdown pages, comparison tables, slide decks (Marp), charts (matplotlib), or canvas

**Key insight:** Good answers can be filed back into the wiki as new pages. A comparison you asked for, an analysis, a connection you discovered — these shouldn't disappear into chat history. Your explorations compound in the knowledge base just like ingested sources do.

### 3. Lint (Health Checks)
Periodically ask the LLM to health-check the wiki. Look for:
- Contradictions between pages
- Stale claims that newer sources have superseded
- Orphan pages with no inbound links
- Important concepts mentioned but lacking their own page
- Missing cross-references
- Data gaps that could be filled with a web search

---

## Indexing and Logging

### `index.md` — Content-Oriented
- A catalog of everything in the wiki
- Each page listed with: link, one-line summary, and optional metadata (date, source count)
- Organized by category (entities, concepts, sources, etc.)
- **LLM reads this FIRST when answering a query**, then drills into relevant pages
- Works well at moderate scale (~100 sources, ~hundreds of pages) without embedding-based RAG

### `log.md` — Chronological
- Append-only record of what happened and when (ingests, queries, lint passes)
- Tip: consistent prefix format enables unix parsing: `## [2026-04-02] ingest | Article Title`
- `grep "^## \[" log.md | tail -5` gives you the last 5 entries

---

## Why No RAG?

**Karpathy's insight:** At personal scale (50–500 articles), the LLM reading a structured `index.md` **outperforms vector similarity**. The LLM understands what you're really asking; cosine similarity just finds similar words.

RAG becomes necessary at ~2,000+ articles when the index exceeds the context window.

---

## Optional: CLI Tools

At scale, consider:
- **[qmd](https://github.com/tobi/qmd)** — local search engine for markdown files with hybrid BM25/vector search and LLM re-ranking. Has both a CLI (LLM can shell out to it) and an MCP server
- Custom naive search scripts (LLM can help vibe-code these)

---

## Obsidian Integration Tips

- **Obsidian Web Clipper** — browser extension that converts web articles to markdown; great for getting sources into the raw collection
- **Download images locally** — Settings → Files and Links → set attachment folder path → bind hotkey for "Download attachments for current file"
- **Graph view** — best way to see the shape of your wiki: what's connected, which pages are hubs, which are orphans
- **Marp** — markdown-based slide deck format; Obsidian has a plugin; useful for generating presentations from wiki content
- **Dataview** — Obsidian plugin that queries page frontmatter (YAML tags, dates, source counts) to generate dynamic tables and lists
- The wiki is **just a git repo of markdown files** — version history, branching, and collaboration for free

---

## Why This Works

> "The tedious part of maintaining a knowledge base is not the reading or the thinking — it's the bookkeeping."

- Updating cross-references, keeping summaries current, noting contradictions, maintaining consistency across dozens of pages
- **Humans abandon wikis because the maintenance burden grows faster than the value**
- LLMs don't get bored, don't forget to update a cross-reference, can touch 15 files in one pass
- The wiki stays maintained because the cost of maintenance is near zero

**The human's job:** curate sources, direct the analysis, ask good questions, think about what it all means.  
**The LLM's job:** everything else.

> Related in spirit to Vannevar Bush's Memex (1945) — a personal, curated knowledge store with associative trails between documents. The part Bush couldn't solve was who does the maintenance. The LLM handles that.

---

## Community Implementations (from the Gist comments, April 2026)

| Project | Description | URL |
|---------|-------------|-----|
| **claude-memory-compiler** | Adapts the pattern for Claude Code conversations — hooks auto-capture sessions | https://github.com/coleam00/claude-memory-compiler |
| **OpenWiki** | Desktop implementation; Tauri app, local SQLite, multi-provider, macOS-only | https://github.com/kdsz001/OpenWiki |
| **obsidian-llm-wiki-local** | Obsidian plugin for local LLM integration | https://github.com/kytmanov/obsidian-llm-wiki-local |
| **karpathy-llm-dashboard** | GUI dashboard over the gist; navigable KB, tree view, backlinks, graph | https://github.com/cmblir/karpathy-llm-dashboard |
| **claude-obsidian** | v1.6 with DragonScale extension — fold operator, deterministic addresses, semantic tiling | https://github.com/AgriciDaniel/claude-obsidian |
| **sparks** | Go binary for mechanical wiki operations; agent instructions collapse to ~3 lines | https://github.com/yogirk/sparks |
| **llmwiki-cli** | CLI tool; file ops (write, search, index, links, lint); no LLM API inside the CLI | https://github.com/doum1004/llmwiki-cli |
| **Synthadoc** | Production-ready engine; multi-model, audit trail, componentized skills, MCP server | https://github.com/axoviq-ai/synthadoc |
| **agentic-local-brain** | Local-first; fully offline, knowledge graph, semantic retrieval | https://github.com/agent-creativity/agentic-local-brain |
| **OpenCrab** | Intercepting proxy; distills corrections into fine-tuning data for a local model | https://github.com/mo-vic/OpenCrab |
| **DPC Messenger** | P2P + E2E encrypted; conversation-first knowledge extraction with human consent | https://github.com/mikhashev/dpc-messenger |

---

## Scale Thresholds

| Scale | Articles | Best Approach |
|-------|----------|---------------|
| Personal | 50–500 | Index-guided (no RAG needed) |
| Growing | ~150+ | Graph view supplements index navigation |
| Large | 500–2,000 | Add CLI search tool (qmd or custom) |
| Very large | 2,000+ | Add hybrid RAG (keyword + semantic) |

---

## Note from Karpathy

> "This document is intentionally abstract. It describes the idea, not a specific implementation. The exact directory structure, the schema conventions, the page formats, the tooling — all of that will depend on your domain, your preferences, and your LLM of choice. Everything mentioned above is optional and modular — pick what's useful, ignore what isn't."

> "The right way to use this is to share it with your LLM agent and work together to instantiate a version that fits your needs. The document's only job is to communicate the pattern. Your LLM can figure out the rest."
