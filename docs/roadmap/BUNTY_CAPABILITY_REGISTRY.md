# BUNTY Capability Registry

Status: CANONICAL (rendered from `BUNTY_CAPABILITY_REGISTRY.json`; edit the JSON and re-render, keeping both identical)
Last updated: 2026-10-08

This is the single source of truth for what BUNTY can do and how far each capability has been proven. Evidence IDs refer to records in [`docs/status/BUNTY_CURRENT_STATE.json`](../status/BUNTY_CURRENT_STATE.json), commits on `main`, or the registers in this folder. Only PROVEN or COMPLETE capabilities get a check mark.

## Status model

`PLANNED`, `READY`, `IN_PROGRESS`, `PARTIAL`, `BLOCKED`, `GATED`, `IMPLEMENTED`, `PROVEN`, `COMPLETE`, `DEFERRED`, `REJECTED`

## Verification levels (NO_FALSE_DONE)

`NONE`, `IMPLEMENTED`, `SUBSYSTEM_VERIFIED`, `INTEGRATION_VERIFIED`, `FULL_REGRESSION_VERIFIED`, `SECURITY_VERIFIED`, `END_TO_END_CERTIFIED`, `PROVEN`

## Rules

- A status is assigned only from documented evidence; code existing or a model claiming completion is never enough for PROVEN.
- PROVEN and COMPLETE entries must list evidence IDs (WORK, PATCH, TRUN, REV, APP, commit, ATTEST, benchmark, security or production evidence).
- No entry moves from PLANNED to PROVEN without passing the governed update cycle in docs/roadmap/BUNTY_MASTER_ROADMAP.md.
- Historical results are never rewritten; a status change records its evidence and date.
- NO_FALSE_DONE (DEC-025): VERIFICATION_LEVEL records how far a capability is verified, separately from STATUS. Each level requires every level below it and its own evidence. STATUS PROVEN or COMPLETE requires VERIFICATION_LEVEL PROVEN. A capability is reported DONE only at VERIFICATION_LEVEL PROVEN.
- Umbrella IDs (DEC-027): existing capability IDs stay as parents. Fine-grained child capabilities name their parent in PARENT; PARENT is null for top-level capabilities. IDs are never renamed or removed.

## Summary

Total capabilities: 125

| Status | Count |
|---|---|
| PLANNED | 81 |
| IN_PROGRESS | 2 |
| PARTIAL | 16 |
| GATED | 4 |
| IMPLEMENTED | 15 |
| PROVEN | 5 |
| DEFERRED | 2 |

## Self Development (SD)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [x] | CAP-SD-001 | Governed self-development |  | PROVEN | PROVEN | HIGH | WORK-19817FDC23BEE0A168, PATCH-D3DF45F853EB40E4B0, TRUN-211E5B3547FB1CEC79, REV-F5DC5B24438E35265A, APP-6D4567D7819F1E6107, 6537ac4, ATTEST-3FD8EB0D4530-B0A5E93E, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d |  | BSD-001, BSD-012 | GAP-011 | Proven by BSD-012 Run 5 (first governed self-build) and by final self-build certification attempt 2 (WORK-8C4C7C73CE2C9D0CFE, ACCEPTED). Neither accepted branch is merged to main. Runs 1 to 4 and certification attempt 1 remain FAIL. |
| [x] | CAP-SD-002 | Canonical acceptance contract |  | PROVEN | PROVEN | HIGH | b109c04, REM-009, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2 | CAP-SD-005 | REM-009 | GAP-003 | Host-tested (npm run check 323/323). Approved frozen executor change. Exercised in a governed run by final self-build certification attempt 2 (ACCEPTED). |
| [ ] | CAP-SD-003 | Repair feedback / retry intelligence |  | PLANNED | NONE | HIGH |  | CAP-SD-001 | REM-010 | GAP-001 | Not a certification blocker; blocks mature autonomous repair loops. |
| [x] | CAP-SD-004 | Final self-build certification |  | PROVEN | PROVEN | HIGH | WORK-8C4C7C73CE2C9D0CFE, PATCH-221A1A8329DF49C2B0, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d, ATTEST-85A3F0A4C2D7-FC06FF3E | CAP-SD-001, CAP-SD-002, CAP-SD-005 | BSD-012 | GAP-002 | Attempt 2 PASS / ACCEPTED: commit cb64c4d on bunty/accepted/WORK-8C4C7C73CE2C9D0CFE, not merged. SELF_BUILD_READY = YES. Attempt 1 (WORK-179DFE6DBCC3695971) stays historical FAIL. |
| [x] | CAP-SD-005 | Named-test identity and structured acceptance evidence |  | PROVEN | PROVEN | HIGH | 8eb0467, 566d1cd, REM-007, REM-008, REM-010A, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2 |  | REM-007, REM-008, REM-010A | GAP-021 | Host-tested. Run 5 was accepted before REM-008; REM-008 rejects the Run 5 test file. REM-010A scopes acceptance identity to the patch's own test files. Proven in a governed run: certification attempt 2 bound AC-01/02/03 with NAMED_TESTS and ACCEPTANCE_EVIDENCE PASS. |
| [ ] | CAP-SD-006 | Staged validation and baseline attestation |  | IMPLEMENTED | IMPLEMENTED | MEDIUM | a507ca1, 93c05cf, 12d6f57, ATTEST-3FD8EB0D4530-B0A5E93E |  | REM-005 | GAP-004 | Run 5 full regression ran against an attestation. The separate REM-005 Docker evidence collection remains ENVIRONMENT_RESOURCE_BLOCKED on this host. |
| [ ] | CAP-SD-007 | Protected change boundary and approved-path enforcement |  | IMPLEMENTED | IMPLEMENTED | HIGH | 2a6789d, ebb42de, BSD-004, REM-003 |  | BSD-004, REM-003 |  | PROTECTED_CHANGE = DENY; frozen paths enforced. |
| [x] | CAP-SD-008 | Independent change review and human approval gate |  | PROVEN | PROVEN | HIGH | REV-F5DC5B24438E35265A, APP-6D4567D7819F1E6107, 90ad44f, b4e48c2 |  | BSD-008, BSD-009 |  | Exercised in BSD-012 Run 5; approval by a human who is not the implementer created a commit on the accepted branch only. |

