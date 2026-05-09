---
sources:
  - external:/Users/menge/Library/Application Support/Code - Insiders/User/workspaceStorage/2bc9c5d28ffaeea5e1ba0ee46e51616a/GitHub.copilot-chat/chat-session-resources/81b52069-1505-4c30-ba10-b467df8ea0c0/call_devlg91dyHF91TnNXThMubOP__vscode-1777561473100/content.txt
---

### Invalidate cache by route path with revalidatePath

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/09-revalidating.mdx

Invalidates all cached data for a specific route path. Tag-based revalidation is generally preferred over path-based revalidation for better precision.

```tsx
import { revalidatePath } from 'next/cache'

export async function updateUser(id: string) {
  // Mutate data
  revalidatePath('/profile')
}
```

```jsx
import { revalidatePath } from 'next/cache'

export async function updateUser(id) {
  // Mutate data
  revalidatePath('/profile')
}
```

--------------------------------

### Revalidate cache by path using revalidatePath in JavaScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Import and call `revalidatePath` from `next/cache` in a Server Action or Route Handler to invalidate all cached data for a specific route path.

```javascript
import { revalidatePath } from 'next/cache'

export async function updateUser(id) {
  // Mutate data
  revalidatePath('/profile')
}
```

--------------------------------

### Example GET Route Handler with Caching in TypeScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

This snippet demonstrates a GET route handler in a Next.js application that fetches data from an external API. It utilizes `cache: 'force-cache'` to ensure the data is cached. Calling `revalidatePath("/api/data")` would invalidate the cached data associated with this specific route handler.

```ts
export async function GET() {
  const data = await fetch('https://api.vercel.app/blog', {
    cache: 'force-cache',
  })

  return Response.json(await data.json())
}
```

--------------------------------

### Caching ORM/database queries with unstable_cache in App Router

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/incremental-static-regeneration.mdx

Use `unstable_cache` to cache database or ORM queries, allowing them to be revalidated on-demand by their assigned tags.

```tsx
import { unstable_cache } from 'next/cache'
import { db, posts } from '@/lib/db'

const getCachedPosts = unstable_cache(
  async () => {
    return await db.select().from(posts)
  },
  ['posts'],
  { revalidate: 3600, tags: ['posts'] }
)

export default async function Page() {
  const posts = getCachedPosts()
  // ...
}
```

```jsx
import { unstable_cache } from 'next/cache'
import { db, posts } from '@/lib/db'

const getCachedPosts = unstable_cache(
  async () => {
    return await db.select().from(posts)
  },
  ['posts'],
  { revalidate: 3600, tags: ['posts'] }
)

export default async function Page() {
  const posts = getCachedPosts()
  // ...
}
```

--------------------------------

### Revalidate cache by path using revalidatePath in TypeScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Import and call `revalidatePath` from `next/cache` in a Server Action or Route Handler to invalidate all cached data for a specific route path.

```typescript
import { revalidatePath } from 'next/cache'

export async function updateUser(id: string) {
  // Mutate data
  revalidatePath('/profile')
}
```

--------------------------------

### Revalidate Cached Data with revalidateTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/cacheTag.mdx

Use `revalidateTag` in a Server Function or Route Handler to purge cached data associated with a specific tag.

```tsx
'use server'

import { revalidateTag } from 'next/cache'

export default async function submit() {
  await addPost()
  revalidateTag('my-data', 'max')
}
```

```jsx
'use server'

import { revalidateTag } from 'next/cache'

export default async function submit() {
  await addPost()
  revalidateTag('my-data', 'max')
}
```

--------------------------------

### Configure Incremental Static Regeneration (ISR) in Next.js `app` directory

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating/app-router-migration.mdx

This snippet illustrates how to achieve Incremental Static Regeneration (ISR) in the Next.js `app` directory using the `fetch()` API. By passing a `revalidate` option within the `next` property of the fetch options, the request's data will be cached for the specified amount of seconds. This example fetches posts and displays them, with the data revalidating every 60 seconds.

```jsx
async function getPosts() {
  const res = await fetch(`https://.../posts`, { next: { revalidate: 60 } })
  const data = await res.json()

  return data.posts
}

export default async function PostList() {
  const posts = await getPosts()

  return posts.map((post) => <div>{post.name}</div>)
}
```

--------------------------------

### Static Data Fetching with Fetch Caching in App Directory

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating/app-router-migration.mdx

Implement static site generation in app directory using fetch() with default cache: 'force-cache' behavior. Data is cached until manually invalidated, providing similar functionality to getStaticProps. Async functions can be named anything and data is fetched before component rendering.

```jsx
// `app` directory

// This function can be named anything
async function getProjects() {
  const res = await fetch(`https://...`)
  const projects = await res.json()

  return projects
}

export default async function Index() {
  const projects = await getProjects()

  return projects.map((project) => <div>{project.name}</div>)
}
```

--------------------------------

### Revalidate cache by tag using revalidateTag in JavaScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Import and call `revalidateTag` from `next/cache` in a Server Action or Route Handler to invalidate all cached data associated with a specific tag.

```javascript
import { revalidateTag } from 'next/cache'

export async function updateUser(id) {
  // Mutate data
  revalidateTag('user', 'max')
}
```

--------------------------------

### Dynamic Data Fetching in Next.js Server Components

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating/app-router-migration.mdx

Illustrates the App Router approach to dynamic fetching using async components and the fetch API with the no-store cache option. This pattern replaces getServerSideProps by colocating data fetching within the component.

```tsx
// `app` directory

// This function can be named anything
async function getProjects() {
  const res = await fetch(`https://...`, { cache: 'no-store' })
  const projects = await res.json()

  return projects
}

export default async function Dashboard() {
  const projects = await getProjects()

  return (
    <ul>
      {projects.map((project) => (
        <li key={project.id}>{project.name}</li>
      ))}
    </ul>
  )
}
```

```jsx
// `app` directory

// This function can be named anything
async function getProjects() {
  const res = await fetch(`https://...`, { cache: 'no-store' })
  const projects = await res.json()

  return projects
}

export default async function Dashboard() {
  const projects = await getProjects()

  return (
    <ul>
      {projects.map((project) => (
        <li key={project.id}>{project.name}</li>
      ))}
    </ul>
  )
}
```

--------------------------------

### Fetch Data with Cache Tags in Next.js React Components

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

This React component snippet demonstrates fetching data using the native `fetch` API enhanced with Next.js's `next` option to assign cache tags. By adding `tags: ['posts']`, the fetched data can be selectively revalidated across different pages using `revalidateTag` or `updateTag`, allowing for granular cache control.

```tsx
// Page A: /blog
const posts = await fetch('https://api.vercel.app/blog', {
  next: { tags: ['posts'] },
})

