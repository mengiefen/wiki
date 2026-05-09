[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [capture/pipeline](../README.md) / runAhaPipeline

# Function: runAhaPipeline()

> **runAhaPipeline**(`wikiRoot`, `sessionId`, `options`): `Promise`\<[`PipelineResult`](../interfaces/PipelineResult.md)\>

End-to-end aha pipeline (P2 — dry-run + linker + citation lint).

Steps:
  1. Read the per-session capture buffer.
  2. Classify the dominant mode.
  3. Run the deterministic aha detector + quality gate.
  4. Build knowledge index, score linker candidates per evidence.
  5. Write each surviving candidate (+ link suggestions) under `_dryrun/`.
  6. Validate citations on every rendered body.

No LLM call. No write to `knowledge/`.

## Parameters

### wikiRoot

`string`

### sessionId

`string`

### options

[`PipelineOptions`](../interfaces/PipelineOptions.md)

## Returns

`Promise`\<[`PipelineResult`](../interfaces/PipelineResult.md)\>
