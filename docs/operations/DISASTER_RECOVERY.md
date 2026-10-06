# BUNTY Disaster Recovery

Status: Phase 2D baseline

## Recovery Parts

Repository recovery:
Clone or copy the BUNTY repository, install dependencies with `npm ci`, then run `npm run typecheck` and `npm run test`.

Database recovery:
Provision PostgreSQL with pgvector, restore the latest verified database backup with `pg_restore`, then validate migrations and health checks.

Artifact recovery:
Restore selected artifact backups only when audit, evidence or experiment reproducibility requires them.

Secret restoration:
Restore secrets from approved external secret storage. Do not recover secrets from Git or ordinary backup archives.

MCP reconnection:
Restore MCP configuration metadata, then provide external credentials and re-run MCP health and policy checks.

Verification:
Run `npm run portability:check`, `npm run deployment:check`, `npm run backup:verify`, `npm run restore:verify`, `npm run typecheck`, `npm run test`, `npm run security` and `npm audit --omit=dev`.

## Scenarios

Laptop failure:
Recover repository on a new machine, restore secrets, provision PostgreSQL + pgvector, restore database backup, restore required artifacts, run validation.

Corrupted local environment:
Reinstall dependencies, rebuild `dist/`, recreate containers, restore database if the local volume is damaged.

Lost Docker volume:
Create a fresh PostgreSQL + pgvector volume and restore the latest verified database backup.

PostgreSQL failure:
Replace the failed database instance, restore with `pg_restore`, then verify migrations, RAG chunks, memory records and evidence linkage.

Move to another laptop:
Copy repository or clone it, copy selected backup artifacts, restore secrets externally, run transfer checks.

Move from laptop to VPS:
Deploy using Docker Compose or equivalent container platform, provision PostgreSQL + pgvector, restore database and configure external secrets.

VPS replacement:
Provision the replacement host, redeploy containers, restore backup and reattach storage/secrets.

Cloud provider change:
Move repository and backup artifacts, provision equivalent PostgreSQL + pgvector, restore database and configure provider-neutral environment variables. BUNTY core should not require architecture redesign.
