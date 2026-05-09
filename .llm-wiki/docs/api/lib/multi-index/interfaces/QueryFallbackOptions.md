[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/multi-index](../README.md) / QueryFallbackOptions

# Interface: QueryFallbackOptions

Options for [queryWithFallback](../functions/queryWithFallback.md).

## Properties

### question

> **question**: `string`

The natural-language question to answer.

***

### localWikiRoot

> **localWikiRoot**: `string`

Absolute path to the local codebase wiki root (contains `knowledge/`).

***

### treasureRoot

> **treasureRoot**: `string`

Absolute path to the global treasure root (contains `knowledge/`).

***

### rootFallback?

> `optional` **rootFallback?**: `boolean`

Enable root fallback when the local query is a miss.

#### Default Value

`true`

***

### rootFilter?

> `optional` **rootFilter?**: `string`[]

Codebase filter tags used to restrict root results.
Reserved for future use — not applied in the current implementation.

#### Default Value

`[]`

***

### runPrompt?

> `optional` **runPrompt?**: (`prompt`) => `Promise`\<`string`\>

Headless prompt runner forwarded to each `runQuery` call.
Inject a deterministic stub in tests to avoid real Copilot SDK calls.

#### Parameters

##### prompt

`string`

#### Returns

`Promise`\<`string`\>

***

### isHit?

> `optional` **isHit?**: (`answer`) => `boolean`

Determines whether an LLM answer text constitutes a "hit".
Defaults to [isLikelyHit](../functions/isLikelyHit.md). Inject in tests for determinism.

#### Parameters

##### answer

`string`

#### Returns

`boolean`

#### Example

```ts
`isHit: (a) => a !== "MISS"`
```
