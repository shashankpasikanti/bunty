import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../../packages/contracts/src/ids.js";
import type { WorkOrder } from "../../work-order.js";
import { readWorkOrderEvidence } from "../continue-controller.js";
import { IncidentRegistry } from "../incident-registry.js";
import type { Mission } from "../mission-contract.js";
import type { MissionState } from "../mission-store.js";
import type { AutopilotCheckpoint } from "./checkpoint.js";

/**
 * STATE_CONSISTENCY (DEC-038). The mission, its slices, the linked work orders and their ledgers, the incident registry,
 * the autopilot checkpoint and Git must tell the same story. A disagreement is STATE_DIVERGENCE: the autopilot never
 * guesses which side is right; it stops and names the evidence. Read-only.
 */
export interface StateDivergence {
  readonly CODE: "WORK_EVIDENCE_UNREADABLE" | "SLICE_WORK_UNLINKED" | "WORK_MISSION_MISMATCH" | "WORK_SLICE_MISMATCH" | "CROSS_PROJECT_WORK" | "INCIDENT_MISSING" | "CHECKPOINT_WORK_UNKNOWN" | "ACCEPTED_COMMIT_MISSING";
  readonly DETAIL: string;
}

export interface StateConsistencyInput {
  readonly root: string;
  readonly projectId: string;
  readonly state: MissionState;
  readonly checkpoint: AutopilotCheckpoint | null;
  /** Whether a commit object exists in the runtime repository; without it accepted commits are not checked. */
  readonly commitExists?: (commit: string) => Promise<boolean>;
}

function readOrderFile(root: string, workId: string): WorkOrder | undefined {
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  } catch {
    return undefined;
  }
}

export async function stateDivergences(input: StateConsistencyInput): Promise<StateDivergence[]> {
  const { root, state, checkpoint } = input;
  const mission: Mission | null = state.CURRENT_MISSION;
  const found: StateDivergence[] = [];
  if (!mission) return found;

  const sliceOf = new Map<string, string>();
  for (const slice of mission.SLICE_PLAN?.SLICES ?? []) {
    if (!slice.WORK_ID) continue;
    sliceOf.set(slice.WORK_ID, slice.SLICE_ID);
    if (!mission.WORK_IDS.includes(slice.WORK_ID)) found.push({ CODE: "SLICE_WORK_UNLINKED", DETAIL: `${slice.SLICE_ID} names ${slice.WORK_ID}, which ${mission.MISSION_ID} does not link.` });
  }

  for (const workId of mission.WORK_IDS) {
    const evidence = readWorkOrderEvidence(root, workId);
    if ("error" in evidence) {
      found.push({ CODE: "WORK_EVIDENCE_UNREADABLE", DETAIL: `${workId}: ${evidence.error}` });
      continue;
    }
    const order = evidence.order;
    if (order.MISSION_ID !== undefined && order.MISSION_ID !== mission.MISSION_ID) found.push({ CODE: "WORK_MISSION_MISMATCH", DETAIL: `${workId} names ${order.MISSION_ID}, but it is linked to ${mission.MISSION_ID}.` });
    if (order.PROJECT_ID !== mission.RUNTIME_PROJECT_ID) found.push({ CODE: "CROSS_PROJECT_WORK", DETAIL: `${workId} runs on ${order.PROJECT_ID}, but ${mission.MISSION_ID} runs on ${mission.RUNTIME_PROJECT_ID}.` });
    const slice = sliceOf.get(workId);
    if (slice && order.SLICE?.SLICE_ID !== slice) found.push({ CODE: "WORK_SLICE_MISMATCH", DETAIL: `${slice} names ${workId}, whose work order belongs to ${order.SLICE?.SLICE_ID ?? "no slice"}.` });
    if (evidence.commit && input.commitExists && !(await input.commitExists(evidence.commit.COMMIT_ID))) found.push({ CODE: "ACCEPTED_COMMIT_MISSING", DETAIL: `${workId} records the accepted commit ${evidence.commit.COMMIT_ID.slice(0, 12)}, which the repository does not contain.` });
  }

  if (mission.INCIDENT_IDS.length > 0) {
    let known: Set<string>;
    try {
      known = new Set(new IncidentRegistry(root, input.projectId as BuntyId<"PRJ">).failures().map((item) => item.INCIDENT_ID));
    } catch (error) {
      known = new Set();
      found.push({ CODE: "INCIDENT_MISSING", DETAIL: `The incident registry cannot be read: ${(error as Error).message}` });
    }
    for (const incident of mission.INCIDENT_IDS) if (known.size > 0 && !known.has(incident)) found.push({ CODE: "INCIDENT_MISSING", DETAIL: `${mission.MISSION_ID} names ${incident}, which the incident registry does not hold.` });
  }

  if (checkpoint && checkpoint.CURRENT_MISSION === mission.MISSION_ID && checkpoint.CURRENT_WORK_ID) {
    const workId = checkpoint.CURRENT_WORK_ID;
    const planned = readOrderFile(root, workId);
    if (!mission.WORK_IDS.includes(workId as BuntyId<"WORK">) && planned?.MISSION_ID !== mission.MISSION_ID) found.push({ CODE: "CHECKPOINT_WORK_UNKNOWN", DETAIL: `The checkpoint names ${workId}, which is neither linked to nor planned for ${mission.MISSION_ID}.` });
  }
  return found;
}
