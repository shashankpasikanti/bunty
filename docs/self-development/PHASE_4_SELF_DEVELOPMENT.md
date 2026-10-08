# Phase 4: Controlled Self-Development Bootstrap

Status: BSD-001 to BSD-011 IMPLEMENTED / TESTED; BSD-012 Run 1 FAIL; remediation REM-001 to REM-004 IMPLEMENTED / TESTED; BSD-012 Run 2 FAIL (baseline timeout); REM-005 staged validation IMPLEMENTED / HOST-TESTED, Docker evidence `ENVIRONMENT_RESOURCE_BLOCKED`; BSD-012 Run 3 FAIL (test supplied as file path); BSD-012 Run 4 FAIL (exact-title matching); REM-007 named-test identity PASS (`8eb0467`); BSD-012 Run 5 ACCEPTED (first governed self-build, not merged); REM-008 acceptance evidence alignment PASS; REM-009 canonical acceptance contract PASS (`b109c04`, approved frozen change); REM-010 repair feedback PLANNED; final certification attempt 1 FAIL (acceptance-test evidence scope contamination); REM-010A acceptance-test evidence scope isolation PASS (closure audit PASS); final certification attempt 2 PASS / ACCEPTED (`WORK-8C4C7C73CE2C9D0CFE`, commit `cb64c4d`, not merged); BSD-011 model tiering DESIGN ONLY; `BSD-012 = PASS`; `SELF_BUILD_READY = YES`; Phase 4 CLOSED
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
| BSD-002 | `repo-index.ts` | Deterministic index of a committed revision through `git ls-tree` and one `git cat-file --batch`. Records modules, imports, exports, tests per source (following barrels), docs with keywords, and frozen, protected and security-sensitive flags. Written to `artifacts/self-dev/index/<rev>.json`. By default the working tree is never read and an unresolvable revision fails closed; only an explicit `allowWorkingTreeFallback` for `HEAD` indexes the checked-out files (`source: WORKING_TREE`, secret file contents never read) when Git metadata is unreachable, as in a worktree mounted into the Docker sandbox (REM-002). |
| BSD-003 | `context-builder.ts` | `CONTEXT_ID` record listing each selected file with its role (`EDITABLE`, `READ_ONLY_DEPENDENCY`, `READ_ONLY_TEST`, `REFERENCE_DOC`, `EXAMPLE_PATTERN`), why it was selected and its token cost. Every rejected candidate has a reason. Hard caps on files, tokens, docs and examples. Approved files that do not exist yet get read-only pattern examples and a `PACKAGE_STRUCTURE` record (REM-004). |
| BSD-004 | `protected-boundary.ts` | `PROTECTED_CHANGE = DENY`. Pre-flight scope check plus post-diff check using `git diff --name-status -M` from the base and untracked files. Denies edits, deletes and renames whose source or target is protected, edits to files imported by protected files, and added lines that reference protected identifiers. No grants exist. |
| BSD-005 | `change-package.ts` | `PATCH_ID`, `WORK_ID`, `BASE_REVISION`, `BRANCH`, per-file stats, `LINES_ADDED`, `LINES_REMOVED`, `patchSha256`. A patch that would need secret redaction is rejected, never silently altered. |
| BSD-006 | `verification.ts` | BUNTY re-runs checks itself in the worktree via the executor sandbox. Exact allow-list: `npm run typecheck`, `npm test` (includes the h1f/h1g Phase 3 suites), `npm run security`, and `npm run web:build` only when `apps/web` changes. Lint is `NOT_CONFIGURED`. Named `TEST_REQUIREMENTS` must pass in a focused run; test integrity is compared against the base. Each run has a `TEST_RUN_ID`. |
| BSD-007 | `anti-thrashing.ts` | Another attempt is allowed only when failures changed, the patch is materially different (changed-line similarity below 0.85), and repair and model budget remain. A boundary denial, a terminal executor outcome or exhaustion sets `HUMAN_REVIEW_REQUIRED` and halts. Executor `maxRetries` and `maxModelCalls` come from the work order. `PATH_REJECTED` is a repairable outcome that goes through the same rules. |
| REM-003 | `path-enforcement.ts` | Exact approved-path enforcement. `PathEnforcingModelAdapter` wraps the coding model and rejects any proposal that names an unapproved, traversing, protected or prohibited path before the executor can apply it. After the run, `checkApprovedChangeSet` denies any worktree change outside `ALLOWED_SCOPE`, and any rename or delete. Both are ledgered as `PATH_REJECTED` and fed back as a bounded repair; a protected or traversing path stops the run. The independent reviewer still checks scope. |
| REM-001 | `cli-input.ts` | Structured work-order input (`--input <file.json>`) with a strict schema, an `INPUT_SHA256` over the canonical input, and fail-closed `SHELL_ARGUMENT_MUTATION` detection of `cmd.exe` caret escapes in text flags. Corrupted input is refused, never stripped. |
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
| SECURITY_GATE | `scripts/`, security and gate test suites (`tests/h1a-`, `h1b-`, `h1d-`, `h1f-`, `h1g-`, `h2a-`, `h2b-`, `h2c-`, adversarial, gateway, security architecture), `docs/security/`, `docs/status/`, `docs/audit/`, agent instruction files |
| APPROVAL_POLICY | Any file whose name combines approval/auth/rbac/permission with policy/guard/gate |
| EXECUTOR / SELF_DEVELOPMENT / MODEL_ROUTING / JEV | `test-fixtures/`, `services/self-development/`, `intelligence/`, any `*jev*` file |
| PROTECTED_DEPENDENCY | Files reachable through local imports from protected files (11 on the current revision, including `packages/ui/src/index.ts` and `packages/language/src/index.ts`) |
| INDIRECT_REFERENCE | Added lines referencing `BUNTY_AUTH_MODE`, `createDevelopmentPrincipal`, `AuthorizationEngine`, the auth adapters, `resolveRequestPrincipal`, `ToolGateway`, `containsPromptInjection`, `detectHostileContent`, `wrapUntrustedEvidence`, `effectiveEvidenceTrust`, `validateSubmitCommandPayload`, `authorizeExecution`, `APPROVAL_GRANT` or `process.env` |

