---
sources:
  - external:/tmp/react-query-v5.md
---

# TanStack React Query v5 (React)

Consolidated implementation notes from Context7 for TanStack Query v5.
Focus: practical defaults, query keys, invalidation, mutation flows,
prefetching, and hydration/persistence patterns.

## What React Query is for

TanStack Query manages server state in React: fetching, caching, background
refetching, staleness, and synchronization after writes.

It is not a replacement for all client state. Use it for remote data and its
lifecycle; keep local UI state in React state or other state tools.

## Core setup

Create one `QueryClient` and provide it at app root.

```tsx
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'

const queryClient = new QueryClient()

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Todos />
    </QueryClientProvider>
  )
}
```

## Query key discipline

Include every variable used by the query function in the `queryKey`.

```tsx
useQuery({
  queryKey: ['todos', todoId],
  queryFn: () => fetchTodoById(todoId),
})
```

Why this matters:
- cache entries are partitioned by key
- dependency changes automatically map to a different cache slot
- refetch behavior and stale tracking stay correct

## Important defaults and knobs

### `staleTime`
How long data is considered fresh. While fresh, React Query avoids many
automatic refetches.

### `gcTime` (v5 rename)
`cacheTime` was renamed to `gcTime` in v5. It controls garbage collection for
unused query data.

### `retry`
Queries retry by default; mutations generally do not unless configured.
Set `retry` explicitly for reliability and test determinism.

### `refetchOnWindowFocus`
Can be disabled for low-volatility screens.

Example defaults:

```tsx
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      refetchOnWindowFocus: true,
      retry: 3,
    },
  },
})
```

For tests, disabling retry often prevents timeout-heavy failure cases.

## Reads: `useQuery`

```tsx
const { isPending, isError, data, error, isFetching } = useQuery({
  queryKey: ['repoData'],
  queryFn: fetchRepo,
})
```

Operational distinction:
- `isPending`: initial load
- `isFetching`: background refresh while stale data may still be shown

## Writes: `useMutation` + cache sync

### Option A: invalidate and refetch

```tsx
const queryClient = useQueryClient()

const mutation = useMutation({
  mutationFn: addTodo,
  onSuccess: async () => {
    await queryClient.invalidateQueries({ queryKey: ['todos'] })
  },
})
```

Use invalidation when server-side side effects are broad or hard to model.

### Option B: write response directly to cache

```tsx
const mutation = useMutation({
  mutationFn: editTodo,
  onSuccess: (data) => {
    queryClient.setQueryData(['todo', { id: 5 }], data)
  },
})
```

Prefer direct cache update when the mutation response is authoritative and
fully represents the target query result.

## Optimistic updates

Typical lifecycle:
1. `onMutate`: cancel related queries, snapshot/construct optimistic state,
   write optimistic cache.
2. `onSuccess`: replace optimistic entity with server result.
3. `onError`: rollback optimistic state.

This gives immediate UI feedback and keeps consistency after network results.

## Dependent/conditional queries

Use `enabled` to gate a query until required input exists.

```tsx
useQuery({
  queryKey: ['/posts/' + postId],
  enabled: !!postId,
})
```

## Prefetch patterns

Use prefetch APIs to warm data before navigation or anticipated views:
- `queryClient.prefetchQuery(...)`
- `queryClient.prefetchInfiniteQuery(...)` for paginated streams

This reduces visible loading states and improves route transitions.

## Initial data and freshness

`initialData` can avoid blank first paint, but stale policy still applies.
Combine with `staleTime` and optionally `initialDataUpdatedAt` to avoid
immediate unnecessary refetch when bootstrap data is recent.

## Persistence and hydration

Use hydration/dehydration for restart/offline continuity:
- `dehydrate(queryClient)` before shutdown/navigation handoff
- `hydrate(queryClient, state)` on restore
- `queryClient.resumePausedMutations()` to continue queued writes

For browser persistence, use the persister plugins with a provider pattern.

## High-value team conventions

- Centralize key factories to prevent key drift.
- Use consistent defaults at `QueryClient` level, override locally only when
  justified.
- Prefer invalidation for broad writes; prefer `setQueryData` for narrow,
  deterministic writes.
- Ensure optimistic paths include both rollback and final reconciliation.
- In tests, disable retries unless a test explicitly validates retry behavior.

## Sources

- TanStack Query v5 quick start
  (`/framework/react/quick-start.md`)
- React examples and guides:
  - invalidations from mutations
  - query keys
  - testing
  - migration to v5 (`gcTime` rename)
- QueryClient reference (`prefetchQuery`, `prefetchInfiniteQuery`)
- Persistence/hydration guides and plugin docs
- Context7 library IDs used:
  - `/websites/tanstack_query_v5`
  - `/tanstack/query`
