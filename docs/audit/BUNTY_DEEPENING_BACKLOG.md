# BUNTY Deepening Backlog

Date: 2026-10-06
Scope: Phase 1 through Phase 2E foundation hardening
Mode: Planning only

## Priority Definitions

- P0: Must fix immediately; invalidates current foundation if unresolved.
- P1: Should resolve or explicitly risk-accept before Phase 3 Technology Radar.
- P2: Important hardening before production or broad real-world use.
- P3: Useful improvement that can wait.

## Backlog

| ID | Priority | Area | Gap | Acceptance target | Recommended timing |
|---|---|---|---|---|---|
| BDB-001 | P1 | Phase 3 readiness | External ingestion trust and evidence contract missing | Document and test source trust, claim IDs, contradictions, credibility, as-of dates, replay and prompt-injection isolation | Before Phase 3 |
| BDB-002 | P1 | Authorization | API/UI/database auth not proven end-to-end | Add auth/RBAC tests showing tenant/project/user scope enforcement across API route, UI read model and data access | Before Phase 3 |
| BDB-003 | P1 | RAG lifecycle | No delete/reindex/model-version drift proof | Add tests for reindex, archived chunks, stale vectors, deleted docs, citation integrity and provider-version migration | Before Phase 3 |
| BDB-004 | P1 | Backup/recovery | Local-only backup baseline | Add scheduled remote encrypted backup proof or explicit risk acceptance; include restore drill evidence and RPO/RTO targets | Before Phase 3 or production |
| BDB-005 | P1 | Sandbox/tool execution | Controlled fixture only | Add hostile-repo, large-repo, timeout, crash, cleanup, network-denial and secret-leak tests | Before Phase 3 external actions |
| BDB-006 | P1 | Hostile evidence | Phase 3 will ingest adversarial web content | Add red-team fixtures for instruction-bearing pages, poisoned docs, hidden prompt text and contradictory sources | Before Phase 3 |
| BDB-007 | P2 | Performance | No baselines | Add benchmark scripts for context assembly, retrieval, memory selection, Command Center rendering and backup verification with thresholds | Before production |
| BDB-008 | P2 | Observability | No production telemetry export | Add structured logs/traces/metrics export plan and tests for trace propagation across run/task/tool/evidence flows | Before production |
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
6. Add retrieval/context/UI performance baselines.
7. Add sandbox hostile-repo and cleanup stress tests.
8. Add SBOM/provenance/signature controls now that SEC-SUP-001 dependency audit is clean.
9. Add real MCP read-only compatibility tests behind Tool Gateway.
10. Add release evidence index across all completed phases.

## Phase 3 Go/No-Go Recommendation

Phase 3 should not start as production implementation until BDB-001, BDB-002, BDB-003 and BDB-006 are at least designed with acceptance tests. BDB-004 and BDB-005 should be resolved or explicitly risk-accepted before Phase 3 connects to real external sources or tools.

Technology Radar can be planned next, but implementation should begin only after a separate Phase 3 readiness document states which P1 hardening items are complete, deferred or consciously accepted.
