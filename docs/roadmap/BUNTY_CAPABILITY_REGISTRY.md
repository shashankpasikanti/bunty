# BUNTY Capability Registry

Status: CANONICAL (rendered from `BUNTY_CAPABILITY_REGISTRY.json`; edit the JSON and re-render, keeping both identical)
Last updated: 2026-10-08

This is the single source of truth for what BUNTY can do and how far each capability has been proven. Evidence IDs refer to records in [`docs/status/BUNTY_CURRENT_STATE.json`](../status/BUNTY_CURRENT_STATE.json), commits on `main`, or the registers in this folder. Only PROVEN or COMPLETE capabilities get a check mark.

## Status model

`PLANNED`, `READY`, `IN_PROGRESS`, `PARTIAL`, `BLOCKED`, `GATED`, `IMPLEMENTED`, `PROVEN`, `COMPLETE`, `DEFERRED`, `REJECTED`

## Rules

- A status is assigned only from documented evidence; code existing or a model claiming completion is never enough for PROVEN.
- PROVEN and COMPLETE entries must list evidence IDs (WORK, PATCH, TRUN, REV, APP, commit, ATTEST, benchmark, security or production evidence).
- No entry moves from PLANNED to PROVEN without passing the governed update cycle in docs/roadmap/BUNTY_MASTER_ROADMAP.md.
- Historical results are never rewritten; a status change records its evidence and date.

## Summary

Total capabilities: 75

| Status | Count |
|---|---|
| PLANNED | 40 |
| IN_PROGRESS | 2 |
| PARTIAL | 13 |
| GATED | 4 |
| IMPLEMENTED | 9 |
| PROVEN | 5 |
| DEFERRED | 2 |

## Self Development (SD)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [x] | CAP-SD-001 | Governed self-development | PROVEN | HIGH | WORK-19817FDC23BEE0A168, PATCH-D3DF45F853EB40E4B0, TRUN-211E5B3547FB1CEC79, REV-F5DC5B24438E35265A, APP-6D4567D7819F1E6107, 6537ac4, ATTEST-3FD8EB0D4530-B0A5E93E, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d |  | BSD-001, BSD-012 | GAP-011 | Proven by BSD-012 Run 5 (first governed self-build) and by final self-build certification attempt 2 (WORK-8C4C7C73CE2C9D0CFE, ACCEPTED). Neither accepted branch is merged to main. Runs 1 to 4 and certification attempt 1 remain FAIL. |
| [x] | CAP-SD-002 | Canonical acceptance contract | PROVEN | HIGH | b109c04, REM-009, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2 | CAP-SD-005 | REM-009 | GAP-003 | Host-tested (npm run check 323/323). Approved frozen executor change. Exercised in a governed run by final self-build certification attempt 2 (ACCEPTED). |
| [ ] | CAP-SD-003 | Repair feedback / retry intelligence | PLANNED | HIGH |  | CAP-SD-001 | REM-010 | GAP-001 | Not a certification blocker; blocks mature autonomous repair loops. |
| [x] | CAP-SD-004 | Final self-build certification | PROVEN | HIGH | WORK-8C4C7C73CE2C9D0CFE, PATCH-221A1A8329DF49C2B0, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d, ATTEST-85A3F0A4C2D7-FC06FF3E | CAP-SD-001, CAP-SD-002, CAP-SD-005 | BSD-012 | GAP-002 | Attempt 2 PASS / ACCEPTED: commit cb64c4d on bunty/accepted/WORK-8C4C7C73CE2C9D0CFE, not merged. SELF_BUILD_READY = YES. Attempt 1 (WORK-179DFE6DBCC3695971) stays historical FAIL. |
| [x] | CAP-SD-005 | Named-test identity and structured acceptance evidence | PROVEN | HIGH | 8eb0467, 566d1cd, REM-007, REM-008, REM-010A, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2 |  | REM-007, REM-008, REM-010A | GAP-021 | Host-tested. Run 5 was accepted before REM-008; REM-008 rejects the Run 5 test file. REM-010A scopes acceptance identity to the patch's own test files. Proven in a governed run: certification attempt 2 bound AC-01/02/03 with NAMED_TESTS and ACCEPTANCE_EVIDENCE PASS. |
| [ ] | CAP-SD-006 | Staged validation and baseline attestation | IMPLEMENTED | MEDIUM | a507ca1, 93c05cf, 12d6f57, ATTEST-3FD8EB0D4530-B0A5E93E |  | REM-005 | GAP-004 | Run 5 full regression ran against an attestation. The separate REM-005 Docker evidence collection remains ENVIRONMENT_RESOURCE_BLOCKED on this host. |
| [ ] | CAP-SD-007 | Protected change boundary and approved-path enforcement | IMPLEMENTED | HIGH | 2a6789d, ebb42de, BSD-004, REM-003 |  | BSD-004, REM-003 |  | PROTECTED_CHANGE = DENY; frozen paths enforced. |
| [x] | CAP-SD-008 | Independent change review and human approval gate | PROVEN | HIGH | REV-F5DC5B24438E35265A, APP-6D4567D7819F1E6107, 90ad44f, b4e48c2 |  | BSD-008, BSD-009 |  | Exercised in BSD-012 Run 5; approval by a human who is not the implementer created a commit on the accepted branch only. |

