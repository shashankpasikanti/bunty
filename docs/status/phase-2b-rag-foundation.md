# Phase 2B Knowledge / RAG Foundation Status

Status: IMPLEMENTED_AND_VALIDATED  
Date: 2026-10-05  
Scope: BUNTY-native knowledge/RAG foundation only

## Summary

Phase 2B implemented controlled BUNTY-native document registration, ingestion, structure-aware chunking, embedding abstraction, PostgreSQL/pgvector schema, lexical retrieval, dense retrieval, hybrid retrieval, evidence conversion, context integration, citations, telemetry, and a golden RAG evaluation suite.

No memory, Technology Radar, autonomous research, Graph RAG, dedicated vector database, new agent framework, UI redesign, voice, multimodal capability, or Jev authority expansion was implemented.

## Implemented

- `packages/rag` BUNTY RAG foundation.
- Source registration with authorization scope, trust, sensitivity, and stable SRC-ID.
- Document ingestion lifecycle with `INGESTED`, `PARTIAL`, `REJECTED`, and `ARCHIVED`.
- Structure-aware markdown/plain-text parsing and deterministic hierarchical chunking.
- Stable DOC-ID, CHUNK-ID, INDEX-ID, EVD-ID, CTX-ID, RUN-ID, TASK-ID, TRACE-ID usage.
- Chunk provenance: document, source, parent chunk, order, heading path, content hash, location, document version.
- Provider-neutral embedding interface with deterministic Phase 2B provider and fail-closed behavior.
- Index version metadata with provider/model/version/dimensions.
- Hybrid retrieval with lexical ranking, dense ranking, RRF fusion, metadata filters, current-version filtering, and ACL filtering before exposure.
- Retrieved chunk conversion to BUNTY Evidence records.
- Phase 2A Context integration for retrieved evidence.
- Citations/source references with source id, ref, captured/as-of time, and integrity hash.
- Retrieval telemetry with candidate counts, authorization exclusions, hit counts, returned count, query hash, and index id.
- Golden RAG evaluation for recall@K, precision@K, MRR, citation success, authorization correctness, and grounded evidence selection.
- PostgreSQL migration `0002_phase2b_rag_foundation.sql` with pgvector storage and lexical full-text indexes.
- Controlled pgvector Docker integration script.

## Not Implemented

- Long-term memory.
- Technology Radar.
- Autonomous research.
- Graph RAG.
- Dedicated vector database.
- Reranking by default.
- New workflow/control plane.
- UI redesign.
- Jev authority expansion.

## Validation Evidence

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run test` | PASS; includes 9 Phase 2B RAG tests |
| `npm run db:rag` | PASS; controlled pgvector integration |
| `npm run security` | PASS |
| `npm audit --omit=dev` | PASS; 0 vulnerabilities |
| Active donor-reference search excluding `docs/reuse` | PASS; no matches |
| Reparse-point link search | PASS; no symlinks/junctions found |

## Controlled pgvector Evidence

Evidence file: `artifacts/phase2b/database/rag-db-evidence.json`

Checks passed:

- pgvector container started.
- PostgreSQL ready.
- host SQL connection ready.
- migrations applied: `0001_phase1_core.sql`, `0002_phase2b_rag_foundation.sql`.
- pgvector extension enabled.
- PostgreSQL lexical search passed.
- pgvector dense search passed.
- container cleaned up.

## Phase 2B Test Coverage

- document/source registration.
- ingestion lifecycle.
- parsing and rejected/partial states.
- deterministic structure-aware chunk provenance.
- embedding abstraction and fail-closed behavior.
- lexical/dense/hybrid retrieval.
- ACL and metadata filters.
- unauthorized document exclusion.
- stale/current document filtering.
- evidence conversion.
- context integration.
- citations/source references.
- prompt-injection document isolation.
- conflicting evidence.
- insufficient evidence.
- golden retrieval evaluation.

## Reranking

No reranker was added. Phase 2B benchmarks lexical, dense, and hybrid retrieval first.

## Jev Authority

Unchanged. Jev authority remains `NONE`.

Frozen rule remains:

`Jev judges meaning. BUNTY owns truth, workflow, policy, permissions, tools and actions.`

## Portability

BUNTY remains self-contained. Donor repositories are research references only and are not runtime, build, test, import, filesystem-link, or deployment dependencies.

