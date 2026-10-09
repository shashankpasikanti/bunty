import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../../packages/contracts/src/ids.js";
import { ledgerPath, readLedger } from "../../audit-ledger.js";
import type { WorkOrder } from "../../work-order.js";
import { readWorkOrderEvidence } from "../continue-controller.js";
import { IncidentRegistry } from "../incident-registry.js";
import type { Mission } from "../mission-contract.js";
import type { MissionState } from "../mission-store.js";
import type { AutopilotCheckpoint } from "./checkpoint.js";

/**
 * STATE_CONSISTENCY (DEC-038, DEC-041). The mission, its slices, the linked work orders and their ledgers, the incident
 * registry, the autopilot checkpoint and Git must tell the same story. Sources rank (docs/agents/BUNTY_MISSION_CONTRACT.md):
 * 1. hash-chained ledgers, 2. Git objects and refs, 3. derived JSON (mission-state.json, checkpoint.json, work-order.json),
 * 4. `.bunty/` and the portfolio, which are rewritten from the ledgers. A disagreement between sources of rank 1-3 is
 * STATE_DIVERGENCE: the autopilot never guesses which side is right; it stops and names the evidence. A stale rank-4 view is
 * reported (derivedStaleness) and rewritten at the end of the run, never trusted. Read-only.
 */
export interface StateDivergence {
  readonly CODE:
    | "WORK_EVIDENCE_UNREADABLE"
    | "SLICE_WORK_UNLINKED"
    | "WORK_MISSION_MISMATCH"
    | "WORK_SLICE_MISMATCH"
    | "CROSS_PROJECT_WORK"
    | "INCIDENT_MISSING"
    | "CHECKPOINT_WORK_UNKNOWN"
    | "ACCEPTED_COMMIT_MISSING"
    | "ACCEPTED_BRANCH_MOVED"
    | "ACCEPTED_BRANCH_MISSING"
    | "MERGE_RECORD_NOT_IN_HISTORY";
  readonly DETAIL: string;
}

export interface StateConsistencyInput {
  readonly root: string;
  readonly projectId: string;
  readonly state: MissionState;
  readonly checkpoint: AutopilotCheckpoint | null;
  /** Whether a commit object exists in the runtime repository; without it accepted commits are not checked. */
  readonly commitExists?: (commit: string) => Promise<boolean>;
  /** The commit a local branch points at, or null when it does not exist; without it accepted branches are not checked. */
  readonly branchHead?: (branch: string) => Promise<string | null>;
  /** Whether a commit is in the history of the runtime repository's HEAD; without it merge records are not checked. */
  readonly inHistory?: (commit: string) => Promise<boolean>;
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
    if (evidence.commit && input.commitExists && !(await input.commitExists(evidence.commit.COMMIT_ID))) {
      found.push({ CODE: "ACCEPTED_COMMIT_MISSING", DETAIL: `${workId} records the accepted commit ${evidence.commit.COMMIT_ID.slice(0, 12)}, which the repository does not contain.` });
      continue;
    }
    if (!evidence.commit) continue;
    const commit = evidence.commit.COMMIT_ID;
    const merged = input.inHistory ? await input.inHistory(commit) : undefined;
    const mergeRecorded = readLedger(ledgerPath(root, workId)).some((entry) => entry.event === "HUMAN_MERGED" || entry.event === "ALREADY_MERGED");
    if (mergeRecorded && merged === false) found.push({ CODE: "MERGE_RECORD_NOT_IN_HISTORY", DETAIL: `${workId} records a merge of ${commit.slice(0, 12)}, but that commit is not in the history of HEAD (was HEAD moved back?).` });
    if (input.branchHead && evidence.commit.BRANCH) {
      const head = await input.branchHead(evidence.commit.BRANCH);
      if (head !== null && head !== commit) found.push({ CODE: "ACCEPTED_BRANCH_MOVED", DETAIL: `${evidence.commit.BRANCH} points at ${head.slice(0, 12)}, not at the accepted commit ${commit.slice(0, 12)} of ${workId}.` });
      if (head === null && merged === false) found.push({ CODE: "ACCEPTED_BRANCH_MISSING", DETAIL: `${evidence.commit.BRANCH} of ${workId} is gone and its accepted commit ${commit.slice(0, 12)} is not merged.` });
    }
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

function readJson(path: string): unknown {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as unknown) : undefined;
  } catch {
    return null;
  }
}

/**
 * Rank-4 views that lag behind the mission store: `.bunty/CURRENT_STATE.json` in the project root and the central portfolio
 * entry. They are never trusted over the ledgers; the autopilot rewrites them when the run ends (recordProjectRun).
 */
export function derivedStaleness(input: { readonly root: string; readonly projectRoot: string; readonly projectId: string; readonly state: MissionState }): readonly string[] {
  const current = input.state.CURRENT_MISSION?.MISSION_ID;
  if (!current) return [];
  const notes: string[] = [];
  const bunty = readJson(join(input.projectRoot, ".bunty", "CURRENT_STATE.json")) as { CURRENT_MISSION?: string } | null | undefined;
  if (bunty === null) notes.push(".bunty/CURRENT_STATE.json is unreadable");
  else if (bunty && bunty.CURRENT_MISSION !== undefined && bunty.CURRENT_MISSION !== "UNKNOWN" && bunty.CURRENT_MISSION !== current) notes.push(`.bunty/CURRENT_STATE.json names ${bunty.CURRENT_MISSION}, the mission store ${current}`);
  const portfolio = readJson(join(input.root, "artifacts", "portfolio", "PORTFOLIO_STATE.json")) as { PROJECTS?: readonly { PROJECT_ID?: string; CURRENT_MISSION?: string }[] } | null | undefined;
  if (portfolio === null) notes.push("artifacts/portfolio/PORTFOLIO_STATE.json is unreadable");
  const entry = portfolio?.PROJECTS?.find((item) => item.PROJECT_ID === input.projectId);
  if (entry?.CURRENT_MISSION !== undefined && entry.CURRENT_MISSION !== "UNKNOWN" && entry.CURRENT_MISSION !== current) notes.push(`the portfolio names ${entry.CURRENT_MISSION} for ${input.projectId}, the mission store ${current}`);
  return notes;
}
