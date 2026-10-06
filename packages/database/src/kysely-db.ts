import { existsSync, promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { Kysely, PostgresDialect, sql } from "kysely";
import type { Phase1Database, Phase1Db, Phase2BDatabase, Phase2BDb, Phase2CDatabase, Phase2CDb } from "./schema.js";
import type { Phase1RunSnapshot } from "../../contracts/src/index.js";

const { Pool } = pg;

export interface DatabaseConfig {
  readonly connectionString: string;
}

export function createPhase1Db(config: DatabaseConfig): Phase1Db {
  return new Kysely<Phase1Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: config.connectionString }),
    }),
  });
}

export function createPhase2BDb(config: DatabaseConfig): Phase2BDb {
  return new Kysely<Phase2BDatabase>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: config.connectionString }),
    }),
  });
}

export function createPhase2CDb(config: DatabaseConfig): Phase2CDb {
  return new Kysely<Phase2CDatabase>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: config.connectionString }),
    }),
  });
}

export async function migratePhase1Db(db: Phase1Db): Promise<readonly string[]> {
  await sql`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `.execute(db);

  const migrationName = "0001_phase1_core.sql";
  const existing = await db
    .selectFrom("schema_migrations")
    .select("name")
    .where("name", "=", migrationName)
    .executeTakeFirst();

  if (existing) {
    return [];
  }

  const currentFile = fileURLToPath(import.meta.url);
  const compiledRoot = join(dirname(currentFile), "../../..");
  const sourceRoot = process.cwd();
  const compiledMigrationPath = join(compiledRoot, "packages/database/migrations", migrationName);
  const sourceMigrationPath = join(sourceRoot, "packages/database/migrations", migrationName);
  const migrationPath = existsSync(compiledMigrationPath) ? compiledMigrationPath : sourceMigrationPath;
  const migrationSql = await fs.readFile(migrationPath, "utf8");

  await db.transaction().execute(async (trx) => {
    await sql.raw(migrationSql).execute(trx);
    await trx.insertInto("schema_migrations").values({ name: migrationName }).execute();
  });

  return [migrationName];
}

export async function migratePhase2BRagDb(db: Phase2BDb): Promise<readonly string[]> {
  const applied: string[] = [];
  applied.push(...(await migratePhase1Db(db as unknown as Phase1Db)));

  const migrationName = "0002_phase2b_rag_foundation.sql";
  const existing = await db
    .selectFrom("schema_migrations")
    .select("name")
    .where("name", "=", migrationName)
    .executeTakeFirst();

  if (existing) {
    return applied;
  }

  const currentFile = fileURLToPath(import.meta.url);
  const compiledRoot = join(dirname(currentFile), "../../..");
  const sourceRoot = process.cwd();
  const compiledMigrationPath = join(compiledRoot, "packages/database/migrations", migrationName);
  const sourceMigrationPath = join(sourceRoot, "packages/database/migrations", migrationName);
  const migrationPath = existsSync(compiledMigrationPath) ? compiledMigrationPath : sourceMigrationPath;
  const migrationSql = await fs.readFile(migrationPath, "utf8");

  await db.transaction().execute(async (trx) => {
    await sql.raw(migrationSql).execute(trx);
    await trx.insertInto("schema_migrations").values({ name: migrationName }).execute();
  });

  applied.push(migrationName);
  return applied;
}

export async function migratePhase2CMemoryDb(db: Phase2CDb): Promise<readonly string[]> {
  const applied: string[] = [];
  applied.push(...(await migratePhase2BRagDb(db as unknown as Phase2BDb)));

  const migrationName = "0003_phase2c_memory_behavior.sql";
  const existing = await db
    .selectFrom("schema_migrations")
    .select("name")
    .where("name", "=", migrationName)
    .executeTakeFirst();

  if (existing) {
    return applied;
  }

  const currentFile = fileURLToPath(import.meta.url);
  const compiledRoot = join(dirname(currentFile), "../../..");
  const sourceRoot = process.cwd();
  const compiledMigrationPath = join(compiledRoot, "packages/database/migrations", migrationName);
  const sourceMigrationPath = join(sourceRoot, "packages/database/migrations", migrationName);
  const migrationPath = existsSync(compiledMigrationPath) ? compiledMigrationPath : sourceMigrationPath;
  const migrationSql = await fs.readFile(migrationPath, "utf8");

  await db.transaction().execute(async (trx) => {
    await sql.raw(migrationSql).execute(trx);
    await trx.insertInto("schema_migrations").values({ name: migrationName }).execute();
  });

  applied.push(migrationName);
  return applied;
}

