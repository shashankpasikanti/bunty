# BUNTY Master Roadmap

Status: CANONICAL ROADMAP
Last updated: 2026-10-08

This is the one roadmap for BUNTY. It is a projection of evidence held elsewhere: it does not hold capability status, backlog items or current state itself, it points to the single source of truth for each.

## Sources of truth

| Domain | Single source of truth |
|---|---|
| Current runtime state and evidence IDs | [`docs/status/BUNTY_CURRENT_STATE.md`](../status/BUNTY_CURRENT_STATE.md) / [`.json`](../status/BUNTY_CURRENT_STATE.json) |
| Capability status | [`BUNTY_CAPABILITY_REGISTRY.md`](BUNTY_CAPABILITY_REGISTRY.md) / [`.json`](BUNTY_CAPABILITY_REGISTRY.json) |
| Work items | [`BUNTY_BACKLOG.md`](BUNTY_BACKLOG.md) / [`.json`](BUNTY_BACKLOG.json) |
| Gaps | [`BUNTY_GAP_REGISTER.md`](BUNTY_GAP_REGISTER.md) / [`.json`](BUNTY_GAP_REGISTER.json) |
| Lessons | [`BUNTY_LESSONS_LEARNED.md`](BUNTY_LESSONS_LEARNED.md) / [`.json`](BUNTY_LESSONS_LEARNED.json) |
| Decisions | [`BUNTY_DECISION_LOG.md`](BUNTY_DECISION_LOG.md) |
| Portfolio projects | [`BUNTY_PROJECT_REGISTRY.md`](BUNTY_PROJECT_REGISTRY.md) / [`.json`](BUNTY_PROJECT_REGISTRY.json) |
| Risks | [`docs/project/31_RISK_REGISTER.md`](../project/31_RISK_REGISTER.md) |
| Phase 5 architecture | [`docs/self-improvement/`](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md), [`docs/agents/`](../agents/BUNTY_AGENT_ARCHITECTURE.md), [`docs/projects/`](../projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md) |
| Agent roles | [`docs/agents/BUNTY_ROLE_REGISTRY.json`](../agents/BUNTY_ROLE_REGISTRY.json) |
| Frozen baselines | [`docs/status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md`](../status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md) |

When two documents disagree, precedence is: current runtime evidence, then test results, then source code, then the current-state document, then historical reports. Historical reports are never edited to agree; the newer evidence is recorded alongside them.

The older documents [`docs/project/29_PHASED_IMPLEMENTATION_ROADMAP.md`](../project/29_PHASED_IMPLEMENTATION_ROADMAP.md), [`docs/project/32_CURRENT_STATUS_AND_NEXT_ACTION.md`](../project/32_CURRENT_STATUS_AND_NEXT_ACTION.md), [`docs/audit/BUNTY_DEEPENING_BACKLOG.md`](../audit/BUNTY_DEEPENING_BACKLOG.md) and [`docs/audit/BUNTY_CAPABILITY_MATURITY_MATRIX.md`](../audit/BUNTY_CAPABILITY_MATURITY_MATRIX.md) are kept as historical records and point here.

## Status model

| Status | Meaning |
|---|---|
| PLANNED | Wanted; no work started. |
| READY | Prerequisites met; can start when approved. |
| IN_PROGRESS | Work under way. |
| PARTIAL | Some of the capability exists; known parts missing. |
| BLOCKED | Cannot progress until a named blocker is cleared. |
| GATED | Deliberately held behind a readiness gate (for example LIVE_EXTERNAL_DATA_READY = NO). |
| IMPLEMENTED | Code and tests exist; not yet proven in governed or production use. |
| PROVEN | Exercised end to end with recorded evidence IDs. |
| COMPLETE | Proven and nothing further is planned. |
| DEFERRED | Intentionally postponed. |
| REJECTED | Decided against; kept for the record. |

Only PROVEN and COMPLETE get a check mark. PROVEN must cite evidence IDs. Code existing, or a model saying it is done, is never enough for PROVEN.

### Verification level (NO_FALSE_DONE)

