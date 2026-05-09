[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [reports/spate](../README.md) / SpateReport

# Interface: SpateReport

## Properties

### date

> **date**: `string`

***

### totalKnowledgeEntries

> **totalKnowledgeEntries**: `number`

***

### byType

> **byType**: `Record`\<`string`, `number`\>

***

### byLifecycle

> **byLifecycle**: `Record`\<`string`, `number`\>

***

### promotedToday

> **promotedToday**: `string`[]

Slugs of files written under `_dryrun/<date>/` today.

***

### dryRunToday

> **dryRunToday**: `number`

Number of dry-run candidate files written today (regardless of promotion).

***

### lintViolations

> **lintViolations**: [`KnowledgeLintError`](../../../lint/knowledge-lint/interfaces/KnowledgeLintError.md)[]
