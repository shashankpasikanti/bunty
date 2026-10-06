import type { MissionControlResult } from "../../../../packages/ui/src/index";

interface MissionStoreState {
  readonly missions: Map<string, MissionControlResult>;
  latestRunId?: string;
}

const storeKey = Symbol.for("bunty.mission-store");
const globalStore = globalThis as typeof globalThis & { [storeKey]?: MissionStoreState };
const store: MissionStoreState = (globalStore[storeKey] ??= { missions: new Map() });

export function rememberMission(result: MissionControlResult): MissionControlResult {
  store.missions.set(result.mission.runId, result);
  store.latestRunId = result.mission.runId;
  return result;
}

export function readMission(runId: string): MissionControlResult | undefined {
  return store.missions.get(runId);
}

export function readLatestMission(): MissionControlResult | undefined {
  return store.latestRunId ? store.missions.get(store.latestRunId) : undefined;
}

export function updateMission(runId: string, updater: (mission: MissionControlResult) => MissionControlResult): MissionControlResult | undefined {
  const current = store.missions.get(runId);
  if (!current) return undefined;
  const next = updater(current);
  store.missions.set(runId, next);
  return next;
}
