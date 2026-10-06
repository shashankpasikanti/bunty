# Error, Resilience & Recovery

Failure domains:
input, context, planning, tool, build, test, security, DB, queue, model, RAG/index, connector, device, deployment, capacity/cost.

Every error has ERR-ID, code, class, severity, retryability, component, TRACE-ID, cause and recovery.

Use when applicable:
- bounded retry
- exponential backoff + jitter
- idempotency
- circuit breakers
- bulkheads
- graceful degradation
- dead-letter/quarantine
- checkpoints
- rollback

Examples:
model unavailable → approved fallback;
vector unavailable → lexical/structured fallback where safe;
email unavailable → queue draft, not duplicate send.

Chaos testing begins after stable V1 baseline.
# Phase 2D Update

Operational recovery now has executable baseline commands:

- `npm run backup:create`
- `npm run backup:verify`
- `npm run restore:verify`
- `npm run portability:check`
- `npm run deployment:check`

PostgreSQL backup uses `pg_dump`; restore verification uses a clean PostgreSQL + pgvector target and validates migrations, memory, RAG chunks, evidence linkage and vector compatibility.

Runbooks live under `docs/operations`.
