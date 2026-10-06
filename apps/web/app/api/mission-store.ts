import type { MissionControlResult } from "../../../../packages/ui/src/index";

const missions = new Map<string, MissionControlResult>();

export function rememberMission(result: MissionControlResult): MissionControlResult {
  missions.set(result.mission.runId, result);
  return result;
}

export function readMission(runId: string): MissionControlResult | undefined {
  return missions.get(runId);
}
