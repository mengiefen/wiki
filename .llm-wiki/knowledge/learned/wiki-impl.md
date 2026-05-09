---
title: "Learned — wiki-impl"
area: wiki-impl
tags: [learned, telos]
created: 2026-04-29
updated: 2026-04-29
---

# Learned — wiki-impl

Append-only validated learnings. Newest entries are added at the
bottom; existing lines are never rewritten.

## Entries

- 2026-04-29 — Pure-CLI wiki scripts (query/flush/compile/lint/ingest/learn) avoid the SDK wrapper recursion guard since they don't fire onSessionEnd.
- 2026-04-29 — Compile prompt currently does NOT update index.md when query --file-back creates a new qa/ entry; lint orphans check correctly catches this.
- 2026-04-29 — hot.md selection is currently LLM-judgment driven; PRD intent is access-frequency driven. Add an .access.json tracker in query.js when the KB grows past ~30 articles.
- 2026-04-29 — All LLM-backed scripts reuse 'gh auth' — no API keys. Authentication is shared with the gh CLI via @github/copilot-sdk.
- 2026-04-29 — Daily logs (daily/) are gitignored by design; only compiled knowledge/ is committed. Wiping daily/ loses the audit trail of how knowledge was built.
- 2026-04-29 — VS Code Copilot Chat does not auto-trigger session-end hooks; auto-flush only fires inside the standalone 'npm run wiki' SDK wrapper.
