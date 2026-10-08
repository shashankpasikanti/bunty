# Phase 5: Self-Improvement Intelligence and Agent Orchestration

Status: FIRST SLICE IMPLEMENTED (P5-001 to P5-005, VERIFICATION_LEVEL SECURITY_VERIFIED). Phase 5 is NOT complete.
Last updated: 2026-10-08

Phase 4 is closed: `BSD-012 = PASS`, `FINAL_SELF_BUILD_CERTIFICATION = PASS`, `SELF_BUILD_READY = YES` (see [current state](../status/BUNTY_CURRENT_STATE.md)). This document is the index for Phase 5. It defines how BUNTY will understand its own failures, remember them, know its capabilities and gaps, choose the next work, run governed missions through specialised agents across several projects, and keep its records up to date. It is design only: no runtime component described here exists yet unless a capability registry entry says so.

## Goal: "BUNTY, continue."

The end state is that the user can say "BUNTY, continue." and BUNTY answers from its registers, not from conversation memory:

| Question | Source of the answer |
|---|---|
| Active project | [Project registry](../roadmap/BUNTY_PROJECT_REGISTRY.md), later each project's `.bunty/PROJECT.json` |
| Active mission | Mission records ([mission contract](../agents/BUNTY_MISSION_CONTRACT.md)) |
| What is complete | Capability registry `STATUS` and `VERIFICATION_LEVEL`, backlog |
| What is blocked | Gap register, mission `BLOCKED` state, incident registry |
| Pending approvals | Mission `HUMAN_APPROVAL` state and approval records |
| Recommended next work, and why | [Priority engine](GAP_PRIORITY_ENGINE.md) output with its cited evidence |