## Self-Improvement Intelligence (SI)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-SI-001 | Deep Error Intelligence |  | PARTIAL | NONE | MEDIUM | BSD-007 |  |  | GAP-027 | Executor error registry and failure signatures, H1-E error taxonomy and BSD-007 cross-attempt signatures exist. No deep root-cause classification across missions. |
| [ ] | CAP-SI-002 | Failure Memory / Failure Pattern Registry |  | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5a-mission-foundation.test.ts | CAP-SI-001 |  |  | Documentation foundation: docs/roadmap/BUNTY_LESSONS_LEARNED.json (2026-10-08). No runtime consumption. Partial: Failure pattern store implemented (CAP-MEM-FAIL-001); lesson retrieval and applicability validation not implemented. |
| [ ] | CAP-SI-003 | Capability Registry |  | IN_PROGRESS | NONE | MEDIUM |  |  |  |  | This registry is the documentation foundation. BUNTY does not yet read or update it at runtime. |
| [ ] | CAP-SI-004 | Gap Engine |  | PLANNED | NONE | MEDIUM |  | CAP-SI-003 |  |  | Input data foundation: docs/roadmap/BUNTY_GAP_REGISTER.json. |
| [ ] | CAP-SI-005 | Priority Engine |  | PLANNED | NONE | MEDIUM |  | CAP-SI-003, CAP-SI-004, CAP-MP-001 |  |  | Design only: Next-Work Engine in the master roadmap. |
| [ ] | CAP-SI-006 | Process Intelligence |  | PARTIAL | NONE | LOW | DEC-015 |  | BDB-017 | GAP-016 | Process events are recorded from Phase 1; they are not mined. |
| [ ] | CAP-SI-007 | Adaptive resource intelligence |  | PARTIAL | NONE | MEDIUM | REM-005 |  | REM-005, BNTY-BL-004 | GAP-004 | Resource preflight returns ENVIRONMENT_RESOURCE_BLOCKED (never PASS or FAIL). No adaptation or scheduling. |
| [ ] | CAP-SI-008 | Checkpoint / resume |  | PLANNED | NONE | MEDIUM |  | CAP-OPS-001 |  |  | Interrupted and resumed run behaviour is not deep (2026-10-06 maturity matrix). |
| [ ] | CAP-SI-009 | Anti-thrashing controller |  | IMPLEMENTED | IMPLEMENTED | MEDIUM | 90ad44f, BSD-007 |  | BSD-007 |  | Cross-attempt ledger, material-difference check, MAX_REPAIR_ATTEMPTS, stop with HUMAN_REVIEW_REQUIRED. |