// Page B: /dashboard
const recentPosts = await fetch('https://api.vercel.app/blog?limit=5', {
  next: { tags: ['posts'] },
})
```

--------------------------------

### Revalidate cache by tag using revalidateTag in TypeScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Import and call `revalidateTag` from `next/cache` in a Server Action or Route Handler to invalidate all cached data associated with a specific tag.

```typescript
import { revalidateTag } from 'next/cache'

export async function updateUser(id: string) {
  // Mutate data
  revalidateTag('user', 'max')
}
```

--------------------------------

### Configure cache revalidation in Next.js Route Handlers

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/03-file-conventions/route.mdx

Demonstrates how to use the revalidate route segment config to set a background revalidation interval for cached data.

```ts
export const revalidate = 60

export async function GET() {
  const data = await fetch('https://api.vercel.app/blog')
  const posts = await data.json()

  return Response.json(posts)
}
```

```js
export const revalidate = 60

export async function GET() {
  const data = await fetch('https://api.vercel.app/blog')
  const posts = await data.json()

  return Response.json(posts)
}
```

--------------------------------

### Configuring unstable_cache with Dynamic Keys, Tags, and Revalidation

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/unstable_cache.mdx

This example showcases advanced configuration of `unstable_cache` within a Next.js page component. It demonstrates how to include dynamic variables like `userId` in the cache key, apply `tags` for targeted cache invalidation, and set a `revalidate` duration to automatically refresh cached data after a specified period.

```tsx
import { unstable_cache } from 'next/cache'

export default async function Page({
  params,
}: {
  params: Promise<{ userId: string }>
}) {
  const { userId } = await params
  const getCachedUser = unstable_cache(
    async () => {
      return { id: userId }
    },
    [userId], // add the user ID to the cache key
    {
      tags: ['users'],
      revalidate: 60,
    }
  )

  //...
}
```

```jsx
import { unstable_cache } from 'next/cache';

export default async function Page({ params } }) {
  const { userId } = await params
  const getCachedUser = unstable_cache(
    async () => {
      return { id: userId };
    },
    [userId], // add the user ID to the cache key
    {
      tags: ["users"],
      revalidate: 60,
    }
  );

  //...
}
```

--------------------------------

### Revalidate Cache Tag in Next.js Route Handler (TypeScript/JavaScript)

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidateTag.mdx

This Route Handler processes GET requests to revalidate cached data associated with a specific tag. It extracts the 'tag' from the request's search parameters and uses `revalidateTag` to invalidate the cache. If no tag is provided, it returns an appropriate message, otherwise it confirms revalidation. For immediate expiration, `{ expire: 0 }` can be passed as a second argument to `revalidateTag`.

```typescript
import type { NextRequest } from 'next/server'
import { revalidateTag } from 'next/cache'

export async function GET(request: NextRequest) {
  const tag = request.nextUrl.searchParams.get('tag')

  if (tag) {
    revalidateTag(tag, 'max')
    return Response.json({ revalidated: true, now: Date.now() })
  }

  return Response.json({
    revalidated: false,
    now: Date.now(),
    message: 'Missing tag to revalidate',
  })
}
```

```javascript
import { revalidateTag } from 'next/cache'

export async function GET(request) {
  const tag = request.nextUrl.searchParams.get('tag')

  if (tag) {
    revalidateTag(tag, 'max')
    return Response.json({ revalidated: true, now: Date.now() })
  }

  return Response.json({
    revalidated: false,
    now: Date.now(),
    message: 'Missing tag to revalidate',
  })
}
```

--------------------------------

### Enable Static Caching for GET Route Handlers

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/15-route-handlers.mdx

Configures a Route Handler to be cached by setting the dynamic route segment config to 'force-static'. This example demonstrates fetching external data and returning a JSON response.

```typescript
export const dynamic = 'force-static'

export async function GET() {
  const res = await fetch('https://data.mongodb-api.com/...', {
    headers: {
      'Content-Type': 'application/json',
      'API-Key': process.env.DATA_API_KEY,
    },
  })
  const data = await res.json()

  return Response.json({ data })
}
```

```javascript
export const dynamic = 'force-static'

export async function GET() {
  const res = await fetch('https://data.mongodb-api.com/...', {
    headers: {
      'Content-Type': 'application/json',
      'API-Key': process.env.DATA_API_KEY,
    },
  })
  const data = await res.json()

  return Response.json({ data })
}
```

--------------------------------

### Tagging fetch calls for on-demand revalidation in App Router

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/incremental-static-regeneration.mdx

Apply tags to `fetch` requests within App Router components to enable granular on-demand revalidation using `revalidateTag`.

```tsx
export default async function Page() {
  const data = await fetch('https://api.vercel.app/blog', {
    next: { tags: ['posts'] },
  })
  const posts = await data.json()
  // ...
}
```

```jsx
export default async function Page() {
  const data = await fetch('https://api.vercel.app/blog', {
    next: { tags: ['posts'] },
  })
  const posts = await data.json()
  // ...
}
```

--------------------------------

### Revalidate all data with root layout

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

Purges the client cache and invalidates all cached data for revalidation on the next page visit. This is a comprehensive cache clearing operation affecting the entire application.

```typescript
import { revalidatePath } from 'next/cache'

revalidatePath('/', 'layout')
```

--------------------------------

### On-demand revalidation with revalidatePath

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/incremental-static-regeneration.mdx

Invalidate cached pages on-demand using the revalidatePath function in a Server Action. Cache invalidation occurs immediately, but regeneration happens on the next request. Use this for precise control over when pages are revalidated, such as after creating new content.

```typescript
'use server'

import { revalidatePath } from 'next/cache'

export async function createPost() {
  // Invalidate the cache for the /posts route
  revalidatePath('/posts')
}
```

```javascript
'use server'

import { revalidatePath } from 'next/cache'

export async function createPost() {
  // Invalidate the cache for the /posts route
  revalidatePath('/posts')
}
```

--------------------------------

### Revalidate Cache Path After Server Mutation

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/07-mutating-data.mdx

Shows how to use revalidatePath from next/cache in a Server Action to revalidate the Next.js cache after a mutation. The createPost function validates user authorization, performs data mutation, and calls revalidatePath to update cached data for the specified path. This ensures the UI displays the latest data after the mutation completes.

```ts
import { auth } from '@/lib/auth'
import { revalidatePath } from 'next/cache'

