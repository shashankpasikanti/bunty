# Embeddings, Vector Search & Retrieval Standard

## Purpose

This file defines technical standards specifically for semantic retrieval.

## Embedding registry

Every embedding model must have:
- embedding_model_id
- provider
- model_name
- model_version
- dimensions
- language coverage
- benchmark version
- index compatibility
- status

## Index compatibility

Never query vectors created by one embedding space with another incompatible model.

## Retrieval benchmark

Before production use, benchmark against a representative gold set.

Track:
- recall@k
- precision@k
- MRR
- NDCG
- latency
- cost

## Migration

Embedding changes require:
1. create new index version
2. re-embed corpus
3. evaluate
4. shadow test
5. switch alias/pointer
6. retain rollback window
7. delete old index according to retention policy

## Hybrid retrieval

Prefer hybrid retrieval when both semantic and exact matching matter.

## Structured filtering

Authorization and business metadata filtering must be enforced before result exposure.
