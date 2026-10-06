# Memory Architecture

## Phase 2C implementation status

Status: IMPLEMENTED_BASELINE on 2026-10-05.

BUNTY now includes a native Phase 2C memory and behavioral intelligence foundation:

- `packages/memory` for typed memory records, current-intent classification, behavioral signals, deterministic memory write policy, memory selection, context integration and golden correction/resume mission behavior.
- `packages/database/migrations/0003_phase2c_memory_behavior.sql` for memory records, current intent events, behavioral observations and memory context selection observability.
- `tests/phase2c-memory-behavior.test.ts` for stale-context, correction, cancellation, suspend/resume, conflict, retention, authorization, Jev-shadow and behavioral tests.
- `scripts/phase2c-memory-db-integration.mjs` for controlled PostgreSQL integration evidence.

Phase 2C does not implement Technology Radar, Autonomous R&D, voice, camera, ambient memory, Graph RAG, physical AI or Jev promotion.

Types:
- Working
- Episodic
- Semantic
- Procedural
- Project
- Policy
- Observation

Every durable memory:
- MEM-ID
- source
- confidence
- sensitivity
- project/user scope
- retention
- expiry/review
- evidence link
- conflict state

Ambient/camera observation is temporary by default and cannot silently become permanent memory.

Memory retrieval is authorization-scoped and observable.
