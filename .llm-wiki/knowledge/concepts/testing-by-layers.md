---
title: Testing by Layers
category: Testing
date: 2026-04-29
sources:
  - daily/2026-04-29.md
---

## Overview
Test strategy aligns with architectural layers. Each layer has distinct test types that verify its responsibilities.

## Test Types

**Domain Tests** (`tests/domain/`)
- Pure unit tests for entities and value objects
- Verify business rule invariants
- No I/O or external dependencies

**Application Tests** (`tests/application/`)
- Exercise use cases and service logic
- Use mocked ports to simulate external services
- Verify orchestration of business logic

**Integration Tests** (`tests/integration/`)
- Real database interactions
- Verify persistence layer contracts
- Test actual adapter implementations

**Entrypoint Tests** (`tests/entrypoints/`)
- HTTP/messaging interface verification
- Request/response serialization
- API contract testing

## Benefits
- Fast feedback from domain tests
- Isolated testing of business logic
- Comprehensive coverage without duplication
- Clear ownership of test responsibility

## Related
- Architectural Layering
- Ports-First Design