## CLI

Run `npm run build` first. `npm run self-dev` is exactly `node scripts/self-dev.mjs`; prefer calling `node` directly. Production identity is fail-closed, so the CLI refuses to run unless `BUNTY_AUTH_MODE=development` is set in the shell. `--as` names the human.

```text
node scripts/self-dev.mjs plan --dry-run --input work-order.json
node scripts/self-dev.mjs plan   --as USR-... --input work-order.json
node scripts/self-dev.mjs preflight [--project PRJ-PHASE1000]
node scripts/self-dev.mjs attest --as USR-... [--project PRJ-PHASE1000] [--revision HEAD]
node scripts/self-dev.mjs run    --as USR-... --work WORK-...
node scripts/self-dev.mjs decide --as USR-... --roles REVIEWER --work WORK-... --decision APPROVE|REJECT
```

`preflight` reports resources and whether `HEAD` has a valid baseline attestation. `attest` runs Stage 0 (see REM-005). Both exit `3` for `ENVIRONMENT_RESOURCE_BLOCKED`. A `PRJ-PHASE1000` `run` refuses to start without adequate resources and a valid attestation for the base revision.

`work-order.json` holds `goal`, `project`, `criteria`, `scope`, `tests` and optional `prohibited`, `maxFiles`, `maxRepairs`, `risk`. Unknown fields are rejected. `plan` prints `INPUT_SHA256` and stores the received input as `input.json`, so the human can confirm that what BUNTY received is what was written. Text flags (`--goal`, `--criteria`, …) still work but are refused with `SHELL_ARGUMENT_MUTATION` when they carry `cmd.exe` caret escapes.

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

`tests/h2b-self-development-remediation.test.ts` (15 tests, registered in `npm test`, protected as `SECURITY_GATE`) covers the BSD-012 Run 1 remediation; see below.

`tests/h2c-staged-validation.test.ts` (20 tests, registered in `npm test`, protected as `SECURITY_GATE`) covers REM-005 staged validation; see below.

## Regression

- `npm run check`: PASS (typecheck, 266 tests with 0 failures, security gate).
- `npm run web:build`: PASS.
- `npm run ui:validate`: all 13 functional and viewport checks PASS, including the golden flow, approval consistency, action-API rejections, Ops interactions, the inert-control audit, and the 1920/1536/1440/1366/tablet viewports. The final mobile viewport could not load: Chromium reported `net::ERR_INSUFFICIENT_RESOURCES`, with about 500 MB of physical memory free on the host. Earlier attempts timed out on a cold dev server while routes compiled. A direct probe against a warm server confirmed that the mission event stream and the page update work. No web runtime code changed in Phase 4; the only shared change is a type-only addition to `packages/contracts/src/ids.ts`.
- No frozen files changed since `4bfb5ad`, and all 12 tags are preserved.
- After REM-005: `npm run check` PASS (typecheck, 301 tests with 0 failures across all 25 registered files, including executor-security 19/19, executor-v2 23/23, h2a 29/29, h2b 15/15, h2c 20/20, and the security gate). The frozen-file diff since `99c2d62` is limited to 5 of the 6 approved executor files.
- After REM-001 to REM-004: `npm run check` PASS (typecheck, 280 tests with 0 failures including h1f/h1g, h2a 29/29 and h2b 14/14, security gate). `web:build` and `ui:validate` were not re-run because no web code changed; the earlier `ui:validate` mobile-viewport `ERR_INSUFFICIENT_RESOURCES` remains recorded as an environmental limitation, not a pass.

## Limitations

- **New test files and the suite.** `package.json` is protected, so a new test file is not added to `npm test`. Verification runs it as a focused named-test run, and a human must register it when merging.
- **Barrels.** `packages/ui/src/index.ts` is a protected dependency, so a new module cannot be exported through it.
- **Indirect references.** The check is lexical (an identifier list). Novel code that changes protected behaviour without naming a protected identifier relies on narrow scope, the dependency closure and human review.
- **Base revision.** Approval requires repository `HEAD == BASE_REVISION`. Any new commit invalidates a pending proposal, which must be re-run.
- **Self-repository verification time.** Verification of `PRJ-PHASE1000` runs the complete sharded regression (each file with its own timeout) and the security gate, which takes minutes. The executor enforces a 30-minute minimum runtime budget for this project. REM-005 removed the single-command bottleneck; the h2a/h2b end-to-end tests remain slow by design.
- **Output capture.** The local sandbox captures up to 64 KB per command. Pass or fail uses exit codes, and named tests are confirmed in focused runs.
- **CHEAP tier.** It is `UNAVAILABLE`; no local model is configured.
- **Identity and storage.** Development identity only, with no production IdP. The ledger is a local file, not immutable storage.

## BSD-012 Run 1: FAIL

BSD-012 Run 1 ran on 2026-10-07 after explicit human approval and is a genuine FAIL. BUNTY rejected its own patch, and the human approval gate was never reached. The result stands and is not reinterpreted.

| Evidence | Value |
|---|---|
| Feature | `formatDuration` helper; approved scope `packages/ui/src/duration-format.ts`, `tests/duration-format.test.ts` |
| WORK_ID | `WORK-0301332F717D5A109C` |
| PLAN_ID | `PLAN-BC74959081D944A7D8` |
| CONTEXT_ID | `CTX-131A26D980FEAFCF3B` |
| PATCH_ID | `PATCH-F87E604205871C281A` |
| TEST_RUN_ID | `TRUN-67261C37B0DED855F4` |
| REVIEW_ID / result | `REV-19196D8F1770CC18BA` / `REJECT` |
| APPROVAL_ID / COMMIT_ID | none (not proposed) |
| Final status | `HUMAN_REVIEW_REQUIRED` |
| Model | `anthropic/claude-sonnet-5.5` via OpenRouter; 1 call; 17,372 input / 1,687 output tokens (about $0.05) |
| Worktree | `artifacts/executor/worktrees/RUN-SDA2651708E046DC06`, branch `bunty/run-sda2651708e046dc06` (preserved) |
| Ledger | `artifacts/self-dev/WORK-0301332F717D5A109C/ledger.jsonl`, 9 hash-chained entries, verifies intact |
| Logs | `artifacts/bsd012-plan.log`, `artifacts/bsd012-run.log` |