## Self-Improvement Intelligence (SI)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-SI-001 | Deep Error Intelligence | PARTIAL | MEDIUM | BSD-007 |  |  |  | Executor error registry and failure signatures, H1-E error taxonomy and BSD-007 cross-attempt signatures exist. No deep root-cause classification across missions. |
| [ ] | CAP-SI-002 | Failure Memory / Failure Pattern Registry | PLANNED | MEDIUM |  | CAP-SI-001 |  |  | Documentation foundation: docs/roadmap/BUNTY_LESSONS_LEARNED.json (2026-10-08). No runtime consumption. |
| [ ] | CAP-SI-003 | Capability Registry | IN_PROGRESS | MEDIUM |  |  |  |  | This registry is the documentation foundation. BUNTY does not yet read or update it at runtime. |
| [ ] | CAP-SI-004 | Gap Engine | PLANNED | MEDIUM |  | CAP-SI-003 |  |  | Input data foundation: docs/roadmap/BUNTY_GAP_REGISTER.json. |
| [ ] | CAP-SI-005 | Priority Engine | PLANNED | MEDIUM |  | CAP-SI-003, CAP-SI-004, CAP-MP-001 |  |  | Design only: Next-Work Engine in the master roadmap. |
| [ ] | CAP-SI-006 | Process Intelligence | PARTIAL | LOW | DEC-015 |  | BDB-017 | GAP-016 | Process events are recorded from Phase 1; they are not mined. |
| [ ] | CAP-SI-007 | Adaptive resource intelligence | PARTIAL | MEDIUM | REM-005 |  | REM-005, BNTY-BL-004 | GAP-004 | Resource preflight returns ENVIRONMENT_RESOURCE_BLOCKED (never PASS or FAIL). No adaptation or scheduling. |
| [ ] | CAP-SI-008 | Checkpoint / resume | PLANNED | MEDIUM |  | CAP-OPS-001 |  |  | Interrupted and resumed run behaviour is not deep (2026-10-06 maturity matrix). |
| [ ] | CAP-SI-009 | Anti-thrashing controller | IMPLEMENTED | MEDIUM | 90ad44f, BSD-007 |  | BSD-007 |  | Cross-attempt ledger, material-difference check, MAX_REPAIR_ATTEMPTS, stop with HUMAN_REVIEW_REQUIRED. |

## Research (RES)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-RES-001 | Technology Radar | GATED | MEDIUM |  | CAP-RES-004, CAP-EXT-002 | BDB-001 | GAP-009 | Phase 3 NOT_STARTED; LIVE_EXTERNAL_DATA_READY = NO. |
| [ ] | CAP-RES-002 | Autonomous R&D | GATED | LOW |  | CAP-RES-001, CAP-RES-003 |  | GAP-009 | Gated with Phase 3. |
| [ ] | CAP-RES-003 | Benchmark / Experiment Engine | PLANNED | LOW |  |  |  |  | Only bounded Jev shadow experiments exist (docs/experiments). No general engine. |
| [ ] | CAP-RES-004 | Source trust / research evidence | IMPLEMENTED | MEDIUM | cbd1bb5, BDB-006 |  | BDB-006 | GAP-010 | H1-B source authority and BDB-006 deterministic hostile corpus (local scope). No live web-scale run. |

## Models (MOD)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MOD-001 | Model tiering runtime | PLANNED | MEDIUM |  | CAP-MOD-004 | BSD-011 | GAP-017 | BSD-011 is a design document only (6cfd3b2); routing code unchanged. |
| [ ] | CAP-MOD-002 | Local Ollama routing | PLANNED | LOW |  | CAP-MOD-001 |  |  | No Ollama integration exists in the repository (checked 2026-10-08). |
| [ ] | CAP-MOD-003 | Evidence-based model escalation | PLANNED | LOW |  | CAP-MOD-001 |  |  | Described in the BSD-011 design only. |
| [ ] | CAP-MOD-004 | Provider-independent model routing | PARTIAL | MEDIUM | DEC-009 |  |  |  | Provider-neutral model registry and adapter boundary implemented; no runtime routing policy across providers. |

