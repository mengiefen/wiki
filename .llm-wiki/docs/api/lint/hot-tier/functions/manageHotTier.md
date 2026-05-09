[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lint/hot-tier](../README.md) / manageHotTier

# Function: manageHotTier()

> **manageHotTier**(`wikiRoot`, `options`): `Promise`\<[`HotTierResult`](../interfaces/HotTierResult.md)\>

Keep the hot tier bounded by demoting the oldest `tier: hot` files to warm.

Oldest is determined by filesystem modification time. Files without a
top-level `tier: hot` frontmatter field are ignored.

## Parameters

### wikiRoot

`string`

### options

[`HotTierOptions`](../interfaces/HotTierOptions.md)

## Returns

`Promise`\<[`HotTierResult`](../interfaces/HotTierResult.md)\>
