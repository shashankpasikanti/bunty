# Phase 4: Controlled Self-Development Bootstrap

Status: BSD-001 to BSD-011 IMPLEMENTED / TESTED; BSD-012 READY_FOR_APPROVAL (not run)
Date: 2026-10-07
Phase 3 gate: tag `bunty-phase3-safety-gate-v1` on `4bfb5ad`; `LIVE_EXTERNAL_DATA_READY = NO` (unchanged)

BUNTY can now plan, implement, test, repair and review a bounded change to a registered project, including its own repository. It stops at a human decision. It cannot commit to the accepted baseline, deploy, or change protected areas.

## Assessment

| Area | Finding |
|---|---|
| EXISTING | Frozen Engineering Executor V2 already provides isolated worktrees on `bunty/run-<RUN>` branches, a feature-scope write policy, change budgets, in-run repair with failure signatures, a test-integrity guard, a sandboxed test runner with TAP parsing, mission history and model-call budgets. |
| MISSING | Work orders, a repository index, an auditable context record, a protected-change boundary for Phase 3 controls, independent re-verification and review, cross-attempt anti-thrashing, a post-implementation human approval gate, a self-development ledger and a cost/model router. |
| REUSABLE | The executor public API (`runEngineeringMission`, worktree, sandbox, test-integrity, `failureSignature`, `similarity`), `AuthorizationEngine` (`RUN_WRITE`, `APPROVAL_GRANT`), `sanitizeEvidenceContent`, `stableEvidenceHash`, `estimateContextTokens`, `createBuntyId` and `ModelRegistry`. |
| PROTECTED | See the boundary list below. The executor's frozen feature scope still lets it write inside `packages/context`, `packages/memory`, `packages/evidence`, `packages/rag` and `packages/ui/src/mission-http.ts`; Phase 4 closes this in the governance layer, not by editing frozen files. |
| PROPOSED (built) | One governance package, `services/self-development/`, that wraps the executor only through `services/engineering-executor/src/index.js`. No frozen file changed. |

## Design

| Item | Module | What it does |
|---|---|---|
| BSD-001 | `work-order.ts` | 15-field `WorkOrder` (`WORK_ID` … `STATUS`). `validateWorkOrder()` fails closed: scope must be inside the project feature scope and must neither be nor contain a protected path; `RISK_LEVEL HIGH` is refused; `REQUIRES_HUMAN_APPROVAL` must be `true`; budgets are capped. Only legal status transitions are allowed. |
| BSD-002 | `repo-index.ts` | Deterministic index of a committed revision through `git ls-tree` and one `git cat-file --batch`. Records modules, imports, exports, tests per source (following barrels), docs with keywords, and frozen, protected and security-sensitive flags. Written to `artifacts/self-dev/index/<rev>.json`. The working tree is never read. |
| BSD-003 | `context-builder.ts` | `CONTEXT_ID` record listing each selected file with its role (`EDITABLE`, `READ_ONLY_DEPENDENCY`, `READ_ONLY_TEST`, `REFERENCE_DOC`), why it was selected and its token cost. Every rejected candidate has a reason. Hard caps on files, tokens and docs. |
| BSD-004 | `protected-boundary.ts` | `PROTECTED_CHANGE = DENY`. Pre-flight scope check plus post-diff check using `git diff --name-status -M` from the base and untracked files. Denies edits, deletes and renames whose source or target is protected, edits to files imported by protected files, and added lines that reference protected identifiers. No grants exist. |
| BSD-005 | `change-package.ts` | `PATCH_ID`, `WORK_ID`, `BASE_REVISION`, `BRANCH`, per-file stats, `LINES_ADDED`, `LINES_REMOVED`, `patchSha256`. A patch that would need secret redaction is rejected, never silently altered. |
| BSD-006 | `verification.ts` | BUNTY re-runs checks itself in the worktree via the executor sandbox. Exact allow-list: `npm run typecheck`, `npm test` (includes the h1f/h1g Phase 3 suites), `npm run security`, and `npm run web:build` only when `apps/web` changes. Lint is `NOT_CONFIGURED`. Named `TEST_REQUIREMENTS` must pass in a focused run; test integrity is compared against the base. Each run has a `TEST_RUN_ID`. |
| BSD-007 | `anti-thrashing.ts` | Another attempt is allowed only when failures changed, the patch is materially different (changed-line similarity below 0.85), and repair and model budget remain. A boundary denial, a terminal executor outcome or exhaustion sets `HUMAN_REVIEW_REQUIRED` and halts. Executor `maxRetries` and `maxModelCalls` come from the work order. |
| BSD-008 | `change-review.ts` | Deterministic `REVIEW_ID` verdict `PASS`, `CHANGES_REQUIRED` or `REJECT` over scope, prohibited paths, `MAX_FILES`, boundary, named-test coverage, BUNTY's own verification (bound to the same `PATCH_ID`), test integrity, trivial or edited assertions, duplicate exports and changed-line complexity. It never receives the executor's verdict. |
| BSD-009 | `approval-gate.ts` | Policy constants below. The implementer is `USR-SELFDEVIMPLEMENTER` / `SVC-SELFDEVIMPLEMENTER` with `DEVELOPER` only, scoped to the work-order project. A decision needs a human with project-scoped `APPROVAL_GRANT` who is not the implementer and not a service principal, a matching `PATCH_ID` and `patchSha256`, review `PASS`, an unchanged worktree and repository `HEAD == BASE_REVISION`. Approval creates `COMMIT_ID` on `bunty/accepted/<WORK-ID>` with `BASE_REVISION` as parent. `HEAD` and the current branch are verified unchanged. |
| BSD-010 | `audit-ledger.ts` | Append-only, hash-chained JSONL at `artifacts/self-dev/<WORK-ID>/ledger.jsonl`, linking `WORK_ID`, `PLAN_ID`, `CONTEXT_ID`, `PATCH_ID`, `TEST_RUN_ID`, `REVIEW_ID`, `APPROVAL_ID` and `COMMIT_ID`. Every string is sanitized; secret-named keys are redacted. `verifyLedger()` detects edits, gaps and reordering, and appending onto a tampered ledger is refused. |
| BSD-011 | `model-router.ts` | Index, search, context, boundary, review and verification are `DETERMINISTIC`. Planning and patching are `STRONG` (the configured coding model via the executor). `CHEAP` is `UNAVAILABLE` when no local model is configured and never escalates silently. Usage (calls, tokens, cost) is recorded per work order; over budget means `HUMAN_REVIEW_REQUIRED`. Jev is refused for every route. |
| Orchestration | `orchestrator.ts` | `runWorkOrder()`: requester `RUN_WRITE` check, BASELINE (index, validation), CONTEXT, ISOLATED CHANGE (executor), DIFF (boundary, package), VALIDATION, REVIEW, then `PROPOSED` or `HUMAN_REVIEW_REQUIRED`. `decideWorkOrder()` records the human decision. Every step is in the ledger. |

