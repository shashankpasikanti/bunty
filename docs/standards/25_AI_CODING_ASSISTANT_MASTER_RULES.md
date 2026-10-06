# AI Coding Assistant Master Rules

Use this file with Cursor, VS Code AI assistants, coding agents or future coding tools.

## Before coding

Read:
1. project-specific docs
2. SRPAILABS standards
3. current status
4. architecture
5. security
6. tests

## Never

- start coding from a vague request
- invent requirements silently
- remove tests just to make build pass
- bypass security
- change unrelated modules
- introduce new frameworks without justification
- rewrite working architecture unnecessarily
- hide errors
- create duplicated tables/components/logic

## Always

- identify impacted requirement IDs
- identify impacted files
- define acceptance criteria
- make smallest safe change
- run affected tests
- run regression
- update docs/status if architecture or behavior changed

## Required output before implementation

```text
Understanding
Impacted Requirements
Files/Modules
Plan
Risks
Tests
Security Impact
```

Then implement.