(DEC-025.) Next to STATUS, every capability carries a `VERIFICATION_LEVEL`: `NONE` → `IMPLEMENTED` → `SUBSYSTEM_VERIFIED` → `INTEGRATION_VERIFIED` → `FULL_REGRESSION_VERIFIED` → `SECURITY_VERIFIED` → `END_TO_END_CERTIFIED` → `PROVEN`. Each level needs its own evidence and every level below it. STATUS PROVEN or COMPLETE needs VERIFICATION_LEVEL PROVEN. A check or remediation may be reported PASS; a capability is reported DONE only at VERIFICATION_LEVEL PROVEN. Existing entries were backfilled conservatively (PROVEN or COMPLETE to PROVEN, IMPLEMENTED to IMPLEMENTED, everything else to NONE).

### Umbrella capability IDs

(DEC-027.) Existing capability IDs stay as parents. Phase 5 fine-grained capabilities are children that name their parent in `PARENT` (for example CAP-ERR-001 under CAP-SI-001). No ID is renamed or removed.

## Phase numbering

The original plan in document 29 numbered phases differently from the delivered work. This table maps one to the other so older references still resolve.

| Original plan (doc 29) | What was delivered under that number | Where it now lives |
|---|---|---|
| Phase 0 Audit and Freeze | Phase 0 | Done (historical) |
| Phase 1 Core + one engineering mission | Phase 1 | Done (historical) |
| Phase 2 Reliability + Knowledge | Phase 2A to 2E | RAG, OPS and UX areas |
| Phase 3 Radar + Autonomous R&D | Phase 3 readiness gate only (BDB-001) | CAP-RES-001, CAP-RES-002 (GATED) |
| Phase 4 Business Skills | Delivered Phase 4 is Controlled Self-Development (BSD-001 to BSD-012), CLOSED with BSD-012 = PASS | Self Development area; business skills move to the Productivity area |
| Phase 5 Process Intelligence | Phase 5 Self-Improvement Intelligence and Agent Orchestration: FIRST SLICE IMPLEMENTED (P5-001 to P5-005, SECURITY_VERIFIED; not complete) | SI area CAP-SI-001 to CAP-SI-009 as umbrellas, with children in the ERR, MEM, GAP, PRI, PI, AGT and MSN areas; design in [`docs/self-improvement/PHASE_5_SELF_IMPROVEMENT.md`](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md) |
| Phase 6 Multilingual + Cross-device | Not started | CAP-INT-005 |
| Phase 7 Multimodal / Ambient | Not started | Multimodal and Future Interaction areas |
| Phase 8 Physical AI / Robotics | Not started | CAP-LT-001, CAP-LT-002 (DEFERRED) |

From now on the roadmap is organised by capability area, not by phase number.

## Current position

As of 2026-10-08, from [`BUNTY_CURRENT_STATE.md`](../status/BUNTY_CURRENT_STATE.md):

| Item | Value |
|---|---|
| REM-008 | PASS (566d1cd) |
| REM-009 | PASS (b109c04) |
| BSD-012 | PASS (Phase 4 CLOSED) |
| BSD-012 Runs 1 to 4 | FAIL (historical, unchanged) |
| BSD-012 Run 5 | ACCEPTED (historical): WORK-19817FDC23BEE0A168, APP-6D4567D7819F1E6107, commit 6537ac49cd5745a253cb6ba99622d52f42c0d4b2 |
| FIRST_GOVERNED_SELF_BUILD | ACHIEVED |
| RUN5_BRANCH_UNMERGED | YES (bunty/accepted/WORK-19817FDC23BEE0A168) |
| FINAL CERTIFICATION ATTEMPT 1 | FAIL (historical): WORK-179DFE6DBCC3695971, acceptance-test evidence scope contamination (code and model correct) |
| REM-010A Acceptance-test evidence scope isolation | PASS (closure audit PASS, NO_FALSE_DONE_GATE PASS) |
| FINAL CERTIFICATION ATTEMPT 2 | PASS / ACCEPTED: WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, commit cb64c4d34c0b948c8a4323674e527c093f1084f6 |
| FINAL_SELF_BUILD_CERTIFICATION | PASS (FINAL_CERTIFICATION_ACCEPTED = YES) |
| SELF_BUILD_READY | YES |
| CERT_BRANCH_UNMERGED | YES (bunty/accepted/WORK-8C4C7C73CE2C9D0CFE) |
| MERGED_TO_MAIN | NO |
| Governed Self Development (CAP-SD-001) | PROVEN |
| Self-Build Certification (CAP-SD-004) | PROVEN |
| REM-010 Repair Feedback / Retry Intelligence | PLANNED, priority HIGH, certification blocker NO, autonomous repair maturity blocker YES |
| Phase 5 Self-Improvement Intelligence | FIRST SLICE IMPLEMENTED (not complete) |
| Phase 5 first implementation slice | CAP-ERR-001, CAP-ERR-002, CAP-MEM-FAIL-001, CAP-MSN-001, CAP-AGT-001, CAP-AGT-002: IMPLEMENTED, VERIFICATION_LEVEL SECURITY_VERIFIED (not END_TO_END_CERTIFIED; DEC-029) |
| CONTINUE controller | `node scripts/bunty.mjs continue`: advisory, PRJ-BUNTY only, stops for human approval, executes only through `scripts/self-dev.mjs` (DEC-030); CAP-PRI-005 and CAP-MSN-002 PARTIAL |
| Phase 5 engine execution | Enabled by P5-011 (DEC-031) for eligible capabilities in `services/self-development/src/phase5/capabilities/` only, through a scope grant recorded at human mission approval; GAP-027 CLOSED |
| NO_FALSE_DONE | Permanent rule (DEC-025); VERIFICATION_LEVEL recorded per capability |
| LIVE_EXTERNAL_DATA_READY | NO |
| Jev | SHADOW_ONLY, authority NONE |

