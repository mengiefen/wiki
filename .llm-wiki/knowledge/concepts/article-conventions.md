---
title: Article Conventions
tags:
  - wiki
  - conventions
  - structure
sources:
  - inbox/wiki-implementation.md
  - daily/2026-04-30.md
  - inbox/auto-capture-hooks.md
  - inbox/obsidian-setup.md
  - inbox/react-context-api.md
  - inbox/react-query-v5.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

Every compiled concept article follows a consistent structure: YAML frontmatter, five standard sections, append-only timeline, and shortest-path wikilinks. This structure ensures provenance traceability, consistent authoring, and enables linting, querying, and Obsidian integration.

## Key Points

- YAML frontmatter (title, tags, sources, created, updated) is mandatory on all concept articles
- Five-section structure: `## Overview`, `## Key Points`, `## Details`, `## Timeline`, `## Related`
- `## Timeline` section is append-only; compile prompt explicitly forbids rewriting prior dated entries to preserve history
- Wikilinks in body use `[[basename]]` (shortest-path form), never `[[concepts/x.md]]` or markdown links to articles
- Each claim must be cited via the `sources:` frontmatter list, tracing back through the [[provenance-chain]]
- Articles are content-addressed by slug (kebab-case basename without `.md`); slug appears in wikilinks and index references

## Details

### Frontmatter

```yaml
---
title: Article Title
tags:
  - tag1
  - tag2
sources:
  - daily/2026-04-30.md
  - inbox/source-name.md
  - external:/path/to/file
created: 2026-04-30
updated: 2026-04-30
---
```

- `title`: Human-readable heading
- `tags`: Categorical labels for searching and grouping
- `sources`: List of layers in the provenance chain; no invented sources
- `created`: ISO date when article first compiled
- `updated`: ISO date of last material content change

### Five-Section Structure

**`## Overview`** — 2–3 sentences explaining what the concept is and why it matters.

**`## Key Points`** — 5–10 bullet points; the most essential takeaways. Readers who only skim this section should get 70% of the value.

**`## Details`** — Deeper explanation with examples, code blocks, tables, or sub-sections. Expand on key points; provide implementation guidance.

**`## Timeline`** — Dated entries (ISO format) describing what was learned or when the article was updated. Append-only; never rewrite prior entries.

Example:
```
- **2026-04-30:** Initial documentation. Verified end-to-end with real examples.
- **2026-05-01:** Added TypeScript patterns section.
```

**`## Related`** — Bullet list of shortest-path wikilinks to related articles. Example:
```
- [[ports-first-design]]
- [[dependency-injection]]
- [[testing-by-layers]]
```

### Wikilink Format

Use shortest-path Obsidian wikilinks:
- ✓ `[[ports-first-design]]`
- ✗ `[[concepts/ports-first-design.md]]`
- ✗ `[ports-first-design](concepts/ports-first-design.md)`

Shortest-path wikilinks are enforced by the `wikilink-format` lint check.

### Citation and Provenance

Every claim must be attributable to a source. Frontmatter `sources:` list the layers (daily logs, inbox files, external paths) from which the article was compiled. Do not invent facts not present in inputs.

### Slug Naming

Article filenames are kebab-case slugs: `[[domain-purity]]` → `concepts/domain-purity.md`.
- Lowercase letters, hyphens, no spaces or underscores
- Unique across the knowledge base
- Slug is used in wikilinks and index references

## Timeline

- **2026-04-30:** Comprehensive documentation of article conventions. Verified against compiled articles. Documented append-only timeline requirement and shortest-path wikilink format. Clarified that compile prompt forbids rewriting prior dated timeline entries.

## Related

- [[provenance-chain]]
- [[llm-wiki-architecture]]
- [[wiki-lint-checks]]
- [[obsidian-vault-config]]
