[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lint/knowledge-lint](../README.md) / lintKnowledgeFile

# Function: lintKnowledgeFile()

> **lintKnowledgeFile**(`filePath`, `content`): [`KnowledgeLintError`](../interfaces/KnowledgeLintError.md)[]

Lint a single knowledge file's content against P4 rules.

Rules:
  - **provenance-drift**: `(inferred + ambiguous) / total > 40%` fails.
  - **invalid-type**: `type` must be one of concept|decision|pattern|pitfall.
  - **invalid-lifecycle**: `lifecycle` must be one of draft|active|archived.

Skips provenance check when the `provenance:` block is absent (tolerated
for manually authored files that pre-date automated promotion).

## Parameters

### filePath

`string`

### content

`string`

## Returns

[`KnowledgeLintError`](../interfaces/KnowledgeLintError.md)[]
