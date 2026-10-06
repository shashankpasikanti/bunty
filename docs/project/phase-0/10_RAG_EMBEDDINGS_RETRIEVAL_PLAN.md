# RAG, Embeddings, and Retrieval Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Decision

Use PostgreSQL plus pgvector for initial semantic retrieval. Combine dense retrieval with PostgreSQL structured and lexical lookup where useful. Do not introduce a dedicated vector database or graph database in Phase 1.

## Retrieval Lifecycle

```text
Source
-> Ingest
-> Parse
-> Normalize
-> Classify
-> ACL/Policy
-> Chunk
-> Metadata
-> Dense/Sparse Index
-> Retrieve
-> Filter
-> Fusion
-> Context Pack
-> Generate
-> Cite
-> Evaluate
-> Re-index
```

## Phase 1 Use

RAG is mostly design-ready in Phase 1. If retrieval is used, it should be limited to project documents and controlled sources with provenance. Full project/document RAG is Phase 2.

## Required Registry Fields

Embedding model registry:
- embedding_model_id
- provider
- model name/version
- dimensions
- metric
- normalization policy
- language coverage
- max input length
- cost
- privacy/data policy
- benchmark version
- compatible index versions

## Chunk Metadata

Chunks must store:
- chunk_id
- document_id/source_id
- parent section
- page/row/sheet/symbol where relevant
- sequence
- token count
- checksum
- classification
- access scope
- version

## Security Controls

- Authorization before retrieval exposure.
- Trusted/untrusted labels.
- Source provenance.
- Prompt injection checks for external content.
- Sensitive data filtering.
- Index deletion and re-index lifecycle.
- No silent embedding model changes.

## Deferred

- Hybrid fusion tuning beyond initial lexical/dense combination.
- Reranking unless benchmark justifies it.
- Graph RAG and graph DB.
- Multimodal embeddings.

