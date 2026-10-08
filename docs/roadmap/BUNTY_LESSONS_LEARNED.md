# BUNTY Lessons Learned

Status: CANONICAL (rendered from `BUNTY_LESSONS_LEARNED.json`; edit the JSON and re-render, keeping both identical)
Last updated: 2026-10-08

Each lesson follows the cycle: ERROR / INCIDENT → root-cause evidence → remediation → verification → LESSON_ID → reusable failure pattern.

## Rules

- Lessons are operational and system learning recorded as evidence-linked records. They are not model-weight self-modification.
- Historical results are never changed. A failed run stays FAIL; the lesson records what was learned from it.
- A lesson is VERIFIED only when its remediation has verifying evidence; otherwise it stays OPEN.
- Secrets are never recorded, only the pattern.

## Index

| ID | Lesson | Status | Incident |
|---|---|---|---|
| LESSON-001 | Shell argument parsing can silently corrupt work-order input | VERIFIED | BSD-012 Run 1 (WORK-0301332F717D5A109C) |
| LESSON-002 | A model will write files outside the approved paths unless paths are machine-enforced | VERIFIED | BSD-012 Run 1 |
| LESSON-003 | Tooling that assumes a normal Git checkout breaks inside isolated worktrees | VERIFIED | BSD-012 Run 1 |
| LESSON-004 | New-file tasks need minimal, explained example context | VERIFIED | BSD-012 Run 1 remediation set |
| LESSON-005 | One monolithic test command does not fit a bounded runtime budget | VERIFIED | BSD-012 Run 2 (WORK-F58158C70E4B0B4F87, RUN-SDB27896B0496BD8D8) |
| LESSON-006 | A required test supplied as a file path can never match a test title | VERIFIED | BSD-012 Run 3 (WORK-717C40F9F4D731653A) |
| LESSON-007 | Exact-title matching rejects correct work that rewords a title | VERIFIED | BSD-012 Run 4 (WORK-7644331D64D3354A99) |
| LESSON-008 | Two authorities numbering the same criteria produce false-positive acceptance | VERIFIED | BSD-012 Run 5 (WORK-19817FDC23BEE0A168), found after acceptance |
| LESSON-009 | A starved host must produce a blocked result, not a pass or a fail | VERIFIED | REM-005 Docker evidence collection |
| LESSON-010 | Connection strings printed to output expose secrets | VERIFIED | An operator session printed a database connection string including its password (no repository evidence ID; value never recorded). |
| LESSON-011 | Restrictions passed to a component are useless if its prompt never renders them | OPEN | Found during REM-009 |
| LESSON-012 | Regression evidence must never enter an acceptance identity namespace | VERIFIED | Final self-build certification attempt 1 (WORK-179DFE6DBCC3695971) |
| LESSON-013 | A NO_FALSE_DONE closure audit before certification | VERIFIED | Final self-build certification attempt 2 (WORK-8C4C7C73CE2C9D0CFE) |
| LESSON-014 | Check the protected boundary and feature scope before choosing a code location | VERIFIED | Phase 5 runtime planning proposed packages/memory/src as a self-developable home; it is protected by P3-MEMORY, and governance imports would make any new module protected too |
| LESSON-015 | A dependency closure that skips already-protected files cannot protect a carved-out folder | VERIFIED | P5-011 design: capability files under the SELF-DEV prefix are protected by rule, so protectedDependencyClosure() skipped them; once a scope grant lifted SELF-DEV, capability code imported by governance would have become writable |
| LESSON-016 | A retry gate must spend model calls only on concrete repair evidence | VERIFIED | WORK-7B438BEC206BE7AF0F ended BLOCKED / BUDGET_EXHAUSTED (5 model calls, $0.6227) after a candidate that passed the full regression was re-implemented from scratch and truncated replies were charged as repairs |
| LESSON-017 | An environment interruption is not an implementation defect | VERIFIED | WORK-43ED9B7229270BE4AA halted POLICY_BLOCK and INC-50159637E9F6ACEFD7 was recorded TEST_DEFECT, although the host slept during verification and no test ran |
| LESSON-018 | Compare the base before asking a human to approve | VERIFIED | The verified proposal of WORK-43ED9B7229270BE4AA was put in front of the human and denied (APP-4365EE88AC7D4BCBBA) because its BASE_REVISION 10c9440f47 was no longer HEAD after the DEC-036 commit |
| LESSON-019 | A restart must read how far the run got before it acts | VERIFIED | DEC-038 stabilization audit: a run lost mid-execution looked re-runnable or undecidable, store commits had a kill window between append and rename, and npm run check failed once on a transient Windows EPERM rename |

