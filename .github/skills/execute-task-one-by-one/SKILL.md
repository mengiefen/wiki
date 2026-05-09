---
name: execute-task-one-by-one
description: 'Strict one-task-at-a-time execution workflow for tracked tasks. Use when implementing tasks with mandatory status transitions: read task, set in-progress, execute only that task, request review, and complete only after explicit confirmation. Keywords: in-progress first, one by one, task execution, review gate, task lifecycle.'
argument-hint: 'Task source/system and any execution constraints'
---

# Execute Task (Strict One-by-One)

## What This Skill Enforces
A strict lifecycle for every task:
1. Read the task title and detailed description.
2. Set task status to in-progress before doing work.
3. Execute only that task.
4. Report completion and ask for review.
5. Mark complete only after explicit user confirmation.

## When to Use
- You are executing tasks from a task management system.
- User wants strict traceability and approval gates.
- Multiple tasks exist and must be handled sequentially.

## Mandatory Rules
- Never work on two tasks at the same time.
- Never skip in-progress status.
- Never mark complete without explicit confirmation.
- If review requests changes, keep task in-progress, apply changes, and request review again.

## Procedure
1. Load task list.
- Find current active task, else pick next pending task by priority/order.
- Confirm task is actionable and detailed enough.

2. Move task to in-progress immediately.
- Update status before any implementation commands or edits.

3. Read and restate task details.
- Summarize scope and acceptance criteria.
- Identify non-goals to avoid scope creep.

4. Execute only this task.
- Make minimal, scoped changes.
- Run only relevant checks for this task.
- Avoid touching future tasks.

5. Provide implementation evidence.
- Mention key files changed.
- Share test/lint/build outcomes relevant to this task.

6. Ask for review.
- Explicitly request user review/approval.
- Keep task in-progress until approved.

7. Handle review outcome.
- If approved: mark task complete.
- If changes requested: implement requested updates, then ask for review again.

8. Move to next task.
- Only after current task is complete.
- Repeat the same lifecycle.

## Decision Branches
- Task unclear:
  - ask focused clarification questions before in-progress.
- Task blocked by dependency:
  - create/activate prerequisite task and communicate blocker.
- Validation fails:
  - keep in-progress, fix, re-run validation, then ask for review.

## Completion Checklist
- Task status became in-progress before edits.
- Work stayed within task scope.
- Validation evidence captured.
- User reviewed outcome.
- Task marked complete only after explicit approval.
