[**copilot-memory-wiki v0.1.0**](../../README.md)

***

[copilot-memory-wiki](../../README.md) / [wrapper](../README.md) / buildSessionConfig

# Function: buildSessionConfig()

> **buildSessionConfig**(`deps`): [`SessionConfig`](https://docs.github.com/en/copilot)

Construct the [SessionConfig](https://docs.github.com/en/copilot) that powers the SDK-driven wiki wrapper.

Wires the lifecycle hooks (`onSessionStart`, `onSessionEnd`),
registers the wiki slash commands,
enables `infiniteSessions` with the PRD-mandated 0.80 background compaction
threshold, and applies the [approveAll](https://docs.github.com/en/copilot) permission handler.

## Parameters

### deps

[`WrapperDeps`](../interfaces/WrapperDeps.md)

## Returns

[`SessionConfig`](https://docs.github.com/en/copilot)
