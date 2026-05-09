[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [cli/ui](../README.md) / warn

# Function: warn()

> **warn**(`msg`): `string`

Format a warning message with a yellow ⚠ prefix.

## Parameters

### msg

`string`

The message text to display.

## Returns

`string`

The formatted string (ANSI yellow in TTY; plain text otherwise).

## Example

```ts
`warn("high drift")` → `"⚠ high drift"`
```
