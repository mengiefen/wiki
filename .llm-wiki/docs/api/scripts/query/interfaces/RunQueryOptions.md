[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/query](../README.md) / RunQueryOptions

# Interface: RunQueryOptions

## Properties

### question

> **question**: `string`

***

### wikiRoot

> **wikiRoot**: `string`

***

### runPrompt?

> `optional` **runPrompt?**: (`prompt`) => `Promise`\<`string`\>

#### Parameters

##### prompt

`string`

#### Returns

`Promise`\<`string`\>

***

### fileBack?

> `optional` **fileBack?**: `boolean`

If true, also write the answer into `knowledge/qa/<slug>.md` so future
sessions can find it via the index. The qa article is appended to
`knowledge/index.md` under a `## Q&A` section if missing.

***

### now?

> `optional` **now?**: `Date`
