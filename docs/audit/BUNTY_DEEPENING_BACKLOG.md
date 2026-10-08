# BUNTY Deepening Backlog

> Detailed source for BDB, BNTY-BL and BSD items. The canonical index of all work items is [`docs/roadmap/BUNTY_BACKLOG.md`](../roadmap/BUNTY_BACKLOG.md).

Date: 2026-10-06
Scope: Phase 1 through Phase 2E plus H1-A through H1-E
Mode: Post-H1 planning only

## Priority Definitions

- P0: Must fix immediately; invalidates current foundation if unresolved.
- P1: Should resolve or explicitly risk-accept before Phase 3 Technology Radar.
- P2: Important hardening before production or broad real-world use.
- P3: Useful improvement that can wait.

## Backlog

| ID | Priority | Area | Gap | Acceptance target | Recommended timing |
|---|---|---|---|---|---|
| BDB-001 | P1 | Phase 3 readiness | Live external ingestion gate still missing | Add Phase 3 go/no-go document covering source trust, claim IDs, contradictions, credibility, as-of dates, replay, prompt-injection isolation and rate limits | Before Phase 3 |
| BDB-002 | P1 | Authorization | Live API/UI/database auth not proven end-to-end | Add auth/RBAC tests showing tenant/project/user scope enforcement across API route, UI read model and data access with production IdP/MFA assumptions | Before Phase 3 |
| BDB-003 | P1 | RAG lifecycle | Local lifecycle exists, provider/model drift proof remains shallow | Add provider-version migration, large-corpus reindex, citation integrity and rollback tests | Before Phase 3 |
| BDB-004 | P1 | Backup/recovery | Local-only backup baseline | Add scheduled remote encrypted backup proof or explicit risk acceptance; include restore drill evidence and production RPO/RTO targets | Before Phase 3 or production |
| BDB-005 | P1 | Sandbox/tool execution | H1-D local stress exists, broad hostile-repo coverage missing | Add hostile-repo, large-repo, crash, cleanup, network-denial and secret-leak tests | Before Phase 3 external actions |
| BDB-006 | P1 | Hostile evidence | H1-B fixtures exist, live web-scale adversarial coverage missing | Add red-team fixtures for instruction-bearing pages, poisoned docs, hidden prompt text and contradictory sources | Before Phase 3 |
| BDB-007 | P2 | Performance | Local synthetic baselines exist, no SLO thresholds | Add benchmark thresholds for context assembly, retrieval, memory selection, Command Center rendering and backup verification | Before production |
| BDB-008 | P2 | Observability | Structured local events exist, no production telemetry export | Add structured logs/traces/metrics export plan and tests for trace propagation across run/task/tool/evidence flows | Before production |
| BDB-009 | P2 | MCP | No real server compatibility matrix | Test at least two safe read-only MCP servers behind BUNTY gateway with timeout/schema/output validation evidence | Before MCP expansion |
| BDB-010 | P2 | UI | No RBAC/redaction/live-state testing | Add UI tests for role-specific redaction, disconnected states, large graph, table scale and keyboard flow | Before production UI |
| BDB-011 | P2 | Accessibility | Limited validation | Add axe or equivalent automated checks plus keyboard navigation and screen-reader label checks | Before production UI |
| BDB-012 | P2 | Language | Bounded language resources | Add native-script fixtures, larger glossary tests and explicit fallback behavior for unsupported languages | Before multilingual feature claims |
| BDB-013 | P2 | Memory | Long-running behavior not proven | Add long conversation tests, revocation chains, retention expiry jobs, conflict resolution and user review/export/delete plan | Before durable memory use |
| BDB-014 | P2 | RAG ingestion | Limited file types | Add parser strategy and fixtures for HTML, PDF text, PDF OCR, docx and tables; keep provenance/citation fidelity | Before real corpus ingestion |
| BDB-015 | P2 | Security | Supply chain depth after SEC-SUP-001 audit reconciliation | Add SBOM, lockfile policy, dependency provenance, package signature checks, recurring advisory review and release security checklist | Before external deployment |
| BDB-016 | P2 | Disaster recovery | No cross-machine restore proof | Execute clean-machine or clean-workspace restore from repo plus backup artifact and record evidence | Before production |
| BDB-017 | P2 | Process intelligence | Events not mined | Define case/process IDs, conformance checks and bottleneck metrics for existing run/task/tool events | Before Phase 5 |
| BDB-018 | P2 | Release evidence | Evidence spread across docs/artifacts | Add release evidence index mapping claims to commands, artifacts, migrations and screenshots | Before next phase gate |
| BDB-019 | P2 | Context | Compression and duplicate evidence not proven | Add large-context tests covering compression loss, duplicate evidence and source authority conflicts | Before Phase 3 |
| BDB-020 | P2 | Migration | Older-schema restore not proven | Add restore tests from older migration snapshots and forward migration after restore | Before production |
| BDB-021 | P2 | Backup failure | Corrupt/partial backup paths shallow | Add corrupt manifest/archive, missing artifact and partial database dump failure tests | Before production |
| BDB-022 | P2 | UI failures | Backend/API failure UX shallow | Add API error, stale UI, disconnected state and partial backend failure browser tests | Before production UI |
| BDB-023 | P2 | Exact retrieval | Exact IDs/error codes not benchmarked | Add retrieval evals for exact IDs, error codes, paths and technical tokens | Before real corpus ingestion |
| BDB-024 | P2 | Concurrent runs | Concurrent run isolation not proven | Add tests for multiple simultaneous RUN/TASK/TRACE streams and UI run selection | Before multi-run operation |
| BDB-025 | P3 | UI ergonomics | Graph/source navigation shallow | Add deep links from graph nodes to evidence records, source docs and run artifacts | Later |
| BDB-026 | P3 | Runbooks | Examples limited | Add operator drills for backup restore, failed MCP call, poisoned evidence and UI health degradation | Later |
| BDB-027 | P3 | Jev | Shadow benchmark reporting shallow | Add calibration and disagreement summaries, but keep authority `NONE` | Later unless Jev review resumes |
| BDB-028 | P3 | Developer workflow | Manual audit effort | Add report-generation helper only after document structure stabilizes | Later |