## Error Intelligence (ERR)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-ERR-001 | Deep Error Classification | CAP-SI-001 | IMPLEMENTED | SECURITY_VERIFIED | HIGH | tests/p5a-mission-foundation.test.ts, services/self-development/src/phase5/error-intelligence.ts |  | P5-001 | GAP-022 | Design: docs/self-improvement/ERROR_INTELLIGENCE.md. First implementation slice. Maps BuntyErrorClass and executor failure signatures onto the Phase 5 failure classes and layers. Implemented: 18 failure classes, 17 layers, mappings from BuntyErrorClass, executor error records and controller codes; retrySafety() only adds stops. Protected governance code (DEC-029), written manually, not built by the self-development engine, so not END_TO_END_CERTIFIED. |
| [ ] | CAP-ERR-002 | Incident Registry | CAP-SI-001 | IMPLEMENTED | SECURITY_VERIFIED | HIGH | tests/p5a-mission-foundation.test.ts, services/self-development/src/phase5/incident-registry.ts | CAP-ERR-001 | P5-002 | GAP-022 | Design: docs/self-improvement/ERROR_INTELLIGENCE.md. First implementation slice. Append-only, hash-chained, per project; backfilled read-only from BSD-012 Runs 1 to 5 and certification attempts 1 and 2. Implemented: Per-project hash-chained incident ledger (artifacts/phase5/<PRJ>/incidents.jsonl) with deterministic INC/ERR IDs; read-only backfill from docs/self-improvement/BUNTY_INCIDENT_SEED.json (BSD-012 Runs 1 to 5, certification attempt 1). Protected governance code (DEC-029), written manually, not built by the self-development engine, so not END_TO_END_CERTIFIED. |
| [ ] | CAP-ERR-003 | Root Cause Evidence | CAP-SI-001 | PLANNED | NONE | MEDIUM |  | CAP-ERR-002 | P5-012 | GAP-022 | Design: docs/self-improvement/ERROR_INTELLIGENCE.md. ROOT_CAUSE_STATUS from UNKNOWN to VERIFIED, with reproduction evidence. |
| [ ] | CAP-ERR-004 | Recovery Recommendation | CAP-SI-001 | PLANNED | NONE | MEDIUM |  | CAP-ERR-002, CAP-MEM-FAIL-002 |  | GAP-022 | Design: docs/self-improvement/ERROR_INTELLIGENCE.md. Advisory only; never applies a recovery. |
| [ ] | CAP-ERR-005 | Retry Safety Decision | CAP-SI-001 | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5e-autopilot.test.ts, tests/p5g-retry-gate.test.ts, tests/p5h-environment-recovery.test.ts, tests/p5i-stale-base-recovery.test.ts, tests/p5j-autopilot-stability.test.ts | CAP-ERR-001, CAP-SI-009 | P5-016, P5-017, P5-018, P5-019, P5-020 | GAP-022 | Design: docs/self-improvement/ERROR_INTELLIGENCE.md. Can only add stops to the existing anti-thrashing rules (CAP-SI-009). Partial (DEC-034): the autopilot decides retry safety for its own stages: an allow-list of safe recoveries, a budget of 2 per failure signature and 4 per run, and NO_MORE_BLIND_RETRY when the same failure repeats without new evidence (services/self-development/src/phase5/autopilot/recovery.ts). DEC-035 (P5-017): NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE classifies every non-proposed work-order attempt (services/self-development/src/repair-gate.ts) and allows a repair call only with recorded REPAIR_AUTHORIZED evidence; truncated output and format retries never count as repairs; limits unchanged. DEC-036 (P5-018): an environment interruption (HOST_SUSPENDED, VERIFICATION_INTERRUPTED, VERIFICATION_NOT_RUN) is ENVIRONMENT_RECOVERY, never POLICY_BLOCK or TEST_DEFECT; the preserved candidate is re-verified with 0 model calls and repair, verification-run and environment-recovery counts are kept apart. DEC-037 (P5-019): a stale proposal base is STALE_BASE recovery, not a failure of the candidate; an unrelated HEAD move replays the same patch with 0 model calls (STALE_BASE_REPLAY_COUNT max 2, separate from the verification budget) and a conflict is STALE_BASE_CONFLICT for a human, never TEST_DEFECT. DEC-038 (P5-020): a lost run is never retried blindly; a preserved candidate is PROCESS_INTERRUPTED (re-verify, 0 model calls) and unknown model calls are RUN_INTERRUPTED for a human; neither is a code defect. |

## Failure Memory (MEM)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MEM-FAIL-001 | Failure Pattern Registry | CAP-SI-002 | IMPLEMENTED | SECURITY_VERIFIED | HIGH | tests/p5a-mission-foundation.test.ts, services/self-development/src/phase5/failure-patterns.ts | CAP-ERR-002 | P5-003 | GAP-023 | Design: docs/self-improvement/FAILURE_MEMORY.md. First implementation slice. Seeded from LESSON-001 to LESSON-013. Implemented: PAT records derived from VERIFIED lessons and linked to seeded incidents; per-project store refuses duplicates, never deletes. No applicability engine (CAP-MEM-FAIL-003). Protected governance code (DEC-029), written manually, not built by the self-development engine, so not END_TO_END_CERTIFIED. |
| [ ] | CAP-MEM-FAIL-002 | Lesson Retrieval | CAP-SI-002 | PLANNED | NONE | MEDIUM |  | CAP-MEM-FAIL-001 |  | GAP-023 | Design: docs/self-improvement/FAILURE_MEMORY.md. Candidate patterns for a new incident or mission. |
| [ ] | CAP-MEM-FAIL-003 | Applicability Validation | CAP-SI-002 | PLANNED | NONE | MEDIUM |  | CAP-MEM-FAIL-002 |  | GAP-023 | Design: docs/self-improvement/FAILURE_MEMORY.md. A lesson is reused only after proving it applies (project, preconditions, signature, remediation present, no gate bypass). |

## Capability and Gap Engine (GAP)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-GAP-001 | Capability Registry Runtime | CAP-SI-003 | PLANNED | NONE | MEDIUM |  |  | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. Loads and validates this registry, including PARENT and VERIFICATION_LEVEL. |
| [ ] | CAP-GAP-002 | Gap Detection | CAP-SI-004 | PLANNED | NONE | MEDIUM |  | CAP-GAP-001, CAP-ERR-002 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. No gap without evidence. |
| [ ] | CAP-GAP-003 | Dependency Resolution | CAP-SI-004 | PLANNED | NONE | MEDIUM |  | CAP-GAP-001 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. |
| [ ] | CAP-GAP-004 | Evidence-Based Status Update | CAP-SI-004 | PLANNED | NONE | MEDIUM |  | CAP-GAP-001 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. Enforces NO_FALSE_DONE (DEC-025); writes only through the governed update cycle (DEC-023). |

