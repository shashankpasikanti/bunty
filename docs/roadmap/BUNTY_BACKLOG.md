# BUNTY Backlog

Status: CANONICAL INDEX (rendered from `BUNTY_BACKLOG.json`; edit the JSON and re-render, keeping both identical)
Last updated: 2026-10-08

One index of every BUNTY work item. Item statuses are the ones recorded by the source documents (for example PASS, DONE, OPEN); capability maturity is tracked separately in the [capability registry](BUNTY_CAPABILITY_REGISTRY.md). Detailed acceptance criteria stay in the source documents listed below.

## Rules

- Existing IDs are reused and never renumbered. Detailed acceptance targets stay in the source documents.
- REM-006 was never assigned in any record; the gap in numbering is intentional history, not a missing item.
- An item is only marked DONE or PASS when the source document or current state records the evidence.

## Sources

- BDB: docs/audit/BUNTY_DEEPENING_BACKLOG.md
- BNTY-BL: docs/audit/BUNTY_DEEPENING_BACKLOG.md#bunty-post-executor-v2-backlog
- BSD: docs/audit/BUNTY_DEEPENING_BACKLOG.md#phase-4-controlled-self-development-backlog
- REM: docs/self-development/PHASE_4_SELF_DEVELOPMENT.md
- P5: docs/self-improvement/PHASE_5_SELF_IMPROVEMENT.md

## Remediation (REM)

| ID | Title | Status | Priority | Certification blocker | Autonomous repair maturity blocker | Capabilities | Evidence | Notes |
|---|---|---|---|---|---|---|---|---|
| REM-010 | Repair Feedback / Retry Intelligence | PLANNED | HIGH | NO | YES | CAP-SD-003 |  | The executor's new-feature prompt (featurePrompt) does not receive input.restrictions, so BUNTY's restriction and repair-feedback lines between attempts never reach the model. Found during REM-009; does not invalidate REM-009. |
| REM-010A | Acceptance-test evidence scope / namespace isolation | PASS | DONE | NO (resolved; blocked certification attempt 2 until done) | NO | CAP-SD-005, CAP-SD-004 | WORK-179DFE6DBCC3695971, TRUN-6438DB77A321C3BBCD, REV-37DA0BF7551282F415 | Final certification attempt 1 failed because named-test requirements were matched against every test run, including full-regression shards. Structured orders now match only the NAMED_TESTS run over the patch's own test files. No frozen executor change. Closure audit (NO_FALSE_DONE) PASS: exact attempt-1 replay fails before the fix and passes after it, pipeline boundaries fail closed, a fresh fixture run reaches PROPOSED, no adjacent defect found. |
| REM-001 | Windows CLI input integrity | PASS | DONE |  |  | CAP-SD-001 | 91d52e2 | BSD-012 Run 1 remediation. |
| REM-002 | Worktree-safe repository index | PASS | DONE |  |  | CAP-SD-001 | a346d81 | BSD-012 Run 1 remediation. |
| REM-003 | Hard approved-path enforcement | PASS | DONE |  |  | CAP-SD-007 | ebb42de | BSD-012 Run 1 remediation. |
| REM-004 | New-file context selection | PASS | DONE |  |  | CAP-SD-001 | 36e3568 | BSD-012 Run 1 remediation. |
| REM-005 | Staged validation | IMPLEMENTED | DONE |  |  | CAP-SD-006, CAP-SI-007 | a507ca1, 93c05cf, 12d6f57, 0ba4ec9 | Host-tested; approved frozen change. Docker evidence collection ENVIRONMENT_RESOURCE_BLOCKED on this host. |
| REM-007 | Named-test identity by stable acceptance ID | PASS | DONE |  |  | CAP-SD-005 | 8eb0467 | BSD-012 Run 4 remediation. |
| REM-008 | Acceptance evidence alignment | PASS | DONE |  |  | CAP-SD-005 | 566d1cd | Found because of BSD-012 Run 5. |
| REM-009 | Canonical acceptance contract | PASS | DONE |  |  | CAP-SD-002 | b109c04 | Approved frozen executor change; executor re-frozen. |

## Controlled self-development (BSD)

