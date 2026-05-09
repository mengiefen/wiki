---
title: React Query v5 (TanStack)
tags:
  - react
  - state-management
  - server-state
  - tanstack
sources:
  - inbox/react-query-v5.md
  - daily/2026-04-30.md
  - inbox/auto-capture-hooks.md
  - inbox/obsidian-setup.md
  - inbox/react-context-api.md
  - inbox/wiki-implementation.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

TanStack Query v5 manages server state in React applications: fetching, caching, background refetching, staleness tracking, and post-mutation synchronization. It handles the remote data lifecycle and leaves client-side UI state to dedicated state management.

## Key Points

- Query keys must include all variables used by the query function for correct cache partitioning and automatic dependency mapping
- `staleTime` controls data freshness (when refetch is skipped); `gcTime` (renamed from `cacheTime` in v5) controls garbage collection
- Invalidation (`invalidateQueries`) is preferred for broad server-side effects; `setQueryData` is preferred for narrow, authoritative mutation responses
- Optimistic updates follow: cancel queries → snapshot → write optimistic cache → resolve on success/error
- `use()` hook allows conditional reads; `enabled` flag gates queries until prerequisites exist
- Prefetch APIs warm data before navigation; hydration/dehydration enable restart and offline continuity
- Retry defaults to 3 on queries; disable for tests unless explicitly validating retry behavior

## Details

### Core Setup
Create a `QueryClient` at app root and provide it via `QueryClientProvider`. Configure default `staleTime`, `gcTime`, `retry`, and `refetchOnWindowFocus` at the client level.

### Query Keys
Include every variable in the `queryKey`. For example, `['todos', todoId]` ensures that changing `todoId` automatically maps to a different cache slot and triggers the appropriate refetch.

### Reads: `useQuery`
- `isPending`: initial load (no cached data)
- `isFetching`: background refresh while stale data is shown
- Distinguish between these to render accurate loading UI

### Writes: Invalidation vs. Direct Cache Update
**Invalidation pattern:** Broad scope, server side effects are hard to model.
```tsx
const mutation = useMutation({
  mutationFn: addTodo,
  onSuccess: async () => {
    await queryClient.invalidateQueries({ queryKey: ['todos'] })
  },
})
```

**Direct cache update pattern:** Narrow scope, mutation response is authoritative.
```tsx
const mutation = useMutation({
  mutationFn: editTodo,
  onSuccess: (data) => {
    queryClient.setQueryData(['todo', { id: 5 }], data)
  },
})
```

### Optimistic Updates Lifecycle
1. `onMutate`: Cancel related queries, snapshot old state, write optimistic cache
2. `onSuccess`: Replace optimistic entity with server result
3. `onError`: Rollback optimistic state

This pattern gives immediate UI feedback while maintaining consistency.

### Dependent and Conditional Queries
Use the `enabled` flag to gate queries until required input exists:
```tsx
useQuery({
  queryKey: ['/posts/' + postId],
  enabled: !!postId,
})
```

### Persistence and Hydration
- `dehydrate(queryClient)` before shutdown or handoff
- `hydrate(queryClient, state)` on restore
- `queryClient.resumePausedMutations()` to continue queued writes

## Timeline

- **2026-04-30:** Initial documentation from Context7 library. Key revision: `cacheTime` renamed to `gcTime` in v5. Query key discipline emphasized as foundational to correct cache behavior and dependency mapping.

## Related

- [[react-context-api]]
- [[dependency-injection]]
- [[testing-by-layers]]
