---
title: Agentic Structures Comparison and Best Practices
tags: [agentic, comparison, orchestration, best-practices]
created: 2026-04-30
updated: 2026-04-30
sources:
  - context7:/microsoft/agent-framework
  - context7:/websites/langchain_oss
  - context7:/run-llama/llama_index
---

## Overview
This comparison summarizes documented strengths of Microsoft Agent Framework, LangChain/LangGraph, and LlamaIndex, then proposes a framework-agnostic structure for production agentic systems.

## Comparison Matrix

### Topology explicitness
- Microsoft Agent Framework: very high (builder-based workflow topologies)
- LangChain/LangGraph: very high (graph nodes and conditional edges)
- LlamaIndex: high (workflow steps and event transitions)

### Deterministic branching
- Microsoft Agent Framework: high (switch-case and workflow edges)
- LangGraph: very high (conditional edges and explicit state routing)
- LlamaIndex: high (step/event orchestration)

### State and checkpoint model
- Microsoft Agent Framework: strong orchestration state per workflow
- LangGraph: strongest native graph-state and checkpoint orientation
- LlamaIndex: strong workflow context/state for staged pipelines

### Handoff control
- Microsoft Agent Framework: strongest first-class handoff builder support
- LangGraph: strong via routing nodes and conditional transitions
- LlamaIndex: moderate to strong, usually implemented via workflow decisions

### Debuggability and observability
- Microsoft Agent Framework: good with explicit workflow graph and managers
- LangGraph: very good due to transparent state transitions
- LlamaIndex: good, especially in step-based pipelines

## Suggested Production Structure
Use an agentic shell with a deterministic retrieval core:
1. Intent classification and policy gating
2. Deterministic retrieval planner with budgets
3. One-pass synthesis
4. Escalation to reflection or multi-agent loop only on failure thresholds

## Code Example
```python
async def answer(query):
    plan = retrieval_planner(query, max_tools=3, max_docs=20)
    evidence = await run_retrieval_plan(plan)
    result = await synthesize_once(query, evidence)
    if result.confidence < 0.75 or not result.policy_ok:
        return await reflective_escalation(query, evidence)
    return result
```

## Framework Recommendations
- Microsoft Agent Framework: strongest when explicit builder-based orchestration is the primary requirement.
- LangGraph: strongest when graph-native state control and conditional routing are critical.
- LlamaIndex: strongest when retrieval-centric workflows and compact step definitions are preferred.

## Related
- [[agentic-patterns-core-map]]
- [[microsoft-agent-framework-patterns]]
- [[langchain-langgraph-agentic-patterns]]
- [[llamaindex-agentic-patterns]]
