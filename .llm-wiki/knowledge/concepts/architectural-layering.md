---
title: Architectural Layering
category: Architecture
date: 2026-04-29
sources:
  - daily/2026-04-29.md
---

## Overview
The codebase is organized into five distinct layers, each with specific responsibilities. This separation enforces concerns and maintains dependency direction.

## Layers

**Domain** (`app/domain/`)
- Pure business logic and entities
- No external dependencies
- Defines ports (interfaces)

**Application** (`app/application/`)
- Use cases and service logic
- Depends on domain layer only
- Orchestrates business logic

**Adapters** (`app/adapters/`)
- Implementations of ports
- Concrete integrations (Gemini, Postgres, etc.)
- No upward dependencies

**Entrypoints** (`app/entrypoints/`)
- External interfaces (HTTP API, webhooks, CLI)
- Wires dependencies
- Handles serialization to/from external formats

**Core** (`app/core/`)
- Cross-cutting concerns (config, logging, DI)
- Shared utilities

## Testing Alignment
Tests mirror the layering structure:
- Domain tests verify invariants
- Application tests verify use cases with mocked ports
- Integration tests verify real I/O with databases
- Entrypoint tests cover HTTP/messaging interfaces

## Related
- Ports-First Design
- Domain Purity
- Dependency Injection