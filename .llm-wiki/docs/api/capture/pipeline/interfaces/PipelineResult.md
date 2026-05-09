[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [capture/pipeline](../README.md) / PipelineResult

# Interface: PipelineResult

## Properties

### mode

> **mode**: [`Mode`](../../classify/type-aliases/Mode.md)

***

### candidates

> **candidates**: [`AhaCandidate`](../../aha-detect/interfaces/AhaCandidate.md)[]

***

### links

> **links**: `Record`\<`string`, [`LinkCandidate`](../../../compile/linker/interfaces/LinkCandidate.md)[]\>

Linker suggestions, keyed by candidate PID.

***

### dryRunFiles

> **dryRunFiles**: `string`[]

Absolute paths of the dry-run files that were written.

***

### citationErrors

> **citationErrors**: [`CitationError`](../../../lint/citations/interfaces/CitationError.md)[]

Citation errors found in any rendered dry-run body. Empty in the happy
path because `auto` links are guaranteed to point at indexed slugs.