New ID prefixes added to `packages/contracts/src/ids.ts` (additive): `WORK`, `PLAN`, `PATCH`, `TRUN`, `REV`.

## Policy constants

```text
AUTO_IMPLEMENT                    = ALLOWED
AUTO_TEST                         = ALLOWED
AUTO_REPAIR                       = ALLOWED
AUTO_REVIEW                       = ALLOWED
AUTO_COMMIT_TO_ACCEPTED_BASELINE  = DENY
AUTO_DEPLOY                       = DENY
PROTECTED_CHANGE                  = DENY
```

## Protected boundary

Each rule has a reason in `BOUNDARY_RULES`.

| Category | Paths |
|---|---|
| FROZEN | The 11 paths of the baseline freeze record (parity-tested against `docs/status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md`). |
| PHASE3_CONTROL | `packages/security/`, `packages/context/src/`, `packages/memory/src/`, `packages/evidence/src/`, `packages/rag/src/`, `tests/fixtures/hostile/` |
| AUTH_RBAC | `packages/ui/src/mission-http.ts`, `packages/ui/src/mission-persistence.ts`, `packages/contracts/src/auth.ts`, `packages/domain/src/bunty-core.ts`, `apps/web/app/api/`, `apps/web/app/auth-required.tsx`, `apps/api/` |
| SECRET | `.env*`, `.npmrc`, keys and certificates, credential files, and everything `isSecretPath` matches |
| PRODUCTION_CONFIG | `package.json`, `package-lock.json`, `tsconfig*.json`, `next.config.*`, Docker/compose and deployment files, `.github/`, the engineering pack |
| CONNECTOR_TOOL_AUTHORITY | `packages/contracts/src/tool-contracts.ts`, `services/sandbox/` |
| AUDIT | `packages/database/`, `packages/observability/` |
| SECURITY_GATE | `scripts/`, security and gate test suites (`tests/h1a-`, `h1b-`, `h1d-`, `h1f-`, `h1g-`, `h2a-`, adversarial, gateway, security architecture), `docs/security/`, `docs/status/`, `docs/audit/`, agent instruction files |
| APPROVAL_POLICY | Any file whose name combines approval/auth/rbac/permission with policy/guard/gate |
| EXECUTOR / SELF_DEVELOPMENT / MODEL_ROUTING / JEV | `test-fixtures/`, `services/self-development/`, `intelligence/`, any `*jev*` file |
| PROTECTED_DEPENDENCY | Files reachable through local imports from protected files (11 on the current revision, including `packages/ui/src/index.ts` and `packages/language/src/index.ts`) |
| INDIRECT_REFERENCE | Added lines referencing `BUNTY_AUTH_MODE`, `createDevelopmentPrincipal`, `AuthorizationEngine`, the auth adapters, `resolveRequestPrincipal`, `ToolGateway`, `containsPromptInjection`, `detectHostileContent`, `wrapUntrustedEvidence`, `effectiveEvidenceTrust`, `validateSubmitCommandPayload`, `authorizeExecution`, `APPROVAL_GRANT` or `process.env` |

