---
title: "Learned — react-context"
area: react-context
tags: [learned, telos]
created: 2026-04-29
updated: 2026-04-29
---

# Learned — react-context

Append-only validated learnings. Newest entries are added at the
bottom; existing lines are never rewritten.

## Entries

- 2026-04-29 — React 19 lets you render a context object directly as JSX (<MyContext value=...>) instead of <MyContext.Provider value=...>; the .Provider form is still supported.
- 2026-04-29 — use(Context) is the React 19 primitive that reads context and can be called conditionally (after early returns or inside if blocks); useContext must be called at the top level.
- 2026-04-29 — Context is read-only — to mutate, put state/setState in the provider value or pair createContext with useReducer; split into State + Dispatch contexts for large apps to limit re-renders.
- 2026-04-29 — Context relies on module identity: the same createContext export must be imported by both provider and consumer; duplicate React/module copies silently break context.
- 2026-04-29 — Every consumer re-renders when the provider's value fails Object.is; memoise the value object with useMemo if the provider sits in a frequently re-rendering component.
- 2026-04-29 — memo does not block fresh context values from reaching children — context bypasses memoisation.
- 2026-04-29 — TypeScript pattern: type a no-default context as <T | null>, wrap useContext in a custom hook that throws when null — that narrows the type for every consumer.
