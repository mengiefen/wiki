[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/query](../README.md) / runQueryMain

# Function: runQueryMain()

> **runQueryMain**(`opts`): `Promise`\<[`FallbackQueryResult`](../../../lib/multi-index/interfaces/FallbackQueryResult.md)\>

Unified query entry point used by the `wiki query` CLI command.

## Parameters

### opts

[`RunQueryMainOptions`](../interfaces/RunQueryMainOptions.md)

Query options.

## Returns

`Promise`\<[`FallbackQueryResult`](../../../lib/multi-index/interfaces/FallbackQueryResult.md)\>

A [FallbackQueryResult](../../../lib/multi-index/interfaces/FallbackQueryResult.md) with the answer, tier, and formatted label.

## Remarks

- **Local-only mode** (no `treasureRoot`): wraps [runQuery](runQuery.md) directly
  and returns `tier: "local"` for backward compatibility.
- **Fallback mode** (`treasureRoot` provided): delegates to
  [queryWithFallback](../../../lib/multi-index/functions/queryWithFallback.md), reading `rootFallback` and `rootFilter` from
  `wiki.config.json` via [loadConfig](../../../lib/config/functions/loadConfig.md).
