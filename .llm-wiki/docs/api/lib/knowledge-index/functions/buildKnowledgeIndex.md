[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/knowledge-index](../README.md) / buildKnowledgeIndex

# Function: buildKnowledgeIndex()

> **buildKnowledgeIndex**(`wikiRoot`): `Promise`\<[`KnowledgeIndex`](../type-aliases/KnowledgeIndex.md)\>

Recursively scan `<wikiRoot>/knowledge/` for `.md` files and build a slug
→ entry map. Frontmatter `aliases:` (YAML list) is harvested with a tiny
tolerant parser — no `js-yaml` dependency needed for our flat schema.

## Parameters

### wikiRoot

`string`

## Returns

`Promise`\<[`KnowledgeIndex`](../type-aliases/KnowledgeIndex.md)\>
