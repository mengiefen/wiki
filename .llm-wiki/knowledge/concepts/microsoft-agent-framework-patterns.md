---
title: Microsoft Agent Framework Patterns
tags: [agentic, microsoft, orchestration, workflows, multi-agent]
created: 2026-04-30
updated: 2026-04-30
sources:
  - context7:/microsoft/agent-framework
---

## Overview
Microsoft Agent Framework provides explicit workflow builders for standard agentic topologies: sequential, concurrent, handoff, group chat, and manager-led magentic orchestration. This gives strong architectural control without relying on implicit prompt behavior.

## Core Patterns

### Sequential workflow
- Use for fixed processing pipelines
- Deterministic order and simpler debugging

### Concurrent workflow
- Fan-out independent tasks in parallel
- Aggregate outputs for later synthesis

### Handoff workflow
- Agents choose next agent dynamically
- Decentralized routing with controlled participant set

### Group chat workflow
- Multi-agent conversation under selection strategy
- Useful for review/debate workflows

### Magentic workflow
- Dedicated manager coordinates specialist agents
- Best for complex decomposition and adaptive planning

## Code Examples

### ConcurrentBuilder
```python
from agent_framework.orchestrations import ConcurrentBuilder

workflow = ConcurrentBuilder(
    participants=[agent_a, agent_b, agent_c]
).build()
```

### HandoffBuilder
```python
from agent_framework.orchestrations import HandoffBuilder

workflow = (
    HandoffBuilder()
    .participants([triage, billing, support])
    .with_start_agent(triage)
    .build()
)
```

### MagenticBuilder
```python
from agent_framework.orchestrations import MagenticBuilder

workflow = MagenticBuilder(
    participants=[researcher, writer, reviewer],
    manager_agent=manager_agent,
).build()
```

### WorkflowBuilder with conditional routing
```python
workflow = (
    WorkflowBuilder()
    .set_start_executor(classifier)
    .add_switch_case_edge_group(
        classifier,
        [
            Case(condition=is_risk_task, target=risk_agent),
            Default(target=general_agent),
        ],
    )
    .build()
)
```

## Practical Fit
- Strong for explicit topology-first multi-agent systems.
- Useful when teams need deterministic workflow edges over prompt-only control.
- Good fit for mixed sequential and parallel task execution.

## Related
- [[agentic-patterns-core-map]]
- [[agentic-structures-comparison]]