## Priority Engine (PRI)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-PRI-001 | Priority Scoring | CAP-SI-005 | PLANNED | NONE | MEDIUM |  | CAP-GAP-002, CAP-GAP-003 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. Never optimises purely for the cheapest or easiest task. |
| [ ] | CAP-PRI-002 | Revenue Priority | CAP-SI-005 | PLANNED | NONE | MEDIUM |  | CAP-PRI-001 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. Business priority policy DEC-026; no fabricated readiness. |
| [ ] | CAP-PRI-003 | Risk Priority | CAP-SI-005 | PLANNED | NONE | MEDIUM |  | CAP-PRI-001 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. |
| [ ] | CAP-PRI-004 | Dependency Priority | CAP-SI-005 | PLANNED | NONE | MEDIUM |  | CAP-PRI-001, CAP-GAP-003 | P5-006 | GAP-026 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. |
| [ ] | CAP-PRI-005 | Next Mission Recommendation | CAP-SI-005 | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5a-mission-foundation.test.ts | CAP-PRI-001, CAP-MSN-001 | P5-006 | GAP-026, GAP-027 | Design: docs/self-improvement/GAP_PRIORITY_ENGINE.md. Advisory engine behind "BUNTY, continue."; never starts a mission. Partial: CONTINUE controller (continue-controller.ts, node scripts/bunty.mjs continue) ranks by recorded priority, backlog priority and blocking power and stops on ties; priority scoring (CAP-PRI-001) not implemented. P5-011: eligible Phase 5 candidates are labelled SELF_DEV_ENGINE with scope authorization PENDING_HUMAN_APPROVAL; ineligible or governance paths stay NEEDS_APPROVED_SCOPE_CHANGE. P5-015: an approved mission is compiled into a complete work-order input without manual drafting (bunty prepare). |

## Process Intelligence (PI)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-PI-001 | Development Process Events | CAP-SI-006 | PLANNED | NONE | MEDIUM |  |  | P5-007 | GAP-016 | Design: docs/self-improvement/PROCESS_INTELLIGENCE.md. Built from existing ledgers, read-only. |
| [ ] | CAP-PI-002 | Bottleneck Detection | CAP-SI-006 | PLANNED | NONE | MEDIUM |  | CAP-PI-001 | P5-007 | GAP-016 | Design: docs/self-improvement/PROCESS_INTELLIGENCE.md. Must reproduce the BSD-012 finding: bottleneck was governance and harness integration, not code. |
| [ ] | CAP-PI-003 | Repeated Failure Detection | CAP-SI-006 | PLANNED | NONE | MEDIUM |  | CAP-PI-001, CAP-ERR-002 | P5-007 | GAP-016 | Design: docs/self-improvement/PROCESS_INTELLIGENCE.md. |
| [ ] | CAP-PI-004 | Process Improvement Recommendations | CAP-SI-006 | PLANNED | NONE | MEDIUM |  | CAP-PI-002, CAP-PI-003 | P5-007 | GAP-016 | Design: docs/self-improvement/PROCESS_INTELLIGENCE.md. Never recommends weakening a gate. |

## Agent Foundation (AGT)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-AGT-001 | Agent Registry |  | IMPLEMENTED | SECURITY_VERIFIED | HIGH | tests/p5a-mission-foundation.test.ts, services/self-development/src/phase5/agent-registry.ts | CAP-AGT-002 | P5-005 | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. First implementation slice (schema only, no runtime agents). Implemented: Agent record schema and validation (permissions within the role, one project); zero agents registered. Protected governance code (DEC-029), written manually, not built by the self-development engine, so not END_TO_END_CERTIFIED. |
| [ ] | CAP-AGT-002 | Role and Permission Model |  | IMPLEMENTED | SECURITY_VERIFIED | HIGH | tests/p5a-mission-foundation.test.ts, services/self-development/src/phase5/role-model.ts |  | P5-005 | GAP-024 | Design: docs/agents/BUNTY_ROLE_REGISTRY.json (11 roles, DESIGNED). First implementation slice (schema only). Bound to AuthRole and DelegatedAgentAuthority; auth stays fail-closed. Implemented: Validates the role registry; maps role actions to existing AuthActions through an explicit fail-closed table; APPROVAL_GRANT, MCP_EXECUTE and BACKUP_READ are never delegated. Protected governance code (DEC-029), written manually, not built by the self-development engine, so not END_TO_END_CERTIFIED. |
| [ ] | CAP-AGT-003 | Agent Context Isolation |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-001, CAP-MP-002 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-004 | Agent Memory Isolation |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-001 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-005 | Agent Tool Permissions |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-002 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. Deny by default. |
| [ ] | CAP-AGT-006 | Agent Model Policy |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-002, CAP-MOD-001 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-007 | Agent Handoff Protocol |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-001, CAP-MSN-001 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-008 | Agent Review Separation |  | PLANNED | NONE | HIGH |  | CAP-AGT-002, CAP-SD-008 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. Producer, reviewer and approver are always different identities. |
| [ ] | CAP-AGT-009 | Agent Audit Trail |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-001 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-010 | Agent Checkpoint and Resume | CAP-SI-008 | PLANNED | NONE | MEDIUM |  | CAP-OPS-CHK-001 |  | GAP-025 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-011 | Agent Budget Enforcement |  | PLANNED | NONE | MEDIUM |  | CAP-MSN-001 |  | GAP-024 | Design: docs/agents/BUNTY_AGENT_ARCHITECTURE.md. |
| [ ] | CAP-AGT-012 | Agent Health and Lifecycle |  | PLANNED | NONE | MEDIUM |  | CAP-AGT-001, CAP-OPS-HEALTH-001 |  | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |

## Mission Model (MSN)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MSN-001 | Mission Contract |  | IMPLEMENTED | SECURITY_VERIFIED | HIGH | tests/p5a-mission-foundation.test.ts, services/self-development/src/phase5/mission-contract.ts | CAP-SD-002 | P5-004 | GAP-024 | Design: docs/agents/BUNTY_MISSION_CONTRACT.md. First implementation slice. Wraps Work Orders without changing them. Implemented: Mission type, transition table and fail-closed validation; deterministic MSN IDs; approval and completion need a human USR; COMPLETE needs every work order ACCEPTED; no API writes capability status. Protected governance code (DEC-029), written manually, not built by the self-development engine, so not END_TO_END_CERTIFIED. |
| [ ] | CAP-MSN-002 | Mission Lifecycle and State Machine |  | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5a-mission-foundation.test.ts | CAP-MSN-001 | P5-008 | GAP-024 | Design: docs/agents/BUNTY_MISSION_CONTRACT.md. DRAFT to COMPLETE, or BLOCKED, FAILED, CANCELLED. Partial: Lifecycle transitions, mission persistence (mission-state.json + missions.jsonl) and resume implemented in mission-contract.ts and mission-store.ts; no worker-side checkpointing (CAP-OPS-CHK-001). P5-011 (DEC-031): executable by the certified engine through a mission scope grant on services/self-development/src/phase5/capabilities/ only (human mission approval, eligible capability, PRJ-BUNTY); governance files stay protected. P5-015 (DEC-032): its work-order input is compiled by node scripts/bunty.mjs prepare (10 acceptance criteria AC-01 to AC-10); STATUS and VERIFICATION_LEVEL unchanged until the engine-built work order is accepted. |

## Research (RES)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-RES-001 | Technology Radar |  | GATED | NONE | MEDIUM |  | CAP-RES-004, CAP-EXT-002 | BDB-001 | GAP-009 | Phase 3 NOT_STARTED; LIVE_EXTERNAL_DATA_READY = NO. |
| [ ] | CAP-RES-002 | Autonomous R&D |  | GATED | NONE | LOW |  | CAP-RES-001, CAP-RES-003 |  | GAP-009 | Gated with Phase 3. |
| [ ] | CAP-RES-003 | Benchmark / Experiment Engine |  | PLANNED | NONE | LOW |  |  |  |  | Only bounded Jev shadow experiments exist (docs/experiments). No general engine. |
| [ ] | CAP-RES-004 | Source trust / research evidence |  | IMPLEMENTED | IMPLEMENTED | MEDIUM | cbd1bb5, BDB-006 |  | BDB-006 | GAP-010 | H1-B source authority and BDB-006 deterministic hostile corpus (local scope). No live web-scale run. |

## Models (MOD)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MOD-001 | Model tiering runtime |  | PLANNED | NONE | MEDIUM |  | CAP-MOD-004 | BSD-011 | GAP-017 | BSD-011 is a design document only (6cfd3b2); routing code unchanged. |
| [ ] | CAP-MOD-002 | Local Ollama routing |  | PLANNED | NONE | LOW |  | CAP-MOD-001 |  |  | No Ollama integration exists in the repository (checked 2026-10-08). |
| [ ] | CAP-MOD-003 | Evidence-based model escalation |  | PLANNED | NONE | LOW |  | CAP-MOD-001 |  |  | Described in the BSD-011 design only. |
| [ ] | CAP-MOD-004 | Provider-independent model routing |  | PARTIAL | NONE | MEDIUM | DEC-009 |  |  |  | Provider-neutral model registry and adapter boundary implemented; no runtime routing policy across providers. |

