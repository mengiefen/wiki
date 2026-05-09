---
title: Obsidian Vault Configuration for Knowledge Base
tags:
  - obsidian
  - tooling
  - configuration
  - knowledge-base
sources:
  - inbox/obsidian-setup.md
  - daily/2026-04-30.md
  - inbox/auto-capture-hooks.md
  - inbox/react-context-api.md
  - inbox/react-query-v5.md
  - inbox/wiki-implementation.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

Obsidian requires specific configuration to serve as a visual editor for the LLM wiki. Vault root placement, core plugin enablement, workspace layout, and link format settings align Obsidian with the wiki's compile-prompt conventions.

## Key Points

- Vault root is `.llm-wiki/knowledge/`, not `.llm-wiki/`; Obsidian reads `.obsidian/` config relative to the folder opened as vault
- `file-explorer` and `global-search` core plugins must be `true`; missing them produces apparently empty vault even though articles exist on disk
- Link format must be `"shortest"` with `"useMarkdownLinks": false` to generate `[[ports-first-design]]` instead of `[[concepts/ports-first-design.md]]`
- `workspace.json` controls pane layout (left/right sidebars, main pane); Obsidian rewrites it on every focus change, so edits must be made with app closed
- Community plugins (Dataview, Templater, Excalidraw, Advanced Tables, Tag Wrangler, Better Word Count) enhance queries, scaffolding, diagrams, and vault analytics
- Avoid Obsidian Sync/Publish, Smart Connections/Copilot, Day Planner/Tasks/Kanban as they duplicate or out-of-scope the wiki pipeline

## Details

### Vault Root and Config Discovery
Open `.llm-wiki/knowledge/` as the vault. Obsidian discovers `.obsidian/` inside the vault root. A parallel `.llm-wiki/.obsidian/` is supported for fallback but not canonical.

### Critical Core Plugins: core-plugins.json
```json
{
  "file-explorer": true,
  "global-search": true,
  "graph": true
}
```

Without `file-explorer` and `global-search`, the sidebar appears empty. The graph view still works independently, making this failure mode easy to misdiagnose.

### Workspace Layout: workspace.json
Recommended baseline:
- **Left sidebar:** file-explorer, search, bookmarks
- **Right sidebar:** backlink, outgoing-link, tag, outline, graph
- **Main pane:** opens `index.md` in preview mode

Edit procedure:
```bash
pkill -x Obsidian
# edit workspace.json
```

### Link Format: app.json
```json
{
  "newLinkFormat": "shortest",
  "useMarkdownLinks": false,
  "newFileFolderPath": "concepts",
  "newFileLocation": "folder"
}
```

This generates `[[basename]]` wikilinks (shortest path) matching the compile prompt's wikilink-format lint check.

### Recommended Community Plugins

| Plugin | Purpose |
|---|---|
| Dataview | Query YAML frontmatter as database; live tables in index.md |
| Templater | Frontmatter scaffolding via templates |
| Excalidraw | Hand-drawn / Mermaid diagrams as `.excalidraw.md` |
| Advanced Tables | Auto-align markdown tables |
| Tag Wrangler | Bulk-rename tags as KB grows |
| Better Word Count | Vault-wide growth indicator |

### Plugins to Skip

**Obsidian Sync / Publish:** Git and GitHub Pages already provide sync and publishing.

**Smart Connections / Copilot for Obsidian:** Duplicates the wiki's own LLM pipeline and bypasses `gh auth` (forcing user to bring own API keys).

**Day Planner / Tasks / Kanban:** Out of scope; this is a knowledge base, not a task manager.

## Timeline

- **2026-04-30:** Documented vault configuration, core plugin requirements, workspace layout, and community plugin recommendations. Identified failure mode: missing file-explorer and global-search produce false empty-vault diagnosis.

## Related

- [[article-conventions]]
- [[llm-wiki-architecture]]
- [[wiki-command-taxonomy]]