Causes:

1. **Windows argument corruption.** `npm run self-dev -- plan …` ran a `cmd.exe` chain that began with a `.cmd` program, which left `^` escapes in the stored goal, acceptance criteria and test names. The model received a garbled goal and the named-test check could never match.
2. **Wrong file names.** The model created `format-duration.ts` and `format-duration.test.ts` instead of the approved `duration-format.*`. Only the independent review caught it.
3. **Index test outside a normal repository.** "indexes the BUNTY repository" read Git `HEAD`, which cannot be resolved in an executor worktree mounted into Docker (`fatal: not a git repository`), so `npm test` failed regardless of the patch.

Also observed: the context builder selected no files, because no existing code matched a task that only creates new files.

Mechanisms that worked and are preserved: protected boundary (ALLOW, 0 violations), independent review (REJECT), anti-thrashing (stopped after attempt 1), isolated worktree, security regression (PASS), audit ledger and model budget.

## BSD-012 Run 1 remediation (REM-001 to REM-004)

Human approval covered only these four harness repairs. It was not approval for a second BSD-012 run. Run 2 was approved separately, as recorded below.

| Item | Change | Evidence |
|---|---|---|
| REM-001 Windows input integrity (`91d52e2`) | `npm run self-dev` is now `node scripts/self-dev.mjs`, which removes the corrupting `cmd.exe` chain. Structured JSON input via `--input`, `INPUT_SHA256`, and a fail-closed `SHELL_ARGUMENT_MUTATION` refusal for caret-escaped text flags. | h2b runs the real transport: a temporary npm script `npm --version && node <cli>` reproduces Run 1. Text flags are refused, and `--input` arrives with an identical hash and identical content. The exact Run 1 strings are detected, and `2^10` is not a false positive. |
| REM-002 worktree-safe index (`a346d81`) | Index records `source: GIT` or `WORKING_TREE`. The default stays fail-closed; the opt-in fallback applies only to `HEAD`. The original test keeps its four assertions and additionally asserts `source: GIT` when `HEAD` resolves. | `NORMAL_REPOSITORY = PASS` and `ISOLATED_WORKTREE = PASS` in h2b; the fallback has the same semantics as the Git index and never reads `.env` contents. Docker evidence (`artifacts/rem002-docker.log`, `artifacts/rem002-docker-evidence.json`): inside the container `git` reports `fatal: not a git repository`, yet the Run 1 failing test and both REM-002 tests pass (3/3). |
| REM-003 approved-path enforcement (`ebb42de`) | Proposal-time guard plus worktree change-set check (see design table). Exact-path restriction text for the model. The reviewer is unchanged. | h2b: exact paths, Run 1 names, unexpected new file, rename (both directions), delete, traversal (six forms), protected and prohibited paths, approved path and directory scopes. End to end: a wrong-then-right model reaches `PROPOSED` with the rejection ledgered before any patch; a repeated wrong path stops at `HUMAN_REVIEW_REQUIRED`. Usage counts the rejected calls. |
| REM-004 new-file context (`36e3568`) | For approved files absent at the revision, up to 4 read-only `EXAMPLE_PATTERN` files: up to 2 utility-like modules (same directory, same package, related name, then a small self-contained module in the same top-level area), one contract or type they import, and one test convention (a test of a chosen example, else the closest small test in the target directory), plus `PACKAGE_STRUCTURE`. Protected candidates are never selected and are rejected with their reason. | h2b: deterministic, caps hold, reasons recorded, protected and oversized candidates rejected, no file both selected and rejected, existing-file orders unchanged. On this repository the duration order now gets `packages/errors/src/index.ts` and its test (about 1,400 tokens) instead of nothing; `packages/contracts/src/ids.ts` is rejected as a protected dependency. |

## BSD-012 Run 2: FAIL

Run 2 ran on 2026-10-07 after a separate, explicit human approval for one controlled run. It is a genuine FAIL, and Run 1 remains recorded as `BSD_012_RUN_1 = FAIL`.

| Evidence | Value |
|---|---|
| WORK_ID / CONTEXT_ID | `WORK-F58158C70E4B0B4F87` / `CTX-1B47B71613A7623FA8` |
| Executor run | `RUN-SDB27896B0496BD8D8` (`artifacts/executor/evidence/RUN-SDB27896B0496BD8D8.json`); worktree preserved |
| PLAN_ID / PATCH_ID / REVIEW_ID | none; the run stopped before any plan |
| Final status | `HUMAN_REVIEW_REQUIRED`: executor `INCONCLUSIVE` on attempt 1 |
| Model usage | 0 calls, 0 tokens, $0 |
| Ledger | `artifacts/self-dev/WORK-F58158C70E4B0B4F87/ledger.jsonl`, 8 hash-chained entries, verifies intact (Run 1 ledger still verifies with 9) |
| Logs | `artifacts/bsd012-run2-{input.json,dryrun.log,plan.log,run.log,evidence.txt}` |

Cause: the executor's baseline ran BUNTY's whole suite as one `npm test` command in the Docker sandbox, and it hit the 10-minute command timeout. With no trustworthy baseline, the executor stopped (fail-closed) before calling the model. The suite also ran in full at least four times per mission (baseline, every attempt's regression, the verifier, and BUNTY's own verification). On this host that is about 45 minutes or more for one successful attempt, which is longer than the 40-minute tool budget. Growth of the suite, Docker bind-mount I/O and low free RAM made it worse. Nothing was compensated manually and no timeout was raised.

## REM-005: staged validation

Human approval (`full_rem005`) covered staged validation, including opt-in changes to 6 named frozen executor files. That approval covered the remediation only, not any BSD-012 run. Runs 3 and 4 were separate, later runs, recorded below. REM-005 is not solved by raising a timeout. Full regression stays mandatory before any proposal, and targeted testing only shortens the executor's inner loop.

