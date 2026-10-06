# RAG, Embeddings & Knowledge Architecture

## Phase 2B implementation status

Status: IMPLEMENTED_BASELINE on 2026-10-05.

BUNTY now includes a native Phase 2B RAG foundation:

- `packages/rag` for controlled source registration, document ingestion, structure-aware chunking, embedding abstraction, lexical/dense/hybrid retrieval, evidence conversion, context integration, citations and retrieval evaluation.
- `packages/database/migrations/0002_phase2b_rag_foundation.sql` for PostgreSQL/pgvector storage, lexical full-text index, dense vector storage and retrieval telemetry tables.
- `tests/phase2b-rag-foundation.test.ts` for the golden RAG mission and security/evaluation cases.
- `scripts/phase2b-rag-db-integration.mjs` for controlled pgvector integration evidence.

Phase 2B does not implement long-term memory, Technology Radar, autonomous research, Graph RAG, a dedicated vector database, reranking by default, UI changes, or Jev authority changes.

## Full lifecycle
`Source → Ingest → Parse → Normalize → ACL → Chunk → Metadata → Dense/Sparse Index → Retrieve → Filter → Hybrid Fusion → Rerank → Context Pack → Generate → Cite → Evaluate → Re-index`

## Ingestion
Preserve structure:
pages, headings, tables, sheets, rows/columns, sections, code symbols and source metadata.

## Chunking
Choose by data type:
semantic/heading-aware, parent-child, table-aware, spreadsheet-aware, code-aware.

## Embeddings
Registry stores:
model ID/version, dimensions, metric, language coverage, cost, privacy and benchmark version.
Never silently change embedding space.

## Retrieval
Use combination where useful:
- dense semantic
- sparse/exact
- structured lookup
- graph/entity lookup

## Hybrid
Initial practical path:
- pgvector dense retrieval
- PostgreSQL structured/lexical retrieval
- tested fusion
- reranker only when benchmark justifies it

## ACL
Authorization before evidence reaches the model.

## Evaluation
Measure ingestion accuracy, Recall@K, Precision@K, MRR/NDCG where relevant, groundedness, citation correctness and refusal when evidence is absent.

## Security
Poisoning, malicious document instructions, source spoofing, stale versions, unauthorized retrieval and sensitive-data leakage are explicit threats.

## Graph RAG
Deferred until relationship-heavy use cases justify it; ontology/provenance designed now so it can be added without redesign.
