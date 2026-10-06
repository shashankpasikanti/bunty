# BUNTY Backup And Restore

Status: Phase 2D baseline  
Scope: BUNTY-native backup manifest, local filesystem baseline, PostgreSQL pg_dump/pg_restore verification and provider-neutral destination architecture.

## Persistent Data Inventory

| State | Classification | Backup | Recovery |
|---|---|---|---|
| PostgreSQL relational tables | AUTHORITATIVE | Required | `pg_restore` |
| pgvector embeddings and index metadata | AUTHORITATIVE | Required | `pg_restore` with vector extension |
| RAG sources, documents, chunks and retrieval links | AUTHORITATIVE | Required | database restore |
| Evidence records and audit/process events | AUTHORITATIVE | Required | database restore |
| Memory records and behavioral events | AUTHORITATIVE | Required | database restore |
| Database migrations | AUTHORITATIVE | Required | repository recovery |
| Generated evidence files under `artifacts/` | OPTIONAL | Per artifact | artifact restore when audit evidence is needed |
| Experiment outputs | OPTIONAL | Per experiment | artifact restore for reproducibility |
| `dist/` | REGENERABLE | No | `npm run build` |
| `node_modules/` | DO_NOT_BACKUP | No | `npm ci` |
| Secrets and credentials | SECRET | No plaintext backup | restore from approved secret source |
| Temporary runtime files | TEMPORARY | No | regenerate |

Do not assume every file under `artifacts/` is authoritative.

## Commands

- `npm run backup:create`: creates a local CONFIG_METADATA backup with manifest, checksums and evidence.
- `npm run backup:verify`: verifies the latest backup manifest and checksums.
- `npm run restore:verify`: runs controlled PostgreSQL backup and restore verification using pgvector containers.

## Backup Manifest

Each backup manifest records:

- `backupId`
- `createdAt`
- BUNTY version and commit/worktree reference
- schema migration version
- database backup reference
- file/artifact references
- SHA-256 checksums
- total size
- backup type
- encryption status
- destination
- verification status
- retention class
- restore-test status

## Destinations

Implemented baseline:

- `LOCAL_FILESYSTEM`

Architecture-ready destinations:

- `S3_COMPATIBLE_OBJECT_STORAGE`
- `AZURE_BLOB`
- `FUTURE_PROVIDER`

No cloud SDK is required in core BUNTY. Provider adapters must preserve the same manifest and verification semantics.

## PostgreSQL

Use PostgreSQL-native `pg_dump` and `pg_restore`. Do not copy live PostgreSQL internal data directories.

The Phase 2D restore verification seeds controlled RAG, memory, evidence and pgvector records, dumps the source database, restores into a clean target database and verifies the restored state.

## Secrets

Secrets are never stored in normal backup archives or manifests. Only requirement names are documented:

- `DATABASE_URL`
- `OPENROUTER_API_KEY`
- `JEV_API_KEY`
- `MCP_*`
- `BACKUP_STORAGE_*`

## Retention

Supported retention classes:

- `DAILY`
- `WEEKLY`
- `MONTHLY`
- `MANUAL_RELEASE_CHECKPOINT`

Retention deletion must be auditable. Phase 2D does not hard-code business-specific durations.
