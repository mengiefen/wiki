[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/flush](../README.md) / RunFlushOptions

# Interface: RunFlushOptions

## Properties

### transcriptPath

> **transcriptPath**: `string`

***

### wikiRoot

> **wikiRoot**: `string`

***

### now?

> `optional` **now?**: `Date`

***

### runPrompt?

> `optional` **runPrompt?**: (`prompt`) => `Promise`\<`string`\>

Headless prompt runner. Defaults to [runHeadlessPrompt](#) which opens
a real Copilot SDK session. Tests can substitute a stub.

#### Parameters

##### prompt

`string`

#### Returns

`Promise`\<`string`\>