## Knowledge / RAG (RAG)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-RAG-001 | Markdown / plain-text ingestion and hybrid retrieval |  | IMPLEMENTED | IMPLEMENTED | MEDIUM | artifacts/phase2b/database/rag-db-evidence.json |  |  |  | Phase 2B: chunking, embeddings abstraction, pgvector, lexical/dense/hybrid with RRF, citations. Local scope. |
| [ ] | CAP-RAG-002 | Richer PDF ingestion |  | PLANNED | NONE | MEDIUM |  | CAP-RAG-001 | BDB-014 | GAP-014 | Parsing is Markdown/plain text only. |
| [ ] | CAP-RAG-003 | Office ingestion |  | PLANNED | NONE | MEDIUM |  | CAP-RAG-001 | BDB-014 | GAP-014 |  |
| [ ] | CAP-RAG-004 | HTML ingestion |  | PLANNED | NONE | MEDIUM |  | CAP-RAG-001 | BDB-014 | GAP-014 |  |
| [ ] | CAP-RAG-005 | Revoke |  | PARTIAL | NONE | MEDIUM |  |  | BDB-013 |  | Memory revocation exists (packages/memory revokeMemory); no RAG source revocation. |
| [ ] | CAP-RAG-006 | Delete |  | IMPLEMENTED | IMPLEMENTED | MEDIUM |  |  |  |  | RAG deleteDocument and H1-C lifecycle tests (local scope). |
| [ ] | CAP-RAG-007 | Supersede |  | IMPLEMENTED | IMPLEMENTED | MEDIUM |  |  |  |  | New document versions archive the previous version; memory supersession states tested (local scope). |
| [ ] | CAP-RAG-008 | Reindex |  | IMPLEMENTED | IMPLEMENTED | MEDIUM |  |  | BDB-003 | GAP-006 | RAG reindexDocument and H1-C tests; provider/model migration and large-corpus reindex not proven. |
| [ ] | CAP-RAG-009 | Multimodal retrieval |  | PLANNED | NONE | LOW |  | CAP-MM-001 |  |  |  |
| [ ] | CAP-RAG-010 | Provenance lifecycle |  | PARTIAL | NONE | MEDIUM |  |  | BDB-003, BNTY-BL-002 | GAP-006 | Content hashes, citations and trust metadata exist; readable memory provenance and provider-drift proof missing. |

## External Systems (EXT)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-EXT-001 | Production identity (IdP / MFA) |  | PLANNED | NONE | MEDIUM |  |  | BDB-002 | GAP-005, GAP-012 | Local auth/RBAC foundation done (cd63b68); production auth mode fails closed; no IdP/MFA. |
| [ ] | CAP-EXT-002 | Production-quality external connectors |  | GATED | NONE | MEDIUM |  | CAP-EXT-001 | BDB-001 | GAP-009 | LIVE_EXTERNAL_DATA_READY = NO; requires explicit human approval. |
| [ ] | CAP-EXT-003 | Real MCP compatibility |  | PLANNED | NONE | LOW |  |  | BDB-009 | GAP-015 | MCP is controlled readiness only; no real server compatibility matrix. |

## Operations (OPS)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-OPS-001 | Long-running worker / queue |  | PLANNED | NONE | MEDIUM |  |  |  |  | DEC-013 deferred queues until a demonstrated need. |
| [ ] | CAP-OPS-002 | Remote execution workers |  | PLANNED | NONE | LOW |  | CAP-OPS-001 |  |  |  |
| [ ] | CAP-OPS-003 | Encrypted remote backup |  | PARTIAL | NONE | MEDIUM |  |  | BDB-004 | GAP-007 | H1-E adapter validation without credentials; no live cloud destination proof. |
| [ ] | CAP-OPS-004 | Restore drills |  | PARTIAL | NONE | MEDIUM | artifacts/phase2d/restore/restore-evidence.json |  | BDB-016, BDB-020 | GAP-019 | Local PostgreSQL restore verified; cross-machine and older-schema restore pending. |
| [ ] | CAP-OPS-005 | Stronger multi-project isolation |  | PARTIAL | NONE | MEDIUM | cd63b68 |  | BDB-002, BDB-005 | GAP-008, GAP-013 | Project isolation PASS for local controlled scope; no database RLS or separation of duties. |
| [ ] | CAP-OPS-WORKER-001 | Worker Runtime | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-MSN-002, CAP-OPS-CHK-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. Workers are replaceable and hold only a lease. |
| [ ] | CAP-OPS-QUEUE-001 | Durable Mission Queue | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-MSN-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-HEALTH-001 | Worker Health Checks | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-WORKER-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-WATCH-001 | Watchdog | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-HEALTH-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-CHK-001 | Mission Checkpointing | CAP-SI-008 | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5e-autopilot.test.ts, tests/p5j-autopilot-stability.test.ts | CAP-MSN-002 | P5-008, P5-016, P5-020 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. An unhealthy worker must not lose mission state. Partial (DEC-034): the autopilot keeps a portable, hash-chained controller checkpoint (artifacts/phase5/<PRJ>/autopilot/checkpoint.json and autopilot.jsonl) and refuses to re-run an interrupted run blindly; no worker runtime exists yet. DEC-038 (P5-020): checkpoint.json and mission-state.json survive a kill between the ledger append and the rename (exactly one verified entry is rolled forward; anything else stays a mismatch); atomic renames retry transient Windows EPERM/EBUSY. |
| [ ] | CAP-OPS-AUTO-001 | Autonomous Run Controller | CAP-SI-008 | IMPLEMENTED | SUBSYSTEM_VERIFIED | HIGH | tests/p5e-autopilot.test.ts, tests/p5f-project-runtime.test.ts, tests/p5g-retry-gate.test.ts, tests/p5h-environment-recovery.test.ts, tests/p5i-stale-base-recovery.test.ts, tests/p5j-autopilot-stability.test.ts | CAP-MSN-001, CAP-PRI-005, CAP-ERR-001 | P5-016, P5-017, P5-018, P5-019, P5-020 |  | DEC-034. node scripts/bunty.mjs autopilot --as USR-... drives an approved PRJ-BUNTY mission through the certified Phase 4/5 components: checkpoint resume, slicing, execution feasibility preflight, allow-listed recovery, plan, automatic link, certified run, sync, next slice and parent verification. Stops only at human gates (mission approval, work-order decision, merging, completion, protected scope, policy, security, failure review); never approves, merges or completes. DEC-035: reports the run disposition in plain words, and replaces a slice blocked by a registered, remediated harness defect once (SLICE_RETRY), planning the new work order without running it. DEC-036: after an environment interruption it records the recovery, resumes the same work order and re-verifies the same preserved patch with 0 model calls (at most 2 recoveries per work order; a repeated interruption stops with the work saved). DEC-037: before the WORK_ORDER_DECISION gate it compares the proposal's BASE_REVISION with HEAD and replays a stale proposal onto HEAD (same patch, same work order, 0 model calls) before asking the human; a conflict stops for a human. DEC-038 (P5-020): restart-safe at every stage boundary (EXECUTOR_STARTED/RUN_RESULT evidence, run lock, unsliced relink), stops on STATE_DIVERGENCE; Autopilot V1 stability campaign scripts/autopilot-certify.mjs (scripted engine, real process kills). Written manually as protected SELF-DEV code, not built by the engine; not END_TO_END_CERTIFIED. |
| [ ] | CAP-OPS-ROTATE-001 | Worker Rotation | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-WORKER-001, CAP-OPS-CHK-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-RECOVER-001 | Crash Recovery | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-CHK-001, CAP-OPS-WATCH-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-DLQ-001 | Dead Letter Queue | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-QUEUE-001, CAP-ERR-002 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-BACK-001 | Backpressure | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-QUEUE-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-CB-001 | Circuit Breakers | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-ERR-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. |
| [ ] | CAP-OPS-RESOURCE-001 | Worker Resource Governance | CAP-SI-007 | PLANNED | NONE | MEDIUM |  | CAP-OPS-WORKER-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. Needs GAP-004 resource evidence before unattended operation. |
| [ ] | CAP-OPS-SOAK-001 | Soak and Endurance Testing | CAP-OPS-001 | PLANNED | NONE | MEDIUM |  | CAP-OPS-RECOVER-001 | P5-009 | GAP-025 | Design: docs/agents/BUNTY_WORKER_LIFECYCLE.md. 24x7 is not claimed until a soak test shows no lost mission state. |