## CLI

`npm run self-dev` builds, then runs `scripts/self-dev.mjs`. Production identity is fail-closed, so the CLI refuses to run unless `BUNTY_AUTH_MODE=development` is set in the shell. `--as` names the human.

```text
npm run self-dev -- plan   --as USR-... --project PRJ-PHASE1000 --goal "..." --criteria "a|b" --scope "path,path" --tests "name|name"
npm run self-dev -- run    --as USR-... --work WORK-...
npm run self-dev -- decide --as USR-... --roles REVIEWER --work WORK-... --decision APPROVE|REJECT
```

`plan` makes no model call. `run` stops at `PROPOSED` or `HUMAN_REVIEW_REQUIRED`. `decide` is the only path to `bunty/accepted/<WORK-ID>`; merging stays a manual action.

## Tests

`tests/h2a-self-development.test.ts` (29 tests, registered in `npm test`) uses temporary Git repositories, the `PRJ-FIXTURECLEAN0` fixture and `ScriptedModelAdapter`, so no real model is called. It covers:

- invalid work orders;
- index and frozen-list parity;
- context determinism and caps;
- boundary denial of direct, rename, delete, closure and indirect-reference changes;
- change-package stats and secret rejection;
- verification catching a weakened test;
- anti-thrashing stops;
- review catching out-of-scope files, weak tests, duplicates and stale verification;
- the approval gate denying the implementer, non-approvers and other projects, with approval creating only the accepted branch;
- ledger chaining and tamper detection;
- router tiers and Jev refusal;
- two end-to-end runs: one reaches `PROPOSED` and is approved, and one thrashes and stops with `HUMAN_REVIEW_REQUIRED`.

## Regression

- `npm run check`: PASS (typecheck, 266 tests with 0 failures, security gate).
- `npm run web:build`: PASS.
- `npm run ui:validate`: all 13 functional and viewport checks PASS, including the golden flow, approval consistency, action-API rejections, Ops interactions, the inert-control audit, and the 1920/1536/1440/1366/tablet viewports. The final mobile viewport could not load: Chromium reported `net::ERR_INSUFFICIENT_RESOURCES`, with about 500 MB of physical memory free on the host. Earlier attempts timed out on a cold dev server while routes compiled. A direct probe against a warm server confirmed that the mission event stream and the page update work. No web runtime code changed in Phase 4; the only shared change is a type-only addition to `packages/contracts/src/ids.ts`.
- No frozen files changed since `4bfb5ad`, and all 12 tags are preserved.

## Limitations

- **New test files and the suite.** `package.json` is protected, so a new test file is not added to `npm test`. Verification runs it as a focused named-test run, and a human must register it when merging.
- **Barrels.** `packages/ui/src/index.ts` is a protected dependency, so a new module cannot be exported through it.
- **Indirect references.** The check is lexical (an identifier list). Novel code that changes protected behaviour without naming a protected identifier relies on narrow scope, the dependency closure and human review.
- **Base revision.** Approval requires repository `HEAD == BASE_REVISION`. Any new commit invalidates a pending proposal, which must be re-run.
- **Self-repository verification time.** Verification of `PRJ-PHASE1000` runs the full suite and the security gate, which takes minutes. The executor enforces a 30-minute minimum runtime budget for this project.
- **Output capture.** The local sandbox captures up to 64 KB per command. Pass or fail uses exit codes, and named tests are confirmed in focused runs.
- **CHEAP tier.** It is `UNAVAILABLE`; no local model is configured.
- **Identity and storage.** Development identity only, with no production IdP. The ledger is a local file, not immutable storage.

## BSD-012 (not run)

BSD-012 is a single controlled self-build demonstration on `PRJ-PHASE1000`. It requires explicit human approval before `run`; see the Phase 4 report for the proposed feature.
