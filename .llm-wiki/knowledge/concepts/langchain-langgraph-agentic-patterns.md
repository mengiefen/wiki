---
title: LangChain and LangGraph Agentic Patterns
tags: [agentic, langchain, langgraph, orchestration, react]
created: 2026-04-30
updated: 2026-04-30
sources:
  - context7:/websites/langchain_oss
---

## Overview
LangChain provides model/tool abstractions while LangGraph provides deterministic state-machine orchestration. In production, LangGraph is the key layer for reproducible routing, retries, and checkpointed execution.

## Core Patterns

### State graph orchestration
- Define nodes for model/tool steps
- Use edges and conditional edges for explicit control flow

### ReAct tool loop
- LLM decides tool use
- Tool node executes calls
- Loop continues until termination condition

### Conditional routing
- Route by state-derived conditions
- Better than embedding routing logic solely in prompts

### Checkpointed execution
- Persist graph state
- Support pause/resume and human-in-the-loop review

## Code Examples

### Minimal LangGraph with conditional edge
```python
from langgraph.graph import StateGraph, START, END

builder = StateGraph(MessagesState)
builder.add_node("llm_call", llm_call)
builder.add_node("tool_node", tool_node)

builder.add_edge(START, "llm_call")
builder.add_conditional_edges(
    "llm_call",
    should_continue,
    ["tool_node", END],
)
builder.add_edge("tool_node", "llm_call")

graph = builder.compile()
```

### Router node pattern
```python
def route(state):
    if state["intent"] == "risk":
        return "risk_node"
    return "general_node"

builder.add_conditional_edges("classifier", route, ["risk_node", "general_node"])
```

### Tool-enabled agent node
```python
def run_agent(state):
    result = agent_executor.invoke({"input": state["input"]})
    return {"agent_outcome": result}
```

## Practical Fit
- Strong for deterministic branching with graph-native control flow.
- Useful when workflows need inspectable state and conditional transitions.
- Common choice for bounded ReAct loops with explicit stop conditions.

## Related
- [[agentic-patterns-core-map]]
- [[agentic-structures-comparison]]
