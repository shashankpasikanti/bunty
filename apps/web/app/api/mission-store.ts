import { MissionRepository } from "../../../../packages/database/src/mission-repository";
import { loadModelEnv } from "../../../../intelligence/models/src/model-adapter";
import { toAuthDecisionRecord, type AuthAuditChannel, type AuthAuditSink, type AuthDecisionRecord } from "../../../../packages/security/src/auth-audit";
import type { AuthAuditEvent } from "../../../../packages/contracts/src/auth";
import type { MissionStorePort } from "../../../../packages/ui/src/mission-http";
import { recoverInterruptedMission, toMissionRunRow, type MissionControlResult } from "../../../../packages/ui/src/index";

export interface PersistenceStatus {
  readonly mode: "POSTGRES" | "MEMORY";
  readonly detail: string;
}

interface MissionStoreState {
  readonly missions: Map<string, MissionControlResult>;
  latestRunId?: string;
  repository?: MissionRepository;
  ready?: Promise<void>;
  status: PersistenceStatus;
  recovered: boolean;
  readonly activeRuns: Set<string>;
  readonly locks: Map<string, Promise<unknown>>;
  readonly authDecisions: AuthDecisionRecord[];
  authSequence: number;
}

const maxRetainedAuthDecisions = 1000;

const storeKey = Symbol.for("bunty.mission-store.v3");
const globalStore = globalThis as typeof globalThis & { [storeKey]?: MissionStoreState };
const store: MissionStoreState = (globalStore[storeKey] ??= {
  missions: new Map(),
  status: { mode: "MEMORY", detail: "Not initialized." },
  recovered: false,
  activeRuns: new Set(),
  locks: new Map(),
  authDecisions: [],
  authSequence: 0,
});

async function ready(): Promise<void> {
  store.ready ??= (async () => {
    const env = loadModelEnv(process.cwd());
    const url = env.DATABASE_URL;
    if (!url) {
      store.status = { mode: "MEMORY", detail: "DATABASE_URL is not set; missions are kept in memory and will be lost on restart." };
      console.warn(`[bunty] ${store.status.detail}`);
    } else {
      try {
        const { repository, migrations } = await MissionRepository.connect(url);
        store.repository = repository;
        store.status = { mode: "POSTGRES", detail: migrations.length ? `Connected; applied ${migrations.join(", ")}.` : "Connected; schema up to date." };
      } catch (error) {
        store.status = { mode: "MEMORY", detail: `PostgreSQL unavailable (${(error as Error).message.slice(0, 160)}); missions are kept in memory and will be lost on restart.` };
        console.warn(`[bunty] ${store.status.detail}`);
      }
    }
    await recoverOnce();
  })();
  await store.ready;
}

async function recoverOnce(): Promise<void> {
  if (store.recovered) return;
  store.recovered = true;
  const candidates = new Map<string, MissionControlResult>();
  for (const mission of store.missions.values()) if (mission.mission.status === "EXECUTING") candidates.set(mission.mission.runId, mission);
  if (store.repository) {
    for (const state of await store.repository.listByStatus(["EXECUTING"])) {
      const mission = state as MissionControlResult;
      if (!candidates.has(mission.mission.runId)) candidates.set(mission.mission.runId, mission);
    }
  }
  for (const mission of candidates.values()) {
    if (store.activeRuns.has(mission.mission.runId)) continue;
    await persist(recoverInterruptedMission(mission));
  }
}

async function persist(result: MissionControlResult): Promise<MissionControlResult> {
  store.missions.set(result.mission.runId, result);
  if (!store.latestRunId || result.mission.createdAt >= (store.missions.get(store.latestRunId)?.mission.createdAt ?? "")) store.latestRunId = result.mission.runId;
  if (store.repository) {
    try {
      await store.repository.save(toMissionRunRow(result));
    } catch (error) {
      console.error(`[bunty] Failed to persist mission ${result.mission.runId}: ${(error as Error).message}`);
    }
  }
  return result;
}

export async function persistenceStatus(): Promise<PersistenceStatus> {
  await ready();
  return store.status;
}

export async function rememberMission(result: MissionControlResult): Promise<MissionControlResult> {
  await ready();
  store.latestRunId = result.mission.runId;
  return persist(result);
}

export async function readMission(runId: string): Promise<MissionControlResult | undefined> {
  await ready();
  const cached = store.missions.get(runId);
  if (cached) return cached;
  const loaded = (await store.repository?.load(runId)) as MissionControlResult | undefined;
  if (loaded) store.missions.set(runId, loaded);
  return loaded;
}

export async function findMissionByRecordId(recordId: string): Promise<MissionControlResult | undefined> {
  await ready();
  for (const mission of store.missions.values()) {
    if (mission.records.some((record) => record.id === recordId)) return mission;
  }
  const runId = await store.repository?.findRunIdByRecordId(recordId);
  return runId ? readMission(runId) : undefined;
}

export async function updateMission(runId: string, updater: (mission: MissionControlResult) => MissionControlResult): Promise<MissionControlResult | undefined> {
  await ready();
  const previous = store.locks.get(runId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const current = await readMission(runId);
    if (!current) return undefined;
    return persist(updater(current));
  });
  store.locks.set(runId, next);
  try {
    return await next;
  } finally {
    if (store.locks.get(runId) === next) store.locks.delete(runId);
  }
}

export async function recentMissions(): Promise<readonly MissionControlResult[]> {
  await ready();
  const missions = [...store.missions.values()];
  if (missions.length === 0 && store.repository) {
    const loaded = (await store.repository.latest()) as MissionControlResult | undefined;
    if (loaded) missions.push(loaded);
  }
  return missions.sort((a, b) => b.mission.createdAt.localeCompare(a.mission.createdAt));
}

export const authAuditSink: AuthAuditSink = {
  record(event: AuthAuditEvent, channel: AuthAuditChannel, occurredAt = new Date().toISOString()): AuthDecisionRecord {
    const record = toAuthDecisionRecord(event, channel, occurredAt, store.authSequence++);
    store.authDecisions.push(record);
    if (store.authDecisions.length > maxRetainedAuthDecisions) store.authDecisions.splice(0, store.authDecisions.length - maxRetainedAuthDecisions);
    if (record.decision !== "ALLOW") console.warn(`[bunty] auth ${record.decision} ${record.channel} ${record.action} ${record.resourceKind}:${record.resourceId ?? "-"} by ${record.principalUserId}: ${record.reason}`);
    void ready()
      .then(() => store.repository?.recordAuthDecision(record))
      .catch((error: unknown) => console.error(`[bunty] Failed to persist auth decision ${record.id}: ${(error as Error).message}`));
    return record;
  },
};

export function recentAuthDecisions(): readonly AuthDecisionRecord[] {
  return store.authDecisions;
}

export const missionStorePort: MissionStorePort = {
  remember: rememberMission,
  read: readMission,
  findByRecordId: findMissionByRecordId,
  recent: recentMissions,
  update: updateMission,
};

export function markRunActive(runId: string, active: boolean): void {
  if (active) store.activeRuns.add(runId);
  else store.activeRuns.delete(runId);
}

export function isRunActive(runId: string): boolean {
  return store.activeRuns.has(runId);
}