| ID | Title | Status | Priority | Capabilities | Evidence | Notes |
|---|---|---|---|---|---|---|
| BSD-001 | Self-development work order | PASS | DONE | CAP-SD-001 | 2a6789d |  |
| BSD-002 | Repository intelligence | PASS | DONE | CAP-SD-001 | 2a6789d |  |
| BSD-003 | Minimal context builder | PASS | DONE | CAP-SD-001 | 2a6789d |  |
| BSD-004 | Protected change boundary | PASS | DONE | CAP-SD-007 | 2a6789d |  |
| BSD-005 | Patch executor (change package) | PASS | DONE | CAP-SD-001 | 385d752 |  |
| BSD-006 | Verification harness | PASS | DONE | CAP-SD-001 | 385d752 |  |
| BSD-007 | Anti-thrashing controller | PASS | DONE | CAP-SI-009 | 90ad44f |  |
| BSD-008 | Independent change review | PASS | DONE | CAP-SD-008 | 90ad44f |  |
| BSD-009 | Human approval gate | PASS | DONE | CAP-SD-008 | b4e48c2 |  |
| BSD-010 | Self-development audit trail | PASS | DONE | CAP-SD-001 | b4e48c2 |  |
| BSD-011 | Cost / model router | PASS | DONE | CAP-MOD-001 | b4e48c2, 6cfd3b2 | Deterministic-first tier policy and usage record; model tiering runtime is design only (6cfd3b2). |
| BSD-012 | Controlled self-build demonstration | PASS | DONE | CAP-SD-001, CAP-SD-004 | WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d, WORK-19817FDC23BEE0A168, APP-6D4567D7819F1E6107, 6537ac4 | Final self-build certification attempt 2 (WORK-8C4C7C73CE2C9D0CFE) PASS / ACCEPTED: commit cb64c4d on bunty/accepted/WORK-8C4C7C73CE2C9D0CFE, not merged. Runs 1 to 4 FAIL. Run 5 ACCEPTED, not merged. Attempt 1 (WORK-179DFE6DBCC3695971) FAIL: acceptance-test evidence scope contamination, fixed by REM-010A. |

## Deepening backlog (BDB)

| ID | Title | Status | Priority | Capabilities | Evidence | Notes |
|---|---|---|---|---|---|---|
| BDB-001 | Phase 3 readiness gate | DONE | P1 | CAP-RES-001, CAP-EXT-002 | 4bfb5ad | Gate decision LIVE_EXTERNAL_DATA_READY = NO. |
| BDB-002 | End-to-end auth/RBAC | DONE | P1 | CAP-EXT-001, CAP-OPS-005, CAP-MP-002 | cd63b68 | Local controlled scope; no production IdP/MFA. |
| BDB-003 | RAG provider/model drift lifecycle proof | OPEN | P1 | CAP-RAG-008, CAP-RAG-010 |  | Blocks live external data; not risk-accepted. |
| BDB-004 | Remote encrypted backup proof | OPEN | P1 | CAP-OPS-003 |  | Blocks live external data; not risk-accepted. |
| BDB-005 | Sandbox hostile-repo and large-repo coverage | OPEN | P1 | CAP-OPS-005 |  | Blocks live external data; not risk-accepted. |
| BDB-006 | Hostile evidence red-team fixtures | DONE | P1 | CAP-RES-004 | cbd1bb5 | Deterministic corpus; no live web-scale run. |
| BDB-007 | Performance SLO thresholds | OPEN | P2 |  |  |  |
| BDB-008 | Production telemetry export | OPEN | P2 |  |  |  |
| BDB-009 | Real MCP server compatibility | OPEN | P2 | CAP-EXT-003 |  |  |
| BDB-010 | UI RBAC/redaction/live-state testing | OPEN | P2 | CAP-UX-001 |  |  |
| BDB-011 | Accessibility validation | OPEN | P2 | CAP-UX-007 |  |  |
| BDB-012 | Native-script language fixtures | OPEN | P2 |  |  |  |
| BDB-013 | Long-running memory behaviour | OPEN | P2 | CAP-RAG-005 |  |  |
| BDB-014 | RAG ingestion file types (HTML, PDF, OCR, DOCX, tables) | OPEN | P2 | CAP-RAG-002, CAP-RAG-003, CAP-RAG-004 |  |  |
| BDB-015 | Supply chain depth (SBOM, provenance, signing) | OPEN | P2 |  |  |  |
| BDB-016 | Cross-machine restore proof | OPEN | P2 | CAP-OPS-004 |  |  |
| BDB-017 | Process event mining | OPEN | P2 | CAP-SI-006 |  |  |
| BDB-018 | Release evidence index | OPEN | P2 |  |  |  |
| BDB-019 | Context compression and duplicate evidence | OPEN | P2 |  |  |  |
| BDB-020 | Older-schema restore | OPEN | P2 | CAP-OPS-004 |  |  |
| BDB-021 | Corrupt/partial backup failure paths | OPEN | P2 | CAP-OPS-003 |  |  |
| BDB-022 | Backend/API failure UX | OPEN | P2 | CAP-UX-002 |  |  |
| BDB-023 | Exact-ID retrieval benchmarks | OPEN | P2 | CAP-RAG-001 |  |  |
| BDB-024 | Concurrent run isolation | OPEN | P2 | CAP-UX-002 |  |  |
| BDB-025 | Graph/source navigation deep links | OPEN | P3 |  |  |  |
| BDB-026 | Operator runbook drills | OPEN | P3 |  |  |  |
| BDB-027 | Jev shadow benchmark reporting | OPEN | P3 | CAP-RES-003 |  | Jev authority stays NONE. |
| BDB-028 | Report-generation helper | OPEN | P3 |  |  |  |

