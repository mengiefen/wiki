---
title: Next.js 15+ Caching Strategies
tags: [frontend, next-js, caching, performance, app-router]
created: 2026-04-30T22:24:00Z
updated: 2026-04-30T22:24:00Z
sources:
  - inbox/content.txt
  - daily/2026-04-30.md
---

## Overview

Next.js 15+ replaces `dynamic = 'force-static'` and `getStaticProps` with cache components (`'use cache'`, `cacheLife`, `cacheTag`) for build-time prerendering and on-demand revalidation in the App Router. The system supports time-based revalidation (via `revalidate` export), path-based invalidation (via `revalidatePath`), tag-based invalidation (via `revalidateTag`), and stale-while-revalidate patterns for background refresh without blocking user requests.

## Key Points

- **`'use cache'` directive**: Mark functions or pages to cache output for static generation; includes all child data fetches.
- **`cacheLife()`**: Set cache duration and revalidation profile. Default: 5-minute client stale time, 15-minute server revalidation.
- **`cacheTag()`**: Assign tags to cached functions for selective tag-based invalidation via `revalidateTag()`.
- **`revalidate` export**: Integer (seconds) for automatic time-based revalidation. Minimum value wins when multiple fetches differ.
- **`revalidatePath(path, type)`**: Path-based on-demand invalidation; affects only the specified route or layout, not other routes using the same data.
- **`revalidateTag(tag, profile)`**: Tag-based invalidation across all cached data with that tag. Profile `'max'` enables stale-while-revalidate (serve stale while refreshing in background).
- **`updateTag()`**: Server Action only; expires cache immediately (no stale content served). Use for "read your own writes" scenarios.
- **`unstable_cache()`**: Cache non-fetch functions (database queries, etc.) with tags and revalidation support.
- **Fetch tags**: Attach `next: { tags: ['tag-name'] }` to fetch requests for tag-based invalidation across routes.
- **Fetch cache options**: `cache: 'force-cache'` (default, indefinite), `'no-store'` (always dynamic), or `{ next: { revalidate: seconds } }` (time-based).
- **Prerendering**: Combine `'use cache'` with `generateStaticParams` to statically prerender specified parameter values at build time.
- **Stale-while-revalidate**: Recommended for background updates: `revalidateTag(tag, 'max')` serves cached content immediately while fetching fresh data, reducing perceived latency.

## Details

### Migrate from `dynamic = 'force-static'`

**Before (Next.js <15):**
```typescript
export const dynamic = 'force-static'

export async function GET() {
  const data = await fetch('https://api.example.com/data')
  return Response.json(data)
}
```

**After (Next.js 15+):**
```typescript
import { cacheLife } from 'next/cache'

export async function GET() {
  'use cache'
  cacheLife('max')
  const data = await fetch('https://api.example.com/data')
  return Response.json(data)
}
```

The `'use cache'` directive signals intent to prerender; `cacheLife('max')` sets indefinite cache duration.

### Path-Based Revalidation

```typescript
import { revalidatePath } from 'next/cache'

export async function updateUser(id: string) {
  await db.user.update({ data: ... })
  revalidatePath('/profile')
}
```

Invalidates cached data for a specific path on the next visit. Useful when only one route needs refresh. Does not affect other routes or data tags.

### Tag-Based Revalidation (Preferred)

```typescript
// Page A: /blog
const posts = await fetch('https://api.vercel.app/blog', {
  next: { tags: ['posts'] },
})

// Page B: /dashboard
const recentPosts = await fetch('https://api.vercel.app/blog?limit=5', {
  next: { tags: ['posts'] },
})
```

Both routes share the `'posts'` tag. A single call affects all:

```typescript
export async function createPost(formData: FormData) {
  const post = await db.post.create({ data: ... })
  revalidateTag('posts', 'max')  // Serve stale while refreshing
  redirect(`/posts/${post.id}`)
}
```

### Cache Non-Fetch Functions

```typescript
import { unstable_cache } from 'next/cache'

const getCachedUser = unstable_cache(
  async (id: string) => {
    return db.select().from(users).where(eq(users.id, id))
  },
  ['user'],
  { tags: ['user'], revalidate: 3600 }
)
```

Supports the same tag and revalidation semantics as `fetch`.

### Dynamic Cache Lifetimes

```typescript
import { cacheLife, cacheTag } from 'next/cache'

async function getPostContent(slug: string) {
  'use cache'
  const post = await fetchPost(slug)
  cacheTag(`post-${slug}`)

  if (!post) {
    cacheLife('minutes')
    return null
  }

  cacheLife({ revalidate: post.revalidateSeconds ?? 3600 })
  return post.data
}
```

Lifetime can be a string (`'hours'`, `'minutes'`, `'max'`) or an object with `revalidate` and optional `expire` properties.

### Static Generation with `generateStaticParams`

```typescript
export async function generateStaticParams() {
  return [{ id: '1' }, { id: '2' }, { id: '3' }]
}

async function getPost(id: Promise<string>) {
  'use cache'
  const resolvedId = await id
  return fetch(`https://api.example.com/posts/${resolvedId}`).then(r => r.json())
}

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const post = await getPost(params.then(p => p.id))
  return Response.json(post)
}
```

Prerender specified params at build time; handle others dynamically on first request.

### Handling I/O in Cached Functions

```typescript
import { unstable_io } from 'next/cache'

export default async function Page() {
  await unstable_io()  // Signal upcoming I/O before sync operations
  const now = new Date().toISOString()  // Sync I/O now allowed
  const orders = await db.query('SELECT * FROM orders')
  return <main>Generated: {now}</main>
}
```

Use `unstable_io()` before synchronous operations when Cache Components are enabled, to prevent prerender failures.

### Immediate Expiration with `updateTag`

```typescript
'use server'
import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'

export async function createPost(formData: FormData) {
  const post = await db.post.create({ data: ... })
  updateTag('posts')  // Expire immediately (not stale)
  redirect(`/posts/${post.id}`)
}
```

Inside Server Actions only. Differs from `revalidateTag`: no stale content is served—cache expires immediately.

## Timeline

- **2026-04-30**: Consolidated Next.js 15+ caching patterns from official Next.js documentation. Covers `'use cache'` directive, `cacheTag()`/`cacheLife()` runtime functions, time-based revalidation, tag-based invalidation, migration from `dynamic = 'force-static'`, stale-while-revalidate with `revalidateTag(tag, 'max')`, `unstable_cache()` for non-fetch functions, and prerendering with `generateStaticParams`.

## Related

- [[architectural-layering]] — Cache policies are often architecture-dependent
- [[testing-by-layers]] — Cache behavior and invalidation in tests
- [[react-query-v5]] — Client-side server state; complements Next.js backend caching
- [[sdk-lifecycle-hooks]] — Session-aware context injection patterns