| Stage | Where | What runs |
|---|---|---|
| 0 Baseline attestation | `baseline-attestation.ts`, `self-dev attest` | Once per committed revision, in a fresh worktree in Docker: `npm run build`, every test file of the suite as its own shard (each with its own 10-minute timeout), then `npm run typecheck` and `npm run security`. Writes `artifacts/self-dev/attestations/<project>-<rev>.json` and appends `ATTESTED` to the hash-chained `attestations/ledger.jsonl`. |
| 1 Fast baseline | executor (`deps.validation`) | After the attestation verifies, the executor runs the 9 Phase 3 security suites plus existing tests related to the approved scope, as shards, instead of the full suite. |
| 2 Selection | `validation-plan.ts` | Per candidate, affected tests by reverse imports (closure of at most 25 files). Selection falls back to `FULL` for barrels, `packages/contracts/`, package or compiler configuration, scripts, shared test infrastructure, non-code changes, dynamic `import()`/`require`, a new source not imported by a changed test, an index that is not the committed base, or a test outside the manifest. A security suite missing from the manifest is refused (`SECURITY_SHARD_MISSING`). |
| 3 Security | executor and verifier | The 9 security shards always run. `npm run security` runs in Stage 0 and Stage 4. |
| 4 Full regression | `verification.ts` `FULL_REGRESSION` | Before any proposal, BUNTY runs the complete sharded regression: every manifest shard plus new test files. Each shard must pass, its count must be at least the attested count, and the total must be at least the attested total. This replaces the single `npm test` for `PRJ-PHASE1000` (fixture projects keep `TEST` unless they opt in). `change-review.ts` requires `FULL_REGRESSION` evidence bound to the `PATCH_ID`, the base revision and the attestation hash; without it the review is `REJECT`. |
| 5 Evidence | ledgers | Attestation: revision, tree, manifest, package and lock hashes, sandbox image ID, Node version, per-shard exit, counts, duration and output hash, timestamps, preflight and body hash. Run ledger: `RESOURCE_PREFLIGHT`, `ATTESTATION_CHECKED`, `VALIDATION_PLANNED` and `VERIFIED` with `fullRegression`. |

The test manifest (`test-manifest.ts`) is derived from the `package.json` `test` script: `npm run build` followed only by `node dist/tests/<name>.test.js` steps. Anything else is refused as `MANIFEST_UNPARSEABLE`.

An attestation is invalid, and the run refuses to start (`BASELINE_ATTESTATION_INVALID`, order left `READY`, no model call), if any of these hold:

- it is missing, has an unknown schema, or its body hash does not match;
- its project, revision, tree, manifest, `package.json` or `package-lock.json` hash differs from the base;
- its status is not `PASS`, a shard failed or timed out, shards are missing, or it recorded 0 tests;
- the attestation ledger is broken or does not record this attestation;
- the isolation differs, a `PRJ-PHASE1000` attestation was not produced in Docker, or the image ID or Node version differs.

**Resource preflight** (`resource-preflight.ts`) requires:

- free physical memory of at least 2,048 MB;
- available commit memory of at least 4,096 MB;
- Docker memory of at least the sandbox limit plus 512 MB (2,560 MB);
- free disk of at least 5,120 MB.

Environment variables can raise these thresholds but never lower them. A missing reading blocks. The preflight runs before `attest`, before a run and before Stage 4. When it fails, the result is `ENVIRONMENT_RESOURCE_BLOCKED` (CLI exit `3`): it is ledgered, it is never PASS or FAIL, and the order status is unchanged before a run. Before Stage 4, a block sets the order to `HUMAN_REVIEW_REQUIRED` with the patch neither passed nor failed. No product code adapts to low RAM.

**Frozen executor change (approved).** The changes are in `types.ts`, `test-runner.ts` (`mergeShardRecords`), `tools.ts` (`runShards`), `executor.ts` and `feature-verifier.ts`. The executor `index.ts` needed no change.

- Staged validation is opt-in through `ExecutorDeps.validation`. Without it the executor behaves exactly as before.
- With it, the verifier labels a targeted regression honestly: the `FULL_REGRESSION` criterion is `NOT_MET` under `TARGETED`, with the note that the caller must run the complete regression. It compares test counts per file.
- A shard that reports zero tests is recorded as a failure.
- The orchestrator ignores any caller-supplied `validation` and builds it only from a verified attestation.

**Evidence.**

- h2c (20 tests) covers the manifest, preflight, selection, security shards, attestation creation and every invalidation case, and the shard merge.
- It also runs a staged fixture work order end to end to `PROPOSED`. A recording sandbox proves that no single full-suite command ran, and the review binding is checked.
- Further h2c cases cover the missing attestation, resource blocks before the run and before Stage 4, CLI exit `3`, and h2c protection.
- Host `npm run check` passes (301 tests).
- Docker evidence (`artifacts/rem005-docker-evidence.json`): `ENVIRONMENT_RESOURCE_BLOCKED`. The preflight measured 874 MB of free physical memory against a 2,048 MB minimum. `self-dev attest` refused to start, exited `3`, and ledgered the block. Attesting `HEAD`, Stage 1 and Stage 4 on `PRJ-PHASE1000`, and the staged fixture mission in Docker were not started; they need a host with enough free memory.

## BSD-012 Run 3: FAIL

Run 3 (`WORK-717C40F9F4D731653A`) is a genuine FAIL and stays recorded as one. It used 2 model calls ($0.104).

- **What passed.** Both attempts, executor runs `RUN-SD08F5530AC895C71C` and `RUN-SD3C82CA1E7D4665BB`, were reported `VERIFIED` by the executor. They produced `PATCH-270CE1D6361A14EACB` and `PATCH-473DAA2F5E84E3C678`. BUNTY's typecheck, `FULL_REGRESSION` and security checks passed for both.
- **What failed.** `NAMED_TESTS` failed both times. The work order's only test requirement was the file path `tests/duration-format.test.ts`. Requirements are matched against test titles, so a file path could never succeed. This was a defect in the work-order input, not in the generated code.
- **Outcome.** Both reviews returned `CHANGES_REQUIRED` (`REV-9B149F17B26F24B509`, `REV-83011E86F0DA10ECE9`). The run halted with its model budget used up (2/2).
- **REM-007 does not change this.** Under REM-007 the same requirement is still reported as not found.

