[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [compile/linker](../README.md) / scoreCandidates

# Function: scoreCandidates()

> **scoreCandidates**(`evidence`, `index`, `options`, `bodies?`): [`LinkCandidate`](../interfaces/LinkCandidate.md)[]

Score every knowledge entry against `evidence`. Returns one candidate per
matched entry, sorted by score descending. Strategies are evaluated in
the order given by `options.strategies`; duplicates collapse to the
highest-scoring instance.

`bodies` is an optional slug → markdown map used only by the
"co-occurrence" strategy. Pass `undefined` to skip that strategy
implicitly.

## Parameters

### evidence

`string`

### index

[`KnowledgeIndex`](../../../lib/knowledge-index/type-aliases/KnowledgeIndex.md)

### options

[`LinkerOptions`](../interfaces/LinkerOptions.md)

### bodies?

`Record`\<`string`, `string`\>

## Returns

[`LinkCandidate`](../interfaces/LinkCandidate.md)[]
