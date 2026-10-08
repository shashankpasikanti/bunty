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

## Approved frozen change: REM-005 staged validation (2026-10-07)

This is not a defect fix. It was explicitly approved by the human (`full_rem005`) after BSD-012 Run 2 failed. In that run, the executor baseline's single `npm test` command hit the 10-minute timeout in Docker. The approval was limited to 6 named files. Five changed: `services/engineering-executor/src/types.ts`, `test-runner.ts`, `tools.ts`, `executor.ts` and `feature-verifier.ts`. The `index.ts` file needed no change.

- **What changed.**
  - New optional `ExecutorDeps.validation` (`StagedValidation`), `ExecutorToolbox.runShards` (prepare once, then one command per test file with its own timeout, each passing the profile allow-list), `mergeShardRecords`, and an optional `TestRunRecord.shards`.
  - With a validation plan, the feature mission's baseline, per-attempt regression and verifier regression run the selected shards.
  - The verifier compares per-file counts and labels a targeted regression honestly: the `FULL_REGRESSION` criterion is `NOT_MET`, with a note that the caller must run the complete regression.
- **What did not change.**
  - Without `validation`, every code path is the previous one.
  - `project-registry.ts`, the frozen tests and scripts, and the UI were not changed. No timeout was raised.
  - `tests/executor-v2.test.ts` (23/23) and `tests/executor-security.test.ts` (19/19) pass unmodified.
- **Where the full regression went.** BUNTY's self-development verification runs the complete sharded regression against a ledgered Docker baseline attestation before any proposal. See [PHASE_4_SELF_DEVELOPMENT.md](../self-development/PHASE_4_SELF_DEVELOPMENT.md#rem-005-staged-validation).
- **Commit.** `93c05cf`. No tag was added or moved.

## Approved frozen change: REM-009 canonical acceptance contract (2026-10-08)

This is not a defect fix in BUNTY's verifier. The human explicitly approved a minimal change to the frozen executor's acceptance-criteria input after BSD-012 Run 5. In that run the executor derived its own criteria from the handoff goal: the goal sentence became AC-01, and BUNTY's AC-01..03 became AC-02..04. The rule is now: the Work Order owns the acceptance criteria and their IDs; the executor runs them and never invents, renumbers, reorders or reinterprets them. The goal is descriptive context only.

Three frozen files changed: `services/engineering-executor/src/types.ts`, `acceptance.ts` and `executor.ts`.

- **What changed.**
  - New optional `ExecutorInput.acceptance` (`CanonicalAcceptanceContract`: ordered `criteria` of `{ id, description, testRequirement? }`, plus `scope` text).
  - `canonicalAcceptanceIssues` validates it. Any of these refuses the mission with `AcceptanceContractError` (`ACCEPTANCE_CONTRACT_INVALID`) before any workspace, file read or model call: no criteria, more than 6, an id that is not exactly `AC-NN`, a duplicate id, ids out of strictly ascending order, an empty description, an AC id inside a description, scope entry or second position of a test requirement, a test requirement that does not start with its own id, or a contract on a goal not classified as a bounded change.
  - With a contract, the criteria are the Work Order criteria in Work Order order, as `NAMED_TEST`, plus one regression criterion with the non-AC id `REGRESSION`. The goal is not read for criteria.
  - The feature prompt lists the canonical criteria once, says the IDs must be used exactly, and shows scope criteria in a separate block that asks for no tests.
- **What did not change.**
  - Without `acceptance`, every code path is the previous one: `deriveAcceptanceCriteria`, `criterionId` and the legacy prompt text are byte-identical.
  - `feature-verifier.ts`, `index.ts`, budgets, isolation, path policy, anti-thrashing, the model adapter, the frozen tests and scripts, and the UI were not changed.
  - `tests/executor-v2.test.ts` and `tests/executor-security.test.ts` pass unmodified.
- **Re-freeze.** `FROZEN_PATHS` is unchanged, so `services/engineering-executor/src/` stays frozen; any further change needs a new explicit approval. See [PHASE_4_SELF_DEVELOPMENT.md](../self-development/PHASE_4_SELF_DEVELOPMENT.md#rem-009-canonical-acceptance-contract).
- **Commit.** `b109c04`. No tag was added or moved.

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

## APPROVED_FROZEN_EXCEPTIONS

Recorded after the freeze. Each exception is explicitly human-approved; the protected paths list above is unchanged.

- **P5-011 (DEC-031, 2026-10-08).** One entry, `services/self-development/src/phase5/capabilities/`, added to `buntyProfile.featureScope.sourceDirectories` in `services/engineering-executor/src/project-registry.ts`. Nothing else in frozen code changed. The folder stays SELF-DEV protected unless a work order names a human-approved, eligible PRJ-BUNTY mission whose P5-011 scope grant covers it (`services/self-development/src/scope-authorization.ts`).
