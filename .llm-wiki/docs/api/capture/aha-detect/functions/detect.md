[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [capture/aha-detect](../README.md) / detect

# Function: detect()

> **detect**(`buffer`, `mode`): [`AhaCandidate`](../interfaces/AhaCandidate.md)[]

Deterministic aha detector.

Scans the per-session buffer for two cheap signals (more added later):

1. **error_to_fix** — a failing tool followed by the next successful tool
   call of the same name family. Emits one candidate per failure.
2. **decision_verb** — a prompt containing decision verbs ("decided",
   "chose", "prefer", "will use", "rejected").

A trivial **quality gate** discards candidates whose evidence has fewer
than 20 non-whitespace characters; this kills the bulk of "ok" / "done"
noise without an LLM call.

No LLM is invoked here. Confirmation is a separate downstream step.

## Parameters

### buffer

[`BufferEntry`](../../buffer/type-aliases/BufferEntry.md)[]

### mode

[`Mode`](../../classify/type-aliases/Mode.md)

## Returns

[`AhaCandidate`](../interfaces/AhaCandidate.md)[]