## Multi-Project (MP)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MP-001 | Multi-project registry |  | IN_PROGRESS | NONE | HIGH |  |  |  | GAP-020 | Documentation registry docs/roadmap/BUNTY_PROJECT_REGISTRY.json (2026-10-08). Runtime engineering registry knows PRJ-PHASE1000 and the fixture PRJ-FIXTURECLEAN0 only. |
| [ ] | CAP-MP-002 | Project context isolation |  | PARTIAL | NONE | HIGH | cd63b68 | CAP-OPS-005 | BDB-002 | GAP-013 | Project scoping of context and retrieval tested locally; not proven across several real projects. |
| [ ] | CAP-MP-003 | Cross-project knowledge reuse |  | PLANNED | NONE | LOW |  | CAP-MP-002, CAP-SI-002 |  |  | Governed by DEC-021: reuse proven lessons and patterns only; never copy code or data across project boundaries automatically. |
| [ ] | CAP-MP-004 | Portfolio Health Engine |  | PLANNED | NONE | MEDIUM |  | CAP-MP-001 |  |  |  |
| [ ] | CAP-MP-005 | Cross-project dependency intelligence |  | PLANNED | NONE | LOW |  | CAP-MP-001 |  |  |  |
| [ ] | CAP-MP-006 | Project Local State (.bunty) | CAP-MP-002 | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5f-project-runtime.test.ts | CAP-MP-001 | P5-010 |  | Design: docs/projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md. Project repository is the detailed local truth; the project registry is the portfolio summary (DEC-028). Equivalent to "Project Local State Runtime" (P5-011 record). Rule: each managed project owns its detailed local BUNTY state; the central Project Registry stores portfolio-level summaries and pointers only. Future local-state fields: PROJECT_ID, CURRENT_PHASE, CURRENT_MISSION, LAST_COMPLETED_MISSION, BACKLOG, CAPABILITIES, BLOCKERS, KNOWN_ERRORS, UI_UX_ISSUES, SECURITY_FINDINGS, LAST_APPROVED_COMMIT, DEPLOYMENT_STATE, NEXT_RECOMMENDED_ACTION, RUN_HISTORY. Partial (DEC-034): .bunty/ schema and ProjectStateStore (services/self-development/src/phase5/autopilot/project-state.ts); unknown values are UNKNOWN; cross-project writes fail closed; PRJ-BUNTY has a committed .bunty/. |
| [ ] | CAP-MP-007 | Central and Local Project State Sync | CAP-MP-002 | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5f-project-runtime.test.ts | CAP-MP-001, CAP-MP-006 | P5-013 |  | Future multi-project requirement (P5-011 record). Syncs portfolio-level summaries and pointers from each project's local BUNTY state into the central Project Registry; the detailed state stays local (DEC-028). Partial (DEC-034): read-only import (node scripts/bunty.mjs project import) with human-confirmed creation of missing .bunty/ files, and a central portfolio summary with machine-local locations (portfolio.ts). |
| [ ] | CAP-MP-008 | Project Resume / Continue | CAP-MP-002 | PARTIAL | IMPLEMENTED | MEDIUM | tests/p5f-project-runtime.test.ts, tests/p5e-autopilot.test.ts | CAP-MP-006, CAP-PRI-005, CAP-MSN-002 | P5-014 |  | Future multi-project requirement (P5-011 record). Resumes or continues work on any managed project from its local state (CURRENT_MISSION, NEXT_RECOMMENDED_ACTION, RUN_HISTORY). Partial (DEC-034): node scripts/bunty.mjs project continue --project PRJ-... reloads a project's own .bunty/ state and reports where it stopped; for PRJ-BUNTY it runs the autopilot. Governed execution stays PRJ-BUNTY only; other projects are POLICY_BLOCKED. |

