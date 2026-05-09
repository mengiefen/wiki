---
name: review-task-rich-markdown
description: 'Review active task work and produce a rich markdown task report before completion. Use when validating an in-progress task, documenting changes, and updating task description with clear evidence. Keywords: task review, review gate, completion report, markdown summary, acceptance checks.'
argument-hint: 'Task id or active task context to review'
---

# Review Task (Rich Markdown)

## What This Skill Produces
A structured review package for the active task, including:
- summary of what was implemented
- validation evidence (tests/lint/build/manual checks)
- changed files and impact
- open risks or follow-ups
- recommendation: approve or request changes

## When to Use
- A task is in-progress and ready for review.
- You need high-quality completion notes for traceability.
- You want to update task description with a reusable markdown report.

## Procedure
1. Identify review target.
- Prefer currently in-progress task.
- If multiple are in-progress, pause and ask which task to review.

2. Read task definition.
- Re-check acceptance criteria and scope boundaries.
- Confirm what "done" means for this task.

3. Gather implementation evidence.
- Inspect changed files and key logic.
- Run/collect relevant validation outputs.
- Note any partials, assumptions, or skipped checks.

4. Create rich markdown review.
Use this template:

### Task Review Summary
- Status: ready for review | changes required
- Scope: short statement

### What Changed
- bullet list of important implementation updates

### Validation Evidence
- checks run and result
- important output snippets

### Files Impacted
- list of touched files and purpose

### Risks / Follow-ups
- known risks
- suggested follow-up tasks

### Reviewer Decision
- approve to complete
- or request revisions

5. Update task description with the markdown summary.
- Append or replace description based on task system behavior.
- Keep it concise but evidence-rich.

6. Enforce approval gate.
- If approved by user: mark task complete with completion report.
- If revision requested: keep task in-progress, apply updates, publish refreshed review, and request approval again.

## Quality Criteria
- Review must map directly to task acceptance criteria.
- Evidence must be concrete (not generic claims).
- Any unresolved issue must be explicit.
- Completion should leave an auditable task history.
