[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/lint](../README.md) / runStructuralLint

# Function: runStructuralLint()

> **runStructuralLint**(`wikiRoot`): [`LintIssue`](../interfaces/LintIssue.md)[]

Run the structural (free, offline) portion of the wiki health check.

Seven checks are performed:
  1. `index-exists`        — `knowledge/index.md` is present
  2. `agents-exists`       — `AGENTS.md` schema is present
  3. `frontmatter`         — every article begins with `---\n`
  4. `frontmatter-keys`    — frontmatter has required keys (title, sources)
  5. `frontmatter-duplicates` — no duplicate top-level YAML keys
  6. `wikilink-format`     — bodies use `[[basename]]`, not
                             `[[concepts/foo.md]]` and not markdown links
  7. `orphans`             — no compiled article is unreachable from index

## Parameters

### wikiRoot

`string`

## Returns

[`LintIssue`](../interfaces/LintIssue.md)[]