## Knowledge / RAG (RAG)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-RAG-001 | Markdown / plain-text ingestion and hybrid retrieval | IMPLEMENTED | MEDIUM | artifacts/phase2b/database/rag-db-evidence.json |  |  |  | Phase 2B: chunking, embeddings abstraction, pgvector, lexical/dense/hybrid with RRF, citations. Local scope. |
| [ ] | CAP-RAG-002 | Richer PDF ingestion | PLANNED | MEDIUM |  | CAP-RAG-001 | BDB-014 | GAP-014 | Parsing is Markdown/plain text only. |
| [ ] | CAP-RAG-003 | Office ingestion | PLANNED | MEDIUM |  | CAP-RAG-001 | BDB-014 | GAP-014 |  |
| [ ] | CAP-RAG-004 | HTML ingestion | PLANNED | MEDIUM |  | CAP-RAG-001 | BDB-014 | GAP-014 |  |
| [ ] | CAP-RAG-005 | Revoke | PARTIAL | MEDIUM |  |  | BDB-013 |  | Memory revocation exists (packages/memory revokeMemory); no RAG source revocation. |
| [ ] | CAP-RAG-006 | Delete | IMPLEMENTED | MEDIUM |  |  |  |  | RAG deleteDocument and H1-C lifecycle tests (local scope). |
| [ ] | CAP-RAG-007 | Supersede | IMPLEMENTED | MEDIUM |  |  |  |  | New document versions archive the previous version; memory supersession states tested (local scope). |
| [ ] | CAP-RAG-008 | Reindex | IMPLEMENTED | MEDIUM |  |  | BDB-003 | GAP-006 | RAG reindexDocument and H1-C tests; provider/model migration and large-corpus reindex not proven. |
| [ ] | CAP-RAG-009 | Multimodal retrieval | PLANNED | LOW |  | CAP-MM-001 |  |  |  |
| [ ] | CAP-RAG-010 | Provenance lifecycle | PARTIAL | MEDIUM |  |  | BDB-003, BNTY-BL-002 | GAP-006 | Content hashes, citations and trust metadata exist; readable memory provenance and provider-drift proof missing. |

## External Systems (EXT)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-EXT-001 | Production identity (IdP / MFA) | PLANNED | MEDIUM |  |  | BDB-002 | GAP-005, GAP-012 | Local auth/RBAC foundation done (cd63b68); production auth mode fails closed; no IdP/MFA. |
| [ ] | CAP-EXT-002 | Production-quality external connectors | GATED | MEDIUM |  | CAP-EXT-001 | BDB-001 | GAP-009 | LIVE_EXTERNAL_DATA_READY = NO; requires explicit human approval. |
| [ ] | CAP-EXT-003 | Real MCP compatibility | PLANNED | LOW |  |  | BDB-009 | GAP-015 | MCP is controlled readiness only; no real server compatibility matrix. |

## Operations (OPS)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-OPS-001 | Long-running worker / queue | PLANNED | MEDIUM |  |  |  |  | DEC-013 deferred queues until a demonstrated need. |
| [ ] | CAP-OPS-002 | Remote execution workers | PLANNED | LOW |  | CAP-OPS-001 |  |  |  |
| [ ] | CAP-OPS-003 | Encrypted remote backup | PARTIAL | MEDIUM |  |  | BDB-004 | GAP-007 | H1-E adapter validation without credentials; no live cloud destination proof. |
| [ ] | CAP-OPS-004 | Restore drills | PARTIAL | MEDIUM | artifacts/phase2d/restore/restore-evidence.json |  | BDB-016, BDB-020 | GAP-019 | Local PostgreSQL restore verified; cross-machine and older-schema restore pending. |
| [ ] | CAP-OPS-005 | Stronger multi-project isolation | PARTIAL | MEDIUM | cd63b68 |  | BDB-002, BDB-005 | GAP-008, GAP-013 | Project isolation PASS for local controlled scope; no database RLS or separation of duties. |

## Multi-Project (MP)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MP-001 | Multi-project registry | IN_PROGRESS | HIGH |  |  |  | GAP-020 | Documentation registry docs/roadmap/BUNTY_PROJECT_REGISTRY.json (2026-10-08). Runtime engineering registry knows PRJ-PHASE1000 and the fixture PRJ-FIXTURECLEAN0 only. |
| [ ] | CAP-MP-002 | Project context isolation | PARTIAL | HIGH | cd63b68 | CAP-OPS-005 | BDB-002 | GAP-013 | Project scoping of context and retrieval tested locally; not proven across several real projects. |
| [ ] | CAP-MP-003 | Cross-project knowledge reuse | PLANNED | LOW |  | CAP-MP-002, CAP-SI-002 |  |  | Governed by DEC-021: reuse proven lessons and patterns only; never copy code or data across project boundaries automatically. |
| [ ] | CAP-MP-004 | Portfolio Health Engine | PLANNED | MEDIUM |  | CAP-MP-001 |  |  |  |
| [ ] | CAP-MP-005 | Cross-project dependency intelligence | PLANNED | LOW |  | CAP-MP-001 |  |  |  |

