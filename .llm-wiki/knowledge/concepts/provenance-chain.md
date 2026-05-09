---
title: Provenance Chain
tags:
  - wiki
  - provenance
  - architecture
sources:
  - inbox/wiki-implementation.md
  - inbox/auto-capture-hooks.md
  - daily/2026-04-30.md
  - inbox/obsidian-setup.md
  - inbox/react-context-api.md
  - inbox/react-query-v5.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

A fact ingested from outside the project flows through four layers of the wiki system, with each layer adding source attribution. The provenance chain ensures full traceability: external files → inbox → daily logs → concept articles. This is the implementation of cite-able evidence requirements.

## Key Points

- **Layer 1 (External):** `ingest.js` copies external files into `inbox/<name>` with `sources: [external:/abs/path]` frontmatter
- **Layer 2 (Inbox):** `flush.js --inbox` synthesizes inbox entries into a daily-log block with `sources: [inbox/<name>]`
- **Layer 3 (Daily):** `flush.js --transcript` synthesizes session transcripts into daily-log blocks with `sources: [daily/<date>.md]`
- **Layer 4 (Concept):** `compile.js` produces concept articles from daily logs + inbox, accumulating sources through frontmatter: `sources: [daily/<date>.md, inbox/<name>]`
- Each layer preserves and extends the source chain; no source information is lost
- YAML frontmatter in articles includes full `sources:` list tracing back through all layers

## Details

### Layer 1: External to Inbox

**Tool:** `ingest.js <path>`

Copies a file (markdown, PDF, or text) into `inbox/<basename>` with frontmatter:
```yaml
sources:
  - external:/absolute/path/to/file
```

The external path is absolute and unchanged. This layer preserves the original source location.

### Layer 2: Inbox to Daily Log

**Tool:** `flush.js --inbox` or `flush.js --transcript <path>`

Synthesizes inbox entries or session transcripts into a daily-log block. The daily log is a dated JSONL file at `daily/<YYYY-MM-DD>.json` (or `daily/.tmp-<sessionId>.json` for transcripts).

Daily-log block structure:
```json
{
  "timestamp": "2026-04-30T07:10:35.278Z",
  "sources": ["inbox/auto-capture-hooks.md", "inbox/obsidian-setup.md"],
  "sections": [
    {"type": "key-decision", "text": "..."},
    {"type": "pattern", "text": "..."},
    {"type": "lesson", "text": "..."}
  ]
}
```

Each entry in the daily log lists the inbox files it synthesized from, enabling reverse lookup to the original external source.

### Layer 3: Daily to Concept Articles

**Tool:** `compile.js [--all]`

Reads daily logs and inbox entries; synthesizes concept articles with accumulated sources:
```yaml
sources:
  - daily/2026-04-30.md
  - inbox/auto-capture-hooks.md
  - inbox/obsidian-setup.md
```

The concept article YAML frontmatter preserves the full chain: which daily log blocks contributed, plus which inbox entries those blocks came from.

### Reverse Traceability

A claim in a concept article can be traced back:
1. Concept article lists `sources: [daily/2026-04-30.md, inbox/auto-capture-hooks.md]`
2. Inspect `daily/2026-04-30.md`; find blocks with matching source files
3. Inspect `inbox/auto-capture-hooks.md`; find original fact or quote
4. Inspect `external:/tmp/auto-capture-hooks.md`; verify original source

No source information is added or inferred; all entries are explicit.

## Timeline

- **2026-04-30:** Verified end-to-end provenance chain: 3.2 KB transcript → synthesized into daily log → concept articles with full source attribution. Documented four-layer flow and reverse-traceability patterns. Confirmed no source information is lost through the synthesis pipeline.

## Related

- [[llm-wiki-architecture]]
- [[article-conventions]]
- [[sdk-lifecycle-hooks]]