export async function createPost(formData: FormData) {
  'use server'
  const session = await auth()
  if (!session?.user) {
    throw new Error('Unauthorized')
  }
  // Mutate data
  // ...

  revalidatePath('/posts')
}
```

```js
import { auth } from '@/lib/auth'
import { revalidatePath } from 'next/cache'

export async function createPost(formData) {
  'use server'
  const session = await auth()
  if (!session?.user) {
    throw new Error('Unauthorized')
  }
  // Mutate data
  // ...
  revalidatePath('/posts')
}
```

--------------------------------

### Cache non-fetch functions with unstable_cache

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Use unstable_cache to cache results of database queries and other async functions that don't use fetch. Accepts cache key prefix, tags for on-demand revalidation, and revalidate duration in seconds.

```ts
import { unstable_cache } from 'next/cache'
import { db } from '@/lib/db'

export const getCachedUser = unstable_cache(
  async (id: string) => {
    return db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .then((res) => res[0])
  },
  ['user'], // cache key prefix
  {
    tags: ['user'],
    revalidate: 3600,
  }
)
```

```js
import { unstable_cache } from 'next/cache'
import { db } from '@/lib/db'

export const getCachedUser = unstable_cache(
  async (id) => {
    return db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .then((res) => res[0])
  },
  ['user'], // cache key prefix
  {
    tags: ['user'],
    revalidate: 3600,
  }
)
```

--------------------------------

### revalidatePath Function

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

The revalidatePath function invalidates cached data on-demand for a specific path. It can be called in Server Functions and Route Handlers to refresh pages, layouts, or route handlers immediately or on the next visit.

```APIDOC
## revalidatePath

### Description
Invalidates cached data on-demand for a specific path. This function allows you to refresh pages, layouts, or route handlers without waiting for the cache to expire naturally.

### Method
Function Call (Server-side only)

### Signature
```tsx
revalidatePath(path: string, type?: 'page' | 'layout'): void;
```

### Parameters
- **path** (string) - Required - Either a literal path like `/product/123` or a route pattern with dynamic segments like `/product/[slug]`. Must not exceed 1024 characters. Case-sensitive. Do not append `/page` or `/layout`.
- **type** ('page' | 'layout') - Optional - Specifies the type of path to revalidate. Required if path contains dynamic segments. Omit for literal paths.

### Returns
Void - The function does not return a value.

### Usage Context
- **Server Functions**: Updates the UI immediately if viewing the affected path. Also causes previously visited pages to refresh when navigated to again.
- **Route Handlers**: Marks the path for revalidation on the next visit to the specified path.

### Invalidation Scope
- **Pages**: Invalidates the specific page
- **Layouts**: Invalidates the layout and all nested layouts and pages beneath it
- **Route Handlers**: Invalidates cached data accessed within route handlers

### Request Example
```tsx
// Revalidate a specific page
revalidatePath('/product/123')

// Revalidate all pages matching a pattern
revalidatePath('/product/[slug]', 'page')

// Revalidate a layout and all nested pages
revalidatePath('/dashboard', 'layout')
```

### Important Notes
- Cannot be called in Client Components or Proxy environments
- When using rewrites, pass the destination path, not the source path
- Works only in server environments
- Do not include trailing slash regardless of trailingSlash config
- Case-sensitive path matching

### Relationship with Other Functions
- **revalidatePath**: Invalidates a specific page or layout path
- **revalidateTag**: Marks data with specific tags as stale across all pages using those tags
- **updateTag**: Expires data with specific tags across all pages using those tags
```

--------------------------------

### Implement Cached Data Fetching in Route Handlers

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/15-route-handlers.mdx

Uses the 'use cache' directive within a helper function to cache external data. This allows the Route Handler to be included in a prerendered response even when fetching from a database.

```tsx
import { cacheLife } from 'next/cache'

export async function GET() {
  const products = await getProducts()
  return Response.json(products)
}

async function getProducts() {
  'use cache'
  cacheLife('hours')

  return await db.query('SELECT * FROM products')
}
```

--------------------------------

### Revalidate cache by tag with revalidateTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/09-revalidating.mdx

Use this for background updates where stale content is acceptable. The second argument determines how long stale content is served before blocking for fresh data.

```tsx
import { revalidateTag } from 'next/cache'

export async function updateUser(id: string) {
  // Mutate data
  revalidateTag('user', 'max') // Recommended: stale-while-revalidate
}
```

```jsx
import { revalidateTag } from 'next/cache'

export async function updateUser(id) {
  // Mutate data
  revalidateTag('user', 'max') // Recommended: stale-while-revalidate
}
```

--------------------------------

### Invalidate cache with revalidateTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/cacheTag.mdx

Call revalidateTag within a Server Action to purge cached data associated with a specific tag.

```tsx
'use server'\n\nimport { revalidateTag } from 'next/cache'\n\nexport async function updateBookings() {\n  await updateBookingData()\n  revalidateTag('bookings-data', 'max')\n}
```

```jsx
'use server'\n\nimport { revalidateTag } from 'next/cache'\n\nexport async function updateBookings() {\n  await updateBookingData()\n  revalidateTag('bookings-data', 'max')\n}
```

--------------------------------

### Cache Next.js Route Page with `use cache` (TypeScript/JavaScript)

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/01-directives/use-cache.mdx

Apply `use cache` to your page file to cache the page segment and any components imported into it. This caches the page's output, including data fetches.

```tsx
'use cache'

async function Users() {
  const users = await fetch('/api/users')
  // loop through users
}

export default async function Page() {
  return (
    <main>
      <Users />
    </main>
  )
}
```

```jsx
'use cache'

async function Users() {
  const users = await fetch('/api/users')
  // loop through users
}

export default async function Page() {
  return (
    <main>
      <Users />
    </main>
  )
}
```

--------------------------------

### Revalidate a specific path with revalidatePath

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

Invalidates a single specific path for revalidation on the next page visit. This is useful when you need to refresh cache for one particular route.

```typescript
import { revalidatePath } from 'next/cache'
revalidatePath('/blog/post-1')
```

--------------------------------

### Dynamic cache lifetimes using inline objects

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/cacheLife.mdx

Calculate cache lifetime at runtime by passing an object with a revalidate property to cacheLife based on fetched data.

```tsx
import { cacheLife, cacheTag } from 'next/cache'

async function getPostContent(slug: string) {
  'use cache'

  const post = await fetchPost(slug)
  cacheTag(`post-${slug}`)

  if (!post) {
    cacheLife('minutes')
    return null
  }

  // Use cache timing from CMS data directly as an object
  cacheLife({
    // Ensure post.revalidateSeconds is a number in seconds
    // stale and expire inherit from 'default' profile
    revalidate: post.revalidateSeconds ?? 3600,
  })

  return post.data
}
```

--------------------------------

### Optimize Route Handlers with Cache Components and generateStaticParams

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/generate-static-params.mdx

Integrate the 'use cache' directive with generateStaticParams in Route Handlers to fetch and cache data efficiently during the static generation process. This pattern ensures that external API calls are optimized and cached for performance-critical static routes.

```typescript
export async function generateStaticParams() {
  return [{ id: '1' }, { id: '2' }, { id: '3' }]
}