export async function migrateCanonicalDb(db: Phase2CDb): Promise<readonly string[]> {
  const applied: string[] = [];
  applied.push(...(await migratePhase2CMemoryDb(db)));

  const migrationName = "0004_h1a_auth_rbac.sql";
  const existing = await db
    .selectFrom("schema_migrations")
    .select("name")
    .where("name", "=", migrationName)
    .executeTakeFirst();

  if (existing) {
    return applied;
  }

  const currentFile = fileURLToPath(import.meta.url);
  const compiledRoot = join(dirname(currentFile), "../../..");
  const sourceRoot = process.cwd();
  const compiledMigrationPath = join(compiledRoot, "packages/database/migrations", migrationName);
  const sourceMigrationPath = join(sourceRoot, "packages/database/migrations", migrationName);
  const migrationPath = existsSync(compiledMigrationPath) ? compiledMigrationPath : sourceMigrationPath;
  const migrationSql = await fs.readFile(migrationPath, "utf8");

  await db.transaction().execute(async (trx) => {
    await sql.raw(migrationSql).execute(trx);
    await trx.insertInto("schema_migrations").values({ name: migrationName }).execute();
  });

  applied.push(migrationName);
  return applied;
}

export async function persistPhase1Snapshot(db: Phase1Db, snapshot: Phase1RunSnapshot): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto("goals")
      .values({
        id: snapshot.goal.id,
        command: snapshot.goal.command,
        state: snapshot.goal.state,
      })
      .execute();

    await trx
      .insertInto("runs")
      .values({
        id: snapshot.run.id,
        goal_id: snapshot.goal.id,
        state: snapshot.run.state,
        trace_id: snapshot.run.traceId,
      })
      .execute();

    await trx
      .insertInto("context_packages")
      .values({
        id: snapshot.context.id,
        goal_id: snapshot.goal.id,
        token_budget: snapshot.context.tokenBudget,
      })
      .execute();

    for (const task of snapshot.tasks) {
      await trx
        .insertInto("tasks")
        .values({
          id: task.id,
          run_id: snapshot.run.id,
          title: task.title,
          owner_agent: task.ownerAgent,
          state: task.state,
        })
        .execute();
    }

    for (const task of snapshot.tasks) {
      for (const dependency of task.dependsOn) {
        await trx
          .insertInto("task_dependencies")
          .values({ task_id: task.id, depends_on_task_id: dependency })
          .execute();
      }
    }

    for (const approval of snapshot.approvals) {
      await trx
        .insertInto("approvals")
        .values({
          id: approval.id,
          run_id: snapshot.run.id,
          state: approval.state,
          action_class: approval.actionClass,
          scope: approval.scope,
        })
        .execute();
    }

    for (const item of snapshot.evidence) {
      await trx
        .insertInto("evidence")
        .values({
          id: item.id,
          run_id: snapshot.run.id,
          type: item.type,
          title: item.title,
          summary: item.summary,
        })
        .execute();
    }

    for (const event of snapshot.auditEvents) {
      await trx
        .insertInto("audit_events")
        .values({
          id: event.id,
          run_id: snapshot.run.id,
          event_name: event.eventName,
          status: event.status,
          trace_id: event.traceId,
        })
        .execute();
    }

    for (const event of snapshot.processEvents) {
      await trx
        .insertInto("process_events")
        .values({
          id: event.id,
          run_id: snapshot.run.id,
          case_id: event.caseId,
          process_id: event.processId,
          activity: event.activity,
          actor: event.actor,
          status: event.status,
          trace_id: event.traceId,
        })
        .execute();
    }
  });
}

export async function closePhase1Db(db: Phase1Db): Promise<void> {
  await db.destroy();
}
