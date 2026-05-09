[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [capture/classify](../README.md) / classify

# Function: classify()

> **classify**(`buffer`): [`Mode`](../type-aliases/Mode.md)

Deterministic mode classifier.

Scores prompt-keyword matches (×2) and tool-name matches (×1) per mode and
returns the highest-scoring label. Ties resolve via the order in MODES.
Empty buffers default to "research" — the safest assumption.

## Parameters

### buffer

[`BufferEntry`](../../buffer/type-aliases/BufferEntry.md)[]

## Returns

[`Mode`](../type-aliases/Mode.md)