## LESSON-001: Shell argument parsing can silently corrupt work-order input

| Field | Value |
|---|---|
| Incident | BSD-012 Run 1 (WORK-0301332F717D5A109C) |
| Root-cause evidence | Windows cmd.exe caret handling corrupted the work-order input passed on the command line. |
| Remediation | REM-001: structured, hash-verified CLI input files. |
| Verification | 91d52e2 with tests; Run 1 remains FAIL. |
| Reusable failure pattern | Never pass governed structured input through shell arguments; pass a file and verify its hash. |
| Status | VERIFIED |
| Evidence | WORK-0301332F717D5A109C, REV-19196D8F1770CC18BA, 91d52e2 |
| Risks | None |

## LESSON-002: A model will write files outside the approved paths unless paths are machine-enforced

| Field | Value |
|---|---|
| Incident | BSD-012 Run 1 |
| Root-cause evidence | The model wrote unapproved file names (format-duration.*). |
| Remediation | REM-003: approved paths enforced before any proposal is applied. |
| Verification | ebb42de with tests. |
| Reusable failure pattern | Approved scope is enforced by code before apply, never by prompt wording alone. |
| Status | VERIFIED |
| Evidence | WORK-0301332F717D5A109C, ebb42de |
| Risks | RSK-002 |

## LESSON-003: Tooling that assumes a normal Git checkout breaks inside isolated worktrees

| Field | Value |
|---|---|
| Incident | BSD-012 Run 1 |
| Root-cause evidence | The repository-index test could not resolve Git HEAD inside the Docker worktree. |
| Remediation | REM-002: worktree-safe index with fail-closed default. |
| Verification | a346d81 with tests. |
| Reusable failure pattern | Test repository tooling in the same isolation it will run in (worktree, container). |
| Status | VERIFIED |
| Evidence | WORK-0301332F717D5A109C, a346d81 |
| Risks | None |

## LESSON-004: New-file tasks need minimal, explained example context

| Field | Value |
|---|---|
| Incident | BSD-012 Run 1 remediation set |
| Root-cause evidence | Recorded with REM-001 to REM-004 as part of the Run 1 remediation. |
| Remediation | REM-004: new-file context selection. |
| Verification | 36e3568 with tests. |
| Reusable failure pattern | When a task creates files that do not exist yet, give read-only pattern examples, not the whole module. |
| Status | VERIFIED |
| Evidence | 36e3568 |
| Risks | None |

## LESSON-005: One monolithic test command does not fit a bounded runtime budget

| Field | Value |
|---|---|
| Incident | BSD-012 Run 2 (WORK-F58158C70E4B0B4F87, RUN-SDB27896B0496BD8D8) |
| Root-cause evidence | The executor baseline ran the whole suite as one npm test in Docker and hit the 10-minute timeout; INCONCLUSIVE with 0 model calls. |
| Remediation | REM-005: staged validation with sharded regression and baseline attestation (approved frozen change). |
| Verification | a507ca1, 93c05cf, 12d6f57; host-tested. Run 2 remains FAIL. |
| Reusable failure pattern | Shard long suites per file with their own timeouts; never raise a timeout to hide the problem. |
| Status | VERIFIED |
| Evidence | WORK-F58158C70E4B0B4F87, RUN-SDB27896B0496BD8D8, 93c05cf |
| Risks | RSK-007 |

## LESSON-006: A required test supplied as a file path can never match a test title

| Field | Value |
|---|---|
| Incident | BSD-012 Run 3 (WORK-717C40F9F4D731653A) |
| Root-cause evidence | TEST_REQUIREMENTS held tests/duration-format.test.ts; NAMED_TESTS failed in both attempts (REV-9B149F17B26F24B509, REV-83011E86F0DA10ECE9). |
| Remediation | REM-007 identity matching and REM-008 refusal of test requirements without an ID in structured orders. |
| Verification | 8eb0467, 566d1cd. Run 3 remains FAIL. |
| Reusable failure pattern | Validate the shape of every requirement when the work order is planned, before any model call. |
| Status | VERIFIED |
| Evidence | WORK-717C40F9F4D731653A, REV-9B149F17B26F24B509, REV-83011E86F0DA10ECE9 |
| Risks | RSK-005 |

