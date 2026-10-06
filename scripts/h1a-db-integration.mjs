import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { sql } from "kysely";
import { closePhase1Db, createPhase2CDb, migrateCanonicalDb } from "../dist/packages/database/src/index.js";

const execFileAsync = promisify(execFile);
const artifactDir = join(process.cwd(), "artifacts", "h1a", "database");
const containerName = "bunty-h1a-canonical-pgvector";
const connectionString = "postgres://bunty:bunty@127.0.0.1:55437/bunty_h1a";

async function docker(args, options = {}) {
  return execFileAsync("docker", args, {
    timeout: options.timeout ?? 180000,
    maxBuffer: 1024 * 1024 * 8,
  });
}

async function waitForPostgres() {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 90000) {
    try {
      await docker(["exec", containerName, "pg_isready", "-U", "bunty", "-d", "bunty_h1a"], { timeout: 10000 });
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
    const db = createPhase2CDb({ connectionString });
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

await mkdir(artifactDir, { recursive: true });
const evidence = {
  status: "STARTED",
  checks: [],
  startedAt: new Date().toISOString(),
  container: containerName,
  image: "pgvector/pgvector:pg16",
  connection: "postgres://bunty:[REDACTED]@127.0.0.1:55437/bunty_h1a",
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
    "POSTGRES_DB=bunty_h1a",
    "-p",
    "55437:5432",
    "-d",
    "pgvector/pgvector:pg16",
  ]);
  evidence.checks.push({ name: "pgvector-container-started", status: "PASS", stdout: run.stdout.trim() });

  await waitForPostgres();
  evidence.checks.push({ name: "postgres-ready", status: "PASS" });

  const db = await connectWhenReady(evidence);
  try {
    const migrations = await migrateCanonicalDb(db);
    assert.deepEqual(migrations, [
      "0001_phase1_core.sql",
      "0002_phase2b_rag_foundation.sql",
      "0003_phase2c_memory_behavior.sql",
      "0004_h1a_auth_rbac.sql",
    ]);
    evidence.checks.push({ name: "canonical-migrations", status: "PASS", applied: migrations });

    const extensions = await sql`select extname from pg_extension where extname = 'vector'`.execute(db);
    assert.equal(extensions.rows.length, 1);
    evidence.checks.push({ name: "pgvector-extension-enabled", status: "PASS" });

    const tables = await sql`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
        and table_name in ('identities', 'identity_roles', 'sessions', 'delegated_agent_authority', 'rag_sources', 'memory_records')
      order by table_name
    `.execute(db);
    assert.deepEqual(
      tables.rows.map((row) => row.table_name),
      ["delegated_agent_authority", "identities", "identity_roles", "memory_records", "rag_sources", "sessions"],
    );
    evidence.checks.push({ name: "auth-rag-memory-tables-present", status: "PASS" });

    evidence.status = "PASS";
  } finally {
    await closePhase1Db(db);
  }
} catch (error) {
  evidence.status = "FAIL";
  evidence.error = String(error.stack ?? error.message ?? error);
  throw error;
} finally {
  evidence.completedAt = new Date().toISOString();
  await writeFile(join(artifactDir, "h1a-db-evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  await docker(["rm", "-f", containerName]).catch(() => undefined);
}

console.log(`H1-A canonical database evidence written to ${join(artifactDir, "h1a-db-evidence.json")}`);
