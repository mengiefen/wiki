# Hot Articles (Top 5-10)

## Next.js 15+ Caching Strategies
**Path:** concepts/next-js-caching-strategies.md  
**Tags:** frontend, next-js, caching, performance, app-router

Next.js 15+ replaces `dynamic = 'force-static'` and `getStaticProps` with cache components (`'use cache'`, `cacheLife`, `cacheTag`) for build-time prerendering and on-demand revalidation. The system supports time-based revalidation (via `revalidate` export), path-based invalidation (via `revalidatePath`), tag-based invalidation (via `revalidateTag`), and stale-while-revalidate patterns for background refresh without blocking user requests.

**Key Patterns:**
- Mark functions with `'use cache'` to cache output for static generation
- Use `cacheTag()` to assign tags for selective invalidation
- Call `revalidateTag(tag, 'max')` for stale-while-revalidate (serve stale while refreshing in background)
- Attach `next: { tags: ['tag-name'] }` to fetch requests for tag-based invalidation across routes
- Use `updateTag()` in Server Actions for immediate expiration ("read your own writes")
- Call `unstable_io()` before synchronous operations to prevent prerender failures

---

## SDK Lifecycle Hooks
**Path:** concepts/sdk-lifecycle-hooks.md  
**Tags:** wiki, sdk, session-management, automation

The GitHub Copilot SDK provides `onSessionStart` to inject warm context (`hot.md` + daily log + index) and `onSessionEnd` to spawn a detached subprocess that synthesizes session transcripts into daily logs. This automation maintains the LLM wiki with minimal manual overhead.

---

## React 19 Context API
**Path:** concepts/react-context-api.md  
**Tags:** frontend, react, state-management, context

React 19 allows rendering context directly as JSX (`<ThemeContext value={...}>` instead of `<ThemeContext.Provider>`) and introduces `use()` for conditional reads. Optimal for theme, user, locale, deeply nested state; avoid for arbitrary application state (use Zustand, Redux, etc.).

---

## React Query v5
**Path:** concepts/react-query-v5.md  
**Tags:** frontend, react, server-state, tanstack-query

TanStack Query v5 renames `cacheTime` to `gcTime` and requires query keys to include all variables for automatic cache dependency mapping. Use invalidation for broad writes, direct cache updates for narrow writes, and optimistic updates with snapshot → rollback pattern.

---

## Provenance Chain
**Path:** concepts/provenance-chain.md  
**Tags:** wiki, architecture, source-attribution, traceability

Facts flow through four layers (external → inbox → daily → concept articles), each adding source attribution. Enables reverse traceability so every claim can be traced back to original sources, maintaining epistemic integrity.
