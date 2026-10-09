import { isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { ledgerPath, readLedger } from "../audit-ledger.js";
import { CheckpointError, CheckpointStore, type AutopilotCheckpoint } from "./autopilot/checkpoint.js";
import { readWorkOrderEvidence, refuse, workStateOf, type ControllerContext, type ControllerOutcome, type HumanActor } from "./continue-controller.js";
import { buildFailureRecord } from "./error-intelligence.js";
import { IncidentRegistry, incidentEntry } from "./incident-registry.js";
import { replanSliceAfterImplementationFailure, supersededWorkIds, validateMission, type ImplementationReplannedWork, type Mission } from "./mission-contract.js";
import { MissionStateError, MissionStore } from "./mission-store.js";

export const REPLAN_DISPOSITION = "IMPLEMENTATION_REPAIR_REQUIRED";

export interface ReplanFacts {
  readonly workId: BuntyId<"WORK">;
  readonly sliceId: BuntyId<"SLC">;
  readonly haltCode: string;
  readonly haltReason: string;
  readonly modelCalls: number;
  readonly costUsd: number;
  readonly anySliceAccepted: boolean;
}

/**
 * DEC-040: a blocked sliced mission may be replanned only when the work order that stopped its slice halted with
 * IMPLEMENTATION_REPAIR_REQUIRED, i.e. the candidate failed a concrete check. Harness, environment, policy and security
 * stops keep their own recovery paths. Read-only.
 */
export function replanEligibility(root: string, mission: Mission): ReplanFacts | { readonly reason: string } {
  if (mission.STATUS !== "BLOCKED") return { reason: `Mission ${mission.MISSION_ID} is ${mission.STATUS}, not BLOCKED.` };
  const plan = mission.SLICE_PLAN;
  if (!plan) return { reason: `Mission ${mission.MISSION_ID} is not sliced; only a sliced mission replans a slice.` };
  const stateOf = workStateOf(root);
  const slice = plan.SLICES.find((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status !== "ACCEPTED");
  if (!slice?.WORK_ID) return { reason: "No linked slice work order stopped the mission." };
  if (supersededWorkIds(mission).includes(slice.WORK_ID)) return { reason: `${slice.WORK_ID} is already superseded.` };
  const evidence = readWorkOrderEvidence(root, slice.WORK_ID);
  if ("error" in evidence) return { reason: evidence.error };
  if (evidence.order.STATUS !== "HUMAN_REVIEW_REQUIRED") return { reason: `${slice.WORK_ID} is ${evidence.order.STATUS}, not a stopped work order.` };
  const entries = readLedger(ledgerPath(root, slice.WORK_ID));
  if (entries.some((entry) => entry.event === "PATCH_REFUSED" && (((entry.data as { status?: string }).status === "REJECTED_SECRET_CONTENT") || ((entry.data as { redactions?: readonly string[] }).redactions ?? []).length > 0))) return { reason: `${slice.WORK_ID} refused secret content; that is a security event, never a replan.` };
  const halted = entries.filter((entry) => entry.event === "HALTED").at(-1)?.data as { code?: string; disposition?: string; reason?: string } | undefined;
  if (halted?.disposition !== REPLAN_DISPOSITION || typeof halted.code !== "string" || !/^[A-Z][A-Z_]+$/.test(halted.code)) return { reason: `${slice.WORK_ID} did not halt with ${REPLAN_DISPOSITION} (last halt: ${halted?.code ?? "none"} ${halted?.disposition ?? ""}); replanning needs that evidence.`.trim() };
  const usage = entries.filter((entry) => entry.event === "USAGE_RECORDED").map((entry) => entry.data as { modelCalls?: number; costUsd?: number });
  return {
    workId: slice.WORK_ID,
    sliceId: slice.SLICE_ID,
    haltCode: halted.code,
    haltReason: typeof halted.reason === "string" ? halted.reason : halted.code,
    modelCalls: usage.reduce((sum, item) => sum + (item.modelCalls ?? 0), 0),
    costUsd: usage.reduce((sum, item) => sum + (item.costUsd ?? 0), 0),
    anySliceAccepted: plan.SLICES.some((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status === "ACCEPTED"),
  };
}

/**
 * DEC-040 REPLAN, a human decision. The stopped work order, its ledger and every incident stay as history; mission,
 * capability, backlog item, slice, acceptance criteria, scope grant and approval are kept. The slice is unlinked so the
 * autopilot plans a fresh work order at the current HEAD. Nothing is planned, run, approved or merged here; no model call.
 */
export function replanMission(context: ControllerContext, missionId: string | undefined, actor: HumanActor, reason: string, options: { readonly head: string; readonly environmentId?: string }): ControllerOutcome {
  if (actor.authMode !== "development") return refuse(context, "APPROVER_NOT_HUMAN", "Refusing: set BUNTY_AUTH_MODE=development explicitly (production identity is fail-closed).");
  if (typeof actor.actor !== "string" || !/^USR-[A-Z0-9]{10,}$/.test(actor.actor) || !isBuntyId(actor.actor)) return refuse(context, "APPROVER_NOT_HUMAN", "A human USR-<ID> identity is required; BUNTY and service principals cannot replan a mission.");
  if (!reason.trim()) return refuse(context, "REPLAN_REASON_REQUIRED", "A replan requires --reason \"...\".");
  if (!/^[0-9a-f]{40}$/.test(options.head)) return refuse(context, "MISSION_STATE_MISMATCH", "The current HEAD of the runtime project cannot be resolved; nothing was replanned.");
  const store = new MissionStore(context.root, "PRJ-BUNTY", context.now);
  let state;
  try {
    state = store.load();
  } catch (error) {
    if (error instanceof MissionStateError) return refuse(context, error.code, error.message);
    throw error;
  }
  const mission = state.CURRENT_MISSION;
  if (!mission || mission.MISSION_ID !== missionId) return refuse(context, "MISSION_STATE_MISMATCH", `Mission ${missionId ?? "(none)"} is not the current mission (${mission?.MISSION_ID ?? "none"}).`);
  const stored = validateMission(mission);
  if (stored.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `Stored mission ${mission.MISSION_ID} is invalid: ${stored.join(" ")}`, { missionId: mission.MISSION_ID });
  const eligible = replanEligibility(context.root, mission);
  if ("reason" in eligible) return refuse(context, "MISSION_STATE_MISMATCH", `REPLAN refused: ${eligible.reason}`, { missionId: mission.MISSION_ID });
  const checkpoints = new CheckpointStore(context.root, mission.PROJECT_ID, options.environmentId ?? "ENV-LOCAL", context.now);
  let checkpoint: AutopilotCheckpoint;
  try {
    checkpoint = checkpoints.load();
  } catch (error) {
    if (error instanceof CheckpointError) return refuse(context, error.code, `REPLAN refused: ${error.message}`, { missionId: mission.MISSION_ID });
    throw error;
  }

  const record = buildFailureRecord({
    projectId: mission.PROJECT_ID,
    sourceKey: `MISSION:${mission.MISSION_ID}:${eligible.workId}:REPLAN`,
    code: eligible.haltCode,
    summary: `${eligible.workId} stopped at HUMAN_REVIEW_REQUIRED with ${REPLAN_DISPOSITION} (${eligible.haltCode}) after ${eligible.modelCalls} model calls ($${eligible.costUsd.toFixed(4)}); replanned by ${actor.actor}: ${reason.trim()}`,
    evidence: [`artifacts/self-dev/${eligible.workId}/ledger.jsonl`],
    missionId: mission.MISSION_ID,
    workId: eligible.workId,
    rootCauseStatus: "PROVEN",
    nextAction: `Historical: ${eligible.workId} is replaced by a fresh work order for ${eligible.sliceId} at HEAD ${options.head.slice(0, 12)} (REPLAN by ${actor.actor}). It is never re-run and never counted as ACCEPTED.`,
  });
  const replanned: ImplementationReplannedWork = {
    WORK_ID: eligible.workId,
    STATUS: "HUMAN_REVIEW_REQUIRED",
    HALT: eligible.haltCode,
    DISPOSITION: REPLAN_DISPOSITION,
    REASON: reason.trim(),
    MODEL_CALLS: eligible.modelCalls,
    COST_USD: Number(eligible.costUsd.toFixed(6)),
    SLICE_ID: eligible.sliceId,
    INCIDENT_ID: record.INCIDENT_ID,
    REPLANNED_BY: actor.actor as BuntyId<"USR">,
    REPLANNED_AT_HEAD: options.head,
    DECISION: "DEC-040",
  };
  const nextAction = `Plan a fresh work order for ${eligible.sliceId} at the current HEAD: node scripts/bunty.mjs autopilot --as ${actor.actor} --project ${mission.PROJECT_ID}`;
  let resumed: Mission;
  try {
    resumed = replanSliceAfterImplementationFailure(mission, replanned, { actor: actor.actor, anySliceAccepted: eligible.anySliceAccepted, nextAction });
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const issues = validateMission(resumed);
  if (issues.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `REPLAN refused by the mission contract: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });

  new IncidentRegistry(context.root, mission.PROJECT_ID, context.now).record(incidentEntry(record, record.SUMMARY));
  const pending = { GATE: "WORK_ORDER_DRAFT", REF: mission.MISSION_ID, ACTION: nextAction } as const;
  const next = store.commit(
    "MISSION_REPLANNED",
    { ...state, CURRENT_MISSION: resumed, PENDING_APPROVAL: pending, BLOCKERS: [] },
    { WORK_ID: eligible.workId },
    { decision: "DEC-040", humanDecision: "REPLAN", decidedBy: actor.actor, reason: reason.trim(), superseded: replanned, approvalKept: mission.APPROVED_BY, scopeHash: mission.SCOPE_HASH, head: options.head, modelCalls: 0 },
  );
  if (checkpoint.CURRENT_MISSION === mission.MISSION_ID || checkpoint.CURRENT_WORK_ID === eligible.workId) {
    checkpoints.commit("MISSION_REPLANNED", { ...checkpoint, CURRENT_MISSION: mission.MISSION_ID, CURRENT_SLICE: eligible.sliceId, CURRENT_WORK_ID: null, CURRENT_STAGE: "RECOVERY", PENDING_APPROVAL: pending, BLOCKERS: [], NEXT_ACTION: nextAction });
  }
  return { kind: "RESUMED", mission: resumed, state: next };
}
