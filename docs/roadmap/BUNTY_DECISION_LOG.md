# BUNTY Decision Log

Status: CANONICAL DECISION INDEX
Last updated: 2026-10-08

This is the single index of BUNTY decisions. DEC-001 to DEC-016 and DEC-OPEN-001 to DEC-OPEN-005 keep their original wording in [`docs/project/phase-0/20_DECISION_LOG.md`](../project/phase-0/20_DECISION_LOG.md); architecture decision records stay in [`docs/adr/`](../adr/). New decisions are added here only. Decisions are never deleted: a reversed decision is marked SUPERSEDED with the ID that replaces it.

## Index of existing decisions

| ID | Decision | Status | Source |
|---|---|---|---|
| DEC-001 | TypeScript-first | ACCEPTED | Phase 0 decision log |
| DEC-002 | Next.js/React UI | ACCEPTED | Phase 0 decision log |
| DEC-003 | NestJS control plane | ACCEPTED | Phase 0 decision log |
| DEC-004 | PostgreSQL authoritative DB | ACCEPTED | Phase 0 decision log |
| DEC-005 | pgvector initial vector store | ACCEPTED | Phase 0 decision log |
| DEC-006 | Modular monolith first | ACCEPTED | Phase 0 decision log |
| DEC-007 | Docker sandbox | ACCEPTED | Phase 0 decision log |
| DEC-008 | Playwright QA | ACCEPTED | Phase 0 decision log |
| DEC-009 | Provider-neutral model abstraction | ACCEPTED | Phase 0 decision log |
| DEC-010 | Official MCP SDK behind Tool Gateway | ACCEPTED | Phase 0 decision log |
| DEC-011 | Deterministic code owns authz, state, approvals and invariants | ACCEPTED | Phase 0 decision log |
| DEC-012 | Version prompts, models, harnesses, skills and policies | ACCEPTED | Phase 0 decision log |
| DEC-013 | No Redis/Temporal/Kafka/Kubernetes in Phase 1 | ACCEPTED | Phase 0 decision log |
| DEC-014 | No graph DB in Phase 1 | ACCEPTED | Phase 0 decision log |
| DEC-015 | Process events from day one | ACCEPTED | Phase 0 decision log |
| DEC-016 | Phase 1 not ready until manual review | ACCEPTED | Phase 0 decision log |
| DEC-OPEN-001 to DEC-OPEN-005 | ORM tool, model providers, sandbox policy, first-mission tool allow-list, governance owners | OPEN as recorded in Phase 0 | Phase 0 decision log |
| ADR-0001 | Phase 1 stack | ACCEPTED | [`docs/adr/ADR-0001-phase-1-stack.md`](../adr/ADR-0001-phase-1-stack.md) |
| ADR-0002 | Phase 1B database tooling | ACCEPTED | [`docs/adr/ADR-0002-phase-1b-database-tooling.md`](../adr/ADR-0002-phase-1b-database-tooling.md) |

## New decisions

