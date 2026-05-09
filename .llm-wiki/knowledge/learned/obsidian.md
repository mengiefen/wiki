---
title: "Learned — obsidian"
area: obsidian
tags: [learned, telos]
created: 2026-04-29
updated: 2026-04-29
---

# Learned — obsidian

Append-only validated learnings. Newest entries are added at the
bottom; existing lines are never rewritten.

## Entries

- 2026-04-29 — Open .llm-wiki/knowledge as the vault root; .obsidian/ must live INSIDE the vault dir, not a parent.
- 2026-04-29 — core-plugins.json must enable file-explorer:true and global-search:true; defaulting them to false produces an empty-looking sidebar even when articles exist.
- 2026-04-29 — Obsidian rewrites workspace.json on every focus change; close Obsidian (pkill -x Obsidian) before editing it from disk.
- 2026-04-29 — newLinkFormat:'shortest' + useMarkdownLinks:false in app.json makes newly-created links use [[basename]] form, matching the wiki's compile-prompt convention.
- 2026-04-29 — Skip Smart Connections / Copilot for Obsidian community plugins — they duplicate the wiki's own LLM pipeline (query.js / compile.js) and bypass gh auth.
- 2026-04-29 — Worth installing as community plugins: Dataview (live frontmatter queries), Templater, Excalidraw, Advanced Tables, Tag Wrangler. Skip Sync/Publish — git already covers that.
