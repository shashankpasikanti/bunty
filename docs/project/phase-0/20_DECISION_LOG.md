# Phase 0 Decision Log

> Original wording of DEC-001 to DEC-016. The canonical decision index, including later decisions, is [`docs/roadmap/BUNTY_DECISION_LOG.md`](../../roadmap/BUNTY_DECISION_LOG.md).

Status: READY_FOR_REVIEW  
Phase: 0

| ID | Decision | Rationale | Consequence |
|---|---|---|---|
| DEC-001 | TypeScript-first | Shared contracts across UI, API, domain, tools. | Python deferred to ML/data/vision needs. |
| DEC-002 | Next.js/React UI | Fits app shell and rich operational UX. | Avoid separate frontend framework. |
| DEC-003 | NestJS control plane | Structured modules suit BUNTY's breadth. | Fastify not selected for Phase 1. |
| DEC-004 | PostgreSQL authoritative DB | Relational invariants, transactions, lineage, JSONB where useful. | No exotic operational database. |
| DEC-005 | pgvector initial vector store | Meets early retrieval needs without separate vector ops. | Dedicated vector DB deferred. |
| DEC-006 | Modular monolith first | Reduces operational complexity and preserves boundaries. | Microservices deferred. |
| DEC-007 | Docker sandbox | Reproducible scoped execution. | No unrestricted host shell. |
| DEC-008 | Playwright QA | Required desktop/tablet/mobile evidence. | Browser evidence is part of done. |
| DEC-009 | Provider-neutral model abstraction | Avoids model/vendor lock-in. | Exact provider choices remain configurable. |
| DEC-010 | Official/current MCP SDK behind Tool Gateway | Interoperability without bypassing policy. | MCP never owns durable state/authz. |
| DEC-011 | Deterministic code owns authz/state/approvals/invariants | Required for safety and auditability. | Agents cannot self-authorize. |
| DEC-012 | Version prompts/models/harnesses/skills/policies | Enables evals, rollback, and incident review. | Asset registries required. |
| DEC-013 | No Redis/Temporal/Kafka/Kubernetes in Phase 1 | No demonstrated need yet. | Reassess after evidence. |
| DEC-014 | No graph DB in Phase 1 | Ontology-ready design is enough now. | Graph RAG later if justified. |
| DEC-015 | Process events from day one | Enables future process intelligence. | Mining UI deferred. |
| DEC-016 | Phase 1 not ready until manual review | Startup prompt requires explicit review before coding. | Current status remains build-gated. |

## Open Decisions

| ID | Decision Needed | Owner |
|---|---|---|
| DEC-OPEN-001 | ORM/query/migration tool | Product/engineering owner |
| DEC-OPEN-002 | Initial model providers and data-retention terms | AI/model owner |
| DEC-OPEN-003 | Sandbox network/filesystem policy | Security owner |
| DEC-OPEN-004 | Tool allowlist for first mission | Security/product owner |
| DEC-OPEN-005 | Governance owner assignments | Project owner |