## Top 10 Deepening Actions

1. Create a Phase 3 readiness gate for Technology Radar before writing ingestion code.
2. Add end-to-end auth/RBAC evidence across API, UI and data access.
3. Add RAG reindex/delete/model-version lifecycle tests.
4. Add hostile external evidence red-team fixtures.
5. Add scheduled remote encrypted backup proof or explicitly document local-only risk acceptance.
6. Promote H1-E local performance baselines into thresholded production-style benchmarks.
7. Add sandbox hostile-repo and large-repo stress tests.
8. Add SBOM/provenance/signature controls now that SEC-SUP-001 dependency audit is clean.
9. Add real MCP read-only compatibility tests behind Tool Gateway.
10. Add release evidence index across all completed phases.

## Phase 3 Go/No-Go Recommendation

Phase 3 should not start as production implementation until BDB-001, BDB-002 and BDB-006 are designed with acceptance tests. BDB-003, BDB-004 and BDB-005 should be resolved or explicitly risk-accepted before Phase 3 connects to real external sources or tools.

Technology Radar can be planned next, but implementation should begin only after a separate Phase 3 readiness document states which P1 hardening items are complete, deferred or consciously accepted.

### Phase 3 Safety & External-Data Readiness status (2026-10-07)

| ID | Status | Evidence |
|---|---|---|
| BDB-002 | DONE (local controlled scope; no production IdP/MFA) | `cd63b68`, [BDB_002_E2E_AUTH_RBAC_AUDIT.md](../security/BDB_002_E2E_AUTH_RBAC_AUDIT.md), `tests/h1f-e2e-auth-rbac.test.ts` |
| BDB-006 | DONE (deterministic corpus; no live web-scale run) | `cbd1bb5`, [BDB_006_HOSTILE_EVIDENCE_REDTEAM.md](../security/BDB_006_HOSTILE_EVIDENCE_REDTEAM.md), `tests/h1g-hostile-evidence-redteam.test.ts` |
| BDB-001 | DONE: gate decision `LIVE_EXTERNAL_DATA_READY = NO` | [PHASE_3_READINESS_GATE.md](PHASE_3_READINESS_GATE.md) |
| BDB-003, BDB-004, BDB-005 | OPEN, not risk-accepted; block live external data | see table above |

