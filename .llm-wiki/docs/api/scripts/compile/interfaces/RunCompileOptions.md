[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/compile](../README.md) / RunCompileOptions

# Interface: RunCompileOptions

## Properties

### wikiRoot

> **wikiRoot**: `string`

***

### runPrompt?

> `optional` **runPrompt?**: (`prompt`) => `Promise`\<`string`\>

#### Parameters

##### prompt

`string`

#### Returns

`Promise`\<`string`\>

***

### now?

> `optional` **now?**: `Date`

***

### all?

> `optional` **all?**: `boolean`

If true, ignore `state.json` and force-recompile every daily log.
Equivalent to the `--all` CLI flag.