## LESSON-007: Exact-title matching rejects correct work that rewords a title

| Field | Value |
|---|---|
| Incident | BSD-012 Run 4 (WORK-7644331D64D3354A99) |
| Root-cause evidence | The verifier required the full English title of AC-01; the model kept the ID and reworded the title (REV-3ABCE62684AB3745DD). |
| Remediation | REM-007: match requirements by stable acceptance ID. |
| Verification | 8eb0467 with tests. Run 4 remains FAIL. |
| Reusable failure pattern | Bind evidence to stable identifiers, not to free text. |
| Status | VERIFIED |
| Evidence | WORK-7644331D64D3354A99, PATCH-D3CF9568DFB501782D, REV-3ABCE62684AB3745DD, 8eb0467 |
| Risks | RSK-005 |

## LESSON-008: Two authorities numbering the same criteria produce false-positive acceptance

| Field | Value |
|---|---|
| Incident | BSD-012 Run 5 (WORK-19817FDC23BEE0A168), found after acceptance |
| Root-cause evidence | The frozen executor numbered its own criteria from the goal sentence, so titles carried two IDs ('AC-02 AC-01 ...') and REM-007 read only the leading ID. |
| Remediation | REM-008: one ID per title and structured acceptance evidence. REM-009: the Work Order is the only authority for acceptance IDs. |
| Verification | 566d1cd and b109c04 with tests. Run 5 stays ACCEPTED, preserved and unmerged as historical evidence. |
| Reusable failure pattern | Exactly one component owns each identifier; every other component carries it verbatim and fails closed on mismatch. |
| Status | VERIFIED |
| Evidence | WORK-19817FDC23BEE0A168, PATCH-D3DF45F853EB40E4B0, APP-6D4567D7819F1E6107, 566d1cd, b109c04 |
| Risks | RSK-005 |

## LESSON-009: A starved host must produce a blocked result, not a pass or a fail

| Field | Value |
|---|---|
| Incident | REM-005 Docker evidence collection |
| Root-cause evidence | Preflight measured 874 MB free physical memory against a 2,048 MB minimum. |
| Remediation | Resource preflight returns ENVIRONMENT_RESOURCE_BLOCKED; product code is never changed to compensate for low RAM. |
| Verification | REM-005 tests; evidence recorded in current state. |
| Reusable failure pattern | Separate environment capacity from product correctness in every verdict. |
| Status | VERIFIED |
| Evidence | REM-005 |
| Risks | None |

## LESSON-010: Connection strings printed to output expose secrets

| Field | Value |
|---|---|
| Incident | An operator session printed a database connection string including its password (no repository evidence ID; value never recorded). |
| Root-cause evidence | Operator session record. |
| Remediation | Standing rule: never print secrets or .env values; security check scans for secret-like tokens. |
| Verification | npm run security passes on every commit. |
| Reusable failure pattern | Redact before display; treat any command that echoes environment configuration as secret-bearing. |
| Status | VERIFIED |
| Evidence | None recorded |
| Risks | RSK-004 |

## LESSON-011: Restrictions passed to a component are useless if its prompt never renders them

| Field | Value |
|---|---|
| Incident | Found during REM-009 |
| Root-cause evidence | featurePrompt in the frozen executor has no restrictions parameter, so BUNTY's restriction and repair-feedback lines never reach the model in feature missions. |
| Remediation | REM-010 (planned). |
| Verification | Pending. |
| Reusable failure pattern | For every input a component accepts, a test proves it reaches the place it is meant to influence. |
| Status | OPEN |
| Evidence | None recorded |
| Risks | RSK-008 |

## LESSON-012: Regression evidence must never enter an acceptance identity namespace

| Field | Value |
|---|---|
| Incident | Final self-build certification attempt 1 (WORK-179DFE6DBCC3695971) |
| Root-cause evidence | TRUN-6438DB77A321C3BBCD: the focused acceptance run passed 3/3, but named-test matching also searched every full-regression shard, so h2c titles mentioning AC-01 and AC-02 were reported as MULTIPLE_TEST_IDS and MISPLACED_TEST_ID. |
| Remediation | REM-010A: structured work orders match requirements only against the NAMED_TESTS run over the patch's own test files; the scope is recorded in the verification result. |
| Verification | h2c REM-010A tests; npm run check 330/330. Closure audit: the pre-fix build reproduces the attempt-1 ledger detail byte for byte and the fixed build passes the same inputs; pipeline boundaries fail closed; a fresh fixture run reaches PROPOSED; npm run check 333/333. Attempt 1 remains FAIL. |
| Reusable failure pattern | Each kind of evidence proves one thing: acceptance tests prove acceptance IDs, the full regression proves regression safety. Never let one evidence set be searched for the other's identifiers. |
| Status | VERIFIED |
| Evidence | WORK-179DFE6DBCC3695971, TRUN-6438DB77A321C3BBCD, REV-37DA0BF7551282F415 |
| Risks | RSK-005 |

## LESSON-013: A NO_FALSE_DONE closure audit before certification

| Field | Value |
|---|---|
| Incident | Final self-build certification attempt 2 (WORK-8C4C7C73CE2C9D0CFE) |
| Root-cause evidence | Before attempt 2, the REM-010A closure audit (85a3f0a) replayed attempt 1 exactly against the pre-fix and fixed builds, audited every acceptance-pipeline stage and ran a fresh structured fixture. Attempt 2 then passed every check on its first governed run (TRUN-621A91142AD8AA042B). |
| Remediation | Gate each certification attempt behind a closure audit: exact reproduction before the fix, exact pass after it, adjacent boundaries audited, full regression, and a fresh end-to-end fixture. |
| Verification | Attempt 2 ACCEPTED: REV-C018F9162017A20AB2 PASS, APP-59FF2AC027932BDAC8, commit cb64c4d (not merged). Attempt 1 stays FAIL. |
| Reusable failure pattern | A remediation is done only when the exact failure is reproduced before the fix and passes after it, and the neighbouring failure modes are proven to fail closed. Spending a governed run on an unaudited fix risks another certification failure. |
| Status | VERIFIED |
| Evidence | 85a3f0a, WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, REV-C018F9162017A20AB2, APP-59FF2AC027932BDAC8, cb64c4d |
| Risks | RSK-005 |

## LESSON-014: Check the protected boundary and feature scope before choosing a code location

| Field | Value |
|---|---|
| Incident | Phase 5 runtime planning proposed packages/memory/src as a self-developable home; it is protected by P3-MEMORY, and governance imports would make any new module protected too |
| Root-cause evidence | protectedMatch() and protectedDependencyClosure() in services/self-development/src/protected-boundary.ts: of the PRJ-PHASE1000 feature scope only packages/ui/src, packages/language/src and apps/web/app (minus protected files) are writable, and none can host governance code. |
| Remediation | CONTINUE computes engine-executability per candidate from scopeViolation() and the runtime feature scope and labels protected work NEEDS_APPROVED_SCOPE_CHANGE instead of failing at run time; the scope change is P5-011. |
| Verification | tests/p5a-mission-foundation.test.ts: Phase 5 areas resolve to NEEDS_APPROVED_SCOPE_CHANGE and approval is refused with a POLICY_DENIAL incident. |
| Reusable failure pattern | Placing new code by convenience without checking the protected boundary, the dependency closure and the runtime feature scope produces work the engine will refuse late. |
| Status | VERIFIED |
| Evidence | tests/p5a-mission-foundation.test.ts, GAP-027 |
| Risks | RSK-005 |

## LESSON-015: A dependency closure that skips already-protected files cannot protect a carved-out folder

| Field | Value |
|---|---|
| Incident | P5-011 design: capability files under the SELF-DEV prefix are protected by rule, so protectedDependencyClosure() skipped them; once a scope grant lifted SELF-DEV, capability code imported by governance would have become writable |
| Root-cause evidence | protectedDependencyClosure() in services/self-development/src/protected-boundary.ts skipped every import target that protectedMatch() already protected. |
| Remediation | Grantable capability files now join the closure when imported from outside the capabilities folder, and isAuthorizablePath() and protectedMatch() refuse closure members even with a grant. |
| Verification | tests/p5b-scope-authorization.test.ts: capability code imported by governance stays PROTECTED-DEPENDENCY under a genuine grant. |
| Reusable failure pattern | Adding an exception to one boundary rule without re-checking every derived protection (closure, identifiers, patterns) silently widens it. |
| Status | VERIFIED |
| Evidence | tests/p5b-scope-authorization.test.ts, DEC-031 |
| Risks | RSK-005 |

## LESSON-016: A retry gate must spend model calls only on concrete repair evidence

| Field | Value |
|---|---|
| Incident | WORK-7B438BEC206BE7AF0F (CAP-MSN-002 SLICE-01) ended BLOCKED / BUDGET_EXHAUSTED with 5 model calls and $0.6227 after its first candidate had passed the full regression, security and acceptance evidence |
| Root-cause evidence | Ledger seq 11-17: review CHANGES_REQUIRED for DUPLICATE_ARCHITECTURE only; the orchestrator re-ran the executor from the base revision with text feedback; all 3 replies of attempt 2 used exactly 8000 output tokens (the cap); proposeFeature charged each unparseable truncated reply to budget.beforeRetry(), the same counter as MAX_REPAIR_ATTEMPTS; the run ended BUDGET_EXHAUSTED with 0 repairs and an EMPTY patch, which error intelligence mapped to SECURITY_EVENT. The executor's REGRESSION NOT_MET was informational (targeted run) and did not trigger the retry. |
| Remediation | DEC-035: NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE with recorded REPAIR_AUTHORIZED / REPAIR_REFUSED; truncation detected (MODEL_OUTPUT_TRUNCATED) and never re-asked; output cap sized to the change limit; format retries apart from repairs; repairs counted across the work order; incremental, edits-only repair of a reviewed candidate; EMPTY patch after model exhaustion classified HARNESS_DEFECT; one SLICE_RETRY per protected harness remediation. |
| Verification | tests/p5g-retry-gate.test.ts: exact pattern reaches PROPOSED with one model call; AC and regression failures authorize a repair with evidence; harness, environment and truncation stops make no further model call; SLICE_RETRY plans a new work order without running it and leaves the old ledger unchanged. |
| Reusable failure pattern | Treating every non-accepted attempt as a reason to call the model again, and counting harness failures (truncation, parse errors) as repairs, burns the repair budget without ever fixing the candidate. |
| Status | VERIFIED |
| Evidence | tests/p5g-retry-gate.test.ts, DEC-035 |
| Risks | none recorded |

## LESSON-017: An environment interruption is not an implementation defect

| Field | Value |
|---|---|
| Incident | WORK-43ED9B7229270BE4AA (CAP-MSN-002 SLICE-01) halted POLICY_BLOCK / SECURITY_CHECK_FAILED and INC-50159637E9F6ACEFD7 was recorded TEST_DEFECT, although no test ran: the host slept during verification of PATCH-5BD56EC577745C64E4 |
| Root-cause evidence | The Windows System log shows the host asleep from 09:53:04Z to 11:45:20Z, two minutes after the full-regression build started in the sandbox. The sleep counted against the runtime budget: the build was reported timed out after 6,775,349 ms, the full regression ran 0 of 33 test files, and SECURITY and NAMED_TESTS never started but were recorded FAIL. The retry gate checked SECURITY before the broken regression, so the not-run SECURITY check became POLICY_BLOCK; error intelligence mapped the halt to TEST_DEFECT. |
| Remediation | DEC-036: NOT_RUN and INTERRUPTED check states; HOST_SUSPENDED detection from timer overshoot and heartbeat gaps; interruptions classified ENVIRONMENT_RECOVERY before SECURITY and mapped to ENVIRONMENT; the preserved candidate is re-verified with 0 model calls under separate repair, verification-run and environment-recovery counts; REM-HARNESS-002 links the old incident to the recovery without rewriting it. |
| Verification | tests/p5h-environment-recovery.test.ts: a suspend during the build gives HOST_SUSPENDED with NOT_RUN later checks; a NOT_RUN SECURITY check is not POLICY_BLOCK; real security and test failures keep their classes; the re-verification makes 0 model calls, charges no repair and reaches review; limits are enforced; the autopilot resumes the same work order and patch across a restart. |
| Reusable failure pattern | Recording a check that never ran as FAIL turns a sleeping laptop into a policy block or a test defect, and invites either a wasted model repair or a needless re-plan. Unknown is NOT_RUN, and an interruption is answered by verifying the same candidate again. |
| Status | VERIFIED |
| Evidence | tests/p5h-environment-recovery.test.ts, DEC-036, WORK-43ED9B7229270BE4AA, INC-50159637E9F6ACEFD7 |
| Risks | none recorded |

## LESSON-018: Compare the base before asking a human to approve

| Field | Value |
|---|---|
| Incident | WORK-43ED9B7229270BE4AA (CAP-MSN-002 SLICE-01): PATCH-6794E49DF8B685F027 was verified and reviewed PASS on 10c9440f47, then the DEC-036 commit moved HEAD to 677cba9cb2. The human was asked to approve and the approval gate denied it (APP-4365EE88AC7D4BCBBA): BASE_REVISION is no longer HEAD; re-run the work order. |
| Root-cause evidence | The autopilot stopped at WORK_ORDER_DECISION without comparing the proposal's base with HEAD. The 32 files changed between the two revisions include neither candidate file, and no commit carries the work order's trailer, so the same patch applies unchanged. Re-running the work order would have re-planned and spent model calls; the verification budget (3 of 3) was already used. |
| Remediation | DEC-037: the autopilot compares BASE_REVISION with HEAD before the decision gate; an unrelated HEAD move replays the same patch onto HEAD (identical PATCH_ID) and re-verifies it with 0 model calls under a separate STALE_BASE_REPLAY_COUNT (max 2); an overlap or a commit of the same work order is STALE_BASE_CONFLICT for a human; the denied approval is kept as stale-base evidence and the stale proposal is archived. |
| Verification | tests/p5i-stale-base-recovery.test.ts: base equal goes to the normal gate; unrelated HEAD replays and re-verifies with 0 model calls and the same PATCH_ID; a candidate-file change is a conflict with no replay; a stale proposal cannot be approved; the replayed proposal records HEAD; work order, criteria and scope unchanged; the denied approval stays in the ledger; the human gate decides; no auto-merge; a killed replay resumes in the same worktree; at most two replays; the live 10c9440f47..HEAD range is REPLAYABLE. |
| Reusable failure pattern | A human gate is only meaningful on a proposal that can actually be accepted. Check every precondition the gate enforces before asking, and answer a stale base by replaying the same patch, not by regenerating it. |
| Status | VERIFIED |
| Evidence | tests/p5i-stale-base-recovery.test.ts, DEC-037, WORK-43ED9B7229270BE4AA, APP-4365EE88AC7D4BCBBA |
| Risks | A replay that passes on HEAD is re-verified by the full regression, not re-reviewed by a model; a semantic interaction with unrelated files is caught only by tests. |
## LESSON-019: A restart must read how far the run got before it acts

| Field | Value |
|---|---|
| Incident | DEC-038 stabilization audit: EXECUTOR_RUN was written only after the executor returned and work-order.json only after the run, so a process lost mid-run looked either re-runnable or undecidable; the checkpoint and mission-state commits had a kill window between the ledger append and the rename; npm run check failed once on a transient Windows EPERM when renaming checkpoint.json.tmp (p5i test 12). |
| Root-cause evidence | orchestrator.ts appended EXECUTOR_RUN after runEngineeringMission returned, and interruptedRun() searched the whole ledger for EXECUTOR_RUN without USAGE_RECORDED. runPlannedWorkOrder wrote work-order.json after runWorkOrder. CheckpointStore.commit and MissionStore.commit appended, then renamed, and load() rejected a file one entry behind. renameSync had no retry. |
| Remediation | DEC-038: EXECUTOR_STARTED before any model call and RUN_RESULT at the end of every run; run-state.ts turns a lost run into governed evidence once (PROCESS_INTERRUPTED re-verify with 0 model calls, RUN_INTERRUPTED for a human, RUN_RESULT reconciliation); a run lock; roll-forward of exactly one verified checkpoint or mission-state entry; bounded rename retry; STATE_DIVERGENCE stop; unsliced relink. |
| Verification | tests/p5j-autopilot-stability.test.ts: engine killed after EXECUTOR_STARTED, PATCH_CREATED and RUN_RESULT; autopilot restart, resource, transport-failure, live-lock and divergence cases; checkpoint and mission-state roll-forward; WORK-DAB291F572E0BAF399, WORK-7B438BEC206BE7AF0F and WORK-43ED9B7229270BE4AA read unchanged. scripts/autopilot-certify.mjs RUN A/B/C with real process kills. |
| Reusable failure pattern | Write the intent before an irreversible step and the result before anything that can lag behind it; on restart, decide from that evidence and never from a file that is written last. |
| Status | VERIFIED |
| Evidence | tests/p5j-autopilot-stability.test.ts, scripts/autopilot-certify.mjs, DEC-038 |
| Risks | The certification engine is scripted at the AutopilotOps boundary; a real host sleep and a real Docker restart are not exercised. |
