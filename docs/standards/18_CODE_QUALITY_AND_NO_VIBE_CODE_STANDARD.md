# Code Quality & No-Vibe-Code Standard

## Core rules

- typed code
- clear modules
- clear names
- no giant files
- no hidden global state
- no duplicated business logic
- no magic values
- no silent catch blocks
- schema validation
- tests for critical logic
- documented architectural decisions

## Dependencies

Every new dependency must have a reason.

Avoid adding frameworks because they are trendy.

## Comments

Explain why, not obvious syntax.

## Refactoring

Refactor when:
- module has multiple responsibilities
- duplication becomes systemic
- testability suffers

---

## Deep Engineering Controls

Also require:
- architecture boundaries
- dependency direction
- circular-dependency prevention
- schema-first contracts where appropriate
- migration discipline
- static analysis
- code ownership
- ADRs for material architectural decisions
- feature flags for risky rollout where appropriate
- backward compatibility policy
- deprecation policy
- generated-code review
