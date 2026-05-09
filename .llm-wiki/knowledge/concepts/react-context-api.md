---
title: React 19 Context API
tags:
  - react
  - state-management
  - context
sources:
  - inbox/react-context-api.md
  - daily/2026-04-30.md
  - inbox/auto-capture-hooks.md
  - inbox/obsidian-setup.md
  - inbox/react-query-v5.md
  - inbox/wiki-implementation.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

Context lets a parent component make information available to any descendant without prop drilling. In React 19, the context object is itself a valid JSX element. Context solves the "prop drilling" problem for values like theme, current user, locale, authentication state, and routing state.

Context is not a state-management library; it only makes a value visible to descendants. Pair it with `useState` or `useReducer` to make the value mutable.

## Key Points

- `createContext(defaultValue)` is called outside any component; default value is returned when no provider exists above a consumer
- React 19 allows rendering the context directly as JSX: `<ThemeContext value="dark">{children}</ThemeContext>`; the older `<Context.Provider value={...}>` form is still supported
- `useContext()` must be called at the top level of a component (before early returns); `use()` in React 19 can be called conditionally (after early returns or inside `if` blocks)
- Every consumer re-renders when the provider's `value` changes by `Object.is` comparison; `memo` does not prevent context updates
- Context relies on object identity; duplicate module copies in the bundle silently break context consumption
- Custom hooks (e.g., `useTheme()`, `useTasksDispatch()`) provide ergonomics and a single place to add runtime checks

## Details

### Creating Context
```js
import { createContext } from 'react';

const ThemeContext = createContext('light');
const AuthContext = createContext(null);
```

Conventional pattern: export the context object and a typed default.

### Providing a Value: React 19 Form
```jsx
function App({ children }) {
  return (
    <ThemeContext value="dark">
      {children}
    </ThemeContext>
  );
}
```

### Reading a Value: useContext()
```js
function Button() {
  const theme = useContext(ThemeContext);
  return <button className={theme} />;
}
```

- Returns the value from the closest matching provider above this component
- If no provider exists, returns the `defaultValue` passed to `createContext()`
- Re-renders every consumer when the provider's `value` changes

### Reading a Value: use() (React 19)
```js
function Heading({ children }) {
  if (children == null) return null;          // early return allowed
  const theme = use(ThemeContext);            // works after early return
  return <h1 style={{ color: theme.color }}>{children}</h1>;
}
```

`use()` can be called conditionally during render and can also unwrap promises in client components.

### Mutable Context (State + Setter)
```jsx
const UserContext = createContext(null);

function App() {
  const [user, setUser] = useState({ name: 'Alice' });
  return (
    <UserContext value={{ user, setUser }}>
      <Header />
    </UserContext>
  );
}

function LoginButton() {
  const { user, setUser } = use(UserContext);
  return user
    ? <button onClick={() => setUser(null)}>Log out</button>
    : <button onClick={() => setUser({ name: 'Guest' })}>Log in</button>;
}
```

For larger apps, use `useReducer` and split into two contexts (`StateContext` + `DispatchContext`) so consumers that only dispatch don't re-render on every state change.

### TypeScript Patterns

**Inferred from default:**
```ts
type Theme = 'light' | 'dark' | 'system';
const ThemeContext = createContext<Theme>('system');
const useTheme = () => useContext(ThemeContext);
```

**Nullable default with runtime check:**
```ts
const Ctx = createContext<ComplexObject | null>(null);

function useCtx() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCtx must be used inside <Ctx>');
  return v;
}
```

### Caveats

- A provider returned **from the same component** does not affect `useContext` / `use` calls in that component; the provider must be an ancestor in the tree
- Context relies on object identity; the same module export must be used to provide and read
- Every consumer re-renders when `value` changes by `Object.is`; wrap expensive objects in `useMemo` if the provider is in a frequently re-rendering component
- `memo` on a child does not prevent it from receiving fresh context values; context bypasses memoization

### When to Use Context

**Use for:** theme, current user, locale, feature flags, route state, service-worker / online status, deeply nested form coordination.

**Don't use for:** arbitrary application state. Prefer a state-management library (Zustand, Redux Toolkit, Jotai) for selective subscriptions and reduced re-render footprint.

## Timeline

- **2026-04-30:** Comprehensive documentation of React 19 Context API. Updated for React 19 form (`<Context value={...}>` directly) and `use()` hook for conditional reads. Documented caveats: re-render on value change, object identity requirement, `memo` limitation.

## Related

- [[react-query-v5]]
- [[dependency-injection]]
- [[architectural-layering]]
