# Agentic Orchestration Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Principle

BUNTY uses agents only where dynamic reasoning or tool selection has measurable value. Deterministic code owns authorization, state transitions, approvals, IDs, persistence, and invariants.

## Phase 1 Logical Agents

| Agent | Responsibility |
|---|---|
| Supervisor/Orchestrator | Owns run lifecycle, budgets, stop conditions, handoffs. |
| Planner | Converts goal/context into dependency-aware task graph. |
| Developer | Performs scoped code task inside sandbox only. |
| QA | Runs build/test/browser checks and captures failures. |
| Security | Reviews permissions, dependency/security findings, unsafe actions. |
| Verifier | Independently checks evidence against acceptance criteria. |

These are logical contracts. They do not require separate services or uncontrolled swarms.

## Agent Contract Fields

Every agent version must define:
- agent_id/version
- responsibility
- owner
- input schema
- output schema
- model policy
- allowed tools
- forbidden tools
- context policy
- memory policy
- risk class
- max steps/retries
- timeout
- token/cost/tool budget
- handoff rules
- approval rules
- stop conditions
- failure policy
- eval suite
- observability fields

## Orchestration Pattern

Phase 1 uses:

```text
Supervisor
-> Context Engine
-> Planner
-> Approval Gate
-> Developer in Sandbox
-> QA
-> Security Review
-> Verifier
-> Evidence Bundle
-> Human Review
```

## Stop Conditions

An agent stops when:
- acceptance criteria are satisfied
- budget is exhausted
- repeated failures exceed threshold
- security policy blocks action
- context is insufficient
- tool output cannot be validated
- approval is required and absent
- high-impact ambiguity remains

## Forbidden Phase 1 Behavior

- No uncontrolled recursive agent swarms.
- No direct host shell.
- No direct production credentials.
- No silent external communications.
- No deployment without explicit approval.
- No durable memory writes without policy and provenance.

