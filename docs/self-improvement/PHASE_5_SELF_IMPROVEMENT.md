# Phase 5: Self-Improvement Intelligence and Agent Orchestration

Status: ARCHITECTURE DEFINED. Implementation NOT STARTED.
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

Until the priority engine exists, the answer is maintained by hand in the [master roadmap](../roadmap/BUNTY_MASTER_ROADMAP.md).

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

## First implementation slice (recommended, not started)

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

## Out of scope for this architecture step

No agent fleet, no workers, no queue, no model calls, no frozen executor change, no merge of historical certification branches, and no rewrite of Phase 4 components.
