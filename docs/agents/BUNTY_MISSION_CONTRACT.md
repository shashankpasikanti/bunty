# BUNTY Mission Contract

Status: CAP-MSN-001 (Mission Contract) is `IMPLEMENTED` (SECURITY_VERIFIED) in `services/self-development/src/phase5/mission-contract.ts`. CAP-MSN-002 (Mission Lifecycle and State Machine) is `PARTIAL`: transitions and persistence exist (`mission-store.ts`), worker checkpointing does not.
Last updated: 2026-10-08

A mission is the unit of work BUNTY plans, runs and reports. It wraps one or more governed Work Orders (`services/self-development/src/work-order.ts`) and adds goal, budget, policy and approval context. It does not change the Work Order contract, which stays canonical for code changes (CAP-SD-002).

## Fields

| Field | Type | Notes |
|---|---|---|
| `MISSION_ID` | `MSN-…` | New prefix, added in the implementation slice |
| `PROJECT_ID` | `PRJ-…` | Exactly one project |
| `GOAL` | text | What success looks like |
| `WHY` | text and evidence IDs | Gap, priority score or user request behind it |
| `PRIORITY` | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` | From the priority engine or the user |
| `RISK` | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL` plus `RSK-…` IDs | |
| `STATUS` | lifecycle state | See below |
| `DEPENDENCIES` | capability, gap or mission IDs | Must be satisfied before `RUNNING` |
| `ASSIGNED_AGENTS` | list of `{AGENT_ID, ROLE_ID}` | Empty until agents exist; a human may act in a role |
| `MODEL_POLICY` | object | Allowed models, routing rule, max model calls |
| `TOOL_POLICY` | object | Allowed tools; deny by default |
| `RESOURCE_BUDGET` | object | Memory, CPU, disk thresholds (resource preflight) |
| `COST_BUDGET` | USD | Hard stop |
| `TIME_BUDGET` | duration | Hard stop |
| `MAX_RETRIES` | integer | Cannot exceed the Work Order `MAX_REPAIR_ATTEMPTS` |
| `CHECKPOINT_POLICY` | object | When to checkpoint and how to resume |
| `SECURITY_GATES` | list | Must pass before `REVIEW` |
| `APPROVAL_GATES` | list | Human approvals required, at minimum before `COMPLETE` |
| `ACCEPTANCE_CRITERIA` | list of `AC-nn` | Same numbering rules as the Work Order (one owner, carried verbatim) |
| `WORK_IDS` | list of `WORK-…` | Governed Work Orders under this mission |
| `INCIDENT_IDS` | list of `INC-…` | Incidents raised during the mission |
| `EVIDENCE` | list of IDs | TRUN, REV, APP, ATTEST, commits |
| `NEXT_ACTION` | text | Always present; says who must act |

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PLANNED
  PLANNED --> APPROVED
  APPROVED --> RUNNING
  RUNNING --> CHECKPOINTED
  CHECKPOINTED --> RUNNING
  RUNNING --> VERIFYING
  VERIFYING --> REVIEW
  REVIEW --> HUMAN_APPROVAL
  HUMAN_APPROVAL --> COMPLETE
  DRAFT --> CANCELLED
  PLANNED --> CANCELLED
  APPROVED --> CANCELLED
  RUNNING --> BLOCKED
  VERIFYING --> BLOCKED
  REVIEW --> BLOCKED
  HUMAN_APPROVAL --> BLOCKED
  BLOCKED --> PLANNED
  BLOCKED --> CANCELLED
  RUNNING --> FAILED
  VERIFYING --> FAILED
  REVIEW --> FAILED
  COMPLETE --> [*]
  FAILED --> [*]
  CANCELLED --> [*]
```

## Transition rules

- `DRAFT` to `PLANNED`: dependencies, budgets, policies and acceptance criteria are filled.
- `PLANNED` to `APPROVED`: a human approves the mission. BUNTY Prime may propose but never approve.
- `APPROVED` to `RUNNING`: dependencies satisfied, resource preflight passes.
- `RUNNING` to `CHECKPOINTED` and back: state is persisted; resume continues from the checkpoint without losing evidence.
- `VERIFYING`: staged verification of every Work Order (TARGETED, SUBSYSTEM, FULL_REGRESSION).
- `REVIEW`: independent review and security gates pass.
- `HUMAN_APPROVAL` to `COMPLETE`: a human approval record exists, and NO_FALSE_DONE holds (DEC-025): every acceptance criterion has evidence at the required verification level.
- `BLOCKED`: a gate cannot pass without outside input. Always records the blocker and `NEXT_ACTION`. Returns to `PLANNED`, never directly to `RUNNING`.
- `FAILED`: a budget is exhausted or anti-thrashing stops it. An incident is mandatory.
- `CANCELLED`: by a human, with a reason.
- Terminal states are final. Retrying failed work creates a new mission that references the old one; history is never rewritten.

## Mapping to existing state types

| Mission state | Existing state (`packages/contracts/src/states.ts`) |
|---|---|
| `DRAFT` | `GoalState` `CREATED`, `CONTEXT_READY` |
| `PLANNED` | `GoalState` `PLANNED`, `AUTHORIZATION_REQUIRED`; `ApprovalState` `REQUESTED` |
| `APPROVED` | `GoalState` `AUTHORIZED`; `ApprovalState` `GRANTED` |
| `RUNNING`, `CHECKPOINTED` | `GoalState` `RUNNING`; Work Order runs in `RunState` `EXECUTING`, `REPAIRING` |
| `VERIFYING` | `GoalState` `VERIFYING`; `RunState` `VERIFYING` |
| `REVIEW`, `HUMAN_APPROVAL` | `GoalState` `NEEDS_HUMAN`; `RunState` `WAITING_FOR_APPROVAL` |
| `COMPLETE` | `GoalState` `PASSED` then `CLOSED` |
| `BLOCKED` | `GoalState` `NEEDS_HUMAN` or `NEEDS_REPAIR`; `TaskState` `BLOCKED` |
| `FAILED` | `GoalState` `FAILED`; `RunState` `FAILED` |
| `CANCELLED` | `RunState` `CANCELLED` (`GoalState` has no cancelled value; a mission-level state is needed) |

`CHECKPOINTED`, `REVIEW` and `CANCELLED` have no exact Goal equivalent, so CAP-MSN-002 defines its own state machine and keeps this mapping for reporting. Tests in the slice cover every allowed and forbidden transition.
