[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lint/knowledge-lint](../README.md) / lintKnowledgeDir

# Function: lintKnowledgeDir()

> **lintKnowledgeDir**(`wikiRoot`): `Promise`\<[`KnowledgeLintError`](../interfaces/KnowledgeLintError.md)[]\>

Walk `<wikiRoot>/knowledge/` recursively and lint every `.md` file.
Returns all lint errors across all files. Returns `[]` when the directory
does not exist.

## Parameters

### wikiRoot

`string`

## Returns

`Promise`\<[`KnowledgeLintError`](../interfaces/KnowledgeLintError.md)[]\>
