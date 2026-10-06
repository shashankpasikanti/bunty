# Phase 2B Transplant Record

Status: IMPLEMENTED_AND_VALIDATED  
Date: 2026-10-05  
Transplant: Knowledge / RAG foundation

## Rule

This was a BUNTY-native adaptation. Donor repositories were not modified and were not made runtime, build, test, import, filesystem-link, or deployment dependencies.

## Donor Findings Adapted

| Donor Registry ID | Adapted BUNTY Outcome |
|---|---|
| `DONOR-ARCH-RAG-001` | Scoped dense retrieval shape, freshness/current filtering, stable citation discipline. |
| `DONOR-ARCH-INGEST-001` | Ingest provenance, content hash, embedding metadata, fail-closed embedding behavior. |
| `DONOR-ARCH-CIT-001` | Stable chunk citations reconciled into BUNTY source references. |
| `DONOR-ADE-RAG-001` | ACL-first retrieval, lexical retrieval, and RRF-style hybrid fusion. |
| `DONOR-ADE-EVID-001` | Retrieved chunks become BUNTY evidence before context admission. |
| `DONOR-RAG-CHUNK-001` | Hierarchical structure-aware chunking. |
| `DONOR-RAG-LIFECYCLE-001` | Document current/archive lifecycle and version baseline. |
| `DONOR-RAG-CIT-001` | Golden retrieval/citation evaluation pattern. |

Rejected donor behavior remains rejected, especially null/fail-open embeddings.

## BUNTY Files Created

- `packages/rag/src/index.ts`
- `packages/database/migrations/0002_phase2b_rag_foundation.sql`
- `tests/phase2b-rag-foundation.test.ts`
- `scripts/phase2b-rag-db-integration.mjs`
- `docs/status/phase-2b-rag-foundation.md`
- `docs/reuse/14_PHASE_2B_TRANSPLANT_RECORD.md`
- `artifacts/phase2b/database/rag-db-evidence.json`

## BUNTY Files Modified

- `package.json`
- `packages/contracts/src/ids.ts`
- `packages/database/src/schema.ts`
- `packages/database/src/kysely-db.ts`
- `docs/project/11_RAG_EMBEDDINGS_AND_KNOWLEDGE_ARCHITECTURE.md`
- `docs/reuse/DONOR_REGISTRY.json`

## Safety Decisions

- Authorization filtering happens before retrieved evidence can be exposed.
- Cross-tenant and cross-project evidence is excluded.
- Current-version retrieval is default.
- Embedding failures throw and fail closed.
- Missing or unrelated evidence produces insufficient-evidence behavior.
- Prompt-injection documents are marked as untrusted evidence and routed through Phase 2A isolation.
- Reranking is not enabled by default.
- pgvector is used inside PostgreSQL; no dedicated vector database was introduced.

## Validation Evidence

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run test` | PASS |
| `npm run db:rag` | PASS |
| `npm run security` | PASS |
| `npm audit --omit=dev` | PASS |
| Donor reference portability search outside `docs/reuse` | PASS |
| Symlink/junction search | PASS |

## Phase Boundary

Phase 2B stops here. Long-term memory, Technology Radar, autonomous research, Graph RAG, reranker adoption, and Phase 2C remain prohibited until explicitly approved.

