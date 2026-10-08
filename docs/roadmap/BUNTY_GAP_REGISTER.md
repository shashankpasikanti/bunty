# BUNTY Gap Register

Status: CANONICAL (rendered from `BUNTY_GAP_REGISTER.json`; edit the JSON and re-render, keeping both identical)
Last updated: 2026-10-08

Known differences between what BUNTY needs and what has been proven. Risks themselves stay in [`docs/project/31_RISK_REGISTER.md`](../project/31_RISK_REGISTER.md).

## Rules

- A gap is a documented difference between a required capability and the evidence that exists. Each gap links to a capability and, where one exists, a backlog item.
- A gap is CLOSED only when the linked capability or backlog item records verifying evidence. Closed gaps are kept, never deleted.

## Gaps

| ID | Gap | Severity | Status | Capabilities | Backlog | Risks | Blocks | Source |
|---|---|---|---|---|---|---|---|---|
| GAP-001 | Repair feedback does not reach the executor's new-feature prompt | HIGH | OPEN | CAP-SD-003 | REM-010 | RSK-008 | Mature autonomous repair loops (not final certification) | REM-009 investigation (featurePrompt has no restrictions parameter) |
| GAP-002 | Final self-build certification not yet passed | HIGH | CLOSED | CAP-SD-004 | BSD-012 | RSK-005 | SELF_BUILD_READY (until certification attempt 2) | docs/status/BUNTY_CURRENT_STATE.md; closed by certification attempt 2 (WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d). Attempt 1 stays FAIL. |
| GAP-003 | Canonical acceptance contract not yet exercised in a governed run | MEDIUM | CLOSED | CAP-SD-002 | REM-009 | RSK-005 | PROVEN status for CAP-SD-002 (until certification attempt 2) | REM-009 (host tests only); closed by the governed certification attempt 2 run (WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B) |
| GAP-004 | REM-005 Docker evidence (Stage 1 and Stage 4 on PRJ-PHASE1000, staged fixture mission) not collected on this host | MEDIUM | OPEN | CAP-SD-006, CAP-SI-007 | REM-005, BNTY-BL-004 |  | Docker-side REM-005 evidence | Current state next action 1; preflight ENVIRONMENT_RESOURCE_BLOCKED (874 MB free vs 2,048 MB) |
| GAP-005 | No production IdP/MFA; production auth mode fails closed | HIGH | OPEN | CAP-EXT-001 | BDB-002 | RSK-004 | Production deployment and live external data | Phase 3 readiness blocking list |
| GAP-006 | RAG provider/model drift, large-corpus reindex and rollback not proven | MEDIUM | OPEN | CAP-RAG-008, CAP-RAG-010 | BDB-003 | RSK-009 | Live external data | BDB-003 (open, not risk-accepted) |
| GAP-007 | No scheduled remote encrypted backup proof | MEDIUM | OPEN | CAP-OPS-003 | BDB-004 |  | Live external data and production | BDB-004 (open, not risk-accepted) |
| GAP-008 | Sandbox hostile-repo and large-repo coverage missing | MEDIUM | OPEN | CAP-OPS-005 | BDB-005 | RSK-002 | Live external data and external actions | BDB-005 (open, not risk-accepted) |
| GAP-009 | No ingestion connector, outbound allow-list, rate limiter or configured authority policy | HIGH | OPEN | CAP-EXT-002, CAP-RES-001, CAP-RES-002 | BDB-001 | RSK-003, RSK-009 | Phase 3 Technology Radar and Autonomous R&D | Phase 3 readiness blocking list |
| GAP-010 | Prompt-injection detection is heuristic and English-only | MEDIUM | OPEN | CAP-RES-004 | BDB-006 | RSK-003 | Live external data | Phase 3 readiness blocking list |
| GAP-011 | Frozen executor prompt blocks lack delimiter escaping | MEDIUM | OPEN | CAP-SD-001 |  | RSK-003 | Untrusted repository content at scale | Phase 3 readiness blocking list; any fix needs an approved frozen change |
| GAP-012 | Nest API auth decisions not persisted; no immutable log sink | MEDIUM | OPEN | CAP-EXT-001 | BDB-008 |  | Production auditability | Phase 3 readiness blocking list |
| GAP-013 | No separation of duties or database row-level security | MEDIUM | OPEN | CAP-OPS-005, CAP-MP-002 |  | RSK-004 | Multi-project production use | Phase 3 readiness blocking list |
| GAP-014 | RAG parsing limited to Markdown and plain text | MEDIUM | OPEN | CAP-RAG-002, CAP-RAG-003, CAP-RAG-004 | BDB-014 |  | Real corpus ingestion | 2026-10-06 maturity matrix (RAG parsing PARTIAL) |
| GAP-015 | No real MCP server compatibility evidence | LOW | OPEN | CAP-EXT-003 | BDB-009 |  | MCP expansion | BDB-009 |
| GAP-016 | Process events recorded but not mined | LOW | OPEN | CAP-SI-006 | BDB-017 |  | Process Intelligence and Priority Engine inputs | BDB-017 |
| GAP-017 | Model tiering is design only | LOW | OPEN | CAP-MOD-001 | BSD-011 | RSK-007 | Cost-aware model routing | BSD-011 design (6cfd3b2) |
| GAP-018 | No automated accessibility audit | LOW | OPEN | CAP-UX-007 | BDB-011 |  | Production UI | BDB-011 |
| GAP-019 | Cross-machine and older-schema restore not proven | MEDIUM | OPEN | CAP-OPS-004 | BDB-016, BDB-020 |  | Production | Current state backup/recovery section |
| GAP-020 | Seven portfolio projects not audited; repository, phase and state UNKNOWN | MEDIUM | OPEN | CAP-MP-001 |  |  | Evidence-based portfolio prioritisation | docs/roadmap/BUNTY_PROJECT_REGISTRY.json |
| GAP-021 | Full-regression test titles contaminated the work order's acceptance-ID namespace | HIGH | CLOSED | CAP-SD-005, CAP-SD-004 | REM-010A | RSK-005 | Final self-build certification (until REM-010A) | Final certification attempt 1 (WORK-179DFE6DBCC3695971, TRUN-6438DB77A321C3BBCD); closed by REM-010A |
| GAP-022 | Failures are not classified or linked as incidents across runs and missions | MEDIUM | OPEN | CAP-SI-001, CAP-ERR-001, CAP-ERR-002 | P5-001, P5-002 | RSK-005, RSK-008 | Failure memory, gap detection and process intelligence | Phase 5 architecture review (P5-ARCH) |
| GAP-023 | Lessons are documentation only; no failure pattern registry or applicability check | MEDIUM | OPEN | CAP-SI-002, CAP-MEM-FAIL-001, CAP-MEM-FAIL-003 | P5-003 | RSK-005 | Safe reuse of lessons | Phase 5 architecture review (P5-ARCH) |
| GAP-024 | No mission contract, agent registry or role model | MEDIUM | OPEN | CAP-MSN-001, CAP-MSN-002, CAP-AGT-001, CAP-AGT-002 | P5-004, P5-005, P5-008 | RSK-002 | Agent orchestration and next-mission recommendation | Phase 5 architecture review (P5-ARCH) |
| GAP-025 | No durable worker, queue, or checkpoint and resume | MEDIUM | OPEN | CAP-OPS-001, CAP-SI-008, CAP-OPS-WORKER-001, CAP-OPS-QUEUE-001, CAP-OPS-CHK-001 | P5-008, P5-009 | RSK-007, RSK-008 | 24x7 operation | Phase 5 architecture review (P5-ARCH) |
| GAP-026 | Capability status and verification level are maintained by hand; no gap or priority engine | LOW | OPEN | CAP-SI-003, CAP-SI-004, CAP-SI-005, CAP-GAP-001, CAP-PRI-005 | P5-006 | RSK-005, RSK-001 | Automatic next-work recommendation | Phase 5 architecture review (P5-ARCH) |
| GAP-027 | No unprotected, in-scope home for Phase 5 code; the certified engine cannot build Phase 5 missions | MEDIUM | CLOSED | CAP-SI-001, CAP-PRI-005 | P5-011 | RSK-005 | Executing Phase 5 missions through the self-development engine | Phase 5 runtime foundation (P5-001 to P5-005); closed by P5-011 (DEC-031): services/self-development/src/phase5/capabilities/ is grantable per approved mission |
