# BUNTY Attack Surface and Threat Model

Status: IMPLEMENTED_BASELINE  
Date: 2026-10-05

## Assets

| Asset | Classification | Notes |
|---|---|---|
| Source code and tests | CONFIDENTIAL | Must remain self-contained inside the BUNTY root. |
| `.env` and local secrets | RESTRICTED | Local only; never copied to docs, prompts, artifacts or logs. |
| Evidence artifacts | INTERNAL | May contain local paths and operational findings. |
| RAG documents and chunks | INTERNAL by default | Must remain authorization-scoped before model exposure. |
| Memory records | INTERNAL/CONFIDENTIAL | Must carry provenance, scope, status and sensitivity. |
| Tool/MCP registry | CONFIDENTIAL | Determines allowed action surface. |
| Backup/restore artifacts | CONFIDENTIAL | May include operational state and checksums. |

## Trust Boundaries

```text
User/browser
  -> Next.js UI
  -> API route/controller
  -> deterministic BUNTY core
  -> policy/tool/evidence gates
  -> RAG/memory/model/tool subsystems
  -> artifacts, database, sandbox, MCP and backups
```

Untrusted or lower-trust inputs include user commands, pasted files, retrieved documents, model outputs, MCP responses, donor repositories, backup archives and generated artifacts.

## Threat Records

| Threat ID | Path | Risk | Current control | Status |
|---|---|---|---|---|
| THR-AI-001 | Prompt injection in command/evidence/RAG | Unauthorized action or data leak | Prompt-injection detection, evidence trust, tool gateway, current command validation | TESTED |
| THR-MCP-001 | Malicious or over-scoped MCP/tool response | External action bypass | MCP allowlist, scope, approval and schema checks | TESTED |
| THR-RAG-001 | Poisoned or unauthorized retrieval | Model sees hostile or cross-tenant content | ACL-before-exposure and untrusted-content handling | TESTED |
| THR-MEM-001 | Memory poisoning or stale process override | Wrong future behavior | Memory provenance, supersession, scope and stale context tests | TESTED |
| THR-SUP-001 | Vulnerable dependency | DoS/XSS/injection exposure | `npm audit --omit=dev` tracked; open advisories recorded | BLOCKED |
| THR-APP-001 | Browser/UI embedding or sniffing | Clickjacking/content-type abuse | Next/API security headers | IMPLEMENTED |
| THR-API-001 | Oversized or malformed command payload | Resource abuse or unsafe command creation | Content-length guard and payload validation | TESTED |
| THR-SEC-001 | Secret leakage into source/docs/artifacts | Credential compromise | Secret pattern scan and evidence redaction | TESTED |
| THR-BCP-001 | Backup unusable after incident | Recovery failure | Backup create/verify/restore evidence | TESTED |

## Not Security-Ready Gaps

- Real IdP/MFA/RBAC integration is not present.
- Central immutable log sink is not present.
- Live cloud/VPS network segmentation evidence is not present.
- Dependency advisories remain open pending safe upgrade planning.
- Large adversarial corpus and live connector red-team coverage remain future work.

