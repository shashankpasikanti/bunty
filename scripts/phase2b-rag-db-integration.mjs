import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { sql } from "kysely";
import { BuntyCore, createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import {
  closePhase1Db,
  createPhase2BDb,
  migratePhase2BRagDb,
  persistPhase1Snapshot,
} from "../dist/packages/database/src/index.js";

const execFileAsync = promisify(execFile);
const artifactDir = join(process.cwd(), "artifacts", "phase2b", "database");
const containerName = "bunty-phase2b-pgvector";
const connectionString = "postgres://bunty:bunty@127.0.0.1:55433/bunty_phase2b";

async function docker(args, options = {}) {
  return execFileAsync("docker", args, {
    timeout: options.timeout ?? 180000,
    maxBuffer: 1024 * 1024 * 6,
  });
}

async function waitForPostgres() {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 90000) {
    try {
      await docker(["exec", containerName, "pg_isready", "-U", "bunty", "-d", "bunty_phase2b"], { timeout: 10000 });
      return;
    } catch (error) {
      lastError = String(error.stderr ?? error.message ?? error);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw new Error(`PostgreSQL did not become ready: ${lastError}`);
}

async function connectWhenReady(evidence) {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 90000) {
    const db = createPhase2BDb({ connectionString });
    try {
      await sql`select 1 as ok`.execute(db);
      evidence.checks.push({ name: "postgres-host-sql-ready", status: "PASS" });
      return db;
    } catch (error) {
      lastError = String(error.message ?? error);
      await closePhase1Db(db).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw new Error(`PostgreSQL host SQL connection did not become ready: ${lastError}`);
}

async function main() {
  await mkdir(artifactDir, { recursive: true });
  const evidence = {
    status: "STARTED",
    checks: [],
    startedAt: new Date().toISOString(),
    container: containerName,
    image: "pgvector/pgvector:pg16",
    connection: "postgres://bunty:[REDACTED]@127.0.0.1:55433/bunty_phase2b",
  };

  try {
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
      "POSTGRES_DB=bunty_phase2b",
      "-p",
      "55433:5432",
      "-d",
      "pgvector/pgvector:pg16",
    ]);
    evidence.checks.push({ name: "pgvector-container-started", status: "PASS", stdout: run.stdout.trim() });

    await waitForPostgres();
    evidence.checks.push({ name: "postgres-ready", status: "PASS" });

    const db = await connectWhenReady(evidence);
    try {
      const migrations = await migratePhase2BRagDb(db);
      assert.deepEqual(migrations, ["0001_phase1_core.sql", "0002_phase2b_rag_foundation.sql"]);
      evidence.checks.push({ name: "phase2b-migrations", status: "PASS", applied: migrations });

      const extensions = await sql`select extname from pg_extension where extname = 'vector'`.execute(db);
      assert.equal(extensions.rows.length, 1);
      evidence.checks.push({ name: "pgvector-extension-enabled", status: "PASS" });

      const snapshot = new BuntyCore().submitCommand({
        command: "Run Phase 2B controlled RAG database integration evidence",
        requestedProjectId: "PRJ-PHASE2B",
        principal: createDevelopmentPrincipal({
          userId: "USR-PHASE2B",
          scope: { tenantId: "ORG-DEVELOPMENT", projectIds: ["PRJ-PHASE2B"] },
        }),
      });
      await persistPhase1Snapshot(db, snapshot);

      await db
        .insertInto("rag_sources")
        .values({
          id: "SRC-PHASE2BDB",
          title: "Phase 2B DB Source",
          kind: "PROJECT_DOCUMENT",
          ref: "test://phase2b-db",
          tenant_id: "tenant-a",
          workspace_id: "workspace-a",
          project_id: "PRJ-PHASE2B",
          user_id: "USR-PHASE2B",
          permissions: JSON.stringify(["rag:retrieve"]),
          trust_level: "TRUSTED_PROJECT",
          sensitivity: "INTERNAL",
        })
        .execute();

      await db
        .insertInto("rag_documents")
        .values({
          id: "DOC-PHASE2BDB",
          source_id: "SRC-PHASE2BDB",
          title: "Phase 2B DB Document",
          version: "v1",
          status: "INGESTED",
          mime_type: "text/markdown",
          content_hash: "hash-phase2b-db",
          captured_at: new Date("2026-10-05T00:00:00.000Z"),
          as_of: new Date("2026-10-05T00:00:00.000Z"),
          parse_failures: JSON.stringify([]),
          current: true,
        })
        .execute();

      await db
        .insertInto("rag_indexes")
        .values({
          id: "INDEX-PHASE2BDB",
          version: "rag-phase2b-v1",
          embedding_provider: "bunty-deterministic",
          embedding_model: "deterministic-hash-embedding",
          embedding_model_version: "phase2b-v1",
          dimensions: 12,
        })
        .execute();

      await db
        .insertInto("rag_chunks")
        .values({
          id: "CHUNK-PHASE2BDB",
          document_id: "DOC-PHASE2BDB",
          source_id: "SRC-PHASE2BDB",
          parent_chunk_id: null,
          chunk_order: 0,
          kind: "PARAGRAPH",
          heading_path: JSON.stringify(["Phase 2B"]),
          content: "Phase 2B pgvector storage verifies lexical and dense index tables.",
          content_hash: "chunk-hash-phase2b-db",
          token_count: 16,
          location: "Phase 2B",
          tenant_id: "tenant-a",
          workspace_id: "workspace-a",
          project_id: "PRJ-PHASE2B",
          user_id: "USR-PHASE2B",
          trust_level: "TRUSTED_PROJECT",
          sensitivity: "INTERNAL",
          document_version: "v1",
          current: true,
        })
        .execute();

      await sql`
        insert into rag_chunk_embeddings (chunk_id, index_id, embedding)
        values ('CHUNK-PHASE2BDB', 'INDEX-PHASE2BDB', '[1,0,0,0,0,0,0,0,0,0,0,0]'::vector)
      `.execute(db);

      const lexical = await sql`
        select id
        from rag_chunks
        where tenant_id = 'tenant-a'
          and project_id = 'PRJ-PHASE2B'
          and search_vector @@ plainto_tsquery('english', 'pgvector lexical')
      `.execute(db);
      assert.equal(lexical.rows.length, 1);
      evidence.checks.push({ name: "postgres-lexical-search", status: "PASS" });

      const dense = await sql`
        select chunk_id
        from rag_chunk_embeddings
        order by embedding <=> '[1,0,0,0,0,0,0,0,0,0,0,0]'::vector
        limit 1
      `.execute(db);
      assert.equal(dense.rows[0].chunk_id, "CHUNK-PHASE2BDB");
      evidence.checks.push({ name: "pgvector-dense-search", status: "PASS" });

      evidence.status = "PASS";
    } finally {
      await closePhase1Db(db);
    }
  } catch (error) {
    evidence.status = "FAIL";
    evidence.error = String(error.stack ?? error.message ?? error);
    throw error;
  } finally {
    await docker(["rm", "-f", containerName]).catch(() => undefined);
    evidence.cleanedUp = true;
    evidence.finishedAt = new Date().toISOString();
    await writeFile(join(artifactDir, "rag-db-evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  }
}

await main();
console.log(`Phase 2B RAG database evidence written to ${join(artifactDir, "rag-db-evidence.json")}`);
