[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/ingest](../README.md) / runIngest

# Function: runIngest()

> **runIngest**(`options`): `string`

Import an external markdown (or plain-text) file into the wiki inbox.

The file is copied into `.llm-wiki/inbox/<original-name>`, and a
`sources:` provenance frontmatter block is added at the top so the next
`compile` run can attribute extracted facts back to the original file.

Returns the absolute destination path.

## Parameters

### options

[`RunIngestOptions`](../interfaces/RunIngestOptions.md)

## Returns

`string`
