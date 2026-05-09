---
title: Ports-First Design
category: Architecture
date: 2026-04-29
sources:
  - daily/2026-04-29.md
---

## Overview
Ports-first design is an architectural pattern where interface definitions precede implementation. Ports are defined in the domain layer to establish contracts for external dependencies.

## Key Principles
- **Port Definition**: Interfaces defined in `app/domain/ports/` establish contracts for external services (LLM, persistence, messaging, etc.)
- **Implementation**: Concrete implementations reside in `app/adapters/`
- **Wiring**: Dependency injection occurs in `entrypoints/dependencies.py`
- **Ordering**: Interfaces must be designed before implementations

## Benefits
- Domain layer remains dependency-free
- Application layer depends only on ports, not concrete adapters
- Easy to test with mock implementations
- Simple to swap adapters without affecting business logic

## Related
- Architectural Layering
- Dependency Injection
- Domain Purity