## Capability areas

Status per capability is in the [capability registry](BUNTY_CAPABILITY_REGISTRY.md); this list only names the areas and their order.

| Area | Capabilities | Direction |
|---|---|---|
| Self Development (SD) | CAP-SD-001 to CAP-SD-008 | Governed self-build is certified. Next is REM-010 repair intelligence. |
| Self-Improvement Intelligence (SI) | CAP-SI-001 to CAP-SI-009 | Umbrellas for error intelligence, failure memory, capability registry, gap engine, priority engine, process intelligence, adaptive resources, checkpoint/resume, anti-thrashing. |
| Error Intelligence (ERR) | CAP-ERR-001 to CAP-ERR-005 (parent CAP-SI-001) | Failure classes and layers, incident registry, root-cause evidence, recovery recommendation, retry safety. [Design](../self-improvement/ERROR_INTELLIGENCE.md). |
| Failure Memory (MEM) | CAP-MEM-FAIL-001 to CAP-MEM-FAIL-003 (parent CAP-SI-002) | Failure patterns from verified lessons, retrieval, applicability validation. [Design](../self-improvement/FAILURE_MEMORY.md). |
| Capability and Gap Engine (GAP) | CAP-GAP-001 (parent CAP-SI-003), CAP-GAP-002 to CAP-GAP-004 (parent CAP-SI-004) | Registry runtime, gap detection, dependency resolution, evidence-based status update. [Design](../self-improvement/GAP_PRIORITY_ENGINE.md). |
| Priority Engine (PRI) | CAP-PRI-001 to CAP-PRI-005 (parent CAP-SI-005) | Scoring, revenue, risk and dependency priority, next mission recommendation. [Design](../self-improvement/GAP_PRIORITY_ENGINE.md). |
| Process Intelligence (PI) | CAP-PI-001 to CAP-PI-004 (parent CAP-SI-006) | Process events, bottlenecks, repeated failures, improvement recommendations. [Design](../self-improvement/PROCESS_INTELLIGENCE.md). |
| Agent Foundation (AGT) | CAP-AGT-001 to CAP-AGT-012 | Agent registry, roles and permissions, isolation, tool and model policy, handoff, review separation, audit, checkpoint, budgets, health. Designed only. [Design](../agents/BUNTY_AGENT_ARCHITECTURE.md). |
| Mission Model (MSN) | CAP-MSN-001, CAP-MSN-002 | Mission contract and lifecycle. [Design](../agents/BUNTY_MISSION_CONTRACT.md). |
| Research (RES) | CAP-RES-001 to CAP-RES-004 | Technology Radar and Autonomous R&D stay GATED until the Phase 3 readiness gate opens. |
| Models (MOD) | CAP-MOD-001 to CAP-MOD-004 | Tiering runtime, local Ollama routing, evidence-based escalation. |
| Knowledge / RAG (RAG) | CAP-RAG-001 to CAP-RAG-010 | Richer ingestion formats, full provenance lifecycle, multimodal retrieval later. |
| External Systems (EXT) | CAP-EXT-001 to CAP-EXT-003 | Production identity first; connectors stay gated. |
| Operations (OPS) | CAP-OPS-001 to CAP-OPS-005, plus 12 worker children (CAP-OPS-WORKER-001 to CAP-OPS-SOAK-001) | Workers, remote backup, restore drills, isolation. Worker lifecycle and 24x7 operations: [design](../agents/BUNTY_WORKER_LIFECYCLE.md). |
| Multi-Project (MP) | CAP-MP-001 to CAP-MP-008 | Project registry, isolation, governed reuse, portfolio health, dependencies, project local `.bunty/` state, central and local state sync, project resume / continue. [Design](../projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md). |
| UI / UX (UX) | CAP-UX-001 to CAP-UX-009 | Live status, approval center, dashboards, audits, visual regression, design system intelligence. |
| Productivity (PROD) | CAP-PROD-001 to CAP-PROD-008 | Office documents, PDFs, images, artifact versioning and provenance. |
| Multimodal (MM) | CAP-MM-001 to CAP-MM-003 | Image, audio, video understanding. |
| Future Interaction (INT) | CAP-INT-001 to CAP-INT-005 | Voice, ambient companion, wake phrase, quiet mode, mobile/laptop. |
| Long Term (LT) | CAP-LT-001 to CAP-LT-002 | Device integration and robotics, DEFERRED. |

