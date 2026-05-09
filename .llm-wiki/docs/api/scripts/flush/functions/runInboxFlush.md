[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/flush](../README.md) / runInboxFlush

# Function: runInboxFlush()

> **runInboxFlush**(`options`): `Promise`\<`void`\>

Manual flush helper: read every text file in `inbox/` and append a single
daily-log block summarising them. Useful when the user has dropped files
in via `ingest.js` and wants them captured immediately without waiting
for the next session-end hook.

## Parameters

### options

#### wikiRoot

`string`

#### now?

`Date`

#### runPrompt?

(`p`) => `Promise`\<`string`\>

## Returns

`Promise`\<`void`\>
