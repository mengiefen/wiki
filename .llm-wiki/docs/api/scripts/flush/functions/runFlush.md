[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/flush](../README.md) / runFlush

# Function: runFlush()

> **runFlush**(`options`): `Promise`\<`void`\>

Run the headless extraction step for a single session transcript.

Opens a Copilot session via the SDK (through `runPrompt`), asks Copilot to
summarise the transcript, and appends the result to today's daily log with
a `sources:` provenance frontmatter block.

Honors the `WIKI_INVOKED_BY=memory_flush` env-var recursion guard.

## Parameters

### options

[`RunFlushOptions`](../interfaces/RunFlushOptions.md)

## Returns

`Promise`\<`void`\>
