[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/multi-index](../README.md) / isLikelyHit

# Function: isLikelyHit()

> **isLikelyHit**(`answer`): `boolean`

Default hit-detection heuristic for [queryWithFallback](queryWithFallback.md).

## Parameters

### answer

`string`

The LLM answer string to evaluate.

## Returns

`boolean`

`false` when the answer signals no index coverage; `true` otherwise.

## Remarks

Recognises two categories of "miss":
1. The hard-coded `"Knowledge index not found"` sentinel emitted by
   [runQuery](../../../scripts/query/functions/runQuery.md) when the `knowledge/index.md` file is absent.
2. Common LLM phrasings for "I have no relevant information", matched
   case-insensitively: "not found", "does not cover", "cannot find", etc.

Override via [QueryFallbackOptions.isHit](../interfaces/QueryFallbackOptions.md#ishit) for deterministic tests.
