import { MISSION_TRANSITIONS, activeWorkIds, type Mission, type MissionStatus } from "../mission-contract.js";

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

const HUMAN_ACTOR = /^USR-[A-Z0-9]{10,}$/;
const INCIDENT_ID = /^INC-[A-Z0-9]{10,}$/;

/** One applied step: who moved which mission from which status to which status. */
export interface MissionAuditRecord {
  readonly SEQ: number;
  readonly KIND: "TRANSITION" | "CHECKPOINT" | "RESUME";
  readonly MISSION_ID: string;
  readonly FROM: MissionStatus;
  readonly TO: MissionStatus;
  readonly ACTOR: string | null;
}

export interface MissionGateContext {
  readonly actor?: string | undefined;
  readonly blocker?: string | undefined;
  readonly incidentId?: string | undefined;
  readonly workOrderStatuses?: Readonly<Record<string, string>> | undefined;
}

/** A legal transition plus the human, work-order, blocker and incident gates; throws without changing anything. */
export function gatedMissionTransition(mission: Mission, next: MissionStatus, nextAction: string, context: MissionGateContext = {}): Mission {
  const human = context.actor !== undefined && HUMAN_ACTOR.test(context.actor);
  if (!isLegalMissionTransition(mission.STATUS, next)) throw new Error(`Mission ${mission.MISSION_ID} cannot move from ${mission.STATUS} to ${next}.`);
  if (next === "APPROVED" && !human) throw new Error("Mission approval requires a human USR identity.");
  if (next === "COMPLETE") {
    if (!human) throw new Error("Mission completion requires a human USR identity.");
    const required = activeWorkIds(mission);
    const open = required.filter((id) => context.workOrderStatuses?.[id] !== "ACCEPTED");
    if (required.length === 0 || open.length > 0) throw new Error(`Mission cannot complete: work order(s) not ACCEPTED: ${open.join(", ") || "none linked"}.`);
  }
  if (next === "BLOCKED" && (!(context.blocker ?? "").trim() || !nextAction.trim())) throw new Error("A BLOCKED mission requires a recorded blocker and a NEXT_ACTION.");
  if (next === "FAILED" && !INCIDENT_ID.test(context.incidentId ?? "")) throw new Error("A FAILED mission requires an incident ID.");
  const moved = applyMissionTransition(mission, next, nextAction);
  return {
    ...moved,
    ...(next === "APPROVED" ? { APPROVED_BY: context.actor as NonNullable<Mission["APPROVED_BY"]> } : {}),
    ...(next === "COMPLETE" ? { CLOSED_BY: context.actor as NonNullable<Mission["CLOSED_BY"]> } : {}),
    ...(next === "BLOCKED" ? { EVIDENCE: [...moved.EVIDENCE, `BLOCKER: ${(context.blocker ?? "").trim()}`] } : {}),
    ...(next === "FAILED" ? { INCIDENT_IDS: [...moved.INCIDENT_IDS, context.incidentId as Mission["INCIDENT_IDS"][number]] } : {}),
  };
}

/** Holds one mission and an append-only audit trail; a rejected step changes neither. */
export class MissionLifecycle {
  private state: Mission;
  private readonly records: MissionAuditRecord[] = [];

  constructor(initial: Mission) {
    this.state = initial;
  }

  get mission(): Mission {
    return this.state;
  }

  get audit(): readonly MissionAuditRecord[] {
    return [...this.records];
  }

  transition(next: MissionStatus, nextAction: string, context: MissionGateContext = {}): Mission {
    const from = this.state.STATUS;
    this.state = gatedMissionTransition(this.state, next, nextAction, context);
    this.log("TRANSITION", from, context.actor);
    return this.state;
  }

  checkpoint(nextAction: string, actor?: string): MissionCheckpoint {
    const from = this.state.STATUS;
    const result = checkpointMission(this.state, nextAction);
    this.state = result.mission;
    this.log("CHECKPOINT", from, actor);
    return result.checkpoint;
  }

  resume(checkpoint: MissionCheckpoint, nextAction: string, actor?: string): Mission {
    const from = this.state.STATUS;
    this.state = resumeMission(this.state, checkpoint, nextAction);
    this.log("RESUME", from, actor);
    return this.state;
  }

  private log(kind: MissionAuditRecord["KIND"], from: MissionStatus, actor: string | undefined): void {
    this.records.push(Object.freeze({ SEQ: this.records.length + 1, KIND: kind, MISSION_ID: this.state.MISSION_ID, FROM: from, TO: this.state.STATUS, ACTOR: actor ?? null }));
  }
}