`WORK-F65532F1926F2C23F4` is a draft order that was planned and never run. It is not a BSD-012 run.

## BSD-012 Run 4: FAIL, and the named-test identity fix

Run 4 (`WORK-7644331D64D3354A99`) is a genuine FAIL and stays recorded as one. The executor (`RUN-SD5D5D2B67D7F477BF`) reported `VERIFIED`, and `FULL_REGRESSION` passed. BUNTY's `NAMED_TESTS` check then failed on AC-01 only.

The cause was the matching rule. A requirement was satisfied only if its full English text appeared, case-insensitively, inside a passing test title. The requirement read `AC-01 formatDuration is a deterministic helper returning the same output for the same input`. The model kept the ID but reworded the title to `AC-01 formatDuration is a deterministic function returning identical output for identical input`, so the check never found it.

The fix (`test-identity.ts`, used by `verification.ts` and `validateWorkOrder`) matches requirements by a stable ID. It is deterministic and purely lexical: there is no fuzzy, semantic or model matching.

- **What counts as an ID.** A requirement or test title that begins with `AC-` followed by 2 or 3 digits, then a space or the end, carries that ID. Requirements and tests are compared by exact equality of the ID token, so `AC-010` never satisfies `AC-01`.
- **Satisfying an ID requirement.** Exactly one distinct passing title must carry the ID. The same title reported by several runs counts once.
- **What is rejected.**
  - `MISSING_ID`: no passing title carries the ID.
  - `DUPLICATE_TEST_ID`: two different titles carry it, or one run passes it twice.
  - `FAILING`: any failing test carries the ID.
  - `DUPLICATE_REQUIREMENT_ID`: the work order requires the same ID more than once.
  - `MALFORMED_ID`: the requirement starts with an invalid ID, such as `AC-1`, `ac-01`, `AC01`, `AC_01`, `AC-0001`, `AC-01x` or `AC-01:`. Malformed and duplicate requirement IDs are also refused when the work order is validated.
- **Requirements without an ID** keep the original exact-string rule.
- **Gates.** Every unmatched requirement stays in `namedTests.missing`, so the `NAMED_TESTS` check and the review's `CRITERIA_COVERAGE` gate still fail. Per-requirement results are recorded in `namedTests.matches`.

Evidence: h2c now has 28 tests. It reproduces Run 4's exact strings, covers every rejection case and the exact-string rule, and runs a fixture work order end to end. In that run a reworded AC-01 reaches `PROPOSED`, and an ID that no test carries fails `NAMED_TESTS`. Host `npm run check` passes (309 tests). BSD-012 was not rerun, and no coding model was called.

Model tiering is a separate design-only document, [BSD_011_MODEL_TIERING_DESIGN.md](BSD_011_MODEL_TIERING_DESIGN.md). Routing code is unchanged, and no model is made universally required.

## BSD-012 Run 5: ACCEPTED

Run 5 (`WORK-19817FDC23BEE0A168`) is ACCEPTED and is the first governed self-build. It used 1 model call ($0.061).

- **Evidence.** Executor run `RUN-SD8CF69B3EBCA16E46` produced `PATCH-D3DF45F853EB40E4B0` on base `3fd8eb0`. Typecheck, `FULL_REGRESSION` (314 tests against `ATTEST-3FD8EB0D4530-B0A5E93E`), security and `NAMED_TESTS` passed in `TRUN-211E5B3547FB1CEC79`. Review `REV-F5DC5B24438E35265A` returned `PASS`.
- **Approval.** Human reviewer `USR-REVIEWER001` approved it (`APP-6D4567D7819F1E6107`), which created commit `6537ac4` on `bunty/accepted/WORK-19817FDC23BEE0A168`. That branch is not merged to `main`. The branch, commit, ledger and patch are preserved unchanged.
- **Finding after acceptance.** AC-02 and AC-03 were accepted on shifted test titles.
  - The test titled `AC-02 AC-01 formatDuration is deterministic for identical input` asserts determinism, not AC-02's `"950ms"`. The test titled `AC-03 AC-02 formatDuration(950) returns "950ms"` asserts the 950ms case, not AC-03.
  - Cause: the frozen executor derives its own criteria from the goal text, and its first criterion is the goal sentence. Its AC-02 to AC-04 are therefore BUNTY's AC-01 to AC-03, and the model wrote both numberings into each title. REM-007 read only the leading ID.
  - The feature code itself is correct.

## REM-008: acceptance evidence alignment

`test-identity.ts` and the new `acceptance-evidence.ts` replace "the title starts with the ID" with structured, fail-closed evidence. Nothing here is fuzzy or model-based.

- **Title rule.** A test title must carry exactly one acceptance ID, at its start. A title with two ID-like tokens (`MULTIPLE_TEST_IDS`), or with an ID that does not start it (`MISPLACED_TEST_ID`), is never evidence. Any requirement it mentions fails.
- **Structured work orders.** A work order whose criteria or test requirements carry IDs is `STRUCTURED`. Every criterion must be one of two kinds:
  - **Behavioural:** it starts with an ID and is proven by exactly one test.
  - **Scope:** it has one of the forms `Create <path>`, `Modify <path>`, `Do not modify <path>` or `Do not modify existing [implementation|test] files`.
  - The plan is refused if a criterion is unclassified, a criterion carries more than one ID, a test requirement has no ID (scope is never proven by a test), behavioural IDs and test-requirement IDs don't match, a scope path is outside `ALLOWED_SCOPE`, or scope criteria conflict.
