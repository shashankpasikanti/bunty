# Process Intelligence (CAP-SI-006)

Status: ARCHITECTURE DEFINED. Children CAP-PI-001 to CAP-PI-004 are `PLANNED`. The umbrella stays `PARTIAL`: process events are recorded from Phase 1 (`ProcessEvent` in `packages/contracts/src/phase1.ts`, DEC-015) but not mined.
Last updated: 2026-10-08

Process intelligence lets BUNTY analyse its own development workflow: where time, attempts and model spend go, and which stage is the real bottleneck.

## Capabilities

| ID | Name | Responsibility |
|---|---|---|
| CAP-PI-001 | Development Process Events | One event stream per project for mission, work-order, executor, verification, review, approval and incident transitions |
| CAP-PI-002 | Bottleneck Detection | Find the stages that dominate elapsed time, attempts or failures |
| CAP-PI-003 | Repeated Failure Detection | Find the same class, layer or signature recurring across runs |
| CAP-PI-004 | Process Improvement Recommendations | Propose governance, harness or workflow changes with evidence |

## Event model

Each event carries: `EVENT_ID`, `PROJECT_ID`, `MISSION_ID`, `WORK_ID`, `RUN_ID`, `STAGE`, `FROM_STATE`, `TO_STATE`, `STARTED_AT`, `ENDED_AT`, `OUTCOME`, `INCIDENT_ID` (if any), `MODEL_CALLS`, `COST_USD` and `EVIDENCE`. Sources are the existing ledgers (self-development work-order ledgers, attestation ledger, executor evidence, approval records), read-only.

## Worked example: BSD-012

BSD-012 delivered small features (a duration formatter, then count formatters of about 20 lines). Getting to `BSD-012 = PASS` took five demonstration runs and two certification attempts:

| Run | Outcome | Class | Layer | Evidence |
|---|---|---|---|---|
| Run 1 | FAIL | `DATA_QUALITY`, `MODEL_DEFECT`, `ENVIRONMENT` | CLI, MODEL, SANDBOX | WORK-0301332F717D5A109C, REV-19196D8F1770CC18BA |
| Run 2 | FAIL | `TIMEOUT` | SANDBOX | WORK-F58158C70E4B0B4F87, RUN-SDB27896B0496BD8D8 |
| Run 3 | FAIL | `CONTRACT_DEFECT` (test requirement given as a file path) | VERIFIER | WORK-717C40F9F4D731653A, REV-9B149F17B26F24B509, REV-83011E86F0DA10ECE9 |
| Run 4 | FAIL | `HARNESS_DEFECT` (exact-title matching) | VERIFIER | WORK-7644331D64D3354A99, REV-3ABCE62684AB3745DD |
| Run 5 | ACCEPTED, defect found afterwards | `CONTRACT_DEFECT` (double criterion numbering) | EXECUTOR, VERIFIER | WORK-19817FDC23BEE0A168, APP-6D4567D7819F1E6107 |
| Certification attempt 1 | FAIL | `HARNESS_DEFECT` (acceptance scope contamination) | VERIFIER | WORK-179DFE6DBCC3695971, TRUN-6438DB77A321C3BBCD |
| Certification attempt 2 | ACCEPTED | none | none | WORK-8C4C7C73CE2C9D0CFE, TRUN-621A91142AD8AA042B, APP-59FF2AC027932BDAC8 |

Finding that CAP-PI-002 must reproduce automatically: no failure was a `CODE_DEFECT`. In every run the generated feature code was correct. The bottleneck was the governance and harness integration (input handling, sandbox time budgets, requirement contracts, identity matching, acceptance scope), fixed by REM-001 to REM-005 and REM-007 to REM-010A. CAP-PI-003 must also flag that the verifier layer failed in four consecutive runs, which points at missing contract tests for the verifier rather than at the model.

## Recommendations (CAP-PI-004)

- Each recommendation cites the events and incidents behind it and names the stage it would change.
- Recommendations become backlog items or missions only through the governed cycle. They never change a gate by themselves.
- A recommendation to weaken a gate (verifier, security, scope, review, anti-thrashing, human approval, auditability) is never produced; the fix must keep or strengthen the gate.