## Sequence

1. Phase 5 Self-Improvement Intelligence. The architecture is defined (P5-ARCH) and the first slice is implemented; the order is:
   1. First slice, IMPLEMENTED: failure classification (CAP-ERR-001), incident registry with read-only BSD-012 backfill (CAP-ERR-002), failure pattern registry (CAP-MEM-FAIL-001), mission contract (CAP-MSN-001), agent registry and role schemas (CAP-AGT-001, CAP-AGT-002), plus the CONTINUE controller. Backlog P5-001 to P5-005.
   - P5-011, IMPLEMENTED (DEC-031): the engine may build eligible later Phase 5 items in `services/self-development/src/phase5/capabilities/` through a mission scope grant; governance code stays protected (GAP-027 closed).
   2. Gap and priority engine runtime (CAP-GAP-001 to CAP-GAP-004, CAP-PRI-001 to CAP-PRI-005).
   3. Process intelligence mining (CAP-PI-001 to CAP-PI-004).
   4. Mission lifecycle and checkpointing (CAP-MSN-002, CAP-OPS-CHK-001); project local state (CAP-MP-006), then central and local state sync (CAP-MP-007) and project resume / continue (CAP-MP-008).
   5. Workers and 24x7 operations (CAP-OPS-WORKER-001 and siblings), only after missions, incidents, checkpoints and resource evidence (GAP-004) exist.
2. REM-010 repair feedback / retry intelligence (CAP-SD-003), PLANNED / HIGH. It needs an approved frozen-executor change.
3. Each accepted self-build branch is merged only by its own human decision.
4. Read-only audits of the portfolio projects in the focus order of the [project registry](BUNTY_PROJECT_REGISTRY.md), following the revenue priority policy below.
5. Open production blockers in the [gap register](BUNTY_GAP_REGISTER.md) (identity, RAG drift, remote backup, sandbox coverage) before any live external data.
6. Later areas (Productivity, Multimodal, Future Interaction) once the above have evidence. Long Term stays DEFERRED.

The sequence is a recommendation; each step still needs its own mission and, where required, human approval.

## Revenue priority policy

(DEC-020.) Finishing existing products and making them revenue-ready comes before speculative new BUNTY capabilities, unless a missing BUNTY capability blocks safe or reliable delivery.

Existing products follow this path: AUDIT → identify gaps → prioritize → surgical improvement → regression and security → demo / client readiness. Existing projects are never rewritten automatically because BUNTY has a newer architecture.

Portfolio focus after certification: Project Connect, ADE, Archaeon, SEO AI, Smart Recruitment AI, AI Digital Marketing. Revenue readiness stays UNKNOWN for each until an audit produces evidence; no scores are invented.

## Governed update cycle

(DEC-023.) Every change to capability state goes through:

