[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [cli/ui](../README.md) / err

# Function: err()

> **err**(`msg`): `string`

Format an error message with a red ✗ prefix.

## Parameters

### msg

`string`

The message text to display.

## Returns

`string`

The formatted string (ANSI red in TTY; plain text otherwise).

## Example

```ts
`err("compile failed")` → `"✗ compile failed"`
```
