import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { sql } from "kysely";
import {
  closePhase1Db,
  createPhase2CDb,
  migratePhase2CMemoryDb,
} from "../dist/packages/database/src/index.js";

const execFileAsync = promisify(execFile);
const artifactDir = join(process.cwd(), "artifacts", "phase2c", "database");
const containerName = "bunty-phase2c-memory-postgres";
const connectionString = "postgres://bunty:bunty@127.0.0.1:55434/bunty_phase2c";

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
      await docker(["exec", containerName, "pg_isready", "-U", "bunty", "-d", "bunty_phase2c"], { timeout: 10000 });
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

async function main() {
  await mkdir(artifactDir, { recursive: true });
  const evidence = {
    status: "STARTED",
    checks: [],
    startedAt: new Date().toISOString(),
    container: containerName,
    image: "pgvector/pgvector:pg16",
    connection: "postgres://bunty:[REDACTED]@127.0.0.1:55434/bunty_phase2c",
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
      "POSTGRES_DB=bunty_phase2c",
      "-p",
      "55434:5432",
      "-d",
      "pgvector/pgvector:pg16",
    ]);
    evidence.checks.push({ name: "memory-container-started", status: "PASS", stdout: run.stdout.trim() });

    await waitForPostgres();
    evidence.checks.push({ name: "postgres-ready", status: "PASS" });

    const db = await connectWhenReady(evidence);
    try {
      const migrations = await migratePhase2CMemoryDb(db);
      assert.deepEqual(migrations, [
        "0001_phase1_core.sql",
        "0002_phase2b_rag_foundation.sql",
        "0003_phase2c_memory_behavior.sql",
      ]);
      evidence.checks.push({ name: "phase2c-migrations", status: "PASS", applied: migrations });

      await sql`
        insert into memory_records (
          id, memory_type, project_id, user_id, tenant_id, workspace_id,
          source_id, source_ref, origin, content, content_hash, created_at,
          observed_at, confidence, trust_level, sensitivity, retention_policy,
          status, evidence_ids, run_id, task_id, trace_id, version, topic_key
        ) values (
          'MEM-PHASE2CDB', 'PROJECT_MEMORY', 'PRJ-PHASE2C', 'USR-PHASE2C',
          'tenant-a', 'workspace-a', 'SRC-PHASE2CDB', 'turn:phase2c',
          'USER_INSTRUCTION', 'UI is current priority after correction.',
          'hash-phase2c-memory', now(), now(), 0.95, 'AUTHORIZED_INTERNAL',
          'INTERNAL', 'PROJECT', 'ACTIVE', '["EVD-PHASE2CDB"]'::jsonb,
          'RUN-PHASE2CDB', 'TASK-PHASE2CDB', 'TRACE-PHASE2CDB', 1, 'ui'
        )
      `.execute(db);
      evidence.checks.push({ name: "memory-record-insert", status: "PASS" });

      await sql`
        insert into current_intent_events (
          id, run_id, task_id, trace_id, intent_type, process_action, topic_key,
          confidence, current_instruction_hash, stale_context_excluded,
          historical_context_used, jev_authority
        ) values (
          'EVT-PHASE2CINTENT', 'RUN-PHASE2CDB', 'TASK-PHASE2CDB',
          'TRACE-PHASE2CDB', 'CORRECTION', 'CORRECT_TASK', 'ui',
          0.92, 'hash-instruction', true, false, 'NONE'
        )
      `.execute(db);

      await sql`
        insert into behavioral_observations (
          id, intent_event_id, signal, confidence, diagnostic
        ) values (
          'EVT-PHASE2CSIGNAL', 'EVT-PHASE2CINTENT', 'CORRECTION', 0.92, false
        )
      `.execute(db);
      evidence.checks.push({ name: "intent-and-behavior-insert", status: "PASS" });

      await sql`
        insert into memory_context_selections (
          id, context_id, run_id, task_id, trace_id, considered_memory_ids,
          included_memory_ids, excluded, token_count
        ) values (
          'EVT-PHASE2CSELECTION', 'CTX-PHASE2CDB', 'RUN-PHASE2CDB',
          'TASK-PHASE2CDB', 'TRACE-PHASE2CDB', '["MEM-PHASE2CDB"]'::jsonb,
          '["MEM-PHASE2CDB"]'::jsonb, '[]'::jsonb, 12
        )
      `.execute(db);
      evidence.checks.push({ name: "memory-selection-insert", status: "PASS" });

      const memoryCount = await sql`
        select count(*)::int as count
        from memory_records
        where tenant_id = 'tenant-a' and project_id = 'PRJ-PHASE2C'
      `.execute(db);
      assert.equal(memoryCount.rows[0].count, 1);
      evidence.checks.push({ name: "memory-scope-query", status: "PASS" });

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
    await writeFile(join(artifactDir, "memory-db-evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  }
}

await main();
console.log(`Phase 2C memory database evidence written to ${join(artifactDir, "memory-db-evidence.json")}`);
