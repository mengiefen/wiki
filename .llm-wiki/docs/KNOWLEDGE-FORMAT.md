# Knowledge Article Format

Every file under `knowledge/` follows a strict YAML frontmatter + Markdown body format. This document specifies every frontmatter field, the directory taxonomy, the scope system, and the provenance model.

---

## Directory Taxonomy

| Directory | Article type | Written by |
|---|---|---|
| `knowledge/concepts/` | `concept` | Promoter (auto) or human |
| `knowledge/decisions/` | `decision` | Promoter (auto) or human |
| `knowledge/patterns/` | `pattern` | Human |
| `knowledge/pitfalls/` | `pitfall` | Human |
| `knowledge/learned/` | _(any)_ | `/wiki-learn` or human |
| `knowledge/connections/` | Cross-references | Human |
| `knowledge/qa/` | Q&A pairs | `/wiki-query --file-back` |

---

## Frontmatter Schema

```yaml
---
title: "Human-readable title"          # required
type: concept                          # required: concept|decision|pattern|pitfall
lifecycle: active                      # required: draft|active|archived
scope: local                           # optional: local (default)|global
tier: warm                             # optional: hot|warm|cold
rev: 0                                 # optional: integer revision counter
sources:                               # optional: provenance source paths
  - daily/2026-05-01.md
aliases: [ports-first, port-design]    # optional: alternative slugs for linker
tags: [architecture, domain]           # optional: free-form tags
provenance:                            # optional: drift accounting
  extracted: 85
  inferred: 10
  ambiguous: 5
---
```

---

## Field Reference

### `title` _(required)_

Human-readable display title. Used in the SPATE report and knowledge index.

```yaml
title: "Ports-First Design"
```

---

### `type` _(required)_

Classifies the article's epistemic role:

| Value | Meaning |
|---|---|
| `concept` | A named pattern, technique, or abstraction |
| `decision` | A specific choice made in the codebase with rationale |
| `pattern` | A reusable solution template |
| `pitfall` | A known failure mode or anti-pattern to avoid |

---

### `lifecycle` _(required)_

The editorial state of the article:

| Value | Meaning |
|---|---|
| `draft` | Being written; not yet quality-gated |
| `active` | Validated and in active use |
| `archived` | No longer current; kept for historical reference |

---

### `scope` _(optional, default: `local`)_

Declares whether the article is a candidate for promotion to the global treasure root:

| Value | Meaning | Provenance gate |
|---|---|---|
| `local` | Applies only to this codebase | Drift ≤ **40%** |
| `global` | Cross-project insight; candidate for root promotion | Drift ≤ **20%** |

`scope: global` articles are subject to a stricter provenance drift check by `wiki lint`. This ensures only highly trustworthy, well-sourced articles are promoted to the shared treasure root.

**Example: marking an article as a global promotion candidate:**

```yaml
---
title: "Frozen Dataclasses for Domain Values"
type: pattern
lifecycle: active
scope: global
sources:
  - daily/2026-05-01.md
  - daily/2026-05-03.md
provenance:
  extracted: 92
  inferred: 5
  ambiguous: 3
---
```

> **Note:** Promotion to the treasure root is always a **human action**. Setting
> `scope: global` flags the article for curator review; the agent never writes
> directly to the treasure root.

---

### `tier` _(optional)_

Hot-tier tracking for the `aha-lint` hot-tier manager:

| Value | Meaning |
|---|---|
| `hot` | Recently promoted or frequently accessed |
| `warm` | Mature; no longer in the active hot tier |
| `cold` | Archived or infrequently referenced |

The `manageHotTier` function automatically demotes the oldest `hot` files to `warm` when the configured `maxHot` limit is exceeded.

---

### `rev` _(optional)_

Integer revision counter. Increment manually or via tooling when the article is substantially updated.

---

### `sources` _(optional)_

YAML list of provenance source paths — the daily log entries or sessions from which the article's content was derived. Used by the linter and SPATE report.

```yaml
sources:
  - daily/2026-04-29.md
  - daily/2026-05-01.md
```

---

### `aliases` _(optional)_

Alternative slugs for the linker's `alias` strategy. Inline YAML list format only.

```yaml
aliases: [ports-first, port-based-design, hexagonal-architecture]
```

The linker compares these (lowercased) against session evidence to increase link-scoring confidence.

---

### `provenance` _(optional)_

Tracks how the article's content was sourced. The three percentages must sum to 100 (or be omitted entirely for manually authored files).

| Sub-field | Meaning |
|---|---|
| `extracted` | Directly quoted or paraphrased from session evidence |
| `inferred` | Derived by reasoning from evidence (not quoted directly) |
| `ambiguous` | Origin uncertain |

**Drift formula:** `drift = (inferred + ambiguous) / (extracted + inferred + ambiguous)`

The lint gate enforces:
- `drift > 0.40` → `provenance-drift` error (for `scope: local`)
- `drift > 0.20` → `global-scope-drift` error (for `scope: global`)

---

## Wikilinks

Within article bodies, reference other articles using Obsidian shortest-path wikilinks:

```markdown
See [[ports-first-design]] for the canonical definition.
```

**Rules enforced by `wiki lint`:**
- Do **not** include `.md` extension: `[[ports-first-design]]` ✓ not `[[ports-first-design.md]]` ✗
- Do **not** include folder prefix unless disambiguation is needed: `[[ports-first-design]]` ✓ not `[[concepts/ports-first-design]]` ✗
- Every `[[wikilink]]` in a promoted article must resolve to a slug in `knowledge/index.md`

---

## `knowledge/index.md`

The index is the central registry that `wiki query` and the linker use. It is rebuilt by `wiki compile`.

**Format:**

```markdown
# Knowledge Index

## concepts
- [[ports-first-design]] — Ports-First Design
- [[domain-purity]] — Domain Purity

## decisions
- [[use-frozen-dataclasses]] — Use Frozen Dataclasses for Value Objects

## patterns
…
```

Every article under `knowledge/` must be referenced here. `wiki lint` reports orphaned articles (those missing from the index) as `orphans` violations.

---

## Naming Convention

Article filenames are kebab-case slugs derived from the title:

```
"Ports-First Design"  →  ports-first-design.md
"Use Frozen Dataclasses"  →  use-frozen-dataclasses.md
```

The promoter derives the slug from the `pid` field in the dry-run frontmatter. Manually created articles should follow the same convention.

---

## Auto-Promoted vs Human-Authored Articles

**Auto-promoted** (from `_dryrun/` via `wiki flush`):
- Have `sources:` populated automatically from the session buffer.
- Have a `provenance:` block populated by the promoter.
- `type` is set to `decision` (signal: `decision_verb`) or `concept` (others).

**Human-authored** (written directly in `knowledge/`):
- May omit `provenance:` — the lint gate skips drift checks when the block is absent.
- Should include `sources:` for traceability.
- Must include `title:`, `type:`, and `lifecycle:`.
