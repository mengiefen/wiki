[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [compile/promoter](../README.md) / promoteSession

# Function: promoteSession()

> **promoteSession**(`wikiRoot`, `sessionId`, `date`): `Promise`\<[`PromotedEntry`](../interfaces/PromotedEntry.md)[]\>

Promote all eligible dry-run files for a specific session and date.

Skips files that are not for `sessionId` or that fail promotion criteria.

## Parameters

### wikiRoot

`string`

### sessionId

`string`

### date

`string`

## Returns

`Promise`\<[`PromotedEntry`](../interfaces/PromotedEntry.md)[]\>
