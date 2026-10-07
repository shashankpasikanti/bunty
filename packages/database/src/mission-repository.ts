import { existsSync, promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { Kysely, PostgresDialect, sql, type Generated } from "kysely";
import { migrateCanonicalDb } from "./kysely-db.js";
import type { Phase2CDb } from "./schema.js";

const { Pool } = pg;

export interface MissionRunRow {
  readonly runId: string;
  readonly goalId: string;
  readonly traceId: string;
  readonly projectId: string;
  readonly tenantId: string;
  readonly principalUserId: string;
  readonly status: string;
  readonly executor: string;
  readonly runtimePathVerified: boolean;
  readonly missionOutcomeVerified: boolean;
  readonly createdAt: string;
  readonly tasks: readonly { readonly taskId: string; readonly title: string; readonly state: string }[];
  readonly approval?: { readonly approvalId: string; readonly state: string; readonly actionClass: string; readonly scope: string; readonly decidedBy?: string; readonly decidedAt?: string };
  readonly events: readonly { readonly eventId: string; readonly taskId?: string; readonly type: string; readonly state: string; readonly detail: string; readonly occurredAt: string }[];
  readonly result?: {
    readonly outcome: string;
    readonly verifierVerdict?: string;
    readonly missionOutcomeVerified: boolean;
    readonly filesChanged: number;
    readonly testsRun: number;
    readonly model?: string;
    readonly costUsd?: number;
    readonly completedAt: string;
    readonly payload: unknown;
  };
  readonly state: unknown;
}

interface MissionRuntimeDatabase {
  mission_runs: {
    run_id: string;
    goal_id: string;
    trace_id: string;
    project_id: string;
    tenant_id: string;
    principal_user_id: string;
    status: string;
    executor: string;
    runtime_path_verified: boolean;
    mission_outcome_verified: boolean;
    created_at: string;
    updated_at: Generated<string>;
    state: unknown;
  };
  mission_tasks: { run_id: string; task_id: string; title: string; state: string };
  mission_approvals: { approval_id: string; run_id: string; state: string; action_class: string; scope: string; decided_by: string | null; decided_at: string | null };
  mission_events: { event_id: string; run_id: string; task_id: string | null; type: string; state: string; detail: string; occurred_at: string };
  mission_results: {
    run_id: string;
    outcome: string;
    verifier_verdict: string | null;
    mission_outcome_verified: boolean;
    files_changed: number;
    tests_run: number;
    model: string | null;
    cost_usd: string | number | null;
    completed_at: string;
    result: unknown;
  };
  auth_decision_events: {
    id: string;
    occurred_at: string;
    channel: string;
    principal_user_id: string;
    session_id: string | null;
    roles: string[];
    tenant_id: string | null;
    project_id: string | null;
    resource_kind: string;
    resource_id: string | null;
    action: string;
    decision: string;
    reason: string;
    trace_id: string | null;
  };
  schema_migrations: { name: string; applied_at: Generated<string> };
}

export interface AuthDecisionRow {
  readonly id: string;
  readonly occurredAt: string;
  readonly channel: string;
  readonly principalUserId: string;
  readonly sessionId?: string;
  readonly roles: readonly string[];
  readonly tenantId?: string;
  readonly projectId?: string;
  readonly resourceKind: string;
  readonly resourceId?: string;
  readonly action: string;
  readonly decision: string;
  readonly reason: string;
  readonly traceId?: string;
}

export const missionRuntimeMigration = "0005_mission_runtime.sql";
export const authDecisionAuditMigration = "0006_auth_decision_audit.sql";

export async function migrateMissionRuntimeDb(db: Kysely<MissionRuntimeDatabase>): Promise<readonly string[]> {
  const applied = [...(await migrateCanonicalDb(db as unknown as Phase2CDb))];
  for (const migration of [missionRuntimeMigration, authDecisionAuditMigration]) {
    const existing = await db.selectFrom("schema_migrations").select("name").where("name", "=", migration).executeTakeFirst();
    if (existing) continue;
    const compiledRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    const compiledPath = join(compiledRoot, "packages/database/migrations", migration);
    const sourcePath = join(process.cwd(), "packages/database/migrations", migration);
    const migrationSql = await fs.readFile(existsSync(compiledPath) ? compiledPath : sourcePath, "utf8");
    await db.transaction().execute(async (trx) => {
      await sql.raw(migrationSql).execute(trx);
      await trx.insertInto("schema_migrations").values({ name: migration }).execute();
    });
    applied.push(migration);
  }
  return applied;
}

export class MissionRepository {
  private constructor(private readonly db: Kysely<MissionRuntimeDatabase>) {}

  static async connect(connectionString: string, options: { readonly connectTimeoutMs?: number } = {}): Promise<{ readonly repository: MissionRepository; readonly migrations: readonly string[] }> {
    const db = new Kysely<MissionRuntimeDatabase>({
      dialect: new PostgresDialect({ pool: new Pool({ connectionString, max: 5, connectionTimeoutMillis: options.connectTimeoutMs ?? 3000 }) }),
    });
    try {
      const migrations = await migrateMissionRuntimeDb(db);
      return { repository: new MissionRepository(db), migrations };
    } catch (error) {
      await db.destroy().catch(() => undefined);
      throw error;
    }
  }

  async save(row: MissionRunRow): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto("mission_runs")
        .values({
          run_id: row.runId,
          goal_id: row.goalId,
          trace_id: row.traceId,
          project_id: row.projectId,
          tenant_id: row.tenantId,
          principal_user_id: row.principalUserId,
          status: row.status,
          executor: row.executor,
          runtime_path_verified: row.runtimePathVerified,
          mission_outcome_verified: row.missionOutcomeVerified,
          created_at: row.createdAt,
          state: JSON.stringify(row.state),
        })
        .onConflict((oc) =>
          oc.column("run_id").doUpdateSet({
            status: row.status,
            runtime_path_verified: row.runtimePathVerified,
            mission_outcome_verified: row.missionOutcomeVerified,
            updated_at: sql`now()`,
            state: JSON.stringify(row.state),
          }),
        )
        .execute();
      for (const task of row.tasks) {
        await trx
          .insertInto("mission_tasks")
          .values({ run_id: row.runId, task_id: task.taskId, title: task.title, state: task.state })
          .onConflict((oc) => oc.columns(["run_id", "task_id"]).doUpdateSet({ title: task.title, state: task.state }))
          .execute();
      }
      if (row.approval) {
        const approval = row.approval;
        await trx
          .insertInto("mission_approvals")
          .values({ approval_id: approval.approvalId, run_id: row.runId, state: approval.state, action_class: approval.actionClass, scope: approval.scope, decided_by: approval.decidedBy ?? null, decided_at: approval.decidedAt ?? null })
          .onConflict((oc) => oc.column("approval_id").doUpdateSet({ state: approval.state, decided_by: approval.decidedBy ?? null, decided_at: approval.decidedAt ?? null }))
          .execute();
      }
      for (const event of row.events) {
        await trx
          .insertInto("mission_events")
          .values({ event_id: event.eventId, run_id: row.runId, task_id: event.taskId ?? null, type: event.type, state: event.state, detail: event.detail.slice(0, 2000), occurred_at: event.occurredAt })
          .onConflict((oc) => oc.columns(["run_id", "event_id"]).doNothing())
          .execute();
      }
      if (row.result) {
        const result = row.result;
        const values = {
          outcome: result.outcome,
          verifier_verdict: result.verifierVerdict ?? null,
          mission_outcome_verified: result.missionOutcomeVerified,
          files_changed: result.filesChanged,
          tests_run: result.testsRun,
          model: result.model ?? null,
          cost_usd: result.costUsd ?? null,
          completed_at: result.completedAt,
          result: JSON.stringify(result.payload),
        };
        await trx.insertInto("mission_results").values({ run_id: row.runId, ...values }).onConflict((oc) => oc.column("run_id").doUpdateSet(values)).execute();
      }
    });
  }

  async recordAuthDecision(row: AuthDecisionRow): Promise<void> {
    await this.db
      .insertInto("auth_decision_events")
      .values({
        id: row.id,
        occurred_at: row.occurredAt,
        channel: row.channel,
        principal_user_id: row.principalUserId,
        session_id: row.sessionId ?? null,
        roles: [...row.roles],
        tenant_id: row.tenantId ?? null,
        project_id: row.projectId ?? null,
        resource_kind: row.resourceKind,
        resource_id: row.resourceId ?? null,
        action: row.action,
        decision: row.decision,
        reason: row.reason.slice(0, 1000),
        trace_id: row.traceId ?? null,
      })
      .onConflict((oc) => oc.column("id").doNothing())
      .execute();
  }

  async authDecisions(filter: { readonly principalUserId?: string; readonly decision?: string } = {}): Promise<readonly AuthDecisionRow[]> {
    let query = this.db.selectFrom("auth_decision_events").selectAll().orderBy("occurred_at", "asc");
    if (filter.principalUserId) query = query.where("principal_user_id", "=", filter.principalUserId);
    if (filter.decision) query = query.where("decision", "=", filter.decision);
    const rows = await query.execute();
    return rows.map((row) => ({
      id: row.id,
      occurredAt: String(row.occurred_at),
      channel: row.channel,
      principalUserId: row.principal_user_id,
      ...(row.session_id ? { sessionId: row.session_id } : {}),
      roles: row.roles,
      ...(row.tenant_id ? { tenantId: row.tenant_id } : {}),
      ...(row.project_id ? { projectId: row.project_id } : {}),
      resourceKind: row.resource_kind,
      ...(row.resource_id ? { resourceId: row.resource_id } : {}),
      action: row.action,
      decision: row.decision,
      reason: row.reason,
      ...(row.trace_id ? { traceId: row.trace_id } : {}),
    }));
  }

  async load(runId: string): Promise<unknown | undefined> {
    const row = await this.db.selectFrom("mission_runs").select("state").where("run_id", "=", runId).executeTakeFirst();
    return row ? parseJson(row.state) : undefined;
  }

  async latest(): Promise<unknown | undefined> {
    const row = await this.db.selectFrom("mission_runs").select("state").orderBy("created_at", "desc").limit(1).executeTakeFirst();
    return row ? parseJson(row.state) : undefined;
  }

  async listByStatus(statuses: readonly string[]): Promise<readonly unknown[]> {
    if (statuses.length === 0) return [];
    const rows = await this.db.selectFrom("mission_runs").select("state").where("status", "in", [...statuses]).execute();
    return rows.map((row) => parseJson(row.state));
  }

  async findRunIdByRecordId(recordId: string): Promise<string | undefined> {
    const row = await this.db
      .selectFrom("mission_runs")
      .select("run_id")
      .where(sql<boolean>`run_id = ${recordId} or trace_id = ${recordId} or goal_id = ${recordId} or state::text like ${`%"${recordId.replace(/[%_"\\]/g, "")}"%`}`)
      .orderBy("created_at", "desc")
      .limit(1)
      .executeTakeFirst();
    return row?.run_id;
  }

  async lineage(runId: string): Promise<{ readonly tasks: number; readonly events: number; readonly approvals: number; readonly results: number }> {
    const count = async (table: "mission_tasks" | "mission_events" | "mission_approvals" | "mission_results") => {
      const row = await this.db.selectFrom(table).select(sql<string>`count(*)`.as("count")).where("run_id", "=", runId).executeTakeFirst();
      return Number(row?.count ?? 0);
    };
    return { tasks: await count("mission_tasks"), events: await count("mission_events"), approvals: await count("mission_approvals"), results: await count("mission_results") };
  }

  async close(): Promise<void> {
    await this.db.destroy();
  }
}

function parseJson(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}
