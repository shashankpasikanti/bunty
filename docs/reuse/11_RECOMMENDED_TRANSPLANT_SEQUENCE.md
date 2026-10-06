# Recommended Transplant Sequence

Status: planning artifact  
Production code changes: none

## Principle

Transplants must be BUNTY-native rewrites, not file copies. Each transplant must come with type checks, tests, security checks, and evidence updates when implementation is later authorized.

## Sequence

### 1. Context and Evidence Safety Baseline

Adapt first:
- SEO Product trust-labeled context packs.
- SEO Product untrusted external wrappers.
- ADE evidence validation.
- ADE quote validation.
- Project Connect Jev authority tests as pattern-only checks.

Reason:
This creates the safety layer required before RAG or larger context windows can be useful.

### 2. RAG Ingestion and Retrieval Foundation

Adapt second:
- Archaeon scoped pgvector retrieval and freshness metadata.
- ADE full-text/RRF retrieval pattern.
- RAG Project hierarchical chunking and document lifecycle.
- Archaeon/ADE embedding fail-closed behavior.

Reason:
RAG becomes safer after context trust, evidence validation, and fail-closed retrieval are already defined.

### 3. Citation and Evidence Bundle Reconciliation

Adapt:
- Archaeon stable chunk citations.
- ADE current-run evidence validation.
- RAG Project citation eval scripts.

Reason:
Citation identity must be reconciled with BUNTY Evidence Bundle before user-facing knowledge answers ship.

### 4. Process Intelligence Foundation

Adapt:
- Project Connect process definitions, versions, instances, and event tests.
- Archaeon propose/accept evidence-gated discovery as a pattern.

Reason:
Process intelligence needs stable event authority and evidence classification before inference is useful.

### 5. Observability and Audit Integrity

Adapt:
- ADE hash-chain audit.
- SEO Product tool denial telemetry.
- Project Connect Jev shadow telemetry without raw text.

Reason:
Observability must prove policy compliance without leaking user or donor data.

## Not In The First Transplant

- Full document/project RAG.
- Jev-controlled actions.
- Domain-specific workflows.
- WhatsApp, SEO, R&D, or Archaeon-specific application behavior.
- Donor runtime replacement.

## First Recommended Transplant

Context and evidence safety baseline.

## Second Recommended Transplant

RAG ingestion and retrieval foundation.

