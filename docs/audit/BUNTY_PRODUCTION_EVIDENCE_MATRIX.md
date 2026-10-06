# BUNTY Production Evidence Matrix

Date: 2026-10-06
Scope: Phase 1 through Phase 2E plus H1-A through H1-E

## Evidence Legend

- PASS: Evidence exists and supports the phase claim.
- PARTIAL: Evidence supports a controlled/local claim but not production depth.
- MISSING: Required for production confidence but not present.
- NOT_IN_SCOPE: Explicitly deferred or prohibited by phase boundary.

| Area | Evidence files or commands | Status | Production gap |
|---|---|---|---|
| Phase 1 final gate | `docs/status/phase-1-final-validation.md` | PASS | Keep wording scoped to accepted mission. |
| Real Phase 1 mission | `artifacts/phase1b/real-mission/evidence/mission-evidence.json` | PASS | Needs more target repos and failure variants before general autonomy claim. |
| Sandbox isolation | `artifacts/phase1b/sandbox/sandbox-evidence.json`, `tests/h1d-sandbox-tool-stress.test.ts` | PASS | Needs broader hostile-repo and large-repo stress before production-grade claim. |
| Phase 1 PostgreSQL | `artifacts/phase1b/database/db-evidence.json` | PASS | Needs persistent environment and migration rollback/recovery evidence. |
| Context/evidence/source trust tests | `tests/phase2a-context-evidence.test.ts`, `tests/h1b-source-trust-hostile-evidence.test.ts`, `docs/status/phase-2a-context-evidence.md` | PASS | Needs live hostile external ingestion scale and live auth provider integration. |
| Secret redaction | `packages/evidence/src/index.ts`, `scripts/security-check.mjs` | PARTIAL | Needs runtime secret-manager and leak-drill evidence. |
| RAG unit/golden/lifecycle tests | `tests/phase2b-rag-foundation.test.ts`, `tests/h1c-rag-memory-lifecycle.test.ts` | PASS | Needs real corpus, noisy docs, provider migration and large scale. |
| RAG pgvector integration | `artifacts/phase2b/database/rag-db-evidence.json` | PASS | Needs index migration/reindex/version drift evidence. |
| RAG citations | `packages/rag/src/index.ts`, Phase 2B tests | PASS | Needs source page/section fidelity for non-markdown formats. |
| Memory unit/golden/lifecycle tests | `tests/phase2c-memory-behavior.test.ts`, `tests/h1c-rag-memory-lifecycle.test.ts`, `docs/status/phase-2c-memory-behavior.md` | PASS | Needs long-conversation, retention job and user-review/revocation UX evidence. |
| Memory PostgreSQL | `artifacts/phase2c/database/memory-db-evidence.json` | PASS | Needs retention job and delete/revoke persistence tests. |
| Language intelligence | `tests/phase2c-language-intelligence.test.ts`, `packages/language/src/index.ts` | PASS | Bounded fixture language support only. |
| Jev shadow boundary | `intelligence/models`, status docs, Command Center read model | PASS | Needs full benchmark reports before any future authority review. |
| Backup creation | `npm run backup:create`, Phase 2D backup artifacts | PASS | Local-only baseline, no scheduler or remote encryption proof. |
| Backup verification | `npm run backup:verify`, backup verify evidence | PASS | Needs corrupt-backup negative tests and automated retention deletion tests. |
| PostgreSQL restore | `artifacts/phase2d/restore/restore-evidence.json` | PASS | Needs cross-machine and older-schema restore drills. |
| Portability | `artifacts/phase2d/portability/portability-check-evidence.json` | PASS | Needs clean-machine run from archive/clone. |
| Deployment config | `artifacts/phase2d/deployment/deployment-check-evidence.json` | PARTIAL | Config validation only, no live deployment proof. |
| MCP gateway | `tests/phase2d-operational-resilience.test.ts`, `docs/operations/MCP_OPERATIONS.md` | PASS | Needs compatibility tests with real MCP servers. |
| Command Center model | `tests/phase2e-command-center-ui.test.ts`, `packages/ui/src/command-center.ts` | PASS | Snapshot/read-model evidence, not live operations. |
| Command Center browser validation | `artifacts/phase2e/ui/phase2e-ui-validation.json`, screenshots | PASS | Needs deeper a11y, large graph and RBAC tests. |
| Security architecture hardening | `docs/security`, `packages/security/src/cybersecurity-standard.ts`, `tests/security-architecture.test.ts` | PASS | Live IdP/MFA/RBAC and central logging evidence pending. |
| H1-A Auth/RBAC foundation | `packages/contracts/src/auth.ts`, `packages/security/src/auth.ts`, `packages/database/migrations/0004_h1a_auth_rbac.sql`, `tests/h1a-auth-rbac.test.ts`, `artifacts/h1a/database/h1a-db-evidence.json` | PASS | Production IdP/MFA/session deployment and database RLS evidence pending. |
| H1-B external source trust | `packages/evidence/src/index.ts`, `packages/security/src/phase1-adversarial-controls.ts`, `tests/h1b-source-trust-hostile-evidence.test.ts` | PASS | Live external feed provenance, rate limits and source reputation drift pending. |
| H1-C lifecycle hardening | `packages/rag/src/index.ts`, `packages/memory/src/index.ts`, `tests/h1c-rag-memory-lifecycle.test.ts` | PASS | Large real corpus, provider migration and scheduled retention pending. |
| H1-D sandbox/tool stress | `services/sandbox/src/docker-sandbox-runner.ts`, `packages/security/src/tool-gateway.ts`, `tests/h1d-sandbox-tool-stress.test.ts`, `artifacts/phase1b/sandbox/sandbox-evidence.json` | PASS | Broad hostile-repo and external tool matrices pending. |
| H1-E resilience/performance/observability | `packages/errors/src/index.ts`, `packages/operations/src/index.ts`, `packages/observability/src/index.ts`, `tests/h1e-resilience-performance-observability.test.ts`, `artifacts/h1e/performance/h1e-performance-baseline.json`, `artifacts/h1e/portability-simulation.json` | PASS | Production SLOs, central telemetry and live remote backup proof pending. |
| HTTP/API edge hardening | `apps/web/next.config.mjs`, `apps/api/src/main.ts`, `packages/security/src/http-security.ts` | PASS | CSP is report-only pending deployment tuning; rate limiting pending. |
| Security check | `npm run security`, `artifacts/security/security-check-evidence.json` | PASS | Needs SBOM/provenance/signature controls. |
| Dependency audit | `npm audit --omit=dev`, `docs/security/SEC_SUP_001_DEPENDENCY_REMEDIATION.md`, `artifacts/security/sec-sup-001-remediation/audit-after.json` | PASS | Needs SBOM/provenance/signature controls and recurring advisory review before production. |
| Performance | `scripts/h1e-performance-baseline.mjs`, `artifacts/h1e/performance/h1e-performance-baseline.json` | PARTIAL | Add production benchmark thresholds, load tests and SLOs. |
| Production observability | In-memory/process-event evidence, structured observation events | PARTIAL | Add logs/traces/metrics export and alerting evidence. |
| Live auth/RBAC | Scope structs and tests | PARTIAL | Add API/UI/database auth integration tests. |
| Technology Radar | Not implemented | NOT_IN_SCOPE | Must receive separate Phase 3 readiness gate. |

