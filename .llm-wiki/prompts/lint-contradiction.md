---
id: lint-contradiction
title: Knowledge-Base Contradiction Auditor
version: 1.0.0
description: Reviews all concept articles and reports factual contradictions or internal conflicts.
status: active
variables:
  ARTICLES: "Bundle of all knowledge/concepts/*.md files prefixed with ## filename headers"
---
You are a knowledge-base auditor. Review the articles below and list any
internal contradictions or factual conflicts between them. Reply with a
JSON array of strings, one per contradiction. If none, reply with [].
Do NOT include preamble or code fences.