## BUNTY Post-Executor-V2 Backlog

Date: 2026-10-07
Baseline: `a4a7d15` / `bunty-engineering-executor-v2` and `f8824a1` / `bunty-record-readability-v1` (frozen; see [BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md](../status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md))

These items are recorded as backlog only. They are not scheduled and must not be started without an explicitly approved new phase.

| ID | Area | Item | Status |
|---|---|---|---|
| BNTY-BL-001 | Knowledge / RAG | Materialize and link chunks beyond the first 8 | Backlog only, not scheduled |
| BNTY-BL-002 | Memory provenance | Resolve readable source names for memory provenance | Backlog only, not scheduled |
| BNTY-BL-003 | Record readability | Deep plain-English interpretation for Run, Task, Trace and Approval records | Backlog only, not scheduled |
| BNTY-BL-004 | Developer workflow | Developer workstation and resource performance | Backlog only, not scheduled |

## Phase 4 Controlled Self-Development Backlog

Date: 2026-10-07
Baseline: `bunty-phase3-safety-gate-v1` (`4bfb5ad`). Phase 3B (external-system enablement) is not started; `LIVE_EXTERNAL_DATA_READY = NO`.

All Phase 4 code lives in `services/self-development/` and wraps the frozen Engineering Executor V2 through its public API. It changes no frozen file.

| ID | Item | Reuses | Gap closed by Phase 4 |
|---|---|---|---|
| BSD-001 | Self-development work order | `MissionClassification`, `AcceptanceCriterion` (executor types) | Structured work order with 15 required fields; nothing runs unless it is `READY` |
| BSD-002 | Repository intelligence | `git ls-files` via `runGit`, `isTestFile`, `isSecretPath` | Persistent deterministic index: modules, import graph, test mapping, frozen and security classification, architecture docs |
| BSD-003 | Minimal context builder | `estimateContextTokens`, executor bounded file selection (`selectFeatureFiles`) | Auditable `ContextRecord` (CONTEXT_ID, selected and rejected files with reasons, token estimate) |
| BSD-004 | Protected change boundary | `writeViolation`, `selfProtectedPaths` | `PROTECTED_CHANGE = DENY` covering Phase 3 controls, frozen files, renames, deletes, the dependency closure of protected files and indirect references |
| BSD-005 | Patch executor | `runEngineeringMission`, `createRunWorktree` (isolated worktree and branch) | Change package with PATCH_ID, WORK_ID, BASE_REVISION, file and line stats and patch hash |
| BSD-006 | Verification harness | `detectTestSandbox`, `parseTapOutput`, `testFileMetrics`/`compareTestMetrics` | BUNTY re-runs typecheck, tests (including Phase 3 suites) and security itself; named-test and test-integrity checks |
| BSD-007 | Anti-thrashing controller | `ChangeBudget`, `failureSignature`, `similarity`, `MissionBudget` | Cross-attempt ledger, material-difference check, MAX_REPAIR_ATTEMPTS, stop with `HUMAN_REVIEW_REQUIRED` |
| BSD-008 | Independent change review | Repository index, boundary, verification results | Deterministic review of work order vs diff vs criteria vs tests vs boundary; does not trust the executor's verdict |
| BSD-009 | Human approval gate | `AuthorizationEngine` (`APPROVAL_GRANT`) | Post-implementation accept/reject by a human who is not the implementer; no auto-commit to the baseline, no auto-deploy |
| BSD-010 | Self-development audit trail | `sanitizeEvidenceContent`, `createBuntyId` | Hash-chained ledger linking WORK, PLAN, CONTEXT, PATCH, TEST_RUN, REVIEW, APPROVAL and COMMIT IDs |
| BSD-011 | Cost / model router | `ModelRegistry`, executor `BudgetSnapshot` | Deterministic-first tier policy, per-work-order usage and cost record, Jev authority refused |
| BSD-012 | Controlled self-build demonstration | Everything above | Proposed only; runs after explicit human approval |
