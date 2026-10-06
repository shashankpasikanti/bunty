# BUNTY Security Control Register

Status: IMPLEMENTED_BASELINE  
Date: 2026-10-05  
Tier: `TIER_3`

The executable source of this register is `packages/security/src/cybersecurity-standard.ts`. This document is the human-readable release record.

| Control | Domain | Status | Evidence | Residual risk |
|---|---|---|---|---|
| SEC-GOV-001 | SEC-GOV | IMPLEMENTED | `docs/status`, `docs/audit/BUNTY_PRODUCTION_EVIDENCE_MATRIX.md` | Release approval remains manual. |
| SEC-AST-001 | SEC-AST | IMPLEMENTED | `docs/security/01_ATTACK_SURFACE_THREAT_MODEL.md` | Live cloud assets are not deployed yet. |
| SEC-IAM-001 | SEC-IAM | DESIGNED | This register | Real IdP/MFA integration pending. |
| SEC-END-001 | SEC-END | DESIGNED | `docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md` | Device posture outside repo evidence. |
| SEC-NET-001 | SEC-NET | IMPLEMENTED | `apps/api/src/main.ts` | Network segmentation pending deployment. |
| SEC-VPS-001 | SEC-VPS | DESIGNED | `docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md` | No live VPS proof. |
| SEC-APP-001 | SEC-APP | TESTED | `packages/security/src/http-security.ts`, `tests/security-architecture.test.ts` | Auth integration pending. |
| SEC-API-001 | SEC-API | TESTED | `apps/api/src/app.service.ts`, `tests/security-architecture.test.ts` | Rate limiting not implemented. |
| SEC-DAT-001 | SEC-DAT | IMPLEMENTED | `docs/security/01_ATTACK_SURFACE_THREAT_MODEL.md`, `artifacts/phase2d` | Production encryption evidence pending. |
| SEC-SEC-001 | SEC-SEC | TESTED | `scripts/security-check.mjs`, `packages/evidence/src/index.ts` | Managed rotation pending provider. |
| SEC-MAL-001 | SEC-MAL | DESIGNED | `docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md` | Upload feature absent. |
| SEC-CICD-001 | SEC-CICD | DESIGNED | `docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md` | Remote CI evidence absent. |
| SEC-SUP-001 | SEC-SUP | BLOCKED | `docs/status/phase-2e-command-center-ui.md` | Dependency advisories require safe upgrade phase. |
| SEC-AI-001 | SEC-AI | TESTED | `tests/phase1-adversarial.test.ts`, `tests/jev-experiment.test.ts` | Larger red-team corpus needed. |
| SEC-MCP-001 | SEC-MCP | TESTED | `tests/phase2d-operational-resilience.test.ts` | Real MCP compatibility pending. |
| SEC-RAG-001 | SEC-RAG | TESTED | `tests/phase2b-rag-foundation.test.ts` | Hostile real corpus pending. |
| SEC-OBS-001 | SEC-OBS | IMPLEMENTED | `packages/ui/src/command-center.ts`, `artifacts/evidence` | Central log sink pending. |
| SEC-IR-001 | SEC-IR | DESIGNED | `docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md` | Tabletop exercise pending. |
| SEC-BCP-001 | SEC-BCP | TESTED | `artifacts/phase2d/backups`, `artifacts/phase2d/restore` | Cross-machine restore pending. |
| SEC-THI-001 | SEC-THI | DESIGNED | `docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md` | Automated advisory ingestion absent. |
| SEC-RED-001 | SEC-RED | TESTED | `tests/phase1-adversarial.test.ts` | Broader AI red-team suite pending. |
| SEC-PRV-001 | SEC-PRV | TESTED | `tests/phase2a-context-evidence.test.ts`, `tests/phase2c-memory-behavior.test.ts` | Formal privacy retention jobs pending. |
| SEC-PHY-001 | SEC-PHY | DESIGNED | `docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md` | Cannot be live-validated from source repo. |

## Security-Ready Decision

`SECURITY_READY` is blocked by `SEC-SUP-001` and live-environment evidence gaps.