- **Behavioural evidence (`ACCEPTANCE_EVIDENCE` verification check).** Each behavioural ID is bound to one test in the changed test files. The record holds the file, the source title (which must equal the passing title), the assertion methods, and the evidence type. When a criterion has the form `call(literals) returns <literal>`, the bound test must contain that call and assert that exact value (`OBSERVABLE_ASSERTION`); otherwise it must make at least one assertion (`ASSERTION`).
  - Missing, unreadable, duplicate, title-mismatched, assertion-free, misaligned or unknown-ID evidence fails.
- **Scope evidence.** Scope criteria are proven from the change package's file list. The review recomputes them independently in its own `ACCEPTANCE_EVIDENCE` check. A structured order without structured evidence is `REJECT`.
- **Compatibility.** Work orders without any IDs keep the legacy named-test rule.
- **Executor handoff.** For structured orders BUNTY now adds two restriction lines: one test per behavioural ID with no other AC-number in its title, and no tests for scope criteria. The goal text is unchanged, so the executor's own derivation is unaffected.

Evidence:
- h2c has 36 tests. They rebuild the exact Run 5 order (same `WORK_ID`) and its test file byte for byte from the preserved patch, and show that the corrected verifier rejects it. They also show that a shifted variant with one ID per title is rejected because AC-02 does not assert `"950ms"` and AC-03 never calls `formatDuration(65000)`.
- Correctly aligned AC-01/02/03 tests pass with full evidence. A fixture work order reaches `PROPOSED` end to end, and a Run 5 shaped test file is stopped by `NAMED_TESTS` and `ACCEPTANCE_EVIDENCE`.
- Host `npm run check` passes 317/317, and security passes. BSD-012 was not rerun, no coding model was called, and the Run 5 branch is not merged.

**Open item left by REM-008.** The frozen executor still numbered its criteria starting from the goal sentence, and hiding the goal sentence made it ask for clarification, so BUNTY could not align the numberings from its side. REM-009 resolves this.

## REM-009: canonical acceptance contract

An explicitly approved frozen-boundary remediation. The Work Order is the single authority for acceptance criteria; the executor runs them and never invents, renumbers, reorders, translates or reinterprets their IDs. The goal is descriptive context only.

- **Handoff.** For a `STRUCTURED` order, `canonicalAcceptanceFor` (`context-builder.ts`) builds the contract in Work Order order: each behavioural criterion becomes `{ id, description, testRequirement }` (the `TEST_REQUIREMENTS` entry with the same ID), and scope criteria are passed as scope text. The handoff goal is `GOAL` alone, without the old "Acceptance criteria:" list. `LEGACY` orders get no contract and the previous goal.
- **Executor (frozen; `types.ts`, `acceptance.ts`, `executor.ts`).** With `ExecutorInput.acceptance`, the criteria are the contract's criteria, as `NAMED_TEST`, plus one `FULL_REGRESSION` criterion with the non-AC id `REGRESSION`. The goal is not read for criteria. The feature prompt lists the criteria once, tells the model to use each ID exactly with no other AC number in a test title, and shows scope criteria in a separate block that asks for no tests. Without a contract, every path is the previous one.
- **Fail closed.** `canonicalAcceptanceIssues` refuses: no criteria, more than 6, an id that is not exactly `AC-NN`, duplicates, ids not strictly ascending (reordered), empty descriptions, an AC id inside a description or scope entry, a test requirement that does not start with its own id or carries a second one, and a contract on a goal not classified as a bounded change. The executor throws `AcceptanceContractError` (`ACCEPTANCE_CONTRACT_INVALID`) before any workspace or model call. The orchestrator checks first, writes `ACCEPTANCE_CONTRACT_REFUSED`, and stops at `HUMAN_REVIEW_REQUIRED` without running the executor.
- **Unchanged.** Protected paths, isolation, budgets, anti-thrashing, security, path enforcement, REM-007 identity, REM-008 evidence, independent review and human approval.

Evidence:
- h2c has 42 tests. With the exact Run 5 order, BUNTY AC-01/02/03 stay executor AC-01/02/03 with the same descriptions, the goal sentence is never a criterion, and no `AC-04` exists. The legacy derivation on the old Run 5 goal still shows the historical shift.
- End to end, a structured fixture order reaches `PROPOSED` with `ACCEPTANCE_EVIDENCE` passing; the captured prompt lists AC-01, AC-02 and `REGRESSION` exactly once each. A reordered order is refused with zero executor runs and zero model calls.
- Duplicate, malformed, reordered, aliased and mismatched contracts are refused, and the executor refuses them (and a bug-fix-classified goal) without a model call. Legacy orders keep the old goal and goal-derived criteria; `tests/executor-v2.test.ts` and `tests/executor-security.test.ts` pass unmodified.
- Host `npm run check` passes 323/323, the focused executor and self-development suites pass 128/128, and security passes. BSD-012 was not rerun and no coding model was called. The executor is re-frozen (`FROZEN_PATHS` unchanged); see the [freeze record](../status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md).

