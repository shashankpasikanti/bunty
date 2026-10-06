# BUNTY Security Testing and Incident Response

Status: IMPLEMENTED_BASELINE  
Date: 2026-10-05

## Required Local Gates

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type and API contract safety. |
| `npm run test` | Unit, adversarial, RAG, memory, MCP and security architecture tests. |
| `npm run security` | Local secret/policy/source security check and documentation coverage check. |
| `npm audit --omit=dev` | Dependency advisory review. |
| `npm run web:build` | Next.js production build gate. |
| `npm run ui:validate` | Browser screenshot and layout evidence. |

## Dependency Advisory Policy

- Do not hide audit failures.
- Do not apply `npm audit fix --force` during unrelated feature work.
- Record advisories, affected packages, severity and whether fixes are breaking.
- Promote a dedicated dependency-upgrade phase when major framework upgrades are required.

Current status: `npm audit --omit=dev` reports 0 vulnerabilities after the SEC-SUP-001 reconciliation on 2026-10-06. Dependency audit is no longer the active security blocker, but SBOM/provenance/signature controls and recurring advisory review remain required before production readiness.

## Incident Response

```text
DETECT
 -> TRIAGE
 -> CONTAIN
 -> PRESERVE EVIDENCE
 -> ERADICATE
 -> RECOVER
 -> VALIDATE
 -> LESSONS LEARNED
 -> CONTROL UPDATE
```

## BUNTY Containment Actions

- Revoke or rotate affected secrets.
- Disable a model/provider route.
- Disable an MCP/tool registry entry.
- Disable Jev integration or keep authority at `NONE`.
- Isolate sandbox/workspace execution.
- Stop external write actions.
- Restore from verified backup.
- Preserve evidence artifacts and command outputs.

## Severity

| Severity | Meaning |
|---|---|
| SEV-1 | Confirmed major breach, destructive action, production control loss or sensitive data exfiltration. |
| SEV-2 | Limited compromise, privileged credential theft or serious active vulnerability. |
| SEV-3 | Suspicious activity or exploitable issue with constrained impact. |
| SEV-4 | Hardening issue or contained unsuccessful attempt. |
