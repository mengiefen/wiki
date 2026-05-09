[**copilot-memory-wiki v0.1.0**](../../README.md)

***

[copilot-memory-wiki](../../README.md) / [wrapper](../README.md) / WrapperDeps

# Interface: WrapperDeps

Inputs for [buildSessionConfig](../functions/buildSessionConfig.md).

Every external side-effect is injected so the entire wiring is unit-testable
without ever touching the real Copilot SDK, the filesystem, or the OS.

## Properties

### wikiRoot

> **wikiRoot**: `string`

***

### now

> **now**: () => `Date`

#### Returns

`Date`

***

### readContext

> **readContext**: (`args`) => `string`

#### Parameters

##### args

###### wikiRoot

`string`

###### now

`Date`

#### Returns

`string`

***

### getMessages

> **getMessages**: () => `Promise`\<`unknown`[]\>

#### Returns

`Promise`\<`unknown`[]\>

***

### writeTranscript

> **writeTranscript**: (`path`, `messages`) => `void`

#### Parameters

##### path

`string`

##### messages

`unknown`[]

#### Returns

`void`

***

### spawn

> **spawn**: (`cmd`, `args`, `extraEnv?`) => `void`

#### Parameters

##### cmd

`string`

##### args

`string`[]

##### extraEnv?

`Record`\<`string`, `string`\>

#### Returns

`void`

***

### execScript

> **execScript**: (`cmd`, `args`) => `string`

#### Parameters

##### cmd

`string`

##### args

`string`[]

#### Returns

`string`
