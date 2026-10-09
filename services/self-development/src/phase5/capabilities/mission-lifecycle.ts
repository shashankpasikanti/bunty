import { MISSION_TRANSITIONS, type Mission, type MissionStatus } from "../mission-contract.js";

/**
 * CAP-MSN-002: pure mission lifecycle with checkpoint and resume. Legality comes from the documented MISSION_TRANSITIONS
 * diagram; human, scope and work-order gates stay in transitionMission. Every function returns a new mission and never
 * changes MISSION_ID, PROJECT_ID or CAPABILITY_ID.
 */
export interface MissionCheckpoint {
  readonly VERSION: 1;
  readonly MISSION_ID: string;
  readonly PROJECT_ID: string;
  readonly CAPABILITY_ID: string;
  readonly WORK_IDS: readonly string[];
  readonly RUN_IDS: readonly string[];
  readonly INCIDENT_IDS: readonly string[];
  readonly EVIDENCE: readonly string[];
  /** Full JSON-safe mission state at the checkpoint. */
  readonly STATE: Mission;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function isLegalMissionTransition(from: MissionStatus, to: MissionStatus): boolean {
  return MISSION_TRANSITIONS[from].includes(to);
}

/** Moves a mission along the documented diagram; throws, leaving the mission untouched, for any other move. */
export function applyMissionTransition(mission: Mission, next: MissionStatus, nextAction: string): Mission {
  if (!isLegalMissionTransition(mission.STATUS, next)) throw new Error(`Mission ${mission.MISSION_ID} cannot move from ${mission.STATUS} to ${next}.`);
  return { ...mission, STATUS: next, NEXT_ACTION: nextAction };
}

/** RUNNING -> CHECKPOINTED, plus a serializable record of the full mission state. */
export function checkpointMission(mission: Mission, nextAction: string): { readonly mission: Mission; readonly checkpoint: MissionCheckpoint } {
  if (mission.STATUS !== "RUNNING") throw new Error(`Only a RUNNING mission can be checkpointed (mission is ${mission.STATUS}).`);
  const moved = applyMissionTransition(mission, "CHECKPOINTED", nextAction);
  const state = clone(moved);
  const checkpoint: MissionCheckpoint = {
    VERSION: 1,
    MISSION_ID: state.MISSION_ID,
    PROJECT_ID: state.PROJECT_ID,
    CAPABILITY_ID: state.CAPABILITY_ID,
    WORK_IDS: [...state.WORK_IDS],
    RUN_IDS: [...state.RUN_IDS],
    INCIDENT_IDS: [...state.INCIDENT_IDS],
    EVIDENCE: [...state.EVIDENCE],
    STATE: state,
  };
  return { mission: moved, checkpoint };
}

/** CHECKPOINTED -> RUNNING from a checkpoint record; the record must belong to the same mission. */
export function resumeMission(mission: Mission, checkpoint: MissionCheckpoint, nextAction: string): Mission {
  if (mission.STATUS !== "CHECKPOINTED") throw new Error(`Only a CHECKPOINTED mission can be resumed (mission is ${mission.STATUS}).`);
  if (checkpoint.VERSION !== 1 || checkpoint.STATE === undefined) throw new Error("Checkpoint record is malformed.");
  if (checkpoint.MISSION_ID !== mission.MISSION_ID || checkpoint.STATE.MISSION_ID !== mission.MISSION_ID) throw new Error(`Checkpoint MISSION_ID ${checkpoint.MISSION_ID} does not match mission ${mission.MISSION_ID}.`);
  if (checkpoint.PROJECT_ID !== mission.PROJECT_ID || checkpoint.STATE.PROJECT_ID !== mission.PROJECT_ID) throw new Error("Checkpoint PROJECT_ID does not match the mission.");
  if (checkpoint.CAPABILITY_ID !== mission.CAPABILITY_ID || checkpoint.STATE.CAPABILITY_ID !== mission.CAPABILITY_ID) throw new Error("Checkpoint CAPABILITY_ID does not match the mission.");
  const restored = applyMissionTransition(clone(checkpoint.STATE), "RUNNING", nextAction);
  return restored;
}
