---
name: plan-tasks-research
description: 'Research-first task planning for software work. Use when creating a detailed task list from a feature request or bug report, with evidence from codebase research and up-to-date docs. Keywords: task plan, backlog draft, codeinfo search_codebase, context7, acceptance criteria, dependencies.'
argument-hint: 'Feature/goal to plan, scope, constraints, and deadline'
---

# Plan Tasks (Research-First)

## What This Skill Produces
A prioritized, execution-ready task list with:
- clear task titles in imperative form
- strict detailed descriptions (what, why, where, how)
- dependencies and ordering
- quality gates and completion checks
- references to codebase evidence and external docs

## When to Use
- You need to create a new implementation plan from scratch.
- Requirements are incomplete and need research before planning.
- You want tasks detailed enough for one-by-one execution and review.

## Inputs
- Feature request, bug report, or goal.
- Scope boundaries and constraints.
- Optional deadline and priority.

## Procedure
1. Understand the goal.
- Restate the target outcome.
- Identify constraints and assumptions.
- If missing critical details, ask concise clarifying questions.

2. Research the existing codebase first.
- Use code search and structure tools to locate relevant modules.
- Prefer `mcp_codeinfo_search_codebase` for semantic code discovery.
- Inspect existing patterns before proposing new ones.

3. Fetch current documentation when needed.
- Use Context7 for framework/library best practices.
- Capture only relevant implementation guidance.

4. Draft tasks with strict detail.
- Use one action per task title.
- Description must include:
  - objective
  - touched areas/files or subsystems
  - implementation notes
  - validation method (tests/lint/build/manual checks)
  - done criteria
- Keep scope narrow enough for single-step execution.

5. Order tasks by dependency.
- Put blockers and scaffolding first.
- Separate build/test/review tasks explicitly.
- Ensure each task can be moved to in-progress independently.

6. Add review checkpoints.
- Include at least one review/verification task per milestone.
- Define what evidence is required for review approval.

7. Quality check before publishing tasks.
- No vague tasks like "fix stuff".
- No mixed responsibilities in one task.
- Every task has measurable completion criteria.

## Task Writing Standard
Use this format for each task description:
- Goal: one sentence of intent.
- Scope: modules/files/subsystems.
- Steps: concise implementation actions.
- Validation: exact checks to run.
- Done when: explicit acceptance criteria.

## Output Style
Return tasks in numbered order with:
- title
- status (`pending` unless explicitly started)
- rich description using markdown sections

## Guardrails
- Do not start implementation while planning.
- Do not mark tasks complete during planning.
- Avoid speculative architecture unless supported by research evidence.
