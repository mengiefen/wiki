---
title: Domain Purity
category: Architecture
date: 2026-04-29
sources:
  - daily/2026-04-29.md
---
## Overview
Domain purity means the domain layer contains only business logic and entities with no external dependencies. No FastAPI, Pydantic, or third-party framework imports in `app/domain/`.

## Implementation
- Use frozen dataclasses for entities and value objects
- Enforce invariants in `__post_init__` or factory methods
- Keep all business rules isolated in the domain
- Define ports (interfaces) in domain layer for external concerns

## Enforcement
Dependency-free separation ensures:
- Domain logic can be tested without frameworks
- Business rules remain portable
- Changes to external dependencies don't affect core logic

## Related
- Ports-First Design
- Architectural Layering