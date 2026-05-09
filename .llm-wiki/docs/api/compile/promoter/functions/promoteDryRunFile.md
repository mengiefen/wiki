[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [compile/promoter](../README.md) / promoteDryRunFile

# Function: promoteDryRunFile()

> **promoteDryRunFile**(`wikiRoot`, `dryRunPath`, `index?`): `Promise`\<[`PromotedEntry`](../interfaces/PromotedEntry.md) \| `null`\>

Promote a single dry-run file to the knowledge base if it meets all
promotion criteria:
  1. Mode is `fix` or `feature`.
  2. No broken `[[wikilinks]]` in the evidence (after auto-link insertion).

Returns the promoted entry, or `null` when the file is not eligible.

## Parameters

### wikiRoot

`string`

### dryRunPath

`string`

### index?

[`KnowledgeIndex`](../../../lib/knowledge-index/type-aliases/KnowledgeIndex.md)

## Returns

`Promise`\<[`PromotedEntry`](../interfaces/PromotedEntry.md) \| `null`\>
