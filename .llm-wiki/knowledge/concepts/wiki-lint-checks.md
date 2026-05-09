---
title: Wiki Lint Checks
tags:
  - wiki
  - validation
  - quality-assurance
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

The wiki linter (`lint.js`) enforces seven validations: six structural checks that are fast and dependency-free, plus one optional LLM-driven check for content contradictions. Structural checks validate file presence, frontmatter, wikilink format, and orphan detection; they are the baseline quality gate.

## Key Points

- **Six structural checks** (fast, free): index-exists, agents-exists, frontmatter, frontmatter-keys, wikilink-format, orphans
- **One LLM check** (optional): contradiction — bundles concept articles and asks Copilot for internal contradictions
- Default to `--structural-only` flag for fast feedback; LLM check is explicit opt-in via `--with-llm` or full `lint.js` invocation
- Structural checks are deterministic; LLM check is probabilistic and requires valid Copilot session
- Lint catches known gaps (e.g., compile prompt does not auto-update `index.md` for new `qa/` entries)

## Details

### Check 1: index-exists

**Validates:** `knowledge/index.md` is present.

**Fails if:** File does not exist or is empty.

**Fix:** Create or populate `knowledge/index.md` with the standard index structure (categories, article links, connections, Q&A).

### Check 2: agents-exists

**Validates:** `AGENTS.md` is present.

**Fails if:** File does not exist.

**Fix:** Create `AGENTS.md` with the agent schema and current configuration.

### Check 3: frontmatter

**Validates:** Every article in `concepts/` begins with `---\n` (YAML frontmatter open).

**Fails if:** Article lacks frontmatter block.

**Fix:** Add YAML frontmatter block to article head with mandatory keys.

### Check 4: frontmatter-keys

**Validates:** Every article frontmatter includes `title` and `sources` keys.

**Fails if:** Required keys are missing.

**Fix:** Add `title: "..."` and `sources: [...]` to frontmatter.

### Check 5: wikilink-format

**Validates:** All wikilinks in article bodies use shortest-path format: `[[basename]]`.

**Fails if:** Article contains `[[concepts/x.md]]` or markdown links to concept articles.

**Fix:** Rewrite wikilinks to shortest-path form; update Obsidian link format settings if needed.

### Check 6: orphans

**Validates:** Every article in `concepts/` is referenced in `knowledge/index.md`.

**Fails if:** An article exists on disk but is not listed in the index.

**Fix:** Add reference to article in `index.md` under the appropriate category.

**Known gap:** Compile prompt does not auto-update `index.md` for new `qa/` entries created via `query.js --file-back`. Manual `index.md` edit or prompt strengthening is needed.

### Check 7: contradiction (LLM)

**Validates:** No internal contradictions across concept articles.

**Invocation:** `lint.js` (full invocation) or `lint.js --with-llm` (explicit).

**Process:** Bundle all concept articles; send to Copilot with a prompt asking for logical contradictions.

**Output:** Detailed report of claimed contradictions (if any) with article references and suggested resolutions.

**Note:** Probabilistic; may have false positives or negatives. Use for periodic audits, not in CI/CD unless tuned.

## Timeline

- **2026-04-30:** Documented seven checks. Verified six structural checks are deterministic and fast. Clarified LLM check is optional. Identified known gap: orphans check catches compile prompt failure to auto-update `index.md` for `qa/` entries.

## Related

- [[article-conventions]]
- [[llm-wiki-architecture]]
- [[wiki-command-taxonomy]]