Until the priority engine exists, `node scripts/bunty.mjs continue` gives a deterministic, advisory answer from the canonical registries (see [CONTINUE controller](#continue-controller-dec-030) below), and the [master roadmap](../roadmap/BUNTY_MASTER_ROADMAP.md) records it.

## Domains and capability IDs

Existing capability IDs stay as umbrella (parent) capabilities. Phase 5 adds fine-grained child capabilities with a `PARENT` field (DEC-027). Nothing is renamed or removed. Every new child starts `PLANNED` with `VERIFICATION_LEVEL = NONE`.

| Domain | Umbrella | Children | Design document |
|---|---|---|---|
| A. Error Intelligence | CAP-SI-001 | CAP-ERR-001 to CAP-ERR-005 | [ERROR_INTELLIGENCE.md](ERROR_INTELLIGENCE.md) |
| B. Failure Memory | CAP-SI-002 | CAP-MEM-FAIL-001 to CAP-MEM-FAIL-003 | [FAILURE_MEMORY.md](FAILURE_MEMORY.md) |
| C. Capability and Gap Engine | CAP-SI-003, CAP-SI-004 | CAP-GAP-001 (under CAP-SI-003), CAP-GAP-002 to CAP-GAP-004 (under CAP-SI-004) | [GAP_PRIORITY_ENGINE.md](GAP_PRIORITY_ENGINE.md) |
| D. Priority Engine | CAP-SI-005 | CAP-PRI-001 to CAP-PRI-005 | [GAP_PRIORITY_ENGINE.md](GAP_PRIORITY_ENGINE.md) |
| E. Process Intelligence | CAP-SI-006 | CAP-PI-001 to CAP-PI-004 | [PROCESS_INTELLIGENCE.md](PROCESS_INTELLIGENCE.md) |
| F. Agent Foundation | none (CAP-AGT-010 under CAP-SI-008) | CAP-AGT-001 to CAP-AGT-012 | [BUNTY_AGENT_ARCHITECTURE.md](../agents/BUNTY_AGENT_ARCHITECTURE.md) |
| G. Mission Model | none | CAP-MSN-001, CAP-MSN-002 | [BUNTY_MISSION_CONTRACT.md](../agents/BUNTY_MISSION_CONTRACT.md) |
| H. Multi-Project | CAP-MP-001 to CAP-MP-005 | CAP-MP-006 (under CAP-MP-002) | [BUNTY_MULTI_PROJECT_ARCHITECTURE.md](../projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md) |
| I. Workers / 24x7 operations | CAP-OPS-001, CAP-SI-007, CAP-SI-008 | CAP-OPS-WORKER-001, CAP-OPS-QUEUE-001, CAP-OPS-HEALTH-001, CAP-OPS-WATCH-001, CAP-OPS-ROTATE-001, CAP-OPS-RECOVER-001, CAP-OPS-DLQ-001, CAP-OPS-BACK-001, CAP-OPS-CB-001, CAP-OPS-SOAK-001 (under CAP-OPS-001); CAP-OPS-CHK-001 (under CAP-SI-008); CAP-OPS-RESOURCE-001 (under CAP-SI-007) | [BUNTY_WORKER_LIFECYCLE.md](../agents/BUNTY_WORKER_LIFECYCLE.md) |

The canonical status of every ID is in the [capability registry](../roadmap/BUNTY_CAPABILITY_REGISTRY.md); this table only maps them.

## J. NO_FALSE_DONE (permanent governance rule, DEC-025)

BUNTY must not tell the user "DONE" before the required gates are complete. A local fix may be PASS without the capability being done.

Every capability carries a `VERIFICATION_LEVEL` next to its `STATUS`:

| Level | Meaning | Minimum evidence |
|---|---|---|
| `NONE` | Nothing verified | none |
| `IMPLEMENTED` | Code exists | commit |
| `SUBSYSTEM_VERIFIED` | Its own tests pass | test run of the subsystem suite |
| `INTEGRATION_VERIFIED` | Works with its real neighbours | integration test evidence |
| `FULL_REGRESSION_VERIFIED` | Complete repository regression passes with it | full regression (for BUNTY: `npm run check` or a staged `FULL_REGRESSION` against an attestation) |
| `SECURITY_VERIFIED` | Security gate passes with it | `npm run security` and the Phase 3 security suites |
| `END_TO_END_CERTIFIED` | Exercised end to end in a governed run | WORK, TRUN, REV and APP IDs |
| `PROVEN` | Certified and recorded by the governed update cycle | all of the above, cited in the registry |

Rules:

- A level is claimed only with its evidence; each level requires every level below it.
- `STATUS = PROVEN` or `COMPLETE` requires `VERIFICATION_LEVEL = PROVEN`.
- A report may say "PASS" for a check or a remediation. It may say "DONE" for a capability only at `VERIFICATION_LEVEL = PROVEN`.
- Existing entries were backfilled conservatively: `PROVEN`/`COMPLETE` became `PROVEN`, `IMPLEMENTED` stayed `IMPLEMENTED`, everything else became `NONE`.
- The REM-010A closure audit is the reference example: exact reproduction before the fix, exact pass after it, adjacent boundaries audited, full regression, security, and a fresh end-to-end fixture (LESSON-013).

## K. Self-update / roadmap loop

```mermaid
flowchart LR
  Mission --> Implement --> Test --> Security --> Review --> Approval --> Evidence
  Evidence --> CapState["Capability state and VERIFICATION_LEVEL"]
  CapState --> Roadmap --> Backlog --> Deps["Dependency recalculation"] --> NextMission["Next mission recommendation"]
  NextMission --> Mission
```

- Each arrow is a gate. A mission that fails a gate produces an incident ([error intelligence](ERROR_INTELLIGENCE.md)), not a state update.
- Capability, roadmap and backlog updates follow DEC-023: only from evidence, and only through the governed cycle. Until the gap engine runtime exists, a human or a docs-only commit performs them.
- Historical failures are never erased. A new result is recorded beside the old one; it never rewrites it (for example BSD-012 Runs 1 to 4 and certification attempt 1 stay FAIL).
- The recommendation at the end is advisory. It never starts a mission, approves a change or bypasses a gate.

## L. Business priority (DEC-026)

For the next stage, completion and revenue readiness of existing products come before speculative new BUNTY capabilities, unless a missing BUNTY capability blocks safe delivery. This applies the existing revenue priority policy (DEC-020).

Portfolio order after the Phase 5 foundation: Project Connect, ADE, Archaeon, SEO AI, Smart Recruitment AI, Digital Marketing. No readiness percentage is recorded for any of them before an audit produces evidence.

## First implementation slice (IMPLEMENTED)

| Capability | What the slice delivers | Verified dependency |
|---|---|---|
| CAP-ERR-001 | Phase 5 failure-class schema and a deterministic mapping from existing error sources | `BuntyErrorClass` in `packages/errors/src/index.ts`; `failureSignature` in the frozen `services/engineering-executor/src/error-registry.ts` (imported read-only); `signaturesOf` in `services/self-development/src/anti-thrashing.ts` |
| CAP-ERR-002 | Append-only, hash-chained incident registry, backfilled read-only from BSD-012 Runs 1 to 5 and certification attempts 1 and 2 | the audit-ledger pattern in `services/self-development/src/audit-ledger.ts`; preserved evidence under `artifacts/self-dev/` |
| CAP-MEM-FAIL-001 | Failure pattern registry linking incidents to LESSON IDs | `docs/roadmap/BUNTY_LESSONS_LEARNED.json` (LESSON-001 to LESSON-013) |
| CAP-MSN-001 | Mission contract schema that wraps one or more Work Orders without changing them | `WorkOrder` in `services/self-development/src/work-order.ts`; `GoalState` and `RunState` in `packages/contracts/src/states.ts` |
| CAP-AGT-001, CAP-AGT-002 | Agent registry and role/permission schemas only, with no runtime agents | `AuthRole`, `IdentityKind = AGENT` and `DelegatedAgentAuthority` in `packages/contracts/src/auth.ts`; `AgentRole` in `packages/contracts/src/phase1.ts`; the `AGT` ID prefix |

Why this slice:

- Every later domain consumes its records. The gap and priority engines need incidents and lessons; process intelligence needs incidents and mission events; agents need the mission contract and a role model.
- It is schema and registry work over evidence BUNTY already has, so it can be proven with real data (the BSD-012 history) rather than synthetic examples.
- It needs no frozen executor change, no worker runtime and no model call.

CAP-AGT-002 joins the agent registry schema in the slice because an agent record cannot be valid without a role bound to the existing authorisation model.

Blockers: none hard. The slice needs new ID prefixes (`INC`, `MSN`, `ROLE`) in `packages/contracts/src/ids.ts`. That is a schema-only source change made inside the slice, not in this architecture commit. REM-010 (CAP-SD-003) and GAP-004 (resource evidence) do not block it.

### Implementation status

The slice is implemented as protected governance code in `services/self-development/src/phase5/` (DEC-029) and tested by `tests/p5a-mission-foundation.test.ts`, which is registered in `npm test` and protected as `GATE-SECURITY-TESTS-P5A`. Test counts and the regression and security results are recorded in [current state](../status/BUNTY_CURRENT_STATE.md).

| Capability | Module | STATUS / VERIFICATION_LEVEL |
|---|---|---|
| CAP-ERR-001 | `error-intelligence.ts` | IMPLEMENTED / SECURITY_VERIFIED |
| CAP-ERR-002 | `incident-registry.ts`, seed `docs/self-improvement/BUNTY_INCIDENT_SEED.json` | IMPLEMENTED / SECURITY_VERIFIED |
| CAP-MEM-FAIL-001 | `failure-patterns.ts` | IMPLEMENTED / SECURITY_VERIFIED |
| CAP-MSN-001 | `mission-contract.ts` | IMPLEMENTED / SECURITY_VERIFIED |
| CAP-AGT-001 | `agent-registry.ts` (zero agents) | IMPLEMENTED / SECURITY_VERIFIED |
| CAP-AGT-002 | `role-model.ts` | IMPLEMENTED / SECURITY_VERIFIED |
| CAP-MSN-002, CAP-PRI-005, CAP-SI-002 | `mission-store.ts`, `continue-controller.ts`, `failure-patterns.ts` | PARTIAL / IMPLEMENTED |

Notes from the implementation, recorded as evidence:

- The incident seed covers BSD-012 Runs 1 to 5 and certification attempt 1. Attempt 2 passed, so it has no incident. Historical results are not reinterpreted.
- New ID prefixes `INC`, `MSN`, `ROLE` and `PAT` were added to `packages/contracts/src/ids.ts`. Role IDs (`ROLE-PRIME`) stay catalog constants. Instance IDs (INC, ERR, MSN, PAT, AGT) are deterministic sha256-seeded IDs.
- `DelegatedAgentAuthority.missionId` is typed as a RUN ID and `auth.ts` is protected, so delegation is per run of a mission's governed work orders. Role actions map to existing `AuthAction` values through an explicit table; `APPROVAL_GRANT`, `MCP_EXECUTE` and `BACKUP_READ` are never delegated.
- The slice was written manually, not by the self-development engine, so it is not END_TO_END_CERTIFIED. No unprotected, in-scope home existed for Phase 5 code (GAP-027, LESSON-014); P5-011 added one (below).

## Phase 5 scope authorization (P5-011, DEC-031)

The certified engine may build Phase 5 code only in `services/self-development/src/phase5/capabilities/`, and only for an approved mission. A mission does not gain permission merely because it belongs to Phase 5.

- **Frozen exception:** exactly one entry, `services/self-development/src/phase5/capabilities/`, was added to `buntyProfile.featureScope.sourceDirectories` in the frozen `project-registry.ts`, with explicit human approval. `FROZEN_PATHS` and the freeze record's protected paths are unchanged.
- **Policy:** `PHASE5_SCOPE_POLICY` in `services/self-development/src/scope-authorization.ts` is a frozen code constant in SELF-DEV-protected code: project PRJ-BUNTY, runtime PRJ-PHASE1000, the one authorized folder and an explicit allowlist of eligible capabilities (mission lifecycle and checkpointing, root-cause and recovery advice, gap, priority scoring and process intelligence). Role, approval, auth, security and CONTINUE capabilities are not eligible.
- **Grant:** at human mission approval (`USR-` identity), the mission records `SCOPE_HASH` and `SCOPE_GRANT`. Approval is refused when the scope is not authorizable. After approval the scope cannot change; a re-planned mission needs a new approval.
- **Use:** a work order names the mission (`mission` input key, `MISSION_ID`). `resolveScopeGrant()` re-reads the hash-chained mission store at plan and at run. It fails closed on any mismatch: wrong project, unapproved or non-human approval, changed scope, ineligible capability, or `ALLOWED_SCOPE` beyond the grant. Only grants it creates are honoured.
- **Effect:** a genuine grant lifts the SELF-DEV rule for its own paths only. Every other rule still applies: frozen and executor paths, auth/RBAC, secrets and `.env`, approval-policy names, Jev, protected identifiers in added lines (`process.env`, `APPROVAL_GRANT` and others) and the dependency closure. Capability code imported by governance code stays protected (LESSON-015).
- **Unchanged:** the work-order human decision (`APPROVAL_GRANT`), accepted branches without auto-merge, `REQUIRES_HUMAN_APPROVAL`, and refusal of HIGH-risk work orders. Tests: `tests/p5b-scope-authorization.test.ts` (`GATE-SECURITY-TESTS-P5B`). The CONTINUE policy file is protected as `GATE-P5-POLICY`.

## Mission to work order compiler (P5-015, DEC-032)

`node scripts/bunty.mjs prepare --mission MSN-...` turns a human-approved mission into a complete work-order input for `scripts/self-dev.mjs plan`. Nobody has to write criteria or tests by hand unless BUNTY cannot derive them safely.

- **Source of criteria:** the protected acceptance spec [`BUNTY_ACCEPTANCE_SPECS.json`](BUNTY_ACCEPTANCE_SPECS.json) (`GATE-P5-ACCEPTANCE-SPECS`). Each criterion has a stable `AC-nn` ID, one test title with the same ID, and verbatim SOURCES. A source must be a design doc named in the notes of the mission's capability (or another capability on the same backlog item), or a canonical registry. The compiler re-reads every quote; if one is gone, the result is `NEEDS_HUMAN_INPUT`.
- **Output:** goal, project, criteria (behavioural `AC-nn` plus `Create <path>` scope criteria), scope, tests, prohibited paths, maxFiles, maxRepairs, maxModelCalls and risk. It also carries the provenance fields `mission`, `capabilityId`, `backlogId` and `scopeHash`, which `self-dev plan` re-checks against the mission store.
- **Fails closed:**
  - `REFUSED` for a mission that is not the current, valid, human-approved one (APPROVED or RUNNING).
  - `NEEDS_HUMAN_SCOPE_DECISION` when a deliverable lies outside the mission's scope grant or is not an unprotected test path.
  - `NEEDS_HUMAN_INPUT` for a missing spec, a missing cited requirement, a duplicate, malformed or misaligned ID, an ID already used by a real test title, an existing deliverable, or any `validateWorkOrder` issue.
  - Only a `READY` draft is written.
- **Validation:** exactly what `self-dev plan` does: P5-011 scope grant from the mission store, the committed protected-dependency closure, and the REM-007/008/009 acceptance contract (one test per behavioural ID, scope criteria proven by the diff).
- **Linking:** `node scripts/bunty.mjs link --mission MSN-...` finds the one unlinked self-dev work order whose `MISSION_ID` names the mission. Nobody edits a registry by hand.
- **Unchanged:** no model call, no plan, run, approval or merge; the human `APPROVAL_GRANT` decision stays; capability state changes only through the governed docs cycle. Tests: `tests/p5c-work-order-compiler.test.ts` (`GATE-SECURITY-TESTS-P5C`).
- **CAP-MSN-002 (P5-008):** 10 criteria, AC-01 to AC-10: legal transitions, illegal transitions, checkpoint persistence, resume after reload, immutable identity, transition audit, human approval, no false COMPLETE, project isolation, and blocked and failed states. Deliverables are `services/self-development/src/phase5/capabilities/mission-lifecycle.ts` and `tests/p5-mission-lifecycle.test.ts`. The runtime project allows 2 new files and 200 changed lines per work order, which is tight for ten tested criteria.

## CONTINUE controller (DEC-030)

`node scripts/bunty.mjs continue` (also `npm run bunty -- continue`) reads current state, the capability registry, backlog, gap register, project registry and [`BUNTY_CONTINUE_POLICY.json`](BUNTY_CONTINUE_POLICY.json). It never writes them.

- **Scope:** PRJ-BUNTY only (runtime project PRJ-PHASE1000). Any other project is refused with a POLICY_DENIAL incident.
- **Eligibility:** a `P5-` backlog item with status PLANNED, OPEN or READY. Its capability must not be PROVEN, COMPLETE, BLOCKED, GATED, DEFERRED or REJECTED. Every dependency must be at FULL_REGRESSION_VERIFIED or above (or PROVEN/COMPLETE). Risk (the highest severity among the capability's open gaps) must be LOW or MEDIUM. Items flagged `REQUIRES_FROZEN_CHANGE: "YES"` are listed as human decisions and never selected.
- **Ranking:** capability priority, then backlog priority, then blocking power (open capabilities that depend on it, directly or indirectly). A remaining tie is `AMBIGUOUS`: the tied candidates are listed and the controller stops.
- **Engine executability:** the candidate's directories are checked against the protected boundary and the runtime feature scope. Protected work is `SELF_DEV_ENGINE` only when P5-011 can authorize it for that capability (scope authorization `PENDING_HUMAN_APPROVAL`); other protected or out-of-scope work is labelled `NEEDS_APPROVED_SCOPE_CHANGE`, and its approval is refused. A PLANNED mission is re-evaluated on `continue`; an approved mission's scope never changes.
- **Persistence:** `artifacts/phase5/PRJ-BUNTY/mission-state.json` holds CURRENT_MISSION, LAST_COMPLETED_MISSION, NEXT_RECOMMENDED_MISSION, PENDING_APPROVAL, BLOCKERS, LAST_RUN and LAST_ACCEPTED_COMMIT. It is written atomically after the transition is appended to the hash-chained `missions.jsonl`. A restart resumes the open mission. A state file that disagrees with the ledger raises a CONTRACT_DEFECT incident and the controller refuses.
- **Execution:** `approve` (human `USR-` with `BUNTY_AUTH_MODE=development`) writes a work-order input skeleton; `prepare` replaces it with the complete compiled input (P5-015). The human reviews it and runs the existing `scripts/self-dev.mjs plan`, `run` and `decide`; `link`, `sync` and `complete` only read the engine's work orders and ledgers. There is no auto-approval, auto-execution or auto-merge.
- **NO_FALSE_DONE:** completing a mission does not change any capability. The output says so; capability state changes only through the governed docs cycle.
- **Failures:** printed with ERROR_ID, INCIDENT_ID, MISSION_ID, WORK_ID, PROJECT_ID, CLASS, EVIDENCE, RETRY_SAFE, HUMAN_REQUIRED and NEXT_ACTION. Nothing is retried automatically.

## Out of scope for this architecture step

No agent fleet, no workers, no queue, no model calls, no frozen executor change, no merge of historical certification branches, and no rewrite of Phase 4 components.
