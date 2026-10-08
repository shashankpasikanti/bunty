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