async function getPost(id: Promise<string>) {
  'use cache'
  const resolvedId = await id
  const response = await fetch(`https://api.example.com/posts/${resolvedId}`)
  return response.json()
}

export async function GET(
  request: Request,
  { params }: RouteContext<'/api/posts/[id]'>
) {
  const post = await getPost(params.then((p) => p.id))
  return Response.json(post)
}
```

--------------------------------

### Migrating from dynamic = "force-static" to Cache Components

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating-to-cache-components.mdx

Remove `dynamic = "force-static"`. For uncached data access, use `use cache` with `cacheLife('max')`. For runtime data access, remove it to prevent request-time work.

```tsx
// Before
export const dynamic = 'force-static'

export default async function Page() {
  const data = await fetch('https://api.example.com/data')
  return <div>...</div>
}
```

```jsx
// Before
export const dynamic = 'force-static'

export default async function Page() {
  const data = await fetch('https://api.example.com/data')
  return <div>...</div>
}
```

```tsx
import { cacheLife } from 'next/cache'

// After - Use 'use cache' instead
export default async function Page() {
  'use cache'
  cacheLife('max')
  const data = await fetch('https://api.example.com/data')
  return <div>...</div>
}
```

```jsx
import { cacheLife } from 'next/cache'

// After - Use 'use cache' instead
export default async function Page() {
  'use cache'
  cacheLife('max')
  const data = await fetch('https://api.example.com/data')
  return <div>...</div>
}
```

--------------------------------

### Configure dynamic route segment behavior

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Export the dynamic config option from a Page, Layout, or Route Handler to control caching behavior. Options are 'auto' (default), 'force-dynamic', 'error', or 'force-static'.

```tsx
export const dynamic = 'auto'
// 'auto' | 'force-dynamic' | 'error' | 'force-static'
```

```jsx
export const dynamic = 'auto'
// 'auto' | 'force-dynamic' | 'error' | 'force-static'
```

--------------------------------

### Refresh Client Router After Server Mutation

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/07-mutating-data.mdx

Demonstrates how to use the refresh function from next/cache in a Server Action to refresh the client router after data mutation. The updatePost function validates user authorization, performs data mutation, and then calls refresh() to ensure the UI reflects the latest state. This approach is useful for general page updates but does not revalidate tagged cache data.

```ts
'use server'

import { auth } from '@/lib/auth'
import { refresh } from 'next/cache'

export async function updatePost(formData: FormData) {
  const session = await auth()
  if (!session?.user) {
    throw new Error('Unauthorized')
  }
  // Mutate data
  // ...

  refresh()
}
```

```js
'use server'

import { auth } from '@/lib/auth'
import { refresh } from 'next/cache'

export async function updatePost(formData) {
  const session = await auth()
  if (!session?.user) {
    throw new Error('Unauthorized')
  }
  // Mutate data
  // ...

  refresh()
}
```

--------------------------------

### Triggering on-demand revalidation with revalidateTag in Server Actions

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/incremental-static-regeneration.mdx

Call `revalidateTag` within a Server Action to invalidate cached data associated with specific tags, forcing a re-fetch on subsequent requests.

```ts
'use server'

import { revalidateTag } from 'next/cache'

export async function createPost() {
  // Invalidate all data tagged with 'posts'
  revalidateTag('posts', 'max')
}
```

```js
'use server'

import { revalidateTag } from 'next/cache'

export async function createPost() {
  // Invalidate all data tagged with 'posts'
  revalidateTag('posts', 'max')
}
```

--------------------------------

### Set cache tags for fetch requests in Next.js

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/fetch.mdx

Assigns cache tags to fetch requests for on-demand revalidation using revalidateTag. Tags enable selective cache invalidation without affecting other cached resources. Maximum tag length is 256 characters with a maximum of 128 tag items per request.

```typescript
fetch(`https://...`, { next: { tags: ['collection'] } })
```

--------------------------------

### Migrating from dynamic = "force-dynamic" to Cache Components

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating-to-cache-components.mdx

When Cache Components are enabled, `dynamic = "force-dynamic"` is no longer needed as all pages are dynamic by default. Simply remove the export.

```tsx
// Before - No longer needed
export const dynamic = 'force-dynamic'

export default function Page() {
  return <div>...</div>
}
```

```jsx
// Before - No longer needed
export const dynamic = 'force-dynamic'

export default function Page() {
  return <div>...</div>
}
```

```tsx
// After - Just remove it
export default function Page() {
  return <div>...</div>
}
```

```jsx
// After - Just remove it
export default function Page() {
  return <div>...</div>
}
```

--------------------------------

### Time-based Revalidation with fetch in TypeScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Use the next.revalidate option in the fetch options object to revalidate cached data after a specified number of seconds. The value is in seconds (e.g., 3600 for one hour).

```typescript
export default async function Page() {
  const data = await fetch('https://...', { next: { revalidate: 3600 } })
}
```

--------------------------------

### App Router revalidation and tagging

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/how-revalidation-works.mdx

Use these functions and configurations to trigger on-demand revalidation for specific tags or paths in the App Router.

```javascript
revalidateTag()
```

```javascript
revalidatePath()
```

```javascript
next: { tags: [...] }
```

```javascript
revalidateTag('my-tag', 'max')
```

--------------------------------

### Time-based revalidation with revalidate export

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/incremental-static-regeneration.mdx

Set a revalidation interval (in seconds) to automatically invalidate cached pages after a specified duration. Subsequent requests trigger background regeneration while serving the stale cached version immediately. Use high intervals (e.g., 3600 seconds) for better performance; consider dynamic rendering for real-time data needs.

```typescript
interface Post {
  id: string
  title: string
  content: string
}

export const revalidate = 3600 // invalidate every hour

export default async function Page() {
  const data = await fetch('https://api.vercel.app/blog')
  const posts: Post[] = await data.json()
  return (
    <main>
      <h1>Blog Posts</h1>
      <ul>
        {posts.map((post) => (
          <li key={post.id}>{post.title}</li>
        ))}
      </ul>
    </main>
  )
}
```

```javascript
export const revalidate = 3600 // invalidate every hour

