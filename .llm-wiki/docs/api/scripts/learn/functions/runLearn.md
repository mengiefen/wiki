[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/learn](../README.md) / runLearn

# Function: runLearn()

> **runLearn**(`options`): `string`

Append a single validated learning to `knowledge/learned/<area>.md`.

Implements the PRD §10.5 P0 "LEARNED.md / TELOS" pattern from
danielmiessler/PAI: a per-area, append-only quick-capture file with ISO
dates. Simpler than the full concept-article format — perfect for
recording validated insights mid-session without invoking the compiler.

Behaviour:
  - File is created on first call with a minimal frontmatter block
    (title, area, tags, created, updated) and an `## Entries` heading.
  - Subsequent calls append `- YYYY-MM-DD — <text>` and refresh the
    `updated:` frontmatter field.
  - The file is intentionally **not** considered a "knowledge article" by
    the linter (it lives outside `concepts/`, `connections/`, `qa/`).

## Parameters

### options

[`RunLearnOptions`](../interfaces/RunLearnOptions.md)

## Returns

`string`

absolute destination path
