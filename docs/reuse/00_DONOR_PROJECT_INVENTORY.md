# BUNTY Donor Project Inventory

Status: reuse discovery only  
Scope: read-only donor inspection and documentation under `docs/reuse/`  
Production code changes: none  
Donor writes: none

## Audit Rule

This inventory records useful donor patterns for later BUNTY implementation planning. It does not authorize direct transplant, schema adoption, runtime replacement, or Phase 2 implementation. BUNTY remains the authority for workflow, policy, permissions, tools, actions, identifiers, evidence, and Jev integration boundaries.

## Donors Inspected

| Donor | Location | Primary Value | Primary Decision |
|---|---|---|---|
| Archaeon | `C:\New AI OS system\New Projects\Archaeon` | Evidence RAG, pgvector retrieval, stable citations, process archaeology patterns | ADAPT |
| ADE / Discovery Engine | `C:\New AI OS system\New Projects\Discovery Engine` | Evidence validation, RRF retrieval, investigation packages, audit hash chain, minimum-work routing | ADAPT |
| SEO Product | `C:\New AI OS system\New Projects\SEO product` | Trust-labeled context packs, execution envelope, tool ACLs, grounding tests | ADAPT / PATTERN_ONLY |
| RAG Project | `C:\New AI OS system\New Projects\RAG Project` | Hierarchical chunking, document lifecycle, citation/eval patterns | ADAPT / PATTERN_ONLY |
| Project Connect WhatsApp | `C:\New AI OS system\New Projects\Project Connect wtsapp` | Jev shadow/controlled-clarification lessons, context routing, process-instance model, response authority | PATTERN_ONLY / ADAPT |

## Files and Areas Inspected

### Archaeon

Inspected docs and implementation around RAG, RAG security, retrieval, citations, ingest, embeddings, process archaeology, world-model hypotheses, and RAG/security tests.

Notable inspected paths included `docs/RAG.md`, `docs/RAG_SECURITY.md`, `packages/retrieval/src/index.ts`, `services/api/src/retrieve/hybrid.ts`, `services/api/src/retrieve/citations.ts`, `services/api/src/ingest/pipeline.ts`, and RAG/security tests.

### ADE / Discovery Engine

Inspected architecture docs, retrieval package, hybrid retrieval, client ask routing, answer/evidence validation, audit hash chain, grounding, retrieval evals, ACL tests, and investigation package roundtrip tests.

Notable inspected paths included `docs/ARCHITECTURE.md`, `docs/CLIENT_ASK_PHASE1_FREEZE.md`, `services/api/src/retrieve/hybrid.ts`, `services/api/src/client-ask/context-selection.ts`, `services/api/src/client-ask/answer.ts`, `services/api/src/audit/chain.ts`, and `services/api/src/knowledge/grounding.ts`.

### SEO Product

Inspected architecture, context packs, agentic RAG routing, grounding, process analytics, execution envelope, tool ACL tests, context tests, budget tests, and secure RAG injection tests.

Notable inspected paths included `arch.md`, `backend/app/services/context_packs.py`, `backend/app/services/agentic_rag.py`, `backend/app/services/grounding.py`, `backend/app/services/process_analytics.py`, and `backend/app/agents/execution_envelope.py`.

### RAG Project

Inspected ingest, retrieval, embeddings, knowledge lifecycle, answer generation, governance, evals, citation scripts, and tenant isolation scripts.

Notable inspected paths included `web/src/lib/ingest.ts`, `web/src/lib/retrieve.ts`, `web/src/lib/embeddings.ts`, `web/src/lib/knowledge.ts`, `web/src/lib/answer.ts`, `web/src/lib/governance.ts`, `web/src/lib/eval.ts`, `web/scripts/citations.ts`, and `web/scripts/isolation.ts`.

### Project Connect WhatsApp

Inspected Jev integration, clarification authority, context routing/compiler, evidence selection, response authority, process intelligence tests, shadow tests, fallback tests, stale-response tests, and human takeover race tests.

Notable inspected paths included `packages/agent-runtime/src/intelligence/jev/*`, `packages/agent-runtime/src/context/*`, `packages/agent-runtime/src/knowledge/select-evidence.ts`, `packages/agent-runtime/src/conversation-intelligence/response-arbiter.ts`, and related tests.

## Explicit Exclusions

- No donor `.env`, `.env.*`, secret, credential, or key files were read.
- No donor logs, binary datasets, local databases, or generated artifacts were relied on.
- No donor tests, migrations, scripts, or services were executed.
- No `.pen` files were inspected directly.
- No donor source was modified.

## High-Level Findings

- Best direct RAG foundation: Archaeon, strengthened with ADE ACL/RRF/evidence validation and RAG Project hierarchical chunking.
- Best context and harness foundation: SEO Product context packs and execution envelopes, strengthened with ADE minimum-work routing and Project Connect deterministic context routing.
- Best Jev lessons: Project Connect, but only as pattern-level guidance. BUNTY's existing Jev boundary remains authoritative.
- Best investigation and evidence foundation: ADE.
- Best process intelligence foundation: Project Connect process definition/version/instance patterns, with Archaeon process archaeology as an analytics pattern.

