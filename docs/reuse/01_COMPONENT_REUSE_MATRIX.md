# Component Reuse Matrix

Status: planning artifact  
Production code changes: none

## Decision Legend

| Decision | Meaning |
|---|---|
| REUSE_AS_IS | Can be copied with minimal change. |
| ADAPT | Valuable implementation or test pattern, but must be rewritten into BUNTY architecture. |
| PATTERN_ONLY | Conceptual guidance only. Do not copy code directly. |
| REJECT | Do not use. Conflicts with BUNTY policy, security, or scope. |
| DUPLICATE_OF_BUNTY | BUNTY already owns this capability. |

## Matrix

| Component ID | Donor | Component | Value | Decision | BUNTY Target |
|---|---|---|---|---|---|
| DONOR-ARCH-RAG-001 | Archaeon | Evidence RAG hybrid retrieval | pgvector, ACL-before-ranking, freshness, stable citations | ADAPT | Phase 2 RAG |
| DONOR-ARCH-INGEST-001 | Archaeon | Ingest/chunk/embed provenance | content hash, embedding versioning, current/all version scope | ADAPT | Phase 2 ingestion |
| DONOR-ARCH-CIT-001 | Archaeon | Stable chunk citations | citation stability by public chunk id | ADAPT | Evidence Bundle |
| DONOR-ARCH-PROC-001 | Archaeon | Process archaeology propose/accept flow | evidence-gated inference and human acceptance | PATTERN_ONLY | Process Intelligence |
| DONOR-ADE-RAG-001 | ADE | RRF hybrid retrieval | vector plus full text, RRF, scoped retrieval | ADAPT | Phase 2 retrieval |
| DONOR-ADE-ASK-001 | ADE | Minimum-work ask router | deterministic lookup/filter/count/research routing | ADAPT | Context Harness |
| DONOR-ADE-EVID-001 | ADE | Evidence validation and grounding | fail-closed citation validation and quote verification | ADAPT | Evidence Bundle / Verifier |
| DONOR-ADE-AUDIT-001 | ADE | Audit hash chain | tamper detection by canonical per-tenant sequence | ADAPT | Audit events |
| DONOR-ADE-PACKAGE-001 | ADE | Investigation package roundtrip | export/import without auto-promoting claims | PATTERN_ONLY | Investigation workflows |
| DONOR-SEO-CTX-001 | SEO Product | Trust-labeled context packs | explicit trusted/untrusted context boundaries | ADAPT | Context Compiler |
| DONOR-SEO-HARNESS-001 | SEO Product | Execution envelope and tool ACL | run budgets, tool budgets, retry limits, audit refs | ADAPT | Harness / Tool Gateway |
| DONOR-SEO-GROUND-001 | SEO Product | Risky-claim grounding filters | blocks unsupported regulated claims | PATTERN_ONLY | Verifier policies |
| DONOR-SEO-PROC-001 | SEO Product | Process analytics over step logs | analytics without inventing new event source | PATTERN_ONLY | Process Intelligence |
| DONOR-RAG-CHUNK-001 | RAG Project | Hierarchical parent-child chunking | section/subsection/paragraph tree | ADAPT | Phase 2 ingestion |
| DONOR-RAG-LIFECYCLE-001 | RAG Project | Document lifecycle | checksum dedupe, version supersede, archive/current | ADAPT | Phase 2 knowledge lifecycle |
| DONOR-RAG-CIT-001 | RAG Project | Citation grouping and eval scripts | citation quality checks and tenant isolation scripts | PATTERN_ONLY | RAG eval suite |
| DONOR-RAG-EMBED-001 | RAG Project | Null-on-fail embedding fallback | continues with null embeddings | REJECT | N/A |
| DONOR-PC-JEV-001 | Project Connect | Jev shadow and controlled clarification | Jev meaning-only boundary and bounded authority | PATTERN_ONLY | Decision Intelligence |
| DONOR-PC-CTX-001 | Project Connect | L0-L5 deterministic context route | route-gated context and RAG permissions | ADAPT | Context Compiler |
| DONOR-PC-RA-001 | Project Connect | Response authority arbiter | final outbound policy hardening | PATTERN_ONLY | Verifier |
| DONOR-PC-PI-001 | Project Connect | Process definitions, versions, instances, events | immutable published process versions and idempotent start | ADAPT | Process Intelligence |
| DONOR-PC-SEND-001 | Project Connect | WhatsApp/Meta send gate | domain-specific fresh-state send protection | REJECT | N/A |

## BUNTY-Owned Components To Keep

- Goal Compiler.
- BUNTY identifier model: GOAL-ID, CTX-ID, RUN-ID, TASK-ID, TRACE-ID, EVT-ID.
- Tool Gateway and approvals.
- Docker sandbox and Git worktree isolation.
- Verifier and Evidence Bundle authority.
- PostgreSQL/Kysely foundation.
- Process and audit event foundation.
- Provider-neutral model layer.
- Decision Intelligence and Jev boundary: Jev judges meaning; BUNTY owns truth, workflow, policy, permissions, tools, and actions.

## Components Suitable For REUSE_AS_IS

None identified. Every useful donor component either depends on a donor-specific stack, schema, domain model, runtime, or authority boundary and must be adapted or used only as a pattern.

