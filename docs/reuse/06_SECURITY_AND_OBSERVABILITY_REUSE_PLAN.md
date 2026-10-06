# Security and Observability Reuse Plan

Status: planning artifact  
Production code changes: none

## Recommended Foundation

BUNTY should combine ADE's evidence/audit security, SEO Product's tool/context controls, Archaeon's RAG freshness and citation tests, and Project Connect's Jev/authority telemetry patterns.

## Security Patterns To Adapt

| Pattern | Donor | Decision |
|---|---|---|
| ACL before retrieval/ranking | Archaeon / ADE | ADAPT |
| Evidence ref validation | ADE | ADAPT |
| Quote validation | ADE | ADAPT |
| Audit hash chain | ADE | ADAPT |
| Tool ACL denials with audit events | SEO Product | ADAPT |
| Trust-labeled context and untrusted wrappers | SEO Product | ADAPT |
| Embedding fail-closed behavior | Archaeon / ADE | ADAPT |
| Jev shadow failure never throws | Project Connect | PATTERN_ONLY |
| Jev telemetry without raw text | Project Connect | PATTERN_ONLY |
| Response authority hardening | Project Connect | PATTERN_ONLY |

## Observability Patterns To Adapt

- Run-level status, latency, and fallback classification.
- Tool denied events with reason codes.
- Retrieval run id and evidence ids.
- Jev shadow comparison metadata without raw text.
- Process analytics over existing event logs.
- Hash-chain verification status.
- Security-test evidence captured under BUNTY evidence bundles.

## Security Concerns Found In Donors

- RAG Project allows embedding functions to return null on missing key or provider failure. BUNTY should reject this pattern.
- Archaeon has strong app-layer ACL tests but should not be treated as a complete Postgres RLS design.
- SEO Product is Python/FastAPI/SQLite/domain-specific and should not define BUNTY runtime security architecture.
- Project Connect contains communications-domain and recruitment-domain assumptions that must not enter BUNTY's general policy layer.
- Donor stacks use different ORMs and schema models; copying tables directly would create authority conflicts.

## Required Future Checks

- Cross-tenant retrieval denial.
- Cross-workspace retrieval denial.
- Model-proposed fake citation rejection.
- Hostile retrieved text cannot authorize tools.
- Missing embedding provider fails closed.
- Audit-chain tamper detection.
- Jev timeout/quota/auth/malformed responses cannot affect BUNTY truth or workflow.

## Reuse Decision

ADAPT security checks and observability patterns. Reject donor behavior that weakens BUNTY's existing authority, sandbox, approvals, or evidence policies.

