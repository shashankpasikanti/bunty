# BUNTY Mission Contract

Status: CAP-MSN-001 (Mission Contract) is `IMPLEMENTED` (SECURITY_VERIFIED) in `services/self-development/src/phase5/mission-contract.ts`. CAP-MSN-002 (Mission Lifecycle and State Machine) is `PARTIAL`: transitions and persistence exist (`mission-store.ts`), and the autopilot keeps a portable controller checkpoint (`phase5/autopilot/checkpoint.ts`, DEC-034), but worker-side checkpointing (CAP-OPS-CHK-001 workers) does not exist yet. The CAP-MSN-002 work itself is sliced (DEC-033) and not started.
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
  BLOCKED --> APPROVED
  BLOCKED --> VERIFYING
  BLOCKED --> CANCELLED
  RUNNING --> CANCELLED
  VERIFYING --> CANCELLED
  REVIEW --> CANCELLED
  HUMAN_APPROVAL --> CANCELLED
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
- `BLOCKED`: a gate cannot pass without outside input. Always records the blocker and `NEXT_ACTION`. Returns to `PLANNED`, never directly to `RUNNING`. The `NEXT_ACTION` names a real command (DEC-041), and these human commands are the dedicated exits:
  - `node scripts/bunty.mjs replan --as USR-... --mission MSN-... --reason "..."` when the stopped work order recorded why it stopped (a halt, a refusal, an invalid proposal or a human REJECT) and was not a security event. The work order is superseded as history, a fresh one is planned at the current HEAD, and the mission returns to `APPROVED` (or `PARTIALLY_VERIFIED` for a later slice) with its approval, scope and criteria kept (DEC-040, DEC-041).
  - `node scripts/bunty.mjs verify --as USR-... --mission MSN-...` after a FAILED parent verification: re-verification at the current HEAD (back to `VERIFYING`).
  - `node scripts/bunty.mjs cancel --as USR-... --mission MSN-...`, the only exit after secret content or a protected-boundary stop.
- `CANCELLED` is also reachable from `RUNNING`, `PARTIALLY_VERIFIED`, `VERIFYING`, `REVIEW` and `HUMAN_APPROVAL`, but not while a live run lock or the project lease is held by another process.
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

## Sliced missions (DEC-033)

A work order holds at most 6 behavioural acceptance criteria, the bounded-mission limit of the frozen executor. The limit is never raised. When an approved mission's canonical acceptance contract holds more, `node scripts/bunty.mjs prepare` slices it deterministically, with no model call:

- **Shape.** The mission becomes k = ceil(n / 6) ordered slices, at most 4, of contiguous, balanced criteria in canonical AC order. Earlier slices take the remainder, so 10 criteria give 5 and 5. Wording and IDs are copied verbatim, and each criterion appears in exactly one slice.
- **Identity.** Each slice has a stable `SLC-...` ID derived from the mission, its scope hash, the acceptance spec and its criteria. It is shown as `SLICE-01`, `SLICE-02`.
- **Files and dependencies.** Every slice owns the same deliverable files: slice 1 creates them and later slices modify them. Each later slice depends on the previous slice being ACCEPTED, and on that slice's accepted commit being merged into HEAD by a human with `node scripts/bunty.mjs merge --as USR-... --work WORK-...`. BUNTY never merges on its own; a human-requested merge is executed deterministically (fast-forward when possible, otherwise one `--no-ff` merge commit; a conflict is aborted and handed back; DEC-041).
- **Provenance and scope.** A slice work order carries MISSION_ID, CAPABILITY_ID, BACKLOG_ID, SCOPE_HASH and a `SLICE` block (SLICE_ID, PARENT_MISSION_ID, INDEX, COUNT, DEPENDS_ON, INHERITED_ACCEPTANCE_IDS). Slicing never widens the approved scope.
- **Inherited evidence.** A later slice declares the IDs accepted by earlier slices. Tests carrying those IDs are allowed in its changed test file only if they are byte-identical to the base revision. The slice's own IDs still need new, passing, bound tests.
- **Gates.** The dependency is checked at prepare, at `self-dev plan`, at link and at run, before any model call.
- **When slicing refuses.** If the limits cannot be met (criteria per slice, files, changed lines, model calls, approved scope, slice count), the result is `NEEDS_HUMAN_DECOMPOSITION`. Nothing is guessed.

`PARTIALLY_VERIFIED` is reached from `RUNNING` when some, but not all, slices are ACCEPTED. It leads back to `RUNNING` for the next slice, or to `BLOCKED`. Accepted slices never complete the parent:

- When the final slice is ACCEPTED the mission is `VERIFYING`.
- `REVIEW` and `COMPLETE` require parent-level verification (`node scripts/bunty.mjs verify --mission MSN-...`) to PASS at a revision that contains every accepted slice commit. That verification checks:
  - every criterion of the full contract is satisfied by exactly one passing test;
  - full regression and security are attested;
  - every slice stayed in the runtime project and the slice files;
  - every slice was requested and accepted by a human.
- A FAIL blocks the mission with an incident. NO_FALSE_DONE is unchanged.

A linked work order refused for exceeding the limit before any model call is recorded as superseded in the slice plan, with an incident linked to DEC-033. It stays a historical failure: never retried, never counted as ACCEPTED.

## Recovery sources and their priority (DEC-041)

After a crash, a restart or a disagreement, BUNTY reconstructs state from these sources, in this order:

1. **Hash-chained ledgers**: the work-order `ledger.jsonl`, `missions.jsonl`, `autopilot.jsonl`, the incident ledger and the attestation ledger. An entry is committed once its line is complete and flushed. A torn final line left by a crash is not part of the ledger: its owner moves it to `<ledger>.torn-<seq>` (never deleted) and a `STATE_CORRUPTION_RECOVERED` incident is recorded. Any other unreadable line or a broken chain is `STATE_CORRUPTION`, a stop for a human, never a crash.
2. **Git objects and refs**: accepted commits, `bunty/accepted/<WORK_ID>` branches and the history of HEAD. A recorded accepted commit must exist and its branch must point at it; a recorded human merge must be in the history of HEAD.
3. **Derived JSON**: `mission-state.json`, `checkpoint.json`, `work-order.json`, `proposal.json`. Each is written atomically (unique temp file, fsync, rename) and must match its ledger head; a file exactly one entry behind is restored from the ledger.
4. **Views**: `.bunty/` in the project and `artifacts/portfolio/`. They are rewritten from the ledgers when a run ends and are never trusted over them; a stale view is reported as `DERIVED_STATE_STALE`.

A disagreement between sources of ranks 1 to 3 is `STATE_DIVERGENCE`: the autopilot stops before any action and names the evidence. Nothing is guessed.

**Concurrency.** One controller per project holds `artifacts/phase5/<PRJ>/autopilot/controller.lease` (the autopilot and every mutating `bunty` command). A second process gets `WAITING` and changes nothing. A lease is taken over only when its holder is provably gone on this host (dead pid, or a pid reused by another process); a lease from another host or an unreadable lease is `LEASE_UNVERIFIABLE`, released only by a human with `node scripts/bunty.mjs maintenance --apply --break-lease --as USR-...`. The run lock of a work order follows the same rule.

**Model calls.** `MODEL_REQUEST_SENT` is flushed before a request leaves the process and `MODEL_RESPONSE_RECEIVED` after the provider answers or fails. A sent request without a response is `MODEL_CALL_OUTCOME_UNKNOWN`: a human decides (replan or cancel), and the request is never re-sent automatically.
