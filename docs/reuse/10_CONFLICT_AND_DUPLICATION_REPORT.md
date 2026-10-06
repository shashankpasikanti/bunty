# Conflict and Duplication Report

Status: planning artifact  
Production code changes: none

## Architecture Conflicts

| Conflict | Donors | BUNTY Position |
|---|---|---|
| Multiple ORMs and schema authorities | Archaeon, ADE, SEO Product, RAG Project, Project Connect | BUNTY keeps PostgreSQL/Kysely authority. |
| Runtime stack mismatch | SEO Product Python/FastAPI, RAG Project Next.js, donor-specific services | BUNTY adapts patterns only. |
| Donor workflow control planes | ADE, SEO Product, Project Connect | BUNTY Goal Compiler, Tool Gateway, Verifier, and policies remain authoritative. |
| Jev authority expansion risk | Project Connect | Jev judges meaning only. BUNTY owns workflow and actions. |
| Domain schema leakage | ADE scientific, SEO marketing, Project Connect recruitment/WhatsApp | Domain concepts must not become BUNTY core primitives. |
| Evidence id mismatch | Archaeon stable chunk ids, ADE evidence refs, RAG Project citations | BUNTY Evidence Bundle owns final evidence identity and policy. |
| Embedding failure semantics | RAG Project | BUNTY must fail closed instead of silently continuing with null embeddings. |

## Duplicate Of BUNTY

The following donor capabilities overlap with BUNTY-owned architecture and should not be transplanted as authorities:

- Provider-neutral model layer.
- Tool registry and tool gateway concepts.
- Approval gates.
- Run/task/trace identifiers.
- Audit events.
- Evidence bundle concepts.
- Sandbox or execution control concepts.
- Jev provider integration where BUNTY already has an approved boundary.
- Generic workflow orchestration.

## Donor Technical Debt

- Inconsistent security models across donors.
- Mixed ORM and migration strategies.
- Domain-specific tests that need BUNTY-neutral rewriting.
- Partial or app-layer-only ACL assumptions.
- RAG Project null embedding fallback.
- Potentially incomplete malware/MIME/quarantine handling in donor ingest paths.
- Specialist communications logic embedded near process and authority decisions in Project Connect.

## Components To Reject

- RAG Project null-on-fail embedding behavior.
- WhatsApp/Meta send implementation.
- Recruitment-specific Project Connect workflow and CRM code.
- SEO-specific crawler/product behavior.
- ADE scientific/R&D domain objects as BUNTY truth.
- Archaeon domain-specific process archaeology schema as direct BUNTY schema.
- Any donor `.env`, secret, local log, local database, or generated dataset.

## Reconciliation Rule

When donor patterns conflict, prefer this authority order:

1. BUNTY standards and project documents.
2. BUNTY Phase 0 architecture and accepted planning.
3. BUNTY Decision Intelligence / Jev synchronization rule.
4. Security fail-closed behavior.
5. Donor pattern value.

