[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [capture/aha-detect](../README.md) / AhaCandidate

# Interface: AhaCandidate

## Properties

### pid

> **pid**: `string`

PID of the entry that contains the resolution / decision.

***

### evidencePid

> **evidencePid**: `string`

PID of the originating evidence (e.g. the failing tool call).

***

### mode

> **mode**: [`Mode`](../../classify/type-aliases/Mode.md)

***

### signal

> **signal**: [`AhaSignal`](../type-aliases/AhaSignal.md)

***

### evidence

> **evidence**: `string`

≤200 chars context snippet that justifies the candidate.
