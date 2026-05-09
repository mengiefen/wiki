---
title: Agentic Patterns Core Map (Docs-Derived)
tags: [agentic, orchestration, workflows, patterns]
created: 2026-04-30
updated: 2026-04-30
sources:
  - context7:/microsoft/agent-framework
  - context7:/websites/langchain_oss
  - context7:/run-llama/llama_index
---

## Overview
This article summarizes common agentic structures documented across Microsoft Agent Framework, LangChain/LangGraph, and LlamaIndex. It focuses on repeatable topology patterns and control mechanisms that appear consistently in framework documentation.

## Pattern Inventory

### 1. Manager-led orchestration
- A coordinator agent assigns work to specialist agents.
- Typical for decomposition-heavy tasks where one component governs flow.

### 2. Decentralized handoff
- Current agent selects the next participant based on state.
- Useful for dynamic triage and routing scenarios.

### 3. State-machine execution
- Work is represented as nodes/steps connected by explicit transitions.
- Conditional edges determine branches and termination.

### 4. Tool-augmented reasoning loops
- A model reasons, selects a tool, receives observations, and iterates.
- Practical deployments bound loops with turn and tool-call limits.

### 5. Retrieval-first synthesis
- Retrieval stages gather context before answer generation.
- Often more stable than unconstrained long loops for factual tasks.

### 6. Reflection as escalation
- Critique/review loops run when confidence or policy thresholds fail.
- Used as fallback rather than mandatory default in many production designs.

## Shared Design Constraints
- Topology should be code-defined, not prompt-implied.
- Stop conditions should be explicit and testable.
- State transitions should be inspectable for debugging.
- Cost controls should cap loop depth and tool usage.

## Code Example
```python
async def run_agentic_request(state):
    route = classifier(state)
    evidence = await retrieval_stage(route, budget=state["budget"])
    answer = await synthesize(evidence)
    if needs_escalation(answer):
        return await reflection_pass(answer, evidence)
    return answer
```

## Related
- [[microsoft-agent-framework-patterns]]
- [[langchain-langgraph-agentic-patterns]]
- [[llamaindex-agentic-patterns]]
- [[agentic-structures-comparison]]
