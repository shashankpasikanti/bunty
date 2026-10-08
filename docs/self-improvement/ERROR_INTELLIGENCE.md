# Error Intelligence (CAP-SI-001)

Status: ARCHITECTURE DEFINED. CAP-ERR-001 and CAP-ERR-002 are `IMPLEMENTED` (SECURITY_VERIFIED) in `services/self-development/src/phase5/error-intelligence.ts` and `incident-registry.ts`; CAP-ERR-003 to CAP-ERR-005 are `PLANNED`.
Last updated: 2026-10-08

Error intelligence turns every failure BUNTY meets into a classified, evidenced incident with a safe next step. It builds on what exists and replaces none of it:

- `BuntyErrorClass` and `BuntyOperationalError` (H1-E taxonomy, `ERR` IDs) in [`packages/errors/src/index.ts`](../../packages/errors/src/index.ts) stay the operational error contract for runtime services.
- The frozen executor's `ErrorRegistry` and `failureSignature` in [`services/engineering-executor/src/error-registry.ts`](../../services/engineering-executor/src/error-registry.ts) stay the per-run test-failure registry. It is read, never edited.
- Anti-thrashing (`signaturesOf`, `assessNextAttempt`) in [`services/self-development/src/anti-thrashing.ts`](../../services/self-development/src/anti-thrashing.ts) stays the cross-attempt stop rule.

Phase 5 adds a classification layer above them and an incident registry that links them together.

## Capabilities

| ID | Name | Responsibility |
|---|---|---|
| CAP-ERR-001 | Deep Error Classification | Assign one Phase 5 failure class and one layer to every failure, deterministically, from its evidence |
| CAP-ERR-002 | Incident Registry | Append-only, hash-chained record of incidents; one incident groups related failures |
| CAP-ERR-003 | Root Cause Evidence | Track root-cause status and the evidence that proves it |
| CAP-ERR-004 | Recovery Recommendation | Propose a recovery action from known patterns and lessons |
| CAP-ERR-005 | Retry Safety Decision | Decide whether a retry is safe, needs rollback, or needs a human |

## Failure classes

| Class | Meaning | Example from BUNTY history |
|---|---|---|
| `CODE_DEFECT` | The change under test is wrong | (none yet in BSD-012; every generated feature was correct) |
| `TEST_DEFECT` | A test is wrong, weak or misaligned | Run 5 shifted titles (`AC-02 AC-01 …`) |
| `HARNESS_DEFECT` | BUNTY's verification or orchestration logic is wrong | Certification attempt 1: regression titles contaminated acceptance identity (REM-010A) |
| `CONTRACT_DEFECT` | Two components disagree on a contract | Run 5 double numbering of criteria (REM-009); Run 3 test requirement given as a file path |
| `MODEL_DEFECT` | The model output is wrong despite correct inputs | Run 1 model wrote unapproved file names |
| `CONTEXT_DEFECT` | The model received wrong or missing context | Missing new-file examples (REM-004) |
| `DEPENDENCY_FAILURE` | A library, package or service dependency failed | |
| `RESOURCE_EXHAUSTION` | Memory, disk or CPU below the needed level | REM-005 Docker evidence `ENVIRONMENT_RESOURCE_BLOCKED` (874 MB free) |
| `TIMEOUT` | A step exceeded its time budget | Run 2 baseline hit the 10-minute timeout |
| `NETWORK_FAILURE` | Network unreachable or unstable | |
| `AUTH_FAILURE` | Authentication or authorisation failed | |
| `POLICY_DENIAL` | A governance rule refused the action (correct behaviour, still recorded) | Protected boundary denial, approved-path rejection |
| `SECURITY_EVENT` | A security control fired or a secret was exposed | |
| `DATA_QUALITY` | Input data is malformed or inconsistent | Run 1 `cmd.exe` caret corruption of the work-order input |
| `EXTERNAL_PROVIDER` | A model or external API provider failed | |
| `CONFIGURATION` | Wrong configuration | |
| `ENVIRONMENT` | Host or OS behaviour, not BUNTY code | Run 1 Git `HEAD` unresolvable inside the Docker worktree |
| `UNKNOWN` | Not yet classified; never final for a closed incident | |

`POLICY_DENIAL` is not a defect. Recording it lets process intelligence see how often governance stops work and why.

## Layers

`MODEL`, `PROMPT`, `CONTEXT`, `EXECUTOR`, `VERIFIER`, `REVIEW`, `APPROVAL`, `ORCHESTRATOR`, `SANDBOX`, `HOST`, `CLI`, `STORAGE`, `NETWORK`, `PROVIDER`, `POLICY`, `TEST_SUITE`, `PRODUCT_CODE`.

The layer says where the failure surfaced; the class says what kind of failure it is. Certification attempt 1 is `HARNESS_DEFECT` at layer `VERIFIER`.

## Failure record

