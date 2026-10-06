# SEC-SUP-001 Dependency Remediation

Status: RECONCILED / DEPENDENCY_AUDIT_CLEAN / SECURITY_READY_FALSE  
Date: 2026-10-06T12:13:47+08:00  
Repository: `bunty-phase-1@0.1.0`  
Baseline commit: `GIT_REPOSITORY_ESTABLISHED_SEE_GIT_LOG`

## Scope

This remediation addressed only the SEC-SUP-001 dependency/framework security gate. No Phase 3 capabilities, Jev authority changes, product features, voice, document/productivity workflows or UI redesign were implemented.

## Baseline Protection

- Git state: canonical repository established at `C:\New AI OS system\New Projects\Bunty AI`; baseline commit recorded in Git.
- Rollback files preserved:
  - `artifacts/security/sec-sup-001-remediation/baseline-package.json`
  - `artifacts/security/sec-sup-001-remediation/baseline-package-lock.json`
- Current `package.json` and `package-lock.json` intentionally differ from the preserved pre-remediation baseline because the canonical gate applied dependency security updates.

## Audit Reconciliation

The incoming current-state documents reported `npm audit --omit=dev` as 9 advisories: 1 low, 5 moderate and 3 high. During canonicalization, the live npm advisory service returned 10 production vulnerabilities against the imported lockfile. The affected framework dependencies were updated and the final production audit returned no applicable production vulnerabilities:

```text
npm audit --omit=dev
found 0 vulnerabilities
```

Structured audit evidence:

- `npm ci` install-summary notice: `9 vulnerabilities`
- Production audit JSON: `0 vulnerabilities`
- Reproducible live final audit: `0 advisories`
- Final audit artifact: `artifacts/security/sec-sup-001-remediation/audit-after.json`
- Dependency tree artifact: `artifacts/security/sec-sup-001-remediation/dependency-tree-after.json`

No unsupported overrides were used and `npm audit fix --force` was not run. Remediation used explicit package updates for the affected direct framework dependencies.

## Dependency Changes

Dependency versions were changed to close the live advisory set while preserving the existing BUNTY feature surface.

Current relevant installed versions:

| Package | Version | Source | Current audit state |
|---|---:|---|---|
| `@nestjs/common` | `12.1.2` | direct | No current production advisory |
| `@nestjs/core` | `12.1.2` | direct | No current production advisory |
| `@nestjs/platform-express` | `12.1.2` | direct | No current production advisory |
| `body-parser` | `2.3.0` | transitive through Nest/Express | No current production advisory |
| `file-type` | `22.1.1` | transitive through Nest common | No current production advisory |
| `multer` | `2.4.0` | transitive through Nest platform | No current production advisory |
| `next` | `16.3.8` | direct | No current production advisory |
| `postcss` | `8.5.23` | transitive through Next | No current production advisory |
| `qs` | `6.16.0` | transitive through Express/body-parser | No current production advisory |

## Exposure Analysis

| Area | Current BUNTY exposure | Classification | Current decision |
|---|---|---|---|
| Nest request handling | API command endpoint uses Nest shell and validation before BUNTY execution. | CONFIGURATION_DEPENDENT | Updated to Nest 12 and revalidated. |
| HTTP JSON/body parsing | Command API has content-length guard and schema validation. | DIRECTLY_REACHABLE | Existing controls remain tested. |
| Query parsing | No high-risk query workflow found in current API routes. | INDIRECTLY_REACHABLE | Monitor through Express/Nest updates. |
| Multipart/file upload | No BUNTY upload route, parser pipeline or document ingestion runtime exists. | NOT_REACHABLE_IN_CURRENT_RUNTIME | Keep file-upload safety as a future hardening item. |
| File-type detection | Present through Nest common dependency, not used by BUNTY upload logic. | NOT_REACHABLE_IN_CURRENT_RUNTIME | No runtime change. |
| Next/PostCSS build pipeline | Next app builds static Command Center UI. | CONFIGURATION_DEPENDENT | Updated to Next 16 with explicit Webpack build/dev flags; build and UI validation pass. |

## Security-State Correction

The Command Center and security control register previously reflected the stale 9-advisory state. They now separate:

- Dependency audit: `HEALTHY` because `npm audit --omit=dev` found 0 vulnerabilities.
- Overall security: `DEGRADED` because production security gaps remain.
- `SECURITY_READY`: `false`.

Code/test corrections:

- `packages/security/src/cybersecurity-standard.ts`
- `packages/ui/src/command-center.ts`
- `tests/security-architecture.test.ts`

## Validation

| Gate | Result |
|---|---|
| `npm ci` | PASS after host permission escalation; clean install from lockfile |
| `npm run typecheck` | PASS |
| `npm run test` | PASS |
| `npm run security` | PASS |
| `npm audit --omit=dev` | PASS; 0 vulnerabilities |
| `npm run web:build` | PASS after host permission escalation |
| `npm run ui:validate` | PASS after host permission escalation |
| `npm run portability:check` | PASS |
| `npm run db:rag` | PASS after Docker permission escalation |
| `npm run db:memory` | PASS after Docker permission escalation |
| `npm run db:integration` | PASS after Docker permission escalation |
| `npm run sandbox:integration` | PASS after Docker permission escalation |
| `npm run backup:verify` | PASS |
| `npm run deployment:check` | PASS |

## Remaining Risk

The SEC-SUP-001 dependency audit blocker is closed for the current local dependency graph and npm advisory data after dependency updates. BUNTY is still not production security ready because the following are not complete:

- Live IdP/MFA/RBAC integration.
- Central immutable audit/log sink.
- SBOM, provenance and package signature controls.
- Automated recurring advisory review.
- Live VPS/cloud hardening evidence.
- Broader AI/MCP/RAG red-team corpus and production-scale validation.

## Rollback

If rollback is required, restore:

- `artifacts/security/sec-sup-001-remediation/baseline-package.json` to `package.json`
- `artifacts/security/sec-sup-001-remediation/baseline-package-lock.json` to `package-lock.json`

Rollback would reintroduce the vulnerable dependency graph and must be treated as a security exception.
