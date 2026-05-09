[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/multi-index](../README.md) / queryWithFallback

# Function: queryWithFallback()

> **queryWithFallback**(`opts`): `Promise`\<[`FallbackQueryResult`](../interfaces/FallbackQueryResult.md)\>

Run a knowledge query with local-first semantics and optional root fallback.

## Parameters

### opts

[`QueryFallbackOptions`](../interfaces/QueryFallbackOptions.md)

Query options including roots, prompt runner, and hit detector.

## Returns

`Promise`\<[`FallbackQueryResult`](../interfaces/FallbackQueryResult.md)\>

A [FallbackQueryResult](../interfaces/FallbackQueryResult.md) with the answer, tier, and formatted label.

## Remarks

The function never throws on LLM errors — a failed `runQuery` call returns
a sentinel string that `isHit` evaluates as a miss, causing a fallback.

## See

 - [isLikelyHit](isLikelyHit.md) for the default hit-detection heuristic.
 - [NOT\_FOUND\_MESSAGE](../variables/NOT_FOUND_MESSAGE.md) for the returned string when both tiers miss.