1. Mission created
2. Implementation
3. Tests
4. Security check
5. Verification
6. Independent review
7. Human approval where required
8. Evidence stored
9. Capability state updated in the registry
10. Roadmap projection updated
11. Dependencies recalculated
12. Next mission recommended

No capability goes from PLANNED to PROVEN without evidence. Historical failures are never erased.

### Lesson cycle

ERROR / INCIDENT → root-cause evidence → remediation → verification → LESSON_ID → reusable failure pattern.

This is operational and system learning recorded as evidence-linked records in the [lessons register](BUNTY_LESSONS_LEARNED.md). It is not model-weight self-modification.

## Next-Work Engine

Design only; built through CAP-SI-004 (gap engine) and CAP-SI-005 (priority engine).

Inputs:

- current state
- capability registry
- project registry
- backlog
- gap register
- lessons learned
- process intelligence
- security findings
- Technology Radar (when ungated)
- project dependencies
- user priority
- revenue priority
- resource constraints
- cost and risk

These feed the Priority Engine, which produces one Recommended Next Mission with its reasons and the evidence behind them. The recommendation is advisory; it never starts a mission, approves a change or bypasses a gate.

### "BUNTY, continue."

When the user says "BUNTY, continue.", BUNTY answers from the registers, not from memory of the conversation:

| Question | Answered from |
|---|---|
| What was completed last | Current state and backlog |
| Which project is active | Project registry |
| Current mission | Project registry CURRENT_MISSION |
| Blockers | Gap register and backlog |
| Pending approvals | Approval records in current state |
| Recommended next mission, and why | Priority Engine output with cited evidence |

`node scripts/bunty.mjs continue` now answers this from the canonical registries (DEC-030). Today, for PRJ-BUNTY:

- **Last completed work:** P5-016 autonomous run controller (DEC-034, `node scripts/bunty.mjs autopilot`), after the bounded mission slicer (DEC-033) and P5-015 mission to work order compiler (DEC-032). Before those, P5-011 Phase 5 scope authorization (DEC-031), and before that the Phase 5 first implementation slice and CONTINUE controller (P5-001 to P5-005), and before that P5-ARCH and final self-build certification attempt 2, PASS and ACCEPTED (WORK-8C4C7C73CE2C9D0CFE), which closed Phase 4 with BSD-012 = PASS and SELF_BUILD_READY = YES.
- **Active mission:** MSN-BB45E23FF307AD665F (CAP-MSN-002 via P5-008) is APPROVED. Its single 10-criterion draft is superseded by slicing (DEC-033): SLICE-01 (AC-01..AC-05) is ready to run once sliced, SLICE-02 (AC-06..AC-10) waits for SLICE-01, and parent verification is required. WORK-DAB291F572E0BAF399 stays historical (HUMAN_REVIEW_REQUIRED, ACCEPTANCE_CONTRACT_REFUSED, 0 model calls). Not started.
- **Pending decisions:** whether to start CAP-MSN-002 with `node scripts/bunty.mjs autopilot --as USR-<HUMAN>`, and whether to merge bunty/accepted/WORK-8C4C7C73CE2C9D0CFE and bunty/accepted/WORK-19817FDC23BEE0A168.
- **Next recommended work:** CONTINUE selects CAP-MSN-002 (P5-008, mission lifecycle and checkpointing): capability priority MEDIUM, backlog P2, unblocks 11 open capabilities; next best CAP-GAP-001. Its execution path is SELF_DEV_ENGINE; the mission is approved with its P5-011 scope grant. The autopilot (DEC-034) runs it slice by slice and stops at each human gate. REM-010 stays PLANNED / HIGH.

## Cross-project rule

(DEC-021.) Proven lessons and patterns may be reused across projects. Code and data are never copied across project boundaries automatically. Before any reuse, check:

- project isolation
- licensing
- architecture compatibility
- dependency compatibility
- security
- privacy and data restrictions
- performance

## UI/UX evolution rule

(DEC-022.) A UI/UX Technology Radar (CAP-UX-006) may monitor current practice, but projects are not redesigned to follow trends. Every recommendation must consider the project's brand, design system, accessibility, responsive and mobile behaviour, browser compatibility, performance, usability, visual regression risk and business purpose. Each project keeps its own identity.
