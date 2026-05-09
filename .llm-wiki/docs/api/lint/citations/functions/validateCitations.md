[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lint/citations](../README.md) / validateCitations

# Function: validateCitations()

> **validateCitations**(`text`, `index`): [`CitationError`](../interfaces/CitationError.md)[]

Verify every `[[target]]` in `text` resolves to a slug present in the
knowledge index. Comparison is case-insensitive. Duplicate broken
targets are reported once per source.

Returns `[]` when all links resolve. The compiler must refuse to write
a file whose body produces any citation error.

## Parameters

### text

`string`

### index

[`KnowledgeIndex`](../../../lib/knowledge-index/type-aliases/KnowledgeIndex.md)

## Returns

[`CitationError`](../interfaces/CitationError.md)[]