## Backlog-only items (BNTY-BL)

| ID | Title | Status | Priority | Capabilities | Evidence | Notes |
|---|---|---|---|---|---|---|
| BNTY-BL-001 | Materialize and link chunks beyond the first 8 | BACKLOG_ONLY | UNSCHEDULED | CAP-RAG-001 |  |  |
| BNTY-BL-002 | Readable source names for memory provenance | BACKLOG_ONLY | UNSCHEDULED | CAP-RAG-010 |  |  |
| BNTY-BL-003 | Plain-English interpretation for Run, Task, Trace and Approval records | BACKLOG_ONLY | UNSCHEDULED | CAP-UX-001 |  |  |
| BNTY-BL-004 | Developer workstation and resource performance | BACKLOG_ONLY | UNSCHEDULED | CAP-SI-007 |  |  |

## Phase 5 Self-Improvement Intelligence (P5)

| ID | Title | Status | Priority | Capabilities | Evidence | Notes |
|---|---|---|---|---|---|---|
| P5-ARCH | Phase 5 architecture, contracts and roadmap | PASS | DONE | CAP-SI-001, CAP-SI-002, CAP-SI-003, CAP-SI-004, CAP-SI-005, CAP-SI-006, CAP-AGT-001, CAP-MSN-001, CAP-MP-006, CAP-OPS-001 | docs/self-improvement/PHASE_5_SELF_IMPROVEMENT.md, docs/agents/BUNTY_AGENT_ARCHITECTURE.md, docs/agents/BUNTY_ROLE_REGISTRY.json, docs/agents/BUNTY_MISSION_CONTRACT.md, docs/agents/BUNTY_WORKER_LIFECYCLE.md, docs/projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md | Docs only. Architecture defined; no implementation, no source change, no model call. PASS covers the architecture step only, not any capability (NO_FALSE_DONE). |
| P5-001 | Failure classification schema and mapping | IMPLEMENTED | HIGH | CAP-ERR-001 | tests/p5a-mission-foundation.test.ts | First implementation slice. Implemented in services/self-development/src/phase5/: error-intelligence.ts. SECURITY_VERIFIED, not END_TO_END_CERTIFIED (DEC-029). |
| P5-002 | Incident registry with read-only BSD-012 backfill | IMPLEMENTED | HIGH | CAP-ERR-002 | tests/p5a-mission-foundation.test.ts | First implementation slice. Implemented in services/self-development/src/phase5/: incident-registry.ts and docs/self-improvement/BUNTY_INCIDENT_SEED.json; CAP-ERR-003 (root-cause evidence workflow) moved to P5-012. SECURITY_VERIFIED, not END_TO_END_CERTIFIED (DEC-029). |
| P5-003 | Failure pattern registry seeded from lessons | IMPLEMENTED | HIGH | CAP-MEM-FAIL-001 | tests/p5a-mission-foundation.test.ts | First implementation slice. Implemented in services/self-development/src/phase5/: failure-patterns.ts. SECURITY_VERIFIED, not END_TO_END_CERTIFIED (DEC-029). |
| P5-004 | Mission contract schema | IMPLEMENTED | HIGH | CAP-MSN-001 | tests/p5a-mission-foundation.test.ts | First implementation slice. Implemented in services/self-development/src/phase5/: mission-contract.ts (plus mission-store.ts and the CONTINUE controller). SECURITY_VERIFIED, not END_TO_END_CERTIFIED (DEC-029). |
| P5-005 | Agent registry and role schemas | IMPLEMENTED | HIGH | CAP-AGT-001, CAP-AGT-002 | tests/p5a-mission-foundation.test.ts | First implementation slice. Implemented in services/self-development/src/phase5/: agent-registry.ts and role-model.ts; zero agents. SECURITY_VERIFIED, not END_TO_END_CERTIFIED (DEC-029). |
| P5-006 | Gap and priority engine runtime | PLANNED | P2 | CAP-GAP-001, CAP-GAP-002, CAP-GAP-003, CAP-GAP-004, CAP-PRI-001, CAP-PRI-002, CAP-PRI-003, CAP-PRI-004, CAP-PRI-005 |  |  |
| P5-007 | Process intelligence mining | PLANNED | P2 | CAP-PI-001, CAP-PI-002, CAP-PI-003, CAP-PI-004 |  |  |
| P5-008 | Mission lifecycle and checkpointing | PLANNED | P2 | CAP-MSN-002, CAP-OPS-CHK-001 |  |  |
| P5-009 | Worker runtime and 24x7 operations | PLANNED | P3 | CAP-OPS-WORKER-001, CAP-OPS-QUEUE-001, CAP-OPS-HEALTH-001, CAP-OPS-WATCH-001, CAP-OPS-ROTATE-001, CAP-OPS-RECOVER-001, CAP-OPS-DLQ-001, CAP-OPS-BACK-001, CAP-OPS-CB-001, CAP-OPS-RESOURCE-001, CAP-OPS-SOAK-001 |  | Not before missions, incidents, checkpoints and GAP-004 resource evidence exist. |
| P5-010 | Project local state (.bunty) | PLANNED | P2 | CAP-MP-006 |  | Project Local State Runtime. Rule: each managed project owns its detailed local BUNTY state; the central Project Registry stores portfolio-level summaries and pointers only (DEC-028). Not implemented. |
| P5-011 | Approved frozen-executor scope change giving Phase 5 code an unprotected home | IMPLEMENTED | HIGH | CAP-SI-001, CAP-PRI-005 | tests/p5b-scope-authorization.test.ts, tests/p5a-mission-foundation.test.ts, DEC-031 | GAP-027 closed. Human-approved (P5-011) minimum scope change: one entry, services/self-development/src/phase5/capabilities/, added to the frozen executor feature scope (DEC-031); the folder stays SELF-DEV protected and opens only through a mission scope grant (services/self-development/src/scope-authorization.ts) for a human-approved, eligible PRJ-BUNTY mission. Governance, executor, auth/security, secrets and policy files stay protected. Written manually, not built by the engine. |
| P5-012 | Root-cause evidence workflow | PLANNED | P2 | CAP-ERR-003 |  | ROOT_CAUSE_STATUS progression from UNKNOWN to VERIFIED with reproduction evidence. Split from P5-002. |
| P5-013 | Central and local project state sync | PLANNED | P3 | CAP-MP-007 |  | Future multi-project requirement; depends on P5-010. Not implemented. |
| P5-014 | Project resume / continue | PLANNED | P3 | CAP-MP-008 |  | Future multi-project requirement; depends on P5-010 and P5-013. Not implemented. |
| P5-015 | Mission to work order compiler | IMPLEMENTED | P2 | CAP-PRI-005, CAP-MSN-002 | tests/p5c-work-order-compiler.test.ts, DEC-032 | node scripts/bunty.mjs prepare --mission MSN-... compiles a human-approved mission into a complete work-order input from the protected acceptance spec (docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json), with every criterion re-checked against verbatim design-doc sources. Deterministic, no model call; READY, NEEDS_HUMAN_INPUT or NEEDS_HUMAN_SCOPE_DECISION. Never plans, approves or runs a work order; link finds the WORK_ID by MISSION_ID. Written manually, not built by the engine. |
| P5-016 | Autonomous run controller and multi-project resume | IMPLEMENTED | P2 | CAP-OPS-AUTO-001, CAP-OPS-CHK-001, CAP-ERR-005, CAP-MP-006, CAP-MP-007, CAP-MP-008 | tests/p5e-autopilot.test.ts, tests/p5f-project-runtime.test.ts, DEC-034 | node scripts/bunty.mjs autopilot --as USR-... runs the routine loop for an approved PRJ-BUNTY mission and stops only at human gates; bunty decide records the human work-order decision; bunty project import|continue|status manages project-local .bunty/ state (read-only until a human confirms). Reuses the certified engine; never approves, merges or completes. Written manually, not built by the engine. |
| P5-017 | Executor retry-gate repair | IMPLEMENTED | P1 | CAP-ERR-005, CAP-OPS-AUTO-001 | tests/p5g-retry-gate.test.ts, DEC-035 | NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE: every non-proposed attempt is classified; a repair call needs recorded REPAIR_AUTHORIZED evidence; truncated output is a harness stop, never re-asked; format retries are not repairs; repairs count across the work order; a reviewed candidate is repaired incrementally. An EMPTY refused patch after model exhaustion is HARNESS_DEFECT. SLICE_RETRY replaces a slice work order once when a protected harness remediation names it (REM-HARNESS-001: WORK-7B438BEC206BE7AF0F, historical). Limits not raised; regression unchanged. Written manually, not built by the engine. |
| P5-018 | Host suspend and environment recovery | IMPLEMENTED | P1 | CAP-ERR-005, CAP-OPS-AUTO-001 | tests/p5h-environment-recovery.test.ts, DEC-036 | ENVIRONMENT INTERRUPTION ≠ IMPLEMENTATION DEFECT: checks are PASS, FAIL, NOT_RUN or INTERRUPTED; a host suspend (timer overshoot or stalled heartbeat) is HOST_SUSPENDED; a NOT_RUN SECURITY check is never POLICY_BLOCK and an interrupted regression is never TEST_DEFECT. ENVIRONMENT_RECOVERY re-verifies the preserved candidate with 0 model calls; repair, verification-run and environment-recovery counts are separate (max 3 verification runs, max 2 recoveries per work order). REM-HARNESS-002 names WORK-43ED9B7229270BE4AA and PATCH-5BD56EC577745C64E4; INC-50159637E9F6ACEFD7 stays historical. Limits not raised; regression unchanged. Written manually, not built by the engine. |
| P5-019 | Stale-base proposal recovery | IMPLEMENTED | P1 | CAP-ERR-005, CAP-OPS-AUTO-001 | tests/p5i-stale-base-recovery.test.ts, DEC-037 | The base of a PROPOSED candidate is compared with HEAD before the human decision gate. An unrelated HEAD move replays the same patch onto HEAD (identical PATCH_ID) and re-verifies it with 0 model calls; a HEAD change to a candidate file or a commit of the same work order is STALE_BASE_CONFLICT for a human. Same work order, mission, slice, criteria and scope; denied approval kept as evidence; STALE_BASE_REPLAY_COUNT max 2, separate from the verification budget. Written manually, not built by the engine. |
| P5-020 | Autopilot V1 stabilization: crash, restart and state consistency | IMPLEMENTED | P1 | CAP-OPS-AUTO-001, CAP-OPS-CHK-001, CAP-ERR-005 | tests/p5j-autopilot-stability.test.ts, scripts/autopilot-certify.mjs, DEC-038 | EXECUTOR_STARTED and RUN_RESULT make a lost run readable: a preserved candidate is re-verified with 0 model calls, unknown model calls stop for a human, a lost work-order.json write is restored. Run lock, checkpoint and mission-state roll-forward, rename retry, STATE_DIVERGENCE stop, unsliced relink. Certified by three scripted-engine runs with real process kills. Written manually, not built by the engine. |