## Negative and Adversarial Evidence Matrix

| Risk path | Current evidence | Status | Missing depth |
|---|---|---|---|
| Out-of-scope tool access | Phase 1 adversarial and gateway tests | PASS | Real external connector policy drift. |
| Host filesystem escape | Sandbox/gateway scope denial evidence and H1-D symlink/junction escape fixture | PASS | Broader malicious repo fixture matrix. |
| Unauthorized context source | Phase 2A ACL tests | PASS | Live user/tenant provider integration. |
| Prompt injection in evidence | Phase 2A/2B tests | PASS | Web-scale hidden prompt and mixed-content ingestion tests. |
| Missing evidence false success | Phase 1 adversarial verifier test | PASS | Separate verifier runtime/process isolation. |
| Conflicting evidence | Phase 2A/2B tests | PASS | Multi-source conflict resolution workflow. |
| Embedding failure | Phase 2B fail-closed test | PASS | Real provider outage, quota and dimension-mismatch migration. |
| Corrupted vector/index | `tests/h1c-rag-memory-lifecycle.test.ts` | PASS | Partial index rebuild and provider migration drills. |
| Memory poisoning | Untrusted instruction rejection exists | PARTIAL | Long-history and repeated correction poisoning tests. |
| Revoked/expired memory reuse | Memory status tests | PARTIAL | Scheduled retention and user deletion workflow evidence. |
| Backup corruption | Manifest checksum verification and H1-E corrupt/missing-file/migration metadata checks | PASS | Partial archive restore and cloud retention failure drill. |
| Older schema restore | Not found | MISSING | Restore across schema versions and migration compatibility evidence. |
| MCP unavailable/timeout/schema failure | Phase 2D tests | PASS | Real MCP servers, transports and malicious response fixtures. |
| Destructive external action | Phase 2D denial tests | PASS | Human approval workflow and audit drill. |
| UI backend failure | Not found | MISSING | API failure, stale state, retry and disconnected UI tests. |
| UI sensitive data leakage | Not found | MISSING | Role-based redaction and screenshot diff evidence. |
| Large graph/event stream | Not found | MISSING | Hundreds/thousands node/event rendering tests. |

## Current Command Evidence

The latest status documents claim these commands passed during their respective phase validations:

- `npm run typecheck`
- `npm run test`
- `npm run security`
- `npm audit --omit=dev` passed on 2026-10-06 with 0 vulnerabilities
- `npm run db:rag`
- `npm run db:memory`
- `npm run backup:create`
- `npm run backup:verify`
- `npm run restore:verify`
- `npm run db:h1a`
- `npm run check`
- `npm run h1e:performance`
- `npm run h1e:portability`
- `npm run portability:check`
- `npm run deployment:check`
- `npm run web:build`
- `npm run ui:validate`

This H1 audit records the final local verification history from 2026-10-06. Future release evidence should store command outputs or structured run records instead of relying on chat/session history.

## Evidence Integrity Notes

- Evidence artifacts include absolute Windows paths from the local machine. That is acceptable for historical evidence but should not become runtime configuration.
- Generated artifacts are not all authoritative. Phase 2D correctly classifies artifacts as optional/per-artifact backup inputs.
- Future release evidence should include an index that maps each phase claim to command, artifact, source package, migration and screenshot where applicable.
