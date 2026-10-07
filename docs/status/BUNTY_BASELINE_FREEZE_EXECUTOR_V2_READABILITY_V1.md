# BUNTY Baseline Freeze: Executor V2 and Record Readability V1

Status: FROZEN_BASELINE
Date: 2026-10-07
Mode: Freeze and checkpoint only; no code changes

## CURRENT_BASELINE

| Baseline | Commit | Full SHA | Tag |
|---|---|---|---|
| BUNTY Engineering Executor V2 | `a4a7d15` | `a4a7d15ab8ceb1d458c28c1f2945d391f0fae014` | `bunty-engineering-executor-v2` |
| BUNTY Record Readability V1 | `f8824a1` | `f8824a124ae63c10261cfc0950d7431bed5e41a4` | `bunty-record-readability-v1` |

`f8824a1` sits directly on top of `a4a7d15`. All earlier tags (`bunty-controlled-foundation-baseline` through `bunty-self-engineering-v1`) are preserved unchanged.

## FROZEN_CAPABILITIES

Engineering Executor V2 (`a4a7d15`):

- Mission classification for supervised engineering missions.
- Change budget enforcement for patch size and scope.
- Acceptance criteria evaluation per mission.
- Test-integrity guard: test files are not weakened or deleted to make missions pass.
- Feature patch generation and feature verifier.
- Mission history and error registry.
- Project registry and inspector for registered supervised workspaces.
- Feature, golden and self mission scripts.
- Mission view surfacing executor V2 state in the web UI.

Record Readability V1 (`f8824a1`):

- Human-readable presentation of Evidence, Knowledge and Memory records in Ops record detail.
- Shared `record-presentation` formatter exported from `packages/ui`.

## FREEZE_RULE

Do not refactor or revisit the areas below without one of:

1. A reproduced defect: a failing test or documented reproduction steps against the frozen baseline.
2. An explicitly approved new phase that names these areas in scope.

Protected paths:

- `services/engineering-executor/src/**`
- `scripts/executor-feature-missions.mjs`, `scripts/executor-golden-missions.mjs`, `scripts/executor-self-missions.mjs`
- `apps/web/app/mission-view.tsx`
- `packages/ui/src/mission-control.ts`
- `packages/ui/src/record-presentation.ts`
- `apps/web/app/record-detail.tsx`
- `tests/executor-v2.test.ts`, `tests/executor-security.test.ts`, `tests/record-presentation.test.ts`

All current tests and tags must be preserved. Tags are never moved or deleted.

## Reproduced-defect exceptions

Changes to protected paths made under the freeze rule. Each defect was reproduced against the frozen baseline before the fix (BDB-002, 2026-10-07; repro output recorded in [BDB_002_E2E_AUTH_RBAC_AUDIT.md](../security/BDB_002_E2E_AUTH_RBAC_AUDIT.md)).

| Defect | File | Reproduction | Fix | Proving test |
|---|---|---|---|---|
| Mission owner was always `USR-DEVELOPMENT`; project scope came from the client `projectId` | `packages/ui/src/mission-control.ts` | `submitMissionCommand(..., { principal: outsider })` produced `owner=USR-DEVELOPMENT`; `resolveMissionPrincipal("PRJ-ANYCLIENTVALUE")` granted that project | `submitMissionCommand` accepts an optional authenticated `principal`; the existing `BuntyCore` `COMMAND_SUBMIT` check then enforces project scope | `h1f user/session identity…`, `h1f project isolation…` |
| `lookupRecord` ignored its `principal` and returned DENIED records | `packages/ui/src/mission-control.ts` | `lookupRecord(id, [denied], principal)` returned the DENIED record | Returns `undefined` when a principal is supplied and the record is not authorized | `h1f data access…` |
| Record page fell back to the latest mission of any user | `apps/web/app/record-detail.tsx` | `readLatestMission()` had no principal filter, so another user's mission rendered | Uses `handleRecordLookup` (authenticated, owner/tenant/project/role checked); unauthenticated requests render `AuthRequired` | `h1f mission ownership…`, `h1f role enforcement…` |

Not changed: `services/engineering-executor/src/tools.ts` mints delegated authority from the executor principal, so the delegation check cannot add restriction. No escalation was reproducible because the executor principal is now the mission owner scoped to the single mission project with `DEVELOPER` role; recorded as a known limitation in the BDB-002 audit.

## KNOWN_LIMITATIONS

Tracked as backlog only in [BUNTY_DEEPENING_BACKLOG.md](../audit/BUNTY_DEEPENING_BACKLOG.md#bunty-post-executor-v2-backlog):

- BNTY-BL-001: chunks beyond the first 8 are not materialized or linked.
- BNTY-BL-002: memory provenance does not resolve readable source names.
- BNTY-BL-003: Run, Task, Trace and Approval records lack deep plain-English interpretation.
- BNTY-BL-004: developer workstation and resource performance is not addressed.

## NEXT_PHASE_CANDIDATES

Candidates only. None is selected or approved.

- BNTY-BL-001 to BNTY-BL-004 (above).
- BDB-001: Phase 3 readiness gate for live external ingestion.
- BDB-002: end-to-end auth/RBAC across API, UI and data access.
- BDB-006: hostile external evidence red-team fixtures.

## NO_REGRESSION_STATUS

Verified 2026-10-07 against `f8824a1` with docs-only changes.

| Check | Result |
|---|---|
| `npm run check` (typecheck + test + security) | PASS, exit 0 |
| `npm run typecheck` | PASS |
| `npm run test` | PASS: 20/20 test files; 217/217 node:test cases across 19 files, 0 fail, 0 skipped; `phase1b-gateway` passes with its own reporter |
| `tests/executor-v2.test.ts` | PASS |
| `tests/executor-security.test.ts` | PASS |
| `tests/record-presentation.test.ts` | PASS |
| `npm run security` | PASS |
| Tags | All 10 tags present; `bunty-engineering-executor-v2` and `bunty-record-readability-v1` unchanged |
| Source/test changes | None; only `docs/` files changed by the freeze |
