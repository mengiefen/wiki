[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [reports/spate](../README.md) / buildSpateReport

# Function: buildSpateReport()

> **buildSpateReport**(`wikiRoot`, `now`): `Promise`\<[`SpateReport`](../interfaces/SpateReport.md)\>

Build a SPATE (Session Progress And Type Evidence) report for a given date.

Reads:
  - `knowledge/` for entry counts, type/lifecycle breakdown, lint violations.
  - `_dryrun/<YYYY-MM-DD>/` for candidate files written today.

No LLM call. Pure file-system reads.

## Parameters

### wikiRoot

`string`

### now

`Date`

## Returns

`Promise`\<[`SpateReport`](../interfaces/SpateReport.md)\>
