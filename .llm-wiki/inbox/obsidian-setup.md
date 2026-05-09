---
sources:
  - external:/tmp/obsidian-setup.md
---

# Obsidian Setup for the LLM Wiki

This note captures the configuration that makes `.llm-wiki/knowledge/`
a usable Obsidian vault.

## Vault Root

The vault root is `.llm-wiki/knowledge/`. The `.obsidian/` configuration
directory lives **inside** the vault root — Obsidian reads config relative
to the folder you open as a vault, so a `.obsidian/` placed one level up
(in `.llm-wiki/`) is invisible to it.

If a user accidentally opens `.llm-wiki/` itself as the vault, that's also
supported via a parallel `.llm-wiki/.obsidian/` config — but the canonical
entry point is `knowledge/`.

## Critical Plugin Settings

`knowledge/.obsidian/core-plugins.json` MUST set both of these to `true`:

- `file-explorer: true` — without it, the left sidebar shows no file tree
  even though articles exist on disk
- `global-search: true` — Cmd+Shift+F search depends on it

A common failure mode: turning these off produces an apparently empty
vault. The graph view still works (because `graph: true` is independent),
which makes the issue easy to misdiagnose as "the wiki has no articles".

## Workspace Layout

`workspace.json` controls which leaves (panes) appear in each sidebar.
Obsidian rewrites this file on every focus change, so any manual edit
must be done with Obsidian closed:

```bash
pkill -x Obsidian
# edit workspace.json
```

The recommended baseline layout:
- **Left sidebar:** file-explorer, search, bookmarks
- **Right sidebar:** backlink, outgoing-link, tag, outline, graph
- **Main pane:** opens `index.md` in preview mode

## Link Format

`app.json` settings that align Obsidian with the wiki's compile-prompt
conventions:

```json
{
  "newLinkFormat": "shortest",
  "useMarkdownLinks": false,
  "newFileFolderPath": "concepts",
  "newFileLocation": "folder"
}
```

This makes Obsidian generate `[[ports-first-design]]` (shortest path)
rather than `[[concepts/ports-first-design.md]]` or
`[ports-first-design](concepts/ports-first-design.md)`. Matches the
shortest-path rule enforced by `lint.js` check `wikilink-format`.

## Community Plugins Worth Installing

| Plugin | Purpose |
|---|---|
| Dataview | Query YAML frontmatter as a database; replaces parts of `index.md` with live tables |
| Templater | Frontmatter scaffolding via templates |
| Excalidraw | Hand-drawn / Mermaid diagrams stored as `.excalidraw.md` |
| Advanced Tables | Auto-aligns markdown tables |
| Tag Wrangler | Bulk-rename tags as the KB grows |
| Better Word Count | Vault-wide growth indicator |

## Plugins to Skip

- **Obsidian Sync / Publish** — git already provides multi-device sync and
  GitHub Pages provides free publishing
- **Smart Connections / Copilot for Obsidian** — duplicates the wiki's own
  LLM pipeline (`query.js`, `compile.js`) and bypasses `gh auth` (forcing
  the user to bring their own OpenAI/Anthropic key)
- **Day Planner / Tasks / Kanban** — out of scope; this is a knowledge
  base, not a task manager
