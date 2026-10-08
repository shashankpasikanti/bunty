# BUNTY Capability Maturity Matrix

> 2026-10-06 snapshot, kept as historical evidence. Current capability status is in [`docs/roadmap/BUNTY_CAPABILITY_REGISTRY.md`](../roadmap/BUNTY_CAPABILITY_REGISTRY.md).

Date: 2026-10-06
Scope: Phase 1 through Phase 2E plus H1-A through H1-E
Mode: H1 final audit and gap analysis

## Status Key

- YES: Evidence supports the status within completed phase scope.
- PARTIAL: Evidence exists, but depth, breadth, negative paths, scale or runtime realism is limited.
- NO: No meaningful evidence found.
- N/A: Explicitly out of phase scope.

| Capability | Designed | Implemented | Tested | Runtime Validated | Hardened | Scale Validated | Production Proven | Audit note |
|---|---|---|---|---|---|---|---|---|
| Phase governance and boundaries | YES | YES | YES | PARTIAL | YES | PARTIAL | NO | Strong phase discipline; Phase 3 and Jev authority remain gated. |
| SRPAILABS standards mapping | YES | PARTIAL | PARTIAL | PARTIAL | PARTIAL | NO | NO | Standards are present and applied, but evidence indexing can be deeper. |
| ID/reference lineage | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | GOAL/RUN/TASK/TRACE/EVD/CTX are consistent in tests and artifacts. |
| Semantic contracts/states | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Strong deterministic enums and state labels; no production transition telemetry. |
| Goal compiler | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Works for controlled commands; conflicting/ambiguous goals need deeper evaluation. |
| Planner/task graph | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Dependency graph exists for fixture; large/multi-file plans not proven. |
| Developer Agent responsibility | YES | PARTIAL | PARTIAL | PARTIAL | PARTIAL | NO | NO | Logical deterministic role, not a broadly autonomous worker. |
| QA Agent responsibility | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Playwright evidence exists for fixture; flaky/partial test handling limited. |
| Verifier | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Missing-evidence rejection exists; independence is still in-process/deterministic. |
| Docker sandbox | YES | YES | YES | YES | YES | PARTIAL | NO | Network-off, non-root, limits, path validation, output redaction and bounded local concurrency proven; broad hostile-repo scale absent. |
| Git worktree isolation | YES | YES | YES | YES | PARTIAL | NO | NO | Real worktree evidence exists; interrupted/resumed run behavior not deep. |
| Tool Gateway | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Strong allow/deny tests; live IAM and third-party policy drift not proven. |
| Approvals | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Approval states exist; no real multi-user authority workflow. |
| Repair loop | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Bounded repair is represented; broader failure classes are shallow. |
| Playwright/browser QA | YES | YES | YES | YES | PARTIAL | PARTIAL | NO | Desktop/tablet/mobile evidence exists; a11y/deep graph scale absent. |
| Evidence bundle | YES | YES | YES | YES | PARTIAL | NO | NO | Good provenance; tamper-evidence and release index are missing. |
| Audit/process events | YES | PARTIAL | PARTIAL | PARTIAL | PARTIAL | NO | NO | Structured events exist; production telemetry export missing. |
| Context hierarchy | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Higher-trust ordering is tested; huge context and compression not validated. |
| Trust classification/source authority | YES | YES | YES | PARTIAL | YES | NO | NO | H1-B source authority, freshness, ingestion method, replay and contradiction handling exist; live external-source benchmarks still needed. |
| Context token budgets | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Overflow exclusion exists; compression/loss behavior is not implemented. |
| Stale-context protection | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Tested for deterministic cases; long-history replay not proven. |
| Evidence provenance/sufficiency | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Missing/conflict/hypothesis are explicit; duplicate evidence calibration shallow. |
| Prompt-injection isolation | YES | YES | YES | PARTIAL | YES | NO | NO | Lower-trust wrapping and H1-B hostile fixtures are strong; web-scale hidden/mixed content not tested. |
| RAG source registration | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Scope/trust metadata exists; external source lifecycle is shallow. |
| RAG parsing | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Markdown/plain text only; PDF/OCR/HTML/Office not validated. |
| RAG chunking | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Deterministic hierarchical chunks; no large corpus chunk quality benchmark. |
| Embedding abstraction | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Deterministic provider and fail-closed behavior; real provider migration absent. |
| pgvector storage | YES | YES | YES | YES | PARTIAL | NO | NO | Containerized pgvector integration and restore compatibility proven. |
| Lexical/dense/hybrid retrieval | YES | YES | YES | PARTIAL | YES | PARTIAL | NO | Golden eval and exact-ID retrieval exist; large-scale and multilingual depth limited. |
| RRF fusion | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Implemented and tested; no benchmark-driven parameter tuning. |
| Citations | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Integrity hashes exist; non-markdown source fidelity not proven. |
| Index lifecycle | YES | YES | YES | PARTIAL | YES | PARTIAL | NO | H1-C covers update, reindex, archive, delete and vector validation locally; provider migration and production scale remain unproven. |
| Memory write policy | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Rejects secrets/untrusted/low confidence; poisoning scale untested. |
| Memory selection | YES | YES | YES | PARTIAL | YES | PARTIAL | NO | Scope/relevance/token filtering and a 500-record local baseline exist; production-scale memory load not tested. |
| Correction/suspend/resume | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Golden mission exists; repeated human correction chains need depth. |
| Memory conflict/supersession | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Basic states tested; long conflict chains and UX review absent. |
| Memory expiry/revocation | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Methods and tests exist; scheduled retention jobs not proven. |
| Behavioral signals | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Operational signals only; not diagnostic, which is correct. |
| Language raw preservation | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Raw input and protected spans are strong. |
| Noisy English/slang | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Small resource-backed dictionary; emerging slang not deep. |
| Romanized Indic/Malay | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Architecture-level support, bounded fixtures only. |
| Native-script multilingual | PARTIAL | NO | NO | NO | NO | NO | NO | Not real support yet; do not overclaim. |
| Sanskrit/Classical/Greek | YES | PARTIAL | YES | PARTIAL | NO | NO | NO | Metadata-only architecture, not scholarly parser. |
| Jev shadow provider | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Authority remains NONE; benchmark depth still limited. |
| Backup manifest/checksums | YES | YES | YES | YES | YES | PARTIAL | NO | Local baseline plus H1-E missing/corrupt/migration metadata checks; cloud retention failure tests missing. |
| PostgreSQL restore | YES | YES | YES | YES | PARTIAL | NO | NO | pg_dump/pg_restore verified locally with pgvector. |
| Remote/cloud backup | YES | PARTIAL | YES | NO | PARTIAL | NO | NO | H1-E adapter validation exists without raw credentials; no live cloud destination proof. |
| Portability/new machine | YES | YES | YES | PARTIAL | YES | PARTIAL | NO | Checks and temporary-copy simulation pass; physical second-machine transfer not executed as evidence. |
| MCP registry | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Good contract metadata; real server compatibility absent. |
| MCP gateway safety | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Timeout/unavailable/schema/approval paths tested in simulation. |
| Command Center read model | YES | YES | YES | PARTIAL | PARTIAL | NO | NO | Real BUNTY modules/artifacts, but generated snapshot state. |
| Command Center UI | YES | YES | YES | YES | PARTIAL | PARTIAL | NO | Responsive browser evidence exists; live/RBAC/large graph depth missing. |
| Empty/error states | YES | PARTIAL | PARTIAL | PARTIAL | PARTIAL | NO | NO | No fake healthy states; backend failure UX not comprehensively exercised. |
| Accessibility | YES | PARTIAL | PARTIAL | PARTIAL | NO | NO | NO | Basic regions/overflow only; graph semantics and screen readers need work. |
| Performance/capacity | YES | PARTIAL | YES | PARTIAL | PARTIAL | PARTIAL | NO | H1-E local synthetic baselines exist; no formal production SLOs or capacity thresholds. |
| Observability export | YES | PARTIAL | YES | PARTIAL | PARTIAL | NO | NO | Structured local events and redaction/correlation validation exist; OpenTelemetry/log/metric export not implemented. |
| Supply chain controls | YES | PARTIAL | PARTIAL | PARTIAL | NO | NO | NO | `npm audit` passes; SBOM/provenance/signing missing. |
| Technology Radar | YES | NO | NO | NO | NO | NO | NO | Designed only; not started by this audit. |

## Summary

The correct global status is H1 hardened foundation complete for controlled local scope, not production-ready. BUNTY is implemented and validated for the completed phase scope, with strong architecture and local runtime evidence. It is not production-scale validated or production proven. The main pre-Phase-3 risk is bringing in live external, adversarial and high-volume evidence before live IdP/RBAC, production telemetry, cloud backup proof and real-world corpus validation are in place.
