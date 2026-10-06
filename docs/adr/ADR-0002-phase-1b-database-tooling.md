# ADR-0002: Phase 1B Database Tooling

Status: Accepted  
Date: 2026-09-29

## Decision

Adopt for Phase 1B:

- PostgreSQL as the authoritative database.
- Kysely for typed query construction.
- A Kysely-compatible migration runner for ordered SQL migrations.
- Explicit/raw SQL for PostgreSQL-specific functionality and migration DDL.
- Schema architecture remains pgvector-compatible, but pgvector index lifecycle remains outside Phase 1B unless explicitly needed by a Phase 1 record.

Do not introduce Prisma or Drizzle in parallel.

## Rationale

Kysely gives BUNTY a small TypeScript query layer without forcing a heavier ORM model before the domain stabilizes. Phase 1B needs real PostgreSQL execution, transaction rollback, FK/unique enforcement and repeatable migrations more than it needs ORM convenience.

## Alternatives Considered

| Alternative | Reason not selected |
|---|---|
| Prisma | Strong ecosystem, but heavier generated client and migration model than needed for Phase 1B. |
| Drizzle | Good TypeScript schema ergonomics, but adopting it alongside raw SQL would add a second schema source of truth. |
| Direct `pg` only | Minimal, but loses typed query composition for runtime records. |
| Existing raw SQL file only | Insufficient: no runner, query layer or execution proof. |

## Migration Ownership

Migration ownership belongs to the temporary Phase 1 release/data owner until named owners are assigned. Migrations must be ordered, idempotency-aware, reviewed and executed in integration evidence before Phase 1 can be considered complete.

## Transaction Support

Kysely transactions are used for lifecycle writes where multiple Phase 1 records must commit atomically. Transaction rollback is proven in `npm run db:integration`.

## pgvector Compatibility

Phase 1B schema keeps retrieval expansion compatible by using PostgreSQL-native IDs/tables and leaving vector-specific DDL isolated for future migrations. No dedicated vector database is introduced.

## Rollback Implications

Phase 1B migrations are applied to a disposable local development PostgreSQL instance. Production rollback strategy remains future release work. For the Phase 1B validation database, cleanup is performed by dropping/recreating the disposable database/container.

