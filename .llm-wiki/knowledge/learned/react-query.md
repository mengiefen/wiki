---
title: "Learned — react-query"
area: react-query
tags: [learned, telos]
created: 2026-04-30
updated: 2026-04-30
---

# Learned — react-query

Append-only validated learnings. Newest entries are added at the
bottom; existing lines are never rewritten.

## Entries

- 2026-04-30 — React Query query keys must include every variable used by queryFn so cache partitioning and automatic refetch behavior stay correct.
- 2026-04-30 — In v5, cacheTime is renamed to gcTime; staleTime controls freshness while gcTime controls garbage collection for unused queries.
- 2026-04-30 — Use invalidateQueries after mutations when server-side effects are broad; use setQueryData when mutation responses are authoritative and narrowly scoped.
- 2026-04-30 — Optimistic updates follow a three-step lifecycle: onMutate writes optimistic cache, onSuccess reconciles with server result, onError rolls back.
- 2026-04-30 — Dependent queries should use enabled (for example enabled: !!id) so queries wait for required input before executing.
- 2026-04-30 — Prefetching with prefetchQuery or prefetchInfiniteQuery warms cache before navigation and reduces visible loading states.
- 2026-04-30 — Hydration flows use dehydrate plus hydrate, and resumePausedMutations enables offline or paused write continuity on restart.
