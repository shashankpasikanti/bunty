import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { sql } from "kysely";
import { BuntyCore, createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import {
  closePhase1Db,
  createPhase2CDb,
  migratePhase2CMemoryDb,
  persistPhase1Snapshot,
} from "../dist/packages/database/src/index.js";
import {
  buildFileReference,
  createBackupManifest,
  sha256File,
  verifyBackupManifest,
} from "../dist/packages/operations/src/index.js";

const execFileAsync = promisify(execFile);
const artifactDir = join(process.cwd(), "artifacts", "phase2d");
const backupId = "BKP-PHASE2DRESTORE01";
const backupDir = join(artifactDir, "backups", backupId);
const restoreDir = join(artifactDir, "restore");
const dumpPath = join(backupDir, "database.dump");
const manifestPath = join(backupDir, "backup-manifest.json");
const sourceContainer = "bunty-phase2d-backup-source";
const restoreContainer = "bunty-phase2d-restore-target";
const sourceConnection = "postgres://bunty:bunty@127.0.0.1:55435/bunty_phase2d_source";
const restoreConnection = "postgres://bunty:bunty@127.0.0.1:55436/bunty_phase2d_restore";

async function docker(args, options = {}) {
  return execFileAsync("docker", args, {
    timeout: options.timeout ?? 180000,
    maxBuffer: 1024 * 1024 * 12,
  });
}

async function waitForPostgres(containerName, dbName) {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 90000) {
    try {
      await docker(["exec", containerName, "pg_isready", "-U", "bunty", "-d", dbName], { timeout: 10000 });
      return;
    } catch (error) {
      lastError = String(error.stderr ?? error.message ?? error);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw new Error(`PostgreSQL did not become ready in ${containerName}: ${lastError}`);
}

async function connectWhenReady(connectionString, evidence, label) {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 90000) {
    const db = createPhase2CDb({ connectionString });
    try {
      await sql`select 1 as ok`.execute(db);
      evidence.checks.push({ name: `${label}-host-sql-ready`, status: "PASS" });
      return db;
    } catch (error) {
      lastError = String(error.message ?? error);
      await closePhase1Db(db).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw new Error(`${label} host SQL connection did not become ready: ${lastError}`);
}

async function startContainer(containerName, dbName, port) {
  await docker(["rm", "-f", containerName]).catch(() => undefined);
  const run = await docker([
    "run",
    "--name",
    containerName,
    "-e",
    "POSTGRES_USER=bunty",
    "-e",
    "POSTGRES_PASSWORD=bunty",
    "-e",
    `POSTGRES_DB=${dbName}`,
    "-p",
    `${port}:5432`,
    "-d",
    "pgvector/pgvector:pg16",
  ]);
  await waitForPostgres(containerName, dbName);
  return run.stdout.trim();
}

async function seedSourceDatabase(db, evidence) {
  const migrations = await migratePhase2CMemoryDb(db);
  assert.deepEqual(migrations, [
    "0001_phase1_core.sql",
    "0002_phase2b_rag_foundation.sql",
    "0003_phase2c_memory_behavior.sql",
  ]);
  evidence.checks.push({ name: "phase2d-source-migrations", status: "PASS", applied: migrations });

  const snapshot = new BuntyCore().submitCommand({
    command: "Run Phase 2D controlled backup restore verification",
    requestedProjectId: "PRJ-PHASE2D",
    principal: createDevelopmentPrincipal({
      userId: "USR-PHASE2D",
      scope: { tenantId: "ORG-DEVELOPMENT", projectIds: ["PRJ-PHASE2D"] },
    }),
  });
  assert.ok(snapshot.tasks[0]);
  assert.ok(snapshot.evidence[0]);
  await persistPhase1Snapshot(db, snapshot);
  evidence.checks.push({ name: "phase2d-core-snapshot-seeded", status: "PASS" });

  const taskId = snapshot.tasks[0].id;
  const evidenceId = snapshot.evidence[0].id;

  await db.insertInto("rag_sources").values({
    id: "SRC-PHASE2DRESTORE",
    title: "Phase 2D Restore Source",
    kind: "PROJECT_DOCUMENT",
    ref: "test://phase2d-restore",
    tenant_id: "tenant-a",
    workspace_id: "workspace-a",
    project_id: "PRJ-PHASE2D",
    user_id: "USR-PHASE2D",
    permissions: JSON.stringify(["rag:retrieve"]),
    trust_level: "TRUSTED_PROJECT",
    sensitivity: "INTERNAL",
  }).execute();

  await db.insertInto("rag_documents").values({
    id: "DOC-PHASE2DRESTORE",
    source_id: "SRC-PHASE2DRESTORE",
    title: "Phase 2D Restore Document",
    version: "v1",
    status: "INGESTED",
    mime_type: "text/markdown",
    content_hash: "hash-phase2d-restore-doc",
    captured_at: new Date("2026-10-05T00:00:00.000Z"),
    as_of: new Date("2026-10-05T00:00:00.000Z"),
    parse_failures: JSON.stringify([]),
    current: true,
  }).execute();

  await db.insertInto("rag_indexes").values({
    id: "INDEX-PHASE2DRESTORE",
    version: "phase2d-restore-v1",
    embedding_provider: "bunty-deterministic",
    embedding_model: "deterministic-hash-embedding",
    embedding_model_version: "phase2d-v1",
    dimensions: 12,
  }).execute();

  await db.insertInto("rag_chunks").values({
    id: "CHUNK-PHASE2DRESTORE",
    document_id: "DOC-PHASE2DRESTORE",
    source_id: "SRC-PHASE2DRESTORE",
    parent_chunk_id: null,
    chunk_order: 0,
    kind: "PARAGRAPH",
    heading_path: JSON.stringify(["Phase 2D", "Restore"]),
    content: "Phase 2D restore verification checks pgvector, RAG chunks, evidence links and memory.",
    content_hash: "hash-phase2d-restore-chunk",
    token_count: 13,
    location: "Phase 2D Restore",
    tenant_id: "tenant-a",
    workspace_id: "workspace-a",
    project_id: "PRJ-PHASE2D",
    user_id: "USR-PHASE2D",
    trust_level: "TRUSTED_PROJECT",
    sensitivity: "INTERNAL",
    document_version: "v1",
    current: true,
  }).execute();

  await sql`
    insert into rag_chunk_embeddings (chunk_id, index_id, embedding)
    values ('CHUNK-PHASE2DRESTORE', 'INDEX-PHASE2DRESTORE', '[1,0,0,0,0,0,0,0,0,0,0,0]'::vector)
  `.execute(db);

  await db.insertInto("rag_retrieval_runs").values({
    id: "EVT-PHASE2DRETRIEVAL",
    run_id: snapshot.run.id,
    task_id: taskId,
    trace_id: snapshot.run.traceId,
    context_id: snapshot.context.id,
    query_hash: "hash-phase2d-query",
    index_id: "INDEX-PHASE2DRESTORE",
    tenant_id: "tenant-a",
    workspace_id: "workspace-a",
    project_id: "PRJ-PHASE2D",
    top_k: 3,
    candidate_count: 1,
    authorized_candidate_count: 1,
    returned_count: 1,
    excluded_unauthorized_count: 0,
  }).execute();

  await db.insertInto("rag_retrieval_results").values({
    retrieval_run_id: "EVT-PHASE2DRETRIEVAL",
    chunk_id: "CHUNK-PHASE2DRESTORE",
    rank: 1,
    lexical_score: 1,
    dense_score: 1,
    hybrid_score: 1,
    citation_ref: "DOC-PHASE2DRESTORE#CHUNK-PHASE2DRESTORE",
    evidence_id: evidenceId,
  }).execute();

  await sql`
    insert into memory_records (
      id, memory_type, project_id, user_id, tenant_id, workspace_id,
      source_id, source_ref, origin, content, content_hash, created_at,
      observed_at, confidence, trust_level, sensitivity, retention_policy,
      status, evidence_ids, run_id, task_id, trace_id, version, topic_key
    ) values (
      'MEM-PHASE2DRESTORE', 'PROJECT_MEMORY', 'PRJ-PHASE2D', 'USR-PHASE2D',
      'tenant-a', 'workspace-a', 'SRC-PHASE2DRESTORE', 'turn:phase2d',
      'USER_INSTRUCTION', 'Phase 2D restore known memory survives backup and restore.',
      'hash-phase2d-memory', now(), now(), 0.96, 'AUTHORIZED_INTERNAL',
      'INTERNAL', 'PROJECT', 'ACTIVE', ${JSON.stringify([evidenceId])}::jsonb,
      ${snapshot.run.id}, ${taskId}, ${snapshot.run.traceId}, 1, 'phase2d-restore'
    )
  `.execute(db);
  evidence.checks.push({ name: "phase2d-known-state-seeded", status: "PASS" });
}

async function verifyRestoredDatabase(db, evidence) {
  const migrations = await sql`select name from schema_migrations order by name`.execute(db);
  assert.deepEqual(migrations.rows.map((row) => row.name), [
    "0001_phase1_core.sql",
    "0002_phase2b_rag_foundation.sql",
    "0003_phase2c_memory_behavior.sql",
  ]);
  evidence.checks.push({ name: "restore-migrations-present", status: "PASS" });

  const extension = await sql`select extname from pg_extension where extname = 'vector'`.execute(db);
  assert.equal(extension.rows.length, 1);
  evidence.checks.push({ name: "restore-pgvector-extension", status: "PASS" });

  const memory = await sql`select id from memory_records where id = 'MEM-PHASE2DRESTORE' and status = 'ACTIVE'`.execute(db);
  assert.equal(memory.rows.length, 1);
  evidence.checks.push({ name: "restore-memory-record", status: "PASS" });

  const chunk = await sql`select id from rag_chunks where id = 'CHUNK-PHASE2DRESTORE' and project_id = 'PRJ-PHASE2D'`.execute(db);
  assert.equal(chunk.rows.length, 1);
  evidence.checks.push({ name: "restore-rag-chunk", status: "PASS" });

  const evidenceLink = await sql`
    select rr.evidence_id
    from rag_retrieval_results rr
    join evidence e on e.id = rr.evidence_id
    where rr.retrieval_run_id = 'EVT-PHASE2DRETRIEVAL'
  `.execute(db);
  assert.equal(evidenceLink.rows.length, 1);
  evidence.checks.push({ name: "restore-evidence-linkage", status: "PASS" });

  const dense = await sql`
    select chunk_id
    from rag_chunk_embeddings
    order by embedding <=> '[1,0,0,0,0,0,0,0,0,0,0,0]'::vector
    limit 1
  `.execute(db);
  assert.equal(dense.rows[0].chunk_id, "CHUNK-PHASE2DRESTORE");
  evidence.checks.push({ name: "restore-vector-compatibility", status: "PASS" });
}

async function main() {
  await mkdir(backupDir, { recursive: true });
  await mkdir(restoreDir, { recursive: true });
  const evidence = {
    status: "STARTED",
    checks: [],
    backupId,
    startedAt: new Date().toISOString(),
    sourceConnection: "postgres://bunty:[REDACTED]@127.0.0.1:55435/bunty_phase2d_source",
    restoreConnection: "postgres://bunty:[REDACTED]@127.0.0.1:55436/bunty_phase2d_restore",
  };

  try {
    evidence.checks.push({ name: "source-container-started", status: "PASS", stdout: await startContainer(sourceContainer, "bunty_phase2d_source", 55435) });
    const sourceDb = await connectWhenReady(sourceConnection, evidence, "source");
    try {
      await seedSourceDatabase(sourceDb, evidence);
    } finally {
      await closePhase1Db(sourceDb);
    }

    await docker(["exec", sourceContainer, "pg_dump", "-U", "bunty", "-d", "bunty_phase2d_source", "-Fc", "-f", "/tmp/bunty_phase2d.dump"], { timeout: 180000 });
    await docker(["cp", `${sourceContainer}:/tmp/bunty_phase2d.dump`, dumpPath], { timeout: 180000 });
    const dumpChecksum = await sha256File(dumpPath);
    evidence.checks.push({ name: "pg-dump-created", status: "PASS", checksumSha256: dumpChecksum });

    const dbRef = await buildFileReference(process.cwd(), "artifacts/phase2d/backups/BKP-PHASE2DRESTORE01/database.dump", "AUTHORITATIVE");
    const manifest = createBackupManifest({
      backupId,
      createdAt: new Date().toISOString(),
      buntyVersion: "0.1.0",
      commitRef: "WORKTREE_NOT_GIT",
      schemaMigrationVersion: "0003_phase2c_memory_behavior.sql",
      databaseBackupRef: "artifacts/phase2d/backups/BKP-PHASE2DRESTORE01/database.dump",
      fileArtifactRefs: [dbRef],
      backupType: "DATABASE",
      encryptionStatus: "NOT_ENCRYPTED_LOCAL_DEV",
      destination: { type: "LOCAL_FILESYSTEM", uri: "artifacts/phase2d/backups/BKP-PHASE2DRESTORE01" },
      retentionClass: "MANUAL_RELEASE_CHECKPOINT",
    });
    const manifestVerification = await verifyBackupManifest(process.cwd(), manifest);
    assert.equal(manifestVerification.status, "VERIFIED");
    await writeFile(manifestPath, JSON.stringify({ ...manifest, verificationStatus: "VERIFIED" }, null, 2), "utf8");
    evidence.checks.push({ name: "manifest-verified", status: "PASS" });

    evidence.checks.push({ name: "restore-container-started", status: "PASS", stdout: await startContainer(restoreContainer, "bunty_phase2d_restore", 55436) });
    await docker(["cp", dumpPath, `${restoreContainer}:/tmp/bunty_phase2d.dump`], { timeout: 180000 });
    await docker(["exec", restoreContainer, "pg_restore", "-U", "bunty", "-d", "bunty_phase2d_restore", "/tmp/bunty_phase2d.dump"], { timeout: 180000 });
    evidence.checks.push({ name: "pg-restore-completed", status: "PASS" });

    const restoredDb = await connectWhenReady(restoreConnection, evidence, "restore");
    try {
      await verifyRestoredDatabase(restoredDb, evidence);
    } finally {
      await closePhase1Db(restoredDb);
    }
    await writeFile(manifestPath, JSON.stringify({ ...manifest, verificationStatus: "VERIFIED", restoreTestStatus: "RESTORE_VERIFIED" }, null, 2), "utf8");
    evidence.checks.push({ name: "manifest-restore-status-updated", status: "PASS" });

    evidence.status = "PASS";
  } catch (error) {
    evidence.status = "FAIL";
    evidence.error = String(error.stack ?? error.message ?? error);
    throw error;
  } finally {
    await docker(["rm", "-f", sourceContainer]).catch(() => undefined);
    await docker(["rm", "-f", restoreContainer]).catch(() => undefined);
    evidence.cleanedUp = true;
    evidence.finishedAt = new Date().toISOString();
    await writeFile(join(restoreDir, "restore-evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  }
}

await main();
console.log(`Phase 2D PostgreSQL restore evidence written to ${join(restoreDir, "restore-evidence.json")}`);