## UI / UX (UX)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-UX-001 | Mission Command Center | IMPLEMENTED | MEDIUM | artifacts/phase2e/ui/phase2e-ui-validation.json, bunty-mission-ux-v2.1 |  | BDB-010 |  | Phase 2E Command Center and Mission UX V2, runtime-validated locally; not production. |
| [ ] | CAP-UX-002 | Live run status / subscriptions | PARTIAL | MEDIUM |  | CAP-UX-001 | BDB-022, BDB-024 |  | SSE implemented for mission events; self-development runs are not surfaced in the UI. |
| [ ] | CAP-UX-003 | Approval center | PARTIAL | MEDIUM |  | CAP-SD-008 |  |  | Approvals work through the self-development CLI and approval states; no dedicated approval UI. |
| [ ] | CAP-UX-004 | Project dashboard | PLANNED | MEDIUM |  | CAP-MP-001 |  |  |  |
| [ ] | CAP-UX-005 | Capability dashboard | PLANNED | LOW |  | CAP-SI-003 |  |  |  |
| [ ] | CAP-UX-006 | UI/UX Technology Radar | GATED | LOW |  | CAP-RES-001 |  |  | Depends on external sources; governed by DEC-022. |
| [ ] | CAP-UX-007 | Automated UI/UX audit | PARTIAL | MEDIUM | artifacts/phase2e/ui/phase2e-ui-validation.json |  | BDB-011 | GAP-018 | Playwright functional and viewport validation (ui:validate); no automated accessibility audit. |
| [ ] | CAP-UX-008 | Visual regression testing | PLANNED | MEDIUM |  | CAP-UX-007 |  |  |  |
| [ ] | CAP-UX-009 | Design System Intelligence | PLANNED | LOW |  |  |  |  |  |

## Productivity (PROD)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-PROD-001 | Word / DOCX | PLANNED | LOW |  |  |  |  | Office/productivity workflows are not BUNTY runtime capabilities (current state). |
| [ ] | CAP-PROD-002 | Excel / spreadsheet | PLANNED | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-003 | PowerPoint | PLANNED | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-004 | PDF creation / editing | PLANNED | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-005 | Images / visual workflows | PLANNED | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-006 | Artifact versioning | PLANNED | LOW |  |  |  |  |  |
| [ ] | CAP-PROD-007 | Artifact provenance | PLANNED | LOW |  | CAP-PROD-006 |  |  |  |
| [ ] | CAP-PROD-008 | Artifact comparison / validation | PLANNED | LOW |  | CAP-PROD-006 |  |  |  |

## Multimodal (MM)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-MM-001 | Image understanding | PLANNED | LOW |  |  |  |  | Vision/camera is not a BUNTY runtime capability (current state). |
| [ ] | CAP-MM-002 | Audio understanding | PLANNED | LOW |  |  |  |  |  |
| [ ] | CAP-MM-003 | Video understanding | PLANNED | LOW |  | CAP-MM-001, CAP-MM-002 |  |  |  |

## Future Interaction (INT)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-INT-001 | Voice interface | PLANNED | LOW |  | CAP-MM-002 |  |  | Voice exists as a language-layer contract only; not implemented. |
| [ ] | CAP-INT-002 | Ambient companion | PLANNED | LOW |  | CAP-INT-001 |  |  | Requires privacy controls (RSK-011). |
| [ ] | CAP-INT-003 | Wake phrase | PLANNED | LOW |  | CAP-INT-001 |  |  |  |
| [ ] | CAP-INT-004 | Quiet / sleep mode | PLANNED | LOW |  | CAP-INT-002 |  |  |  |
| [ ] | CAP-INT-005 | Mobile / laptop interaction | PLANNED | LOW |  |  |  |  | The web UI is responsive (runtime-validated viewports); no device clients or session continuity. |

## Long Term (LT)

| Done | ID | Capability | Status | Priority | Evidence | Depends on | Backlog | Gaps | Notes |
|---|---|---|---|---|---|---|---|---|---|
| [ ] | CAP-LT-001 | Device integration | DEFERRED | LOW |  |  |  |  | Deferred until software maturity and a dedicated safety architecture exist. |
| [ ] | CAP-LT-002 | Robotics | DEFERRED | LOW |  | CAP-LT-001 |  |  | Original roadmap Phase 8; requires a dedicated physical safety architecture. |