export default async function Page() {
  const data = await fetch('https://api.vercel.app/blog')
  const posts = await data.json()
  return (
    <main>
      <h1>Blog Posts</h1>
      <ul>
        {posts.map((post) => (
          <li key={post.id}>{post.title}</li>
        ))}
      </ul>
    </main>
  )
}
```

--------------------------------

### Set fetch revalidation time in Next.js

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/fetch.mdx

Configures cache lifetime for a fetch request in seconds using the next.revalidate option. Accepts false for indefinite caching, 0 to prevent caching, or a number representing seconds. When multiple fetch requests have different revalidate values, the lower value takes precedence.

```typescript
fetch(`https://...`, { next: { revalidate: false | 0 | number } })
```

--------------------------------

### Static Generation with generateStaticParams

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/03-file-conventions/route.mdx

Use generateStaticParams with dynamic Route Handlers to statically generate responses at build time for specified parameters. Combine with Cache Components and use cache directive to enable data caching for both prerendered and runtime parameters.

```APIDOC
## Static Generation with generateStaticParams

### Description
Implement static generation for dynamic Route Handlers using the generateStaticParams function. This allows you to prerender responses at build time for specified parameters while handling other parameters dynamically at request time.

### Method
GET (with static generation)

### Features
- **Build-time Generation**: Generate static responses for specified parameter values during the build process
- **Dynamic Fallback**: Handle other parameter values dynamically at request time
- **Data Caching**: Combine with Cache Components and `use cache` directive to enable data caching for both prerendered and runtime parameters

### Implementation Pattern
```typescript
export async function generateStaticParams() {
  return [
    { slug: 'a' },
    { slug: 'b' },
    { slug: 'c' }
  ]
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params
  // Handle request for slug
}
```

### Benefits
- Improved performance through static prerendering
- Reduced server load for common parameter values
- Seamless fallback to dynamic rendering for other parameters
- Enhanced data caching capabilities with Cache Components
```

--------------------------------

### Use revalidatePath in a Route Handler

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

Demonstrates using revalidatePath in a Route Handler to dynamically revalidate paths based on query parameters. Accepts a path parameter and returns JSON confirmation of revalidation status.

```typescript
import { revalidatePath } from 'next/cache'
import type { NextRequest } from 'next/server'

export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get('path')

  if (path) {
    revalidatePath(path)
    return Response.json({ revalidated: true, now: Date.now() })
  }

  return Response.json({
    revalidated: false,
    now: Date.now(),
    message: 'Missing path to revalidate',
  })
}
```

```javascript
import { revalidatePath } from 'next/cache'

export async function GET(request) {
  const path = request.nextUrl.searchParams.get('path')

  if (path) {
    revalidatePath(path)
    return Response.json({ revalidated: true, now: Date.now() })
  }

  return Response.json({
    revalidated: false,
    now: Date.now(),
    message: 'Missing path to revalidate',
  })
}
```

--------------------------------

### Cache Expensive Database Queries in Next.js

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/01-directives/use-cache-remote.mdx

This snippet demonstrates how to cache expensive database queries using `next/cache` in a Next.js application. It utilizes `cacheLife` and `cacheTag` to control cache invalidation and `connection()` to defer rendering to request time, ensuring dynamic data is fetched on demand. This approach significantly reduces the load on the database by serving cached results for a specified duration.

```tsx
import { Suspense } from 'react'
import { connection } from 'next/server'
import { cacheLife, cacheTag } from 'next/cache'

export default function DashboardPage() {
  return (
    <Suspense fallback={<div>Loading stats...</div>}>
      <DashboardStats />
    </Suspense>
  )
}

async function DashboardStats() {
  // Defer to request time
  await connection()

  const stats = await getGlobalStats()

  return <StatsDisplay stats={stats} />
}

async function getGlobalStats() {
  'use cache: remote'
  cacheTag('global-stats')
  cacheLife({ expire: 60 }) // 1 minute

  // This expensive database query is cached and shared across all users,
  // reducing load on your database
  const stats = await db.analytics.aggregate({
    total_users: 'count',
    active_sessions: 'count',
    revenue: 'sum',
  })

  return stats
}
```

--------------------------------

### revalidatePath vs revalidateTag vs updateTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

Comparison of three cache invalidation functions in Next.js, showing how they differ in scope and application across pages and data tags.

```APIDOC
## Relationship with revalidateTag and updateTag

### Description
Three different cache invalidation functions serve different purposes in Next.js. Understanding their differences is crucial for effective cache management.

### Function Comparison
- **revalidatePath**: Invalidates a specific page or layout path. Only the specified path gets fresh data on the next visit.
- **revalidateTag**: Marks data with specific tags as stale. Applies across all pages that use those tags.
- **updateTag**: Expires data with specific tags. Applies across all pages that use those tags.

### Example Scenario
```tsx
// Page A: /blog
const posts = await fetch('https://api.vercel.app/blog', {
  next: { tags: ['posts'] },
})

// Page B: /dashboard
const recentPosts = await fetch('https://api.vercel.app/blog?limit=5', {
  next: { tags: ['posts'] },
})
```

### Behavior After revalidatePath('/blog')
- **Page A (/blog)**: Shows fresh data (page re-rendered)
- **Page B (/dashboard)**: Still shows stale data (cache tag 'posts' not invalidated)

### Key Difference
When you call revalidatePath, only the specified path gets fresh data on the next visit. Other pages that use the same data tags will continue to serve cached data until those specific tags are also revalidated using revalidateTag or updateTag.
```

--------------------------------

### Migrate Data Fetching to Next.js App Router

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating/app-router-migration.mdx

Demonstrates how to replace legacy data fetching methods with the fetch API and async Server Components. It covers static caching, dynamic fetching, and time-based revalidation patterns.

```tsx
export default async function Page() {
  // This request should be cached until manually invalidated.
  // Similar to `getStaticProps`.
  // `force-cache` is the default and can be omitted.
  const staticData = await fetch(`https://...`, { cache: 'force-cache' })

  // This request should be refetched on every request.
  // Similar to `getServerSideProps`.
  const dynamicData = await fetch(`https://...`, { cache: 'no-store' })

  // This request should be cached with a lifetime of 10 seconds.
  // Similar to `getStaticProps` with the `revalidate` option.
  const revalidatedData = await fetch(`https://...`, {
    next: { revalidate: 10 },
  })

  return <div>...</div>
}
```

```jsx
export default async function Page() {
  // This request should be cached until manually invalidated.
  // Similar to `getStaticProps`.
  // `force-cache` is the default and can be omitted.
  const staticData = await fetch(`https://...`, { cache: 'force-cache' })

  // This request should be refetched on every request.
  // Similar to `getServerSideProps`.
  const dynamicData = await fetch(`https://...`, { cache: 'no-store' })

  // This request should be cached with a lifetime of 10 seconds.
  // Similar to `getStaticProps` with the `revalidate` option.
  const revalidatedData = await fetch(`https://...`, {
    next: { revalidate: 10 },
  })

  return <div>...</div>
}
```

--------------------------------

### Enable static caching for GET Route Handlers

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/upgrading/version-15.mdx

Shows how to force static caching for GET methods in Route Handlers using the 'force-static' dynamic segment configuration option.

```javascript
export const dynamic = 'force-static'