`BSD-012 Run 5 = ACCEPTED` (Runs 1 to 4 FAIL) and stays preserved, unchanged and unmerged as historical evidence of the defect. `FIRST_GOVERNED_SELF_BUILD = ACHIEVED`. `MERGED_TO_MAIN = NO`. At that point `SELF_BUILD_READY` was on hold for final self-build certification; it is now `YES` (see [Phase 4 closure](#phase-4-closure)). REM-007 is PASS at `8eb0467`, REM-008 is PASS at `566d1cd`, and REM-009 is PASS at `b109c04`. `READY_FOR_FINAL_SELF_BUILD_CERTIFICATION = YES` was recorded then; certification had not yet started. Replaying an existing patch with zero model calls is not supported. Any further run needs a new, explicit human approval.

## REM-010: repair feedback / retry intelligence (planned)

PLANNED, priority HIGH. `CERTIFICATION_BLOCKER = NO`, `AUTONOMOUS_REPAIR_MATURITY_BLOCKER = YES`. Found during REM-009: the frozen executor's `featurePrompt` has no restrictions parameter, so the restriction and repair-feedback lines BUNTY passes between attempts never reach the model in feature missions. Not implemented; a fix touches the frozen executor and needs its own approval. Tracked in the [backlog](../roadmap/BUNTY_BACKLOG.md) and as GAP-001 in the [gap register](../roadmap/BUNTY_GAP_REGISTER.md).

## Final certification attempt 1: FAIL

Work order `WORK-179DFE6DBCC3695971`, patch `PATCH-A8117B83BB85DA37EE`, test run `TRUN-6438DB77A321C3BBCD`, review `REV-37DA0BF7551282F415` = `CHANGES_REQUIRED`. 1 model call ($0.042196).

- Cause: `ACCEPTANCE_TEST_EVIDENCE_SCOPE_CONTAMINATION`. `CODE_DEFECT = NO`, `MODEL_DEFECT = NO`.
- The generated feature and tests are correct. The new test file has exactly `AC-01 formatFileCount(0) returns "0 files"`, `AC-02 formatFileCount(1) returns "1 file"` and `AC-03 formatFileCount(2) returns "2 files"`, one ID per title, each asserting its observable.
- `TYPECHECK`, `FULL_REGRESSION` (327 tests, 0 failures) and `SECURITY` passed; the focused `NAMED_TESTS` command itself passed 3/3.
- `NAMED_TESTS` and `ACCEPTANCE_EVIDENCE` failed: AC-01 was reported `MULTIPLE_TEST_IDS` against the h2c regression title "keeps BUNTY AC-01/02/03 as executor AC-01/02/03 …", and AC-02 `MISPLACED_TEST_ID` against "reproduces Run 5: the leading-ID rule bound AC-02 …".

The attempt stays FAIL. It is not reinterpreted after REM-010A.

## REM-010A: acceptance-test evidence scope isolation

- **Root cause.** `verifyChangePackage` (`verification.ts`) pushed the titles of every test command and every full-regression shard into one `testRuns` list, and `matchTestRequirements` searched all of it. Inside an acceptance scope its multiple-ID and misplaced-ID rules are correct; applied to the whole suite, any regression title mentioning an AC ID poisoned the work order's IDs. `test-identity.ts` and `acceptance-evidence.ts` were not at fault: source evidence was already read only from the patch's test files.
- **Fix.** For `STRUCTURED` orders, requirements are matched only against the `NAMED_TESTS` run over the patch's own added or modified test files (already enforced against `ALLOWED_SCOPE`). `namedTests.acceptanceScope` records `PATCH_TEST_FILES` and the files, and a NAMED_TESTS failure names the scope. A patch without a test file fails closed. `LEGACY` orders, which carry no AC IDs, keep the previous all-runs rule (`ALL_TEST_RUNS`). `FULL_REGRESSION` is unchanged: mandatory, every shard, compared with the attestation.
- **Preserved.** REM-007 stable IDs, exact equality, `AC-010` never satisfying `AC-01`, malformed and duplicate IDs failing closed; REM-008 one ID per title, structured evidence, observable assertions, behavioural/scope separation; REM-009 canonical criteria. No frozen executor file changed.
- **`REGRESSION` criterion.** It is executor-internal verification metadata: `regressionCriterionId` with `verification: "FULL_REGRESSION"`, proven by the full regression. BUNTY's acceptance IDs come only from `ACCEPTANCE_CRITERIA`, and the ID grammar never matches `REGRESSION`, so it needs no named test and no evidence binding. No change.

Evidence: h2c has 49 tests. The new REM-010A tests reproduce attempt 1 (all-runs matching gives AC-01 `MULTIPLE_TEST_IDS`, AC-02 `MISPLACED_TEST_ID`) and prove that, with regression titles carrying AC-01/AC-02, multiple and misplaced IDs, `AC-010` and Run 5 text, the true acceptance file passes `NAMED_TESTS` and `ACCEPTANCE_EVIDENCE` on both the full-suite and staged paths. Duplicate, misplaced, malformed, missing and mis-asserted acceptance tests still fail, a regression failure and a weakened existing test still fail, and legacy orders are unchanged. Host `npm run check` passes 330/330 and security passes. BSD-012 and the certification work order were not rerun and no coding model was called. `READY_FOR_FINAL_SELF_BUILD_CERTIFICATION_ATTEMPT_2 = YES`; attempt 2 has not been started.

### REM-010A closure audit (NO_FALSE_DONE): PASS

**Exact replay of attempt 1.** A temporary worktree of `8aff502` (the pre-fix parent of the REM-010A commit) was built. The same inputs went through `verifyChangePackage` of both builds:

- the order rebuilt from `work-order.json`, which reproduces `WORK-179DFE6DBCC3695971`;
- both files of `PATCH-A8117B83BB85DA37EE`, byte for byte;
- the BUNTY profile;
- a staged regression of every shard in BUNTY's real test manifest, emitting node-style nested TAP of each real test file's titles.

The pre-fix build failed `NAMED_TESTS` and `ACCEPTANCE_EVIDENCE`. Its `NAMED_TESTS` detail was byte-identical to the ledger of `TRUN-6438DB77A321C3BBCD`. The post-fix build passed every check, with AC-01, AC-02 and AC-03 `BOUND` to `tests/file-count-format.test.ts` and 26 regression shards run. The temporary worktree was removed. A committed h2c test repeats the post-fix replay on every run: the exact order and patch, describe/it with quoted titles, every real shard, and source title equal to executed title. It also reproduces the ledger detail byte for byte from the attempt-1 title set.

| Stage | Audited boundary | Result |
| --- | --- | --- |
| Work Order and canonical contract | IDs come only from `ACCEPTANCE_CRITERIA`; REM-009 refuses reordered, duplicate and malformed contracts | Sound |
| Executor handoff and prompt | Criteria verbatim, listed once; `REGRESSION` is `FULL_REGRESSION` metadata | Sound (REM-009 tests) |
| Generated test identity | One ID per title, leading position; an `AC-04` from another order raises an issue | Sound, fails closed |
| Targeted execution | `NAMED_TESTS` runs every changed test file in one command | Sound |
| TAP parsing | `# SKIP` and `# TODO` are never passing; suite titles appear in TAP | Sound; a suite-level ID gives `SOURCE_NOT_FOUND` |
| Named-test matching | Structured orders read only the `NAMED_TESTS` run; a second changed file with the same ID gives `DUPLICATE_TEST_ID` | Sound, fails closed |
| Evidence binding | Source must be a test in a changed file; a title renamed at runtime gives `TITLE_MISMATCH` | Sound, fails closed |
| Scope evidence | Recomputed by the review from the diff | Sound (REM-008 tests) |
| Full regression | Every attested shard plus new tests, independent of acceptance | Sound |
| Review and decision | Rejects missing or partial acceptance evidence | Sound |
| Stale evidence | Every attempt gets a fresh worktree and a fresh verification. BUNTY builds `dist/` inside `FULL_REGRESSION` before `NAMED_TESTS`; if the regression cannot run, the order fails anyway. Historical artifacts are never read by the verifier. | Sound |

Exact acceptance titles that exist only in the regression suite give `MISSING_ID`, not evidence. A fresh `runWorkOrder` on the clean fixture is the end-to-end check. It uses a scripted model, staged validation, three observable criteria, three scope criteria and a describe/it test file with quoted titles. It reaches `PROPOSED` with `FULL_REGRESSION`, `NAMED_TESTS` and `ACCEPTANCE_EVIDENCE` passing, and with the review's `ACCEPTANCE_EVIDENCE`, `FULL_REGRESSION` and `CRITERIA_COVERAGE` passing.

**Definition of done:**

1. Root cause proven.
2. Exact failure reproduced before the fix.
3. Exact failure passes after the fix.
4. Adjacent boundaries audited.
5. Targeted regression passes: h2a 29, h2b 15, h2c 52, executor-v2 23, executor-security 19.
6. Full self-development regression passes.
7. Full repository `npm run check` passes 333/333.
8. `npm run security` passes.
9. REM-007, REM-008 and REM-009 are intact.
10. Historical runs are unchanged.
11. No unrelated AC or test namespace can affect the current order.
12. A fresh fixture passes the whole structured path.

All twelve hold.

**Adjacent defects found:** none. No code changed in the audit, and no frozen executor file changed.

**Known risks.** Each of these can only block a correct change, never accept a wrong one:

- The frozen executor's internal acceptance check matches an ID anywhere in any title. It can report a false MET only, and BUNTY's verifier is authoritative.
- A patch that modifies an existing test file brings all of that file's titles into the acceptance scope.
- Test titles built at runtime cannot be bound to source.

## Final certification attempt 2: PASS (ACCEPTED)

Work order `WORK-8C4C7C73CE2C9D0CFE` asked for a deterministic `formatProjectCount(count)` helper for BUNTY. It had 3 behavioural criteria (`AC-01` to `AC-03`) and 3 scope criteria, with `MAX_FILES` 2 and `MAX_REPAIR_ATTEMPTS` 1.

- Executor run `RUN-SDB834ED689DF26595` produced patch `PATCH-221A1A8329DF49C2B0` on base `85a3f0a`, the REM-010A closure audit commit. It used 1 model call (18,806 input and 961 output tokens, $0.047222).
- Test run `TRUN-621A91142AD8AA042B` ran in the Docker sandbox:

  | Check | Result |
  | --- | --- |
  | TYPECHECK | PASS |
  | FULL_REGRESSION | PASS: 26 shards, 337 tests, 0 failures, against `ATTEST-85A3F0A4C2D7-FC06FF3E` (334 attested plus the new test file) |
  | SECURITY | PASS |
  | NAMED_TESTS | PASS, 3/3, run over the patch's own test file only |
  | ACCEPTANCE_EVIDENCE | PASS: 3 behavioural criteria bound, 3 scope criteria proven by the diff |
  | WEB_BUILD | Not applicable |
  | LINT | Not configured |

- Independent review `REV-C018F9162017A20AB2` returned `PASS`.
- Human reviewer `USR-REVIEWER001` approved it with `APPROVAL_GRANT` (`APP-59FF2AC027932BDAC8`). The approval created commit `cb64c4d34c0b948c8a4323674e527c093f1084f6` on `bunty/accepted/WORK-8C4C7C73CE2C9D0CFE`. Status is `ACCEPTED`.
- The branch is not merged, and `main` was not moved by the acceptance.

Attempt 1 (`WORK-179DFE6DBCC3695971`) stays historical FAIL and is not reinterpreted. Run 5 (`WORK-19817FDC23BEE0A168`) stays historical ACCEPTED and unmerged.

## Phase 4 closure

**`BSD-012 = PASS`, `FINAL_SELF_BUILD_CERTIFICATION = PASS`, `FINAL_CERTIFICATION_ACCEPTED = YES`, `SELF_BUILD_READY = YES`, `FIRST_GOVERNED_SELF_BUILD = ACHIEVED`.** Phase 4 Controlled Self-Development is CLOSED.

- **How certification was reached:**
  - REM-007 gave named tests a stable ID.
  - REM-008 aligned acceptance evidence.
  - REM-009 made the Work Order the only authority for acceptance criteria.
  - REM-010A scoped acceptance identity to the patch's own test files.
  - A NO_FALSE_DONE closure audit passed before attempt 2.
  - Attempt 2 is the first governed run that exercised all four together.
- **Policy is unchanged.** BUNTY stops at `PROPOSED`. Acceptance creates a commit on `bunty/accepted/<WORK-ID>` only. Merging stays a human action.
- **Open follow-ups**, none of which blocks certification:
  - REM-010 repair feedback / retry intelligence: PLANNED, priority HIGH; tracked as GAP-001.
  - GAP-011: frozen executor prompt delimiter escaping.
  - Both need approved frozen-executor changes.
- **Next phase:** Phase 5 Self-Improvement Intelligence (`READY`). The foundation work, in order:
  1. Error Intelligence
  2. Failure Memory
  3. Capability / Gap Engine
  4. Priority Engine
  5. Process Intelligence
  6. The project audit / multi-project orchestration foundation