| ID | Decision | Rationale | Consequence | Evidence |
|---|---|---|---|---|
| DEC-017 | Frozen baselines: executor and readability files listed in the freeze record are changed only through an explicitly approved, single-purpose change | Prevents BUNTY from weakening the code that governs it | Each approval covers one change and is used up when committed; the executor is re-frozen afterwards | [Freeze record](../status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md) |
| DEC-018 | REM-005 staged validation approved as a frozen executor change | The single-command Docker baseline could not fit the runtime budget (BSD-012 Run 2) | Sharded regression and baseline attestation; approval used | REM-005 commits a507ca1, 93c05cf, 12d6f57 |
| DEC-019 | The Work Order is the only authority for acceptance criterion IDs (REM-009) | Two numbering authorities caused shifted IDs in Run 5 | Executor carries IDs verbatim and refuses invalid contracts; approval used | b109c04 |
| DEC-020 | Revenue priority: finishing and making existing products revenue-ready comes before speculative new capabilities, unless a missing BUNTY capability blocks safe or reliable delivery | Delivered value matters more than capability breadth | Existing products follow audit, gaps, prioritize, surgical improvement, regression/security, demo/client readiness; no automatic rewrites | [Master roadmap](BUNTY_MASTER_ROADMAP.md#revenue-priority-policy) |
| DEC-021 | Cross-project reuse covers proven lessons and patterns only; code and data are never copied across project boundaries automatically | Protects project isolation, licensing, privacy and security | Every reuse is checked for isolation, licensing, architecture and dependency compatibility, security, privacy/data restrictions and performance | [Master roadmap](BUNTY_MASTER_ROADMAP.md#cross-project-rule) |
| DEC-022 | UI/UX evolution: a UI/UX radar may monitor practices, but projects are not redesigned to follow trends | Each project's brand and users come first | Recommendations must consider brand, design system, accessibility, responsive/mobile, browser compatibility, performance, usability, visual regression and business purpose | [Master roadmap](BUNTY_MASTER_ROADMAP.md#uiux-evolution-rule) |
| DEC-023 | Governed state updates: capability status changes only through the governed update cycle, with evidence; historical failures are never erased | Keeps the roadmap an evidence projection, not a wish list | No PLANNED to PROVEN without evidence IDs; status changes record evidence and date | [Master roadmap](BUNTY_MASTER_ROADMAP.md#governed-update-cycle) |
| DEC-024 | Jev stays SHADOW_ONLY with authority NONE | Jev has no approval or execution authority | Jev cannot approve, merge, or change capability state | [Current state](../status/BUNTY_CURRENT_STATE.md) |
| DEC-025 | NO_FALSE_DONE is a permanent rule: every capability carries a VERIFICATION_LEVEL (NONE, IMPLEMENTED, SUBSYSTEM_VERIFIED, INTEGRATION_VERIFIED, FULL_REGRESSION_VERIFIED, SECURITY_VERIFIED, END_TO_END_CERTIFIED, PROVEN) separate from STATUS | A local PASS was repeatedly mistaken for completion (BSD-012 Run 5, certification attempt 1; LESSON-013) | Each level needs its own evidence and every level below it; STATUS PROVEN or COMPLETE needs VERIFICATION_LEVEL PROVEN; "DONE" is reported only at PROVEN; the STATUS model is unchanged | [Phase 5](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md) |
| DEC-026 | Business priority for the next stage applies DEC-020 with the portfolio order Project Connect, ADE, Archaeon, SEO AI, Smart Recruitment AI, Digital Marketing | Existing products need completion and revenue readiness more than new BUNTY capabilities | New BUNTY capability work goes first only when a missing capability blocks safe delivery; no readiness percentage is recorded without an audit | [Phase 5](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md) |
| DEC-027 | Umbrella capability IDs: existing capability IDs stay as parents and Phase 5 fine-grained capabilities are children with a PARENT field | Avoids renumbering and duplicate meanings for overlapping capabilities | No ID is renamed or removed; PARENT must name an existing capability or be null | [Capability registry](BUNTY_CAPABILITY_REGISTRY.md) |
| DEC-028 | The project repository's `.bunty/` state is the detailed local truth; the BUNTY Project Registry is the portfolio-level summary. Cross-project reuse follows DEC-021 with recorded licensing, security, privacy, architecture, dependency and performance checks | Keeps project state isolated and the registry small and accurate | No cross-project writes; reuse is a mission in the target project; local state wins for detail | [Multi-project architecture](../projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md) |
| DEC-029 | Phase 5 governance code (failure classification, incidents, failure patterns, missions, roles, agents, CONTINUE) lives in `services/self-development/src/phase5/` and is protected by the SELF-DEV boundary rule; its tests are protected as `tests/p5a-` | BUNTY must not be able to weaken its own mission, incident and approval rules; no unprotected in-scope home exists (GAP-027, LESSON-014) | The slice is written manually and verified by regression and security, never END_TO_END_CERTIFIED by the engine; engine-built Phase 5 work needs the approved scope change P5-011 | [Phase 5](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md) |
| DEC-030 | "BUNTY, continue." (`node scripts/bunty.mjs continue`) is advisory: it selects one PRJ-BUNTY mission from the canonical registries, persists it and stops for human approval; execution goes only through the certified self-development engine (`scripts/self-dev.mjs` plan, run, decide) | One coding engine, one approval path; no second CLI architecture and no autonomous execution | No auto-approval, auto-execution or auto-merge; ties stop as AMBIGUOUS; the controller never writes registry status; only PRJ-BUNTY | [Phase 5](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md) |
| DEC-031 | P5-011 approved frozen exception and Phase 5 scope authorization: exactly one entry, `services/self-development/src/phase5/capabilities/`, is added to the frozen executor feature scope (`project-registry.ts`). That folder stays SELF-DEV protected and opens only for a work order that names a human-approved PRJ-BUNTY mission whose eligible capability received a scope grant at approval (`services/self-development/src/scope-authorization.ts`) | The certified engine could not build any Phase 5 mission (GAP-027); a mission must not gain permission merely because it belongs to Phase 5 | Path-aware, mission-aware, fail closed: the policy is a frozen code constant in protected code; scope is fixed by hash at human approval and cannot change during execution; governance, executor, auth/security, secrets, approval policy and the CONTINUE policy file stay protected; human work-order decision and no auto-merge unchanged; FROZEN_PATHS unchanged (LESSON-015) | [Phase 5](../self-improvement/PHASE_5_SELF_IMPROVEMENT.md) |
