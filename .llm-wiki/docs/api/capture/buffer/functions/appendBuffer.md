[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [capture/buffer](../README.md) / appendBuffer

# Function: appendBuffer()

> **appendBuffer**(`wikiRoot`, `sessionId`, `entry`): `Promise`\<`void`\>

Append one JSONL row to the per-session capture buffer.

Buffer location: `<wikiRoot>/daily/.session-buffers/<sessionId>.jsonl`.
The file is created if missing; existing rows are never rewritten.

## Parameters

### wikiRoot

`string`

### sessionId

`string`

### entry

[`BufferEntry`](../type-aliases/BufferEntry.md)

## Returns

`Promise`\<`void`\>
