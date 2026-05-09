---
sources:
  - external:/tmp/react-context-api.md
---

# React 19 Context API

A consolidated reference for the modern React Context API as of React 19,
sourced from the official react.dev docs (via Context7).

## What is Context?

Context lets a parent component make some information available to any
component below it in the tree — no matter how deep — without explicitly
threading it through props. It is React's built-in solution for "prop
drilling" of values like the current theme, current user, locale,
authentication state, or routing state.

A context is **not** a state-management library. Its only job is to make
a value visible to every descendant of a provider. To make that value
mutable, pair it with `useState` or `useReducer`.

## Creating a context

`createContext(defaultValue)` is called **outside** any component. The
default value is what `useContext` / `use` returns when there is no
matching provider above the consumer.

```js
import { createContext } from 'react';

const ThemeContext = createContext('light');
const AuthContext = createContext(null);
```

Conventional pattern: export the context object, plus a typed default that
matches the shape consumers expect.

## Providing a value

### React 19 — render the context directly

In React 19 the context object is itself a valid JSX element. This is the
new, recommended form:

```jsx
const ThemeContext = createContext('');

function App({ children }) {
  return (
    <ThemeContext value="dark">
      {children}
    </ThemeContext>
  );
}
```

### Pre-19 — `<Context.Provider>`

The older `<Context.Provider value={...}>` form is still supported and
commonly seen in existing codebases:

```jsx
<ThemeContext.Provider value={theme}>
  <App />
</ThemeContext.Provider>
```

## Reading a value

### `useContext(SomeContext)`

The classic hook. Must be called at the **top level** of a component
(after all early returns, before any conditional logic).

```js
import { useContext } from 'react';

function Button() {
  const theme = useContext(ThemeContext);
  return <button className={theme} />;
}
```

Behaviour:
- Returns the value from the closest matching provider above this
  component in the tree.
- If no provider exists, returns the `defaultValue` passed to
  `createContext()`.
- React re-renders every consumer when the provider's `value` changes
  (compared with `Object.is`).
- `memo` on a child does **not** prevent it from receiving fresh context
  values — context bypasses memoisation.

### `use(SomeContext)` — React 19

`use` is a new React 19 primitive that reads context **and** can be called
**conditionally** (after early returns or inside `if` blocks). It must
still be called during render — not in event handlers or effects.

```js
import { use } from 'react';

function Heading({ children }) {
  if (children == null) {
    return null;                  // early return is allowed
  }
  const theme = use(ThemeContext); // works after the early return
  return <h1 style={{ color: theme.color }}>{children}</h1>;
}
```

`use` can also unwrap promises in client components, but that is a
separate feature.

## Mutable context (state + setter pattern)

Contexts are read-only by themselves. To let descendants update the value,
put state in the provider and pass both value and setter through context:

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

For larger apps, replace `useState` with `useReducer` and split the value
into two contexts (`StateContext` + `DispatchContext`) so consumers that
only dispatch don't re-render on every state change.

## TypeScript patterns

### Inferred from default

```ts
type Theme = 'light' | 'dark' | 'system';
const ThemeContext = createContext<Theme>('system');
const useTheme = () => useContext(ThemeContext);
```

### Nullable default + runtime check

When there is no sensible default, type the context as `T | null` and wrap
`useContext` in a custom hook that throws when no provider is found —
this narrows the type for every caller.

```ts
const Ctx = createContext<ComplexObject | null>(null);

function useCtx() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCtx must be used inside <Ctx>');
  return v;
}
```

## Custom hooks for ergonomics

Wrap each `useContext` / `use` call in a named hook so consumers don't
import the context object directly. This also gives you a single place
to add the runtime-check above:

```js
export function useTasks()         { return useContext(TasksContext); }
export function useTasksDispatch() { return useContext(TasksDispatchContext); }
```

## Caveats

- The `useContext`/`use` call in a component is **not** affected by a
  provider returned **from the same component** — the provider must be an
  ancestor in the tree, not a sibling render output.
- Context relies on object identity. The `SomeContext` used to provide
  must be **the same module export** as the one used to read. Duplicate
  copies of the module in the bundle (e.g. multiple React versions, mis-
  configured monorepos) silently break context.
- Every consumer re-renders when `value` changes by `Object.is`. Wrap
  expensive value objects in `useMemo` if the provider is in a frequently
  re-rendering component, otherwise every consumer re-renders on every
  parent render.
- Skipping re-renders with `memo` does not prevent children from
  receiving fresh context values.

## When to use context

Use it for: theme, current user, locale, feature flags, route state,
service-worker / online status, deeply nested form coordination.

Don't use it for: arbitrary application state. For that, prefer a
state-management library (Zustand, Redux Toolkit, Jotai) which provides
selective subscriptions and avoids the broad re-render footprint of
context.

## Sources

- React 19 release notes — "Context as a provider"
  (`src/content/blog/2024/12/05/react-19.md`)
- `useContext` reference (`src/content/reference/react/useContext.md`)
- `use` reference (`src/content/reference/react/use.md`)
- `createContext` reference
  (`src/content/reference/react/createContext.md`)
- Learn — "Passing Data Deeply with Context"
  (`src/content/learn/passing-data-deeply-with-context.md`)
- Learn — "Scaling Up With Reducer and Context"
  (`src/content/learn/scaling-up-with-reducer-and-context.md`)
- Learn — TypeScript context patterns (`src/content/learn/typescript.md`)
- React Labs blog (April 2025) — Router pattern using `createContext` +
  `use` + `useTransition`
