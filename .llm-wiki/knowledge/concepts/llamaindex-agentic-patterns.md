---
title: LlamaIndex Agentic Patterns
tags: [agentic, llamaindex, workflows, orchestration, retrieval]
created: 2026-04-30
updated: 2026-04-30
sources:
  - context7:/run-llama/llama_index
---

## Overview
LlamaIndex provides structured workflow primitives for agent construction with explicit steps, state passing, and tool integration. The strongest production pattern is to use code-defined workflow steps for control flow and keep prompt behavior inside those guarded steps.

## Core Patterns

### AgentWorkflow
- Build multi-step agent flows with explicit stage boundaries
- Keep orchestration deterministic while letting each step use model reasoning

### Function-calling workflow
- Route model-selected tool invocations through typed callable surfaces
- Reduces ambiguity versus free-text action protocols

### ReAct workflow
- Iterative reasoning-action-observation loop implemented as explicit workflow nodes
- Best when bounded by tool-call and turn budgets

### Context and state management
- Carry structured context through workflow execution
- Supports policy checks, evidence accumulation, and stop conditions

## Code Examples

### Basic workflow step
```python
from llama_index.core.workflow import StartEvent, StopEvent, Workflow, step

class MyWorkflow(Workflow):
    @step
    async def start(self, ctx, ev: StartEvent) -> StopEvent:
        return StopEvent(result="done")
```

### Agent workflow skeleton
```python
from llama_index.core.agent.workflow import AgentWorkflow

workflow = AgentWorkflow(
    agents=[research_agent, synthesis_agent],
)
```

### Bounded loop guard pattern
```python
def should_continue(state):
    return state["tool_calls"] < 4 and state["confidence"] < 0.8
```

## Practical Fit
- Strong for retrieval-centric workflows with explicit step boundaries.
- Useful when applications need compact workflow definitions and typed events.
- Commonly used with bounded reasoning loops and policy checks.

## Related
- [[agentic-patterns-core-map]]
- [[agentic-structures-comparison]]

