---
title: Obsidian Integration
tags: [wiki, obsidian, configuration]
created: 2026-04-29
updated: 2026-04-30
sources:
  - inbox/obsidian-setup.md
  - daily/2026-04-29.md
---

## Overview
Obsidian provides visual editing for the `.llm-wiki/knowledge/` vault, enabling exploration via graph view, search, and backlinks while maintaining the YAML-frontmatter, shortest-path wikilink conventions enforced by the compiler.

## Key Points
- Vault root is `.llm-wiki/knowledge/`, NOT `.llm-wiki/` (allows `.obsidian/` config to be discoverable)
- Both `file-explorer` and `global-search` must be `true` in `core-plugins.json` to display articles
- `app.json` configured for `newLinkFormat: "shortest"` generates `[[ports-first-design]]` instead of full paths
- `workspace.json` must be edited with Obsidian closed (Obsidian rewrites it on every focus change)
- Common failure mode: disabling file-explorer or global-search makes vault appear empty while graph view still works

## Details

### Vault Root and Configuration
The vault root is `.llm-wiki/knowledge/`. The `.obsidian/` configuration directory lives inside the vault root — Obsidian reads config relative to the folder opened as a vault, so a `.obsidian/` placed one level up (in `.llm-wiki/`) is invisible. A parallel `.llm-wiki/.obsidian/` config is supported as fallback, but `knowledge/` is the canonical entry point.

### Critical Plugin Settings
`knowledge/.obsidian/core-plugins.json` MUST set both of these to `true`:
- `file-explorer: true` — without it, the left sidebar shows no file tree even though articles exist on disk
- `global-search: true` — Cmd+Shift+F search depends on it

A common failure mode: turning these off produces an apparently empty vault. The graph view still works (because `graph: true` is independent), which makes the issue easy to misdiagnose as "the wiki has no articles".

### Workspace Layout
`workspace.json` controls which leaves (panes) appear in each sidebar. Obsidian rewrites this file on every focus change, so any manual edit must be done with Obsidian closed (`pkill -x Obsidian`). The recommended baseline layout:
- **Left sidebar:** file-explorer, search, bookmarks
- **Right sidebar:** backlinks, outgoing-links, tags, outline, graph
- **Main pane:** opens `index.md` in preview mode

### Link Format Configuration
`app.json` settings that align Obsidian with the wiki's compile-prompt conventions:
```json
{
  "newLinkFormat": "shortest",
  "useMarkdownLinks": false,
  "newFileFolderPath": "concepts",
  "newFileLocation": "folder"
}
```
This makes Obsidian generate `[[ports-first-design]]` (shortest path) rather than `[[concepts/ports-first-design.md]]` or markdown links. Matches the shortest-path rule enforced by `lint.js` check `wikilink-format`.

### Community Plugins Recommended
| Plugin | Purpose |
|---|---|
| Dataview | Query YAML frontmatter as a database; replaces parts of `index.md` with live tables |
| Templater | Frontmatter scaffolding via templates |
| Excalidraw | Hand-drawn / Mermaid diagrams stored as `.excalidraw.md` |
| Advanced Tables | Auto-aligns markdown tables |
| Tag Wrangler | Bulk-rename tags as the KB grows |
| Better Word Count | Vault-wide growth indicator |

### Plugins to Skip
- **Obsidian Sync / Publish** — git already provides multi-device sync and GitHub Pages provides free publishing
- **Smart Connections / Copilot for Obsidian** — duplicates the wiki's own LLM pipeline and bypasses `gh auth`
- **Day Planner / Tasks / Kanban** — out of scope; this is a knowledge base, not a task manager

## Timeline
- **2026-04-30** Added detailed vault root, core-plugin requirements, workspace configuration, link format settings, and plugin recommendations from end-to-end Obsidian setup verification

## Related
- [[llm-wiki-architecture]]
- [[article-conventions]]
- [[wiki-lint-checks]]
