[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [compile/linker](../README.md) / LinkCandidate

# Interface: LinkCandidate

## Properties

### target

> **target**: `string`

***

### score

> **score**: `number`

0-100.

***

### action

> **action**: [`LinkAction`](../type-aliases/LinkAction.md)

***

### strategy

> **strategy**: [`LinkerStrategy`](../../../lib/config/type-aliases/LinkerStrategy.md)

Which strategy produced this candidate.

***

### matchedTerm

> **matchedTerm**: `string`

The literal alias / slug / token bag that matched.
