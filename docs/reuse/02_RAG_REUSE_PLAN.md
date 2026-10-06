# RAG Reuse Plan

Status: Phase 2 planning input only  
Production code changes: none

## Recommended Foundation

BUNTY should use Archaeon as the primary RAG implementation reference, then strengthen it with ADE evidence/security gates and RAG Project chunk lifecycle patterns.

| Area | Recommended Donor | Decision |
|---|---|---|
| Core retrieval | Archaeon | ADAPT |
| Hybrid retrieval strategy | Archaeon plus ADE | ADAPT |
| Full-text/RRF addition | ADE | ADAPT |
| Chunk hierarchy | RAG Project | ADAPT |
| Document lifecycle | RAG Project | ADAPT |
| Evidence validation | ADE | ADAPT |
| Citation stability | Archaeon plus RAG Project scripts | ADAPT / PATTERN_ONLY |
| Embedding fail-closed behavior | Archaeon / ADE | ADAPT |
| Null-on-fail embeddings | RAG Project | REJECT |

## Architecture Direction

1. Preserve BUNTY's PostgreSQL/Kysely authority and avoid adopting donor ORMs wholesale.
2. Store documents, versions, chunks, embeddings, retrieval runs, and evidence references as BUNTY-native records.
3. Enforce tenant/workspace/project scope before vector, full-text, or rerank logic.
4. Use stable public chunk ids for citations while retaining BUNTY evidence ids.
5. Track provider, model, dimension, content hash, embedding version, freshness, and current/archive state.
6. Treat retrieved content as untrusted data until validated by BUNTY evidence policy.
7. Fail closed when embeddings or scoped retrieval cannot be completed safely.

## Donor-Specific Adaptation

### Archaeon

Adapt:
- pgvector retrieval shape and freshness-aware scoring.
- SQL scoping before vector similarity.
- stable chunk citation behavior.
- current/all version scope.
- fake embedding provider tests.

Do not copy:
- Archaeon domain-specific process archaeology schema.
- Direct ORM or package boundaries if they conflict with BUNTY.

### ADE

Adapt:
- RRF over vector and full-text result sets.
- evidence validation that rejects model-proposed citations outside the current retrieval run.
- quote validation against retrieved evidence.
- retrieval evaluation harness and ACL tests.

Do not copy:
- R&D/scientific investigation domain concepts as BUNTY core truth.

### RAG Project

Adapt:
- hierarchical parent-child chunking.
- checksum duplicate detection.
- current/archive lifecycle.
- authority/freshness/conflict scoring ideas.
- citation and tenant-isolation evaluation scripts.

Reject:
- null-on-fail embedding behavior.
- any behavior that allows answer generation from unembedded or unverified knowledge without an explicit fail-closed state.

## Required BUNTY Gates Before Implementation

- BUNTY schema proposal approved.
- Retrieval permissions mapped to BUNTY tenant/workspace/project model.
- Evidence Bundle citation model reconciled with stable chunk ids.
- Vector extension, dimensions, model registry, and re-embedding policy selected.
- Security tests defined before code transplant begins.

## Phase Impact

This plan prepares Phase 2 RAG work. It does not change Phase 1 behavior and does not authorize Phase 2 implementation.