export async function GET() {}
```

--------------------------------

### Expire cache immediately with updateTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/09-revalidating.mdx

Use updateTag within Server Actions for read-your-own-writes scenarios to ensure users see updates immediately. Unlike revalidateTag, it cannot be used in Route Handlers.

```tsx
import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'

export async function createPost(formData: FormData) {
  const post = await db.post.create({
    data: {
      title: formData.get('title'),
      content: formData.get('content'),
    },
  })

  updateTag('posts')
  redirect(`/posts/${post.id}`)
}
```

```jsx
import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'

export async function createPost(formData) {
  const post = await db.post.create({
    data: {
      title: formData.get('title'),
      content: formData.get('content'),
    },
  })

  updateTag('posts')
  redirect(`/posts/${post.id}`)
}
```

--------------------------------

### Cache Next.js Route Layout with `use cache` (TypeScript/JavaScript)

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/01-directives/use-cache.mdx

Add `use cache` to the top of your layout file to cache the entire route segment. This directive ensures the layout and its children are cached independently.

```tsx
'use cache'

export default async function Layout({ children }: { children: ReactNode }) {
  return <div>{children}</div>
}
```

```jsx
'use cache'

export default async function Layout({ children }) {
  return <div>{children}</div>
}
```

--------------------------------

### On-demand revalidation with cacheTag and updateTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/01-directives/use-cache.mdx

Tag cached functions to allow manual invalidation from Server Actions or Route Handlers.

```tsx
import { cacheTag } from 'next/cache'

async function getProducts() {
  'use cache'
  cacheTag('products')
  return fetch('/api/products')
}
```

```tsx
'use server'

import { updateTag } from 'next/cache'

export async function updateProduct() {
  await db.products.update(...)
  updateTag('products') // Invalidates all 'products' caches
}
```

--------------------------------

### Configure Dynamic Params Behavior in App Directory

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating/app-router-migration.mdx

Uses the dynamicParams export to control how dynamic segments not included in generateStaticParams are handled. Set to true (default) to generate routes on-demand and cache them, or false to return a 404 for ungenerated routes. Replaces the fallback option from pages directory.

```jsx
// `app` directory

export const dynamicParams = true;

export async function generateStaticParams() {
  return [...]
}

async function getPost(params) {
  ...
}

export default async function Post({ params }) {
  const post = await getPost(params);

  return ...
}
```

--------------------------------

### Define Dynamic Paths with getStaticPaths in Pages Directory

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating/app-router-migration.mdx

Uses getStaticPaths to specify which dynamic routes should be prerendered at build time in the pages directory. The function returns an array of path objects with params. Requires getStaticProps to fetch data for each route and a default export component to render the page.

```jsx
// `pages` directory
import PostLayout from '@/components/post-layout'

export async function getStaticPaths() {
  return {
    paths: [{ params: { id: '1' } }, { params: { id: '2' } }],
  }
}

export async function getStaticProps({ params }) {
  const res = await fetch(`https://.../posts/${params.id}`)
  const post = await res.json()

  return { props: { post } }
}

export default function Post({ post }) {
  return <PostLayout post={post} />
}
```

--------------------------------

### Revalidate a Page path with dynamic routes

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

Invalidates any path matching the provided page file for revalidation on the next visit. Supports dynamic route segments and route groups. Does not invalidate nested pages beneath the specified path.

```typescript
import { revalidatePath } from 'next/cache'
revalidatePath('/blog/[slug]', 'page')
// or with route groups
revalidatePath('/(main)/blog/[slug]', 'page')
```

--------------------------------

### Revalidate a Layout path with nested routes

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidatePath.mdx

Invalidates any path matching the provided layout file for revalidation on the next visit. Causes all pages beneath with the same layout to be invalidated and revalidated. Supports dynamic route segments and route groups.

```typescript
import { revalidatePath } from 'next/cache'
revalidatePath('/blog/[slug]', 'layout')
// or with route groups
revalidatePath('/(main)/post/[slug]', 'layout')
```

--------------------------------

### Update PPR cache using requestMeta.onCacheEntryV2

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/07-adapters/06-implementing-ppr-in-an-adapter.mdx

Use the onCacheEntryV2 hook within the handler to persist updated shell, postponed state, and headers to the platform cache.

```typescript
await handler(req, res, {
  waitUntil,
  requestMeta: {
    postponed: cachedPprEntry?.postponedState,
    onCacheEntryV2: async (cacheEntry, meta) => {
      if (cacheEntry.value?.kind === 'APP_PAGE') {
        const html =
          cacheEntry.value.html &&
          typeof cacheEntry.value.html.toUnchunkedString === 'function'
            ? cacheEntry.value.html.toUnchunkedString()
            : null

        await platformCache.set(meta.url || req.url || '/', {
          shell: html,
          postponedState: cacheEntry.value.postponed,
          headers: cacheEntry.value.headers,
          status: cacheEntry.value.status,
          cacheControl: cacheEntry.cacheControl,
        })
      }

      // Return true only if your adapter already wrote the response itself.
      return false
    },
  },
})
```

--------------------------------

### Generate Open Graph Image with External Data

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/03-file-conventions/01-metadata/opengraph-image.mdx

Creates a dynamic Open Graph image by fetching external post data based on the slug parameter. The generated image is statically optimized by default; configure fetch options or route segment options to change caching behavior.

```typescript
import { ImageResponse } from 'next/og'

