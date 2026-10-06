import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { sql } from "kysely";
import { BuntyCore, createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import {
  closePhase1Db,
  createPhase1Db,
  migratePhase1Db,
  persistPhase1Snapshot,
} from "../dist/packages/database/src/index.js";

const execFileAsync = promisify(execFile);
const artifactDir = join(process.cwd(), "artifacts", "phase1b", "database");
const containerName = "bunty-phase1b-postgres";
const connectionString = "postgres://bunty:bunty@127.0.0.1:55432/bunty_phase1b";

async function docker(args, options = {}) {
  return execFileAsync("docker", args, {
    timeout: options.timeout ?? 120000,
    maxBuffer: 1024 * 1024 * 4,
  });
}

async function waitForPostgres() {
  const startedAt = Date.now();
  let lastError = "";
  while (Date.now() - startedAt < 60000) {
    try {
      await docker(["exec", containerName, "pg_isready", "-U", "bunty", "-d", "bunty_phase1b"], { timeout: 10000 });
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
  while (Date.now() - startedAt < 60000) {
    const db = createPhase1Db({ connectionString });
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
    connection: "postgres://bunty:[REDACTED]@127.0.0.1:55432/bunty_phase1b",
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
      "POSTGRES_DB=bunty_phase1b",
      "-p",
      "55432:5432",
      "-d",
      "postgres:16-alpine",
    ]);
    evidence.checks.push({ name: "postgres-container-started", status: "PASS", stdout: run.stdout.trim() });

    await waitForPostgres();
    evidence.checks.push({ name: "postgres-ready", status: "PASS" });

    const db = await connectWhenReady(evidence);
    try {
      const firstMigration = await migratePhase1Db(db);
      assert.deepEqual(firstMigration, ["0001_phase1_core.sql"]);
      evidence.checks.push({ name: "migration-first-run", status: "PASS", applied: firstMigration });

      const secondMigration = await migratePhase1Db(db);
      assert.deepEqual(secondMigration, []);
      evidence.checks.push({ name: "migration-repeatability", status: "PASS", applied: secondMigration });

      const snapshot = new BuntyCore().submitCommand({
        command: "Fix one scoped issue in the Phase 1B fixture and prove desktop tablet mobile evidence",
        requestedProjectId: "PRJ-PHASE1B",
        principal: createDevelopmentPrincipal({
          userId: "USR-PHASE1B",
          scope: { tenantId: "ORG-DEVELOPMENT", projectIds: ["PRJ-PHASE1B"] },
        }),
      });
      await persistPhase1Snapshot(db, snapshot);
      evidence.checks.push({ name: "snapshot-crud-create", status: "PASS", runId: snapshot.run.id });

      const taskCount = await db
        .selectFrom("tasks")
        .select((eb) => eb.fn.countAll().as("count"))
        .where("run_id", "=", snapshot.run.id)
        .executeTakeFirstOrThrow();
      assert.equal(Number(taskCount.count), snapshot.tasks.length);
      evidence.checks.push({ name: "crud-read-task-count", status: "PASS", count: Number(taskCount.count) });

      await db.updateTable("runs").set({ state: "PASSED" }).where("id", "=", snapshot.run.id).execute();
      const updated = await db.selectFrom("runs").select("state").where("id", "=", snapshot.run.id).executeTakeFirstOrThrow();
      assert.equal(updated.state, "PASSED");
      evidence.checks.push({ name: "crud-update-run", status: "PASS" });

      let foreignKeyFailed = false;
      try {
        await db
          .insertInto("runs")
          .values({ id: "RUN-FKFAIL", goal_id: "GOAL-MISSING", state: "FAILED", trace_id: "TRACE-FKFAIL" })
          .execute();
      } catch {
        foreignKeyFailed = true;
      }
      assert.equal(foreignKeyFailed, true);
      evidence.checks.push({ name: "foreign-key-enforced", status: "PASS" });

      let duplicateFailed = false;
      try {
        await db
          .insertInto("goals")
          .values({ id: "GOAL-DUPE", command: snapshot.goal.command, state: "PASSED" })
          .execute();
      } catch {
        duplicateFailed = true;
      }
      assert.equal(duplicateFailed, true);
      evidence.checks.push({ name: "duplicate-command-rejected", status: "PASS" });

      await db.transaction().execute(async (trx) => {
        await trx.insertInto("goals").values({ id: "GOAL-ROLLBACK", command: "rollback proof", state: "PASSED" }).execute();
        throw new Error("intentional rollback");
      }).catch(() => undefined);
      const rolledBack = await db.selectFrom("goals").select("id").where("id", "=", "GOAL-ROLLBACK").executeTakeFirst();
      assert.equal(rolledBack, undefined);
      evidence.checks.push({ name: "transaction-rollback", status: "PASS" });

      const tables = await sql`
        select table_name
        from information_schema.tables
        where table_schema = 'public'
        order by table_name
      `.execute(db);
      evidence.tables = tables.rows.map((row) => row.table_name);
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
    await writeFile(join(artifactDir, "db-evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  }
}

await main();
console.log(`Phase 1B database integration evidence written to ${join(artifactDir, "db-evidence.json")}`);
