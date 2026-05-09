# Knowledge Index

## Concepts

### Architecture
- [Ports-First Design](concepts/ports-first-design.md) — Define interfaces before implementations; maintain dependency-free domain
- [Domain Purity](concepts/domain-purity.md) — Business logic with zero framework dependencies
- [Architectural Layering](concepts/architectural-layering.md) — Five-layer structure: domain, application, adapters, entrypoints, core
- [Dependency Injection](concepts/dependency-injection.md) — Centralized wiring in the entrypoints layer

### Testing
- [Testing by Layers](concepts/testing-by-layers.md) — Align test strategy with codebase layers

### Frontend / React
- [React 19 Context API](concepts/react-context-api.md) — Modern context patterns, React 19 `<Context>` direct render, conditional `use()` hook, TypeScript typing, re-render caveats
- [React Query v5](concepts/react-query-v5.md) — Server state management with TanStack Query; query keys, cache lifecycle, mutations, optimistic updates, hydration

### Frontend / Next.js
- [Next.js 15+ Caching Strategies](concepts/next-js-caching-strategies.md) — Static generation with `'use cache'`, time and tag-based revalidation, on-demand invalidation, stale-while-revalidate patterns

### Knowledge Base & Wiki
- [LLM Wiki Architecture](concepts/llm-wiki-architecture.md) — Modular design: wrapper, pure-CLI scripts, SDK hooks, authentication via `gh auth`; end-to-end verified
- [SDK Lifecycle Hooks](concepts/sdk-lifecycle-hooks.md) — Headless SDK integration for session-aware context injection and automated transcript flushing
- [Provenance Chain](concepts/provenance-chain.md) — Four-layer source attribution: external → inbox → daily → concept articles; reverse traceability
- [Article Conventions](concepts/article-conventions.md) — YAML frontmatter, five-section structure, append-only timeline, shortest-path wikilinks
- [Obsidian Integration](concepts/obsidian-integration.md) — Vault root placement, plugin requirements, workspace behavior, and wikilink-compatible editor configuration
- [Obsidian Vault Config](concepts/obsidian-vault-config.md) — Vault root placement, core plugin requirements, workspace layout, link format settings, recommended community plugins
- [Wiki Lint Checks](concepts/wiki-lint-checks.md) — Seven validations: six structural (fast) plus one LLM-driven contradiction check
- [Wiki Command Taxonomy](concepts/wiki-command-taxonomy.md) — Eight CLI tools: pure-CLI (learn, ingest, lint-structural) vs. LLM-driven (lint, flush, compile, query)

### Agentic Patterns (Docs-Derived)
- [Agentic Patterns Core Map (Docs-Derived)](concepts/agentic-patterns-core-map.md) — Common structures across framework docs: manager orchestration, handoff, state-machine routing, and bounded loops
- [Microsoft Agent Framework Patterns](concepts/microsoft-agent-framework-patterns.md) — Builder-based topologies for sequential, concurrent, handoff, group-chat, and manager-led workflows
- [LangChain and LangGraph Agentic Patterns](concepts/langchain-langgraph-agentic-patterns.md) — Graph-native routing with conditional edges and bounded ReAct loops
- [LlamaIndex Agentic Patterns](concepts/llamaindex-agentic-patterns.md) — Step/event workflow orchestration for retrieval-centered agent pipelines
- [Agentic Structures Comparison and Best Practices](concepts/agentic-structures-comparison.md) — Cross-framework comparison and framework-agnostic production pattern

## Connections
- Domain purity enforced through ports-first design
- Architectural layering enables clean separation and testability
- Testing strategy mirrors layer structure for focused verification
- Dependency injection centralizes adapter wiring
- Wiki architecture implements provenance chain to ensure source attribution
- Article conventions enable consistent structure and append-only updates
- SDK lifecycle hooks automate context injection and session-aware capture
- Lint checks validate both structure and content quality
- Obsidian integration provides visual editing for compiled knowledge base
- React Context patterns complement architectural principles in frontend development
- React Query v5 centralizes server state lifecycle and reduces re-render overhead
- Next.js caching strategies integrate with React patterns for full-stack performance optimization

## Q&A

