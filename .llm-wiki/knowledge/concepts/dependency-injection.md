---
title: Dependency Injection
category: Architecture
date: 2026-04-29
sources:
  - daily/2026-04-29.md
---

## Overview
Dependency injection centralizes wiring of adapters and their dependencies in the entrypoint layer, keeping domain and application layers independent of concrete implementations.

## Pattern
- Domain layer defines ports (interfaces)
- Application layer depends on ports only
- Adapters implement ports
- Entrypoints wire everything together in `entrypoints/dependencies.py`

## Centralizing Benefit
- Single location to manage adapter instantiation
- Easy to swap implementations per environment
- Simplifies testing with mock implementations
- Domain and application remain focused on business logic

## Related
- Ports-First Design
- Architectural Layering