| Field | Type | Notes |
|---|---|---|
| `ERROR_ID` | `ERR-…` | Reuses the existing `ERR` prefix; an executor `EngineeringErrorRecord.id` can be used directly |
| `INCIDENT_ID` | `INC-…` | New prefix, added in the implementation slice |
| `WORK_ID` | `WORK-…` | When the failure belongs to a work order |
| `RUN_ID` | `RUN-…` | Executor or orchestrator run |
| `PROJECT_ID` | `PRJ-…` | Always required; incidents never cross projects |
| `CLASS` | failure class | One of the table above |
| `LAYER` | layer | One of the list above |
| `ROOT_CAUSE_STATUS` | `UNKNOWN`, `SUSPECTED`, `REPRODUCED`, `PROVEN`, `REMEDIATED`, `VERIFIED` | `PROVEN` needs a reproduction; `VERIFIED` needs the reproduction to pass after the fix |
| `EVIDENCE` | list of IDs | TRUN, REV, ledger entries, commits, log hashes |
| `RELATED_FAILURES` | list of `ERR-…` | Same signature or same incident |
| `KNOWN_PATTERN` | pattern ID or empty | From [failure memory](FAILURE_MEMORY.md) |
| `RETRY_SAFE` | boolean | From the retry safety decision |
| `ROLLBACK_REQUIRED` | boolean | True when partial state must be undone first |
| `HUMAN_REQUIRED` | boolean | True for every class or rule that requires a human |
| `RECOVERY_ACTION` | text and action code | Advisory only |
| `LESSON_ID` | `LESSON-…` or empty | Set when the incident produced or matched a lesson |

## Mapping existing error sources (CAP-ERR-001)

Classification maps; it never rewrites the source record.

| Existing source | Phase 5 class |
|---|---|
| `BuntyErrorClass` `USER_INPUT`, `VALIDATION` | `DATA_QUALITY` |
| `AUTH`, `PERMISSION` | `AUTH_FAILURE` |
| `POLICY` | `POLICY_DENIAL` |
| `NOT_FOUND`, `CONFLICT` | `CONFIGURATION` unless evidence points elsewhere |
| `DEPENDENCY` | `DEPENDENCY_FAILURE` |
| `MODEL` | `EXTERNAL_PROVIDER` for provider errors, `MODEL_DEFECT` for wrong output |
| `TOOL`, `INTERNAL` | `HARNESS_DEFECT` |
| `TIMEOUT` | `TIMEOUT` |
| `RATE_LIMIT`, `INTEGRATION` | `EXTERNAL_PROVIDER` |
| `DATABASE` | `DEPENDENCY_FAILURE` |
| `NETWORK` | `NETWORK_FAILURE` |
| `SECURITY` | `SECURITY_EVENT` |
| `UNKNOWN` | `UNKNOWN` |
| Executor test failure introduced by the patch (`introducedByCurrentPatch = true`) | `CODE_DEFECT` until evidence moves it |
| Executor test failure present at baseline | `ENVIRONMENT` or `TEST_DEFECT` (never charged to the patch) |
| Verifier check `NAMED_TESTS` or `ACCEPTANCE_EVIDENCE` failing with correct code | `HARNESS_DEFECT` or `CONTRACT_DEFECT`, decided by root-cause evidence |
| Resource preflight `ENVIRONMENT_RESOURCE_BLOCKED` | `RESOURCE_EXHAUSTION` |

When the mapping is ambiguous, the class is `UNKNOWN` with `ROOT_CAUSE_STATUS = SUSPECTED` and candidate classes listed in the evidence. A model may suggest a class but never assigns it.

## Retry safety decision (CAP-ERR-005)

| Condition | Decision |
|---|---|
| `SECURITY_EVENT`, `POLICY_DENIAL` | `RETRY_SAFE = false`, `HUMAN_REQUIRED = true` |
| Protected boundary crossed | Stop (existing anti-thrashing rule) |
| Same failure signatures as the previous attempt | Stop (existing anti-thrashing rule) |
| `MAX_REPAIR_ATTEMPTS` or model budget used | Stop with `HUMAN_REVIEW_REQUIRED` |
| `HARNESS_DEFECT` or `CONTRACT_DEFECT` | No retry of the same work order; a remediation is needed first |
| `TIMEOUT`, `NETWORK_FAILURE`, `EXTERNAL_PROVIDER` | Retry allowed with backoff, within budget, if no partial state was written |
| `RESOURCE_EXHAUSTION` | `ENVIRONMENT_RESOURCE_BLOCKED`; retry only after the resource check passes |
| Partial writes outside the worktree | `ROLLBACK_REQUIRED = true` before any retry |

The decision never relaxes an existing stop rule; it can only add stops.

## Incident registry (CAP-ERR-002)

- Append-only and hash-chained, following the self-development audit-ledger pattern.
- Per project. An incident never references another project's records.
- An incident is closed only with `ROOT_CAUSE_STATUS = VERIFIED` or an explicit human decision recorded with its reason.
- Historical incidents stay recorded after remediation; closing does not delete.
- The first data set is the BSD-012 history: Runs 1 to 5, certification attempt 1 and certification attempt 2, all from preserved evidence, read-only.