## UI / UX (UX)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-UX-001 | Mission Command Center |  | IMPLEMENTED | IMPLEMENTED | MEDIUM | artifacts/phase2e/ui/phase2e-ui-validation.json, bunty-mission-ux-v2.1 |  | BDB-010 |  | Phase 2E Command Center and Mission UX V2, runtime-validated locally; not production. |
| [ ] | CAP-UX-002 | Live run status / subscriptions |  | PARTIAL | NONE | MEDIUM |  | CAP-UX-001 | BDB-022, BDB-024 |  | SSE implemented for mission events; self-development runs are not surfaced in the UI. |
| [ ] | CAP-UX-003 | Approval center |  | PARTIAL | NONE | MEDIUM |  | CAP-SD-008 |  |  | Approvals work through the self-development CLI and approval states; no dedicated approval UI. |
| [ ] | CAP-UX-004 | Project dashboard |  | PLANNED | NONE | MEDIUM |  | CAP-MP-001 |  |  |  |
| [ ] | CAP-UX-005 | Capability dashboard |  | PLANNED | NONE | LOW |  | CAP-SI-003 |  |  |  |
| [ ] | CAP-UX-006 | UI/UX Technology Radar |  | GATED | NONE | LOW |  | CAP-RES-001 |  |  | Depends on external sources; governed by DEC-022. |
| [ ] | CAP-UX-007 | Automated UI/UX audit |  | PARTIAL | NONE | MEDIUM | artifacts/phase2e/ui/phase2e-ui-validation.json |  | BDB-011 | GAP-018 | Playwright functional and viewport validation (ui:validate); no automated accessibility audit. |
| [ ] | CAP-UX-008 | Visual regression testing |  | PLANNED | NONE | MEDIUM |  | CAP-UX-007 |  |  |  |
| [ ] | CAP-UX-009 | Design System Intelligence |  | PLANNED | NONE | LOW |  |  |  |  |  |

## Productivity (PROD)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-PROD-001 | Word / DOCX |  | PLANNED | NONE | LOW |  |  |  |  | Office/productivity workflows are not BUNTY runtime capabilities (current state). |
| [ ] | CAP-PROD-002 | Excel / spreadsheet |  | PLANNED | NONE | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-003 | PowerPoint |  | PLANNED | NONE | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-004 | PDF creation / editing |  | PLANNED | NONE | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-005 | Images / visual workflows |  | PLANNED | NONE | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-006 | Artifact versioning |  | PLANNED | NONE | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-007 | Artifact provenance |  | PLANNED | NONE | LOW |  | CAP-PROD-006 |  |  |  |
| [ ] | CAP-PROD-008 | Artifact comparison / validation |  | PLANNED | NONE | LOW |  | CAP-PROD-006 |  |  |  |

## Multimodal (MM)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MM-001 | Image understanding |  | PLANNED | NONE | LOW |  |  |  |  | Vision/camera is not a BUNTY runtime capability (current state). |
| [ ] | CAP-MM-002 | Audio understanding |  | PLANNED | NONE | LOW |  |  |  |  |  |
| [ ] | CAP-MM-003 | Video understanding |  | PLANNED | NONE | LOW |  | CAP-MM-001, CAP-MM-002 |  |  |  |

## Future Interaction (INT)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-INT-001 | Voice interface |  | PLANNED | NONE | LOW |  | CAP-MM-002 |  |  | Voice exists as a language-layer contract only; not implemented. |
| [ ] | CAP-INT-002 | Ambient companion |  | PLANNED | NONE | LOW |  | CAP-INT-001 |  |  | Requires privacy controls (RSK-011). |
| [ ] | CAP-INT-003 | Wake phrase |  | PLANNED | NONE | LOW |  | CAP-INT-001 |  |  |  |
| [ ] | CAP-INT-004 | Quiet / sleep mode |  | PLANNED | NONE | LOW |  | CAP-INT-002 |  |  |  |
| [ ] | CAP-INT-005 | Mobile / laptop interaction |  | PLANNED | NONE | LOW |  |  |  |  | The web UI is responsive (runtime-validated viewports); no device clients or session continuity. |

## Long Term (LT)

| Done | ID | Capability | Parent | Status | Verification | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-LT-001 | Device integration |  | DEFERRED | NONE | LOW |  |  |  |  | Deferred until software maturity and a dedicated safety architecture exist. |
| [ ] | CAP-LT-002 | Robotics |  | DEFERRED | NONE | LOW |  | CAP-LT-001 |  |  | Original roadmap Phase 8; requires a dedicated physical safety architecture. |
