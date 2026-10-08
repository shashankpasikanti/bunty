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

## Phase numbering

The original plan in document 29 numbered phases differently from the delivered work. This table maps one to the other so older references still resolve.

| Original plan (doc 29) | What was delivered under that number | Where it now lives |
|---|---|---|
| Phase 0 Audit and Freeze | Phase 0 | Done (historical) |
| Phase 1 Core + one engineering mission | Phase 1 | Done (historical) |
| Phase 2 Reliability + Knowledge | Phase 2A to 2E | RAG, OPS and UX areas |
| Phase 3 Radar + Autonomous R&D | Phase 3 readiness gate only (BDB-001) | CAP-RES-001, CAP-RES-002 (GATED) |
| Phase 4 Business Skills | Delivered Phase 4 is Controlled Self-Development (BSD-001 to BSD-012), CLOSED with BSD-012 = PASS | Self Development area; business skills move to the Productivity area |
| Phase 5 Process Intelligence | Phase 5 Self-Improvement Intelligence: READY (not started) | Self-Improvement Intelligence area, CAP-SI-001 to CAP-SI-009 (process intelligence is CAP-SI-006) |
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
| Phase 5 Self-Improvement Intelligence | READY |
| LIVE_EXTERNAL_DATA_READY | NO |
| Jev | SHADOW_ONLY, authority NONE |

## Capability areas

Status per capability is in the [capability registry](BUNTY_CAPABILITY_REGISTRY.md); this list only names the areas and their order.

| Area | Capabilities | Direction |
|---|---|---|
| Self Development (SD) | CAP-SD-001 to CAP-SD-008 | Governed self-build is certified. Next is REM-010 repair intelligence. |
| Self-Improvement Intelligence (SI) | CAP-SI-001 to CAP-SI-009 | Error intelligence, failure memory, capability registry, gap engine, priority engine, process intelligence, adaptive resources, checkpoint/resume, anti-thrashing. |
| Research (RES) | CAP-RES-001 to CAP-RES-004 | Technology Radar and Autonomous R&D stay GATED until the Phase 3 readiness gate opens. |
| Models (MOD) | CAP-MOD-001 to CAP-MOD-004 | Tiering runtime, local Ollama routing, evidence-based escalation. |
| Knowledge / RAG (RAG) | CAP-RAG-001 to CAP-RAG-010 | Richer ingestion formats, full provenance lifecycle, multimodal retrieval later. |
| External Systems (EXT) | CAP-EXT-001 to CAP-EXT-003 | Production identity first; connectors stay gated. |
| Operations (OPS) | CAP-OPS-001 to CAP-OPS-005 | Workers, remote backup, restore drills, isolation. |
| Multi-Project (MP) | CAP-MP-001 to CAP-MP-005 | Project registry, isolation, governed reuse, portfolio health, dependencies. |
| UI / UX (UX) | CAP-UX-001 to CAP-UX-009 | Live status, approval center, dashboards, audits, visual regression, design system intelligence. |
| Productivity (PROD) | CAP-PROD-001 to CAP-PROD-008 | Office documents, PDFs, images, artifact versioning and provenance. |
| Multimodal (MM) | CAP-MM-001 to CAP-MM-003 | Image, audio, video understanding. |
| Future Interaction (INT) | CAP-INT-001 to CAP-INT-005 | Voice, ambient companion, wake phrase, quiet mode, mobile/laptop. |
| Long Term (LT) | CAP-LT-001 to CAP-LT-002 | Device integration and robotics, DEFERRED. |

## Sequence

1. Phase 5 Self-Improvement Intelligence foundation, in this order:
   1. Error Intelligence (CAP-SI-001)
   2. Failure Memory (CAP-SI-002)
   3. Capability / Gap Engine (CAP-SI-003, CAP-SI-004)
   4. Priority Engine (CAP-SI-005)
   5. Process Intelligence (CAP-SI-006)
   6. The project audit / multi-project orchestration foundation (CAP-MP-001)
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

Today, without the Priority Engine, the answer for PRJ-BUNTY is:

- **Last completed work:** final self-build certification attempt 2, PASS and ACCEPTED (WORK-8C4C7C73CE2C9D0CFE). With it, BSD-012 = PASS, SELF_BUILD_READY = YES and Phase 4 is closed.
- **Active mission:** none.
- **Pending decisions:** whether to merge the accepted branches, bunty/accepted/WORK-8C4C7C73CE2C9D0CFE and bunty/accepted/WORK-19817FDC23BEE0A168.
- **Next recommended work:** the Phase 5 foundation (Error Intelligence, Failure Memory, Capability / Gap Engine, Priority Engine, Process Intelligence, and the project audit / multi-project orchestration foundation), with REM-010 PLANNED / HIGH.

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
