# Phase 1 Acceptance Criteria

Status: READY_FOR_REVIEW  
Phase: 0

Phase 1 is done only if all criteria pass with evidence.

## Core Criteria

| ID | Acceptance Criterion |
|---|---|
| AC-001 | A user command creates a stable GOAL-ID. |
| AC-002 | A context package creates a stable CTX-ID with source refs. |
| AC-003 | Planner creates a dependency-aware TASK graph. |
| AC-004 | RUN-ID, TASK-ID, TRACE-ID, EVT-ID records are emitted. |
| AC-005 | Tool Gateway enforces allowlist, schemas, scope, budget, and approval rules. |
| AC-006 | A Docker sandbox/workspace is created for scoped execution. |
| AC-007 | Developer agent changes only authorized scoped files. |
| AC-008 | Build/test commands run inside approved boundary. |
| AC-009 | Playwright verifies desktop, tablet, and mobile. |
| AC-010 | Console and network failures are captured. |
| AC-011 | Bounded repair loop works or stops cleanly. |
| AC-012 | Security checks do not reveal critical defects. |
| AC-013 | Verifier independently checks evidence against requirements. |
| AC-014 | Evidence bundle includes task graph, tool calls, artifacts, test outputs, screenshots, findings, and verifier result. |
| AC-015 | Approval UI supports scoped grant/deny for high-impact actions. |
| AC-016 | UI displays command, run graph, evidence, approvals, tool audit, and health. |
| AC-017 | No direct production credentials are available to agents. |
| AC-018 | No unrestricted host shell is available to agents. |
| AC-019 | Errors are classified with ERR-ID and recovery path. |
| AC-020 | Phase 1 documentation/status/risk/decision logs are updated. |

## Non-Acceptance

Phase 1 is not accepted if:
- an LLM says done but evidence is missing
- tests are hidden or deleted to pass
- security controls are loosened
- unapproved tools execute
- sandbox boundaries are bypassed
- critical UI states are missing
- telemetry cannot correlate goal/run/task/tool/model/context IDs