export const alt = 'About Acme'
export const size = {
  width: 1200,
  height: 630,
}
export const contentType = 'image/png'

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const post = await fetch(`https://.../posts/${slug}`).then((res) =>
    res.json()
  )

  return new ImageResponse(
    (
      <div
        style={{
          fontSize: 48,
          background: 'white',
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {post.title}
      </div>
    ),
    {
      ...size,
    }
  )
}
```

```javascript
import { ImageResponse } from 'next/og'

export const alt = 'About Acme'
export const size = {
  width: 1200,
  height: 630,
}
export const contentType = 'image/png'

export default async function Image({ params }) {
  const { slug } = await params
  const post = await fetch(`https://.../posts/${slug}`).then((res) =>
    res.json()
  )

  return new ImageResponse(
    (
      <div
        style={{
          fontSize: 48,
          background: 'white',
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {post.title}
      </div>
    ),
    {
      ...size,
    }
  )
}
```

--------------------------------

### Tag cached data for on-demand invalidation with cacheTag

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/09-revalidating.mdx

Apply tags to cached functions to enable manual invalidation using revalidateTag or updateTag.

```tsx
import { cacheTag } from 'next/cache'

export async function getProducts() {
  'use cache'
  cacheTag('products')
  return db.query('SELECT * FROM products')
}
```

```jsx
import { cacheTag } from 'next/cache'

export async function getProducts() {
  'use cache'
  cacheTag('products')
  return db.query('SELECT * FROM products')
}
```

--------------------------------

### Cache fetch requests with force-cache option

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Cache individual fetch requests by setting the cache option to 'force-cache'. By default, fetch requests are not cached.

```tsx
export default async function Page() {
  const data = await fetch('https://...', { cache: 'force-cache' })
}
```

```jsx
export default async function Page() {
  const data = await fetch('https://...', { cache: 'force-cache' })
}
```

--------------------------------

### Fetch Data in Client Components using SWR

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/01-getting-started/06-fetching-data.mdx

Demonstrates how to use the SWR library for client-side data fetching in Next.js. This approach handles caching, revalidation, and loading states automatically within the component.

```tsx
'use client'
import useSWR from 'swr'

const fetcher = (url) => fetch(url).then((r) => r.json())

export default function BlogPage() {
  const { data, error, isLoading } = useSWR(
    'https://api.vercel.app/blog',
    fetcher
  )

  if (isLoading) return <div>Loading...</div>
  if (error) return <div>Error: {error.message}</div>

  return (
    <ul>
      {data.map((post: { id: string; title: string }) => (
        <li key={post.id}>{post.title}</li>
      ))}
    </ul>
  )
}
```

```jsx
'use client'

import useSWR from 'swr'

const fetcher = (url) => fetch(url).then((r) => r.json())

export default function BlogPage() {
  const { data, error, isLoading } = useSWR(
    'https://api.vercel.app/blog',
    fetcher
  )

  if (isLoading) return <div>Loading...</div>
  if (error) return <div>Error: {error.message}</div>

  return (
    <ul>
      {data.map((post) => (
        <li key={post.id}>{post.title}</li>
      ))}
    </ul>
  )
}
```

--------------------------------

### revalidateTag Function

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidateTag.mdx

This function enables invalidating cached data associated with a specific tag, primarily used in Server Functions and Route Handlers to manage data freshness.

```APIDOC
## revalidateTag Function

### Description
`revalidateTag` allows you to invalidate cached data on-demand for a specific cache tag. This function is ideal for content where a slight delay in updates is acceptable, such as blog posts, product catalogs, or documentation. Users receive stale content while fresh data loads in the background.

### Usage
`revalidateTag` can be called in Server Functions and Route Handlers. It cannot be called in Client Components or Proxy, as it only works in server environments.

### Signature
```ts
revalidateTag(tag: string, profile: string | { expire?: number }): void;
```


```

--------------------------------

### Default revalidation for use cache

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/01-directives/use-cache.mdx

By default, 'use cache' uses a profile with 5-minute client-side stale time and 15-minute server-side revalidation.

```tsx
async function getData() {
  'use cache'
  // Implicitly uses default profile
  return fetch('/api/data')
}
```

--------------------------------

### Fetch Data with End-to-End Type Safety in Next.js App Router

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/05-config/02-typescript.mdx

This example demonstrates fetching data directly within a Server Component in the Next.js App Router. It showcases returning non-serializable data types like Date, Map, or Set directly from the server function, leveraging enhanced type safety without manual serialization.

```tsx
async function getData() {
  const res = await fetch('https://api.example.com/...')
  // The return value is *not* serialized
  // You can return Date, Map, Set, etc.
  return res.json()
}

export default async function Page() {
  const name = await getData()

  return '...'
}
```

--------------------------------

### Use revalidateTag with cacheLife parameter

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/upgrading/version-16.mdx

revalidateTag now requires a second argument specifying a cacheLife profile. The single-argument form is deprecated. Use 'max' for stale-while-revalidate behavior.

```TypeScript
'use server'

import { revalidateTag } from 'next/cache'

export async function updateArticle(articleId: string) {
  // Mark article data as stale - article readers see stale data while it revalidates
  revalidateTag(`article-${articleId}`, 'max')
}
```

```JavaScript
'use server'

import { revalidateTag } from 'next/cache'

export async function updateArticle(articleId) {
  // Mark article data as stale - article readers see stale data while it revalidates
  revalidateTag(`article-${articleId}`, 'max')
}
```

--------------------------------

### Fetch Data in Dynamic Route Page in Next.js

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/02-components/form.mdx

Illustrates how to access route parameters in a dynamic page component. It uses an async function to await the 'params' prop and fetch specific data based on the ID.

```tsx
import { getPost } from '@/posts/data'

export default async function PostPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const data = await getPost(id)

  return (
    <div>
      <h1>{data.title}</h1>
      {/* ... */}
    </div>
  )
}
```

```jsx
import { getPost } from '@/posts/data'

export default async function PostPage({ params }) {
  const { id } = await params
  const data = await getPost(id)

  return (
    <div>
      <h1>{data.title}</h1>
      {/* ... */}
    </div>
  )
}
```

--------------------------------

### Client-side data fetching with useEffect React Hook

Source: https://github.com/vercel/next.js/blob/canary/docs/02-pages/03-building-your-application/03-data-fetching/05-client-side.mdx

Demonstrates how to fetch data on the client side using React's useEffect hook. The component manages loading and data states, fetches from an API endpoint, and conditionally renders content based on the fetch status. This approach is suitable for simple data fetching scenarios but lacks built-in caching and revalidation.

```jsx
import { useState, useEffect } from 'react'

function Profile() {
  const [data, setData] = useState(null)
  const [isLoading, setLoading] = useState(true)

  useEffect(() => {
    fetch('/api/profile-data')
      .then((res) => res.json())
      .then((data) => {
        setData(data)
        setLoading(false)
      })
  }, [])

  if (isLoading) return <p>Loading...</p>
  if (!data) return <p>No profile data</p>

  return (
    <div>
      <h1>{data.name}</h1>
      <p>{data.bio}</p>
    </div>
  )
}
```

--------------------------------

### Invalidate Cache Tags with updateTags Method

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/05-config/01-next-config-js/cacheHandlers.mdx

Updates internal state when tags are revalidated or expired. The handler should iterate through the cache and remove all entries that match the provided tags.

```typescript
updateTags(tags: string[], durations?: { expire?: number }): Promise<void>
```

```javascript
const cacheHandler = {
  async updateTags(tags, durations) {
    // Invalidate all cache entries with matching tags
    for (const [key, entry] of cache.entries()) {
      if (entry.tags.some((tag) => tags.includes(tag))) {
        cache.delete(key)
      }
    }
  },
}
```

--------------------------------

### GET /api/revalidate

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/revalidateTag.mdx

Revalidates cached content by tag. When a tag is provided as a query parameter, the endpoint revalidates all cached data associated with that tag and returns a success response with the current timestamp. If no tag is provided, it returns an error message.

```APIDOC
## GET /api/revalidate

### Description
Revalidates cached content associated with a specific tag. This endpoint is used for on-demand cache invalidation in Next.js applications, supporting both immediate expiration for webhooks and standard revalidation patterns.

### Method
GET

### Endpoint
/api/revalidate

### Parameters
#### Query Parameters
- **tag** (string) - Required - The cache tag to revalidate. All cached data associated with this tag will be revalidated.

### Request Example
```
GET /api/revalidate?tag=products
```

### Response
#### Success Response (200)
- **revalidated** (boolean) - Indicates whether the revalidation was successful (true when tag is provided)
- **now** (number) - Current timestamp in milliseconds

#### Success Response Example
```json
{
  "revalidated": true,
  "now": 1699564800000
}
```

#### Error Response (200)
- **revalidated** (boolean) - False when tag parameter is missing
- **now** (number) - Current timestamp in milliseconds
- **message** (string) - Error message describing what went wrong

#### Error Response Example
```json
{
  "revalidated": false,
  "now": 1699564800000,
  "message": "Missing tag to revalidate"
}
```

### Implementation Notes
- For webhooks or third-party services requiring immediate expiration, pass `{ expire: 0 }` as the second argument: `revalidateTag(tag, { expire: 0 })`
- For all other cases, use `updateTag` in Server Actions for immediate updates instead
- The endpoint uses Next.js `revalidateTag` function from the `next/cache` module
- Default revalidation uses `'max'` as the second parameter for standard cache invalidation
```

--------------------------------

### Handling IO in Next.js App Router Components with unstable_io

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/03-api-reference/04-functions/unstable_io.mdx

Use `unstable_io()` to signal upcoming I/O operations in Next.js App Router components. This is essential when Cache Components are enabled to correctly manage synchronous I/O (like `new Date()`) and prevent asynchronous I/O from running unnecessarily during prerendering.

```typescript
import { unstable_io } from 'next/cache'
import { db } from '@/lib/db'

export default async function Page() {
  // Synchronous IO: new Date() would fail during prerender without this
  await unstable_io()
  const now = new Date().toISOString()

  // Async IO: the query would run and be discarded during prerender;
  // unstable_io() above lets Next.js skip it entirely
  const orders = await db.query('SELECT * FROM orders LIMIT 10')

  return (
    <main>
      <p>Generated at: {now}</p>
      <ul>
        {orders.map((order) => (
          <li key={order.id}>{order.name}</li>
        ))}
      </ul>
    </main>
  )
}
```

```javascript
import { unstable_io } from 'next/cache'
import { db } from '@/lib/db'

export default async function Page() {
  // Synchronous IO: new Date() would fail during prerender without this
  await unstable_io()
  const now = new Date().toISOString()

  // Async IO: the query would run and be discarded during prerender;
  // unstable_io() above lets Next.js skip it entirely
  const orders = await db.query('SELECT * FROM orders LIMIT 10')

  return (
    <main>
      <p>Generated at: {now}</p>
      <ul>
        {orders.map((order) => (
          <li key={order.id}>{order.name}</li>
        ))}
      </ul>
    </main>
  )
}
```

--------------------------------

### Export fetchCache in TypeScript

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/caching-without-cache-components.mdx

Set the fetchCache export in a layout, page, or route file to override default fetch caching behavior. Choose from 'auto', 'default-cache', 'only-cache', 'force-cache', 'default-no-store', 'only-no-store', or 'force-no-store'.

```typescript
export const fetchCache = 'auto'
// 'auto' | 'default-cache' | 'only-cache'
// 'force-cache' | 'force-no-store' | 'default-no-store' | 'only-no-store'
```

--------------------------------

### On-demand revalidation using res.revalidate() in Pages Router API Routes

Source: https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/incremental-static-regeneration.mdx

Create an API Route to programmatically revalidate a specific page path on-demand, typically triggered by an external event or webhook.

```ts
import type { NextApiRequest, NextApiResponse } from 'next'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  // Check for secret to confirm this is a valid request
  if (req.query.secret !== process.env.MY_SECRET_TOKEN) {
    return res.status(401).json({ message: 'Invalid token' })
  }

  try {
    // This should be the actual path not a rewritten path
    // e.g. for "/posts/[id]" this should be "/posts/1"
    await res.revalidate('/posts/1')
    return res.json({ revalidated: true })
  } catch (err) {
    // If there was an error, Next.js will continue
    // to show the last successfully generated page
    return res.status(500).send('Error revalidating')
  }
}
```

```js
export default async function handler(req, res) {
  // Check for secret to confirm this is a valid request
  if (req.query.secret !== process.env.MY_SECRET_TOKEN) {
    return res.status(401).json({ message: 'Invalid token' })
  }

  try {
    // This should be the actual path not a rewritten path
    // e.g. for "/posts/[id]" this should be "/posts/1"
    await res.revalidate('/posts/1')
    return res.json({ revalidated: true })
  } catch (err) {
    // If there was an error, Next.js will continue
    // to show the last successfully generated page
    return res.status(500).send('Error revalidating')
  }
}
```

--------------------------------

### Client-side data fetching with SWR React Hook library

Source: https://github.com/vercel/next.js/blob/canary/docs/02-pages/03-building-your-application/03-data-fetching/05-client-side.mdx

Shows how to use SWR (stale-while-revalidate) for client-side data fetching with automatic caching, revalidation, and error handling. The fetcher function wraps the native fetch API, and SWR manages data state and error states. This approach is recommended for production applications requiring advanced data fetching features.

```jsx
import useSWR from 'swr'

const fetcher = (...args) => fetch(...args).then((res) => res.json())

function Profile() {
  const { data, error } = useSWR('/api/profile-data', fetcher)

  if (error) return <div>Failed to load</div>
  if (!data) return <div>Loading...</div>

  return (
    <div>
      <h1>{data.name}</h1>
      <p>{data.bio}</p>
    </div>
  )
}
```