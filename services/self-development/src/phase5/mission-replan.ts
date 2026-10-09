import { isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { ledgerPath, readLedger } from "../audit-ledger.js";
import { activeRunHolder } from "../run-state.js";
import { CheckpointError, CheckpointStore, type AutopilotCheckpoint } from "./autopilot/checkpoint.js";
import { loadPolicyProject, readWorkOrderEvidence, refuse, workStateOf, type ControllerContext, type ControllerOutcome, type HumanActor } from "./continue-controller.js";
import { buildFailureRecord } from "./error-intelligence.js";
import { HUMAN_PLACEHOLDER, humanCommand } from "./human-actions.js";
import { IncidentRegistry, incidentEntry } from "./incident-registry.js";
import { activeWorkIds, reopenParentVerification, replanSliceAfterImplementationFailure, REPLAN_DISPOSITIONS, supersededWorkIds, validateMission, type ImplementationReplannedWork, type Mission, type ReplanDisposition } from "./mission-contract.js";
import { MissionStateError, MissionStore } from "./mission-store.js";

/** @deprecated DEC-040 name of the original single eligible disposition; see REPLAN_DISPOSITIONS. */
export const REPLAN_DISPOSITION = "IMPLEMENTATION_REPAIR_REQUIRED";

/** Halt codes that are security events: never replanned, the only exit is a human cancel (or a human security review). */
export const SECURITY_HALT_CODES: readonly string[] = ["REJECTED_SECRET_CONTENT", "PATCH_REDACTED", "PROTECTED_BOUNDARY", "SECURITY_CHECK_FAILED", "SECURITY_COMMAND_REFUSED"];

export interface ReplanFacts {
  readonly workId: BuntyId<"WORK">;
  readonly sliceId: BuntyId<"SLC"> | null;
  readonly status: "HUMAN_REVIEW_REQUIRED" | "REJECTED";
  readonly disposition: ReplanDisposition;
  readonly haltCode: string;
  readonly haltReason: string;
  readonly modelCalls: number;
  readonly costUsd: number;
  readonly anySliceAccepted: boolean;
}

type Entry = { readonly event: string; readonly data: unknown };

const secretRefused = (entries: readonly Entry[]) => entries.some((entry) => entry.event === "PATCH_REFUSED" && (((entry.data as { status?: string }).status === "REJECTED_SECRET_CONTENT") || ((entry.data as { redactions?: readonly string[] }).redactions ?? []).length > 0));

/** The work order that stopped a BLOCKED mission: the first linked, unaccepted slice, or the active unsliced work order. */
export function stoppedWorkOf(root: string, mission: Mission): { readonly workId: BuntyId<"WORK">; readonly sliceId: BuntyId<"SLC"> | null } | undefined {
  if (mission.SLICE_PLAN) {
    const stateOf = workStateOf(root);
    const slice = mission.SLICE_PLAN.SLICES.find((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status !== "ACCEPTED");
    return slice?.WORK_ID ? { workId: slice.WORK_ID, sliceId: slice.SLICE_ID } : undefined;
  }
  const workId = activeWorkIds(mission).at(-1);
  return workId ? { workId, sliceId: null } : undefined;
}

/**
 * DEC-040/DEC-041: a blocked mission may be replanned when its stopped work order carries recorded evidence of why it
 * stopped (a HALTED entry, a refusal, or a human REJECT), and that stop is not a security event. Read-only.
 */
export function replanEligibility(root: string, mission: Mission): ReplanFacts | { readonly reason: string } {
  if (mission.STATUS !== "BLOCKED") return { reason: `Mission ${mission.MISSION_ID} is ${mission.STATUS}, not BLOCKED.` };
  const stopped = stoppedWorkOf(root, mission);
  if (!stopped) return { reason: mission.SLICE_PLAN?.PARENT_VERIFICATION?.STATUS === "FAIL" ? "Every slice is ACCEPTED and parent verification FAILED; re-run it with node scripts/bunty.mjs verify after the fix, or cancel." : "No linked work order stopped the mission." };
  if (supersededWorkIds(mission).includes(stopped.workId)) return { reason: `${stopped.workId} is already superseded.` };
  const evidence = readWorkOrderEvidence(root, stopped.workId);
  if ("error" in evidence) return { reason: evidence.error };
  const status = evidence.order.STATUS;
  if (status !== "HUMAN_REVIEW_REQUIRED" && status !== "REJECTED") return { reason: `${stopped.workId} is ${status}, not a stopped work order.` };
  const entries = readLedger(ledgerPath(root, stopped.workId));
  if (secretRefused(entries)) return { reason: `${stopped.workId} refused secret content; that is a security event, never a replan.` };
  const halted = entries.filter((entry) => entry.event === "HALTED").at(-1)?.data as { code?: string; disposition?: string; reason?: string } | undefined;
  let disposition: ReplanDisposition;
  let haltCode: string;
  if (status === "REJECTED") {
    disposition = "HUMAN_REJECTED";
    haltCode = evidence.haltCode && evidence.haltCode !== "TEST_FAILED" ? evidence.haltCode : "WORK_REJECTED";
  } else {
    const code = halted?.code ?? (evidence.haltCode !== "TEST_FAILED" ? evidence.haltCode : null);
    if (!halted && !code) return { reason: `${stopped.workId} recorded no halt or refusal; there is no evidence that a fresh implementation is required.` };
    disposition = (halted?.disposition ?? "UNCLASSIFIED") as ReplanDisposition;
    haltCode = code ?? "HALTED";
  }
  if (!/^[A-Z][A-Z_]+$/.test(haltCode)) return { reason: `${stopped.workId} recorded a malformed halt code.` };
  if (SECURITY_HALT_CODES.includes(haltCode)) return { reason: `${stopped.workId} stopped on a security event (${haltCode}); it is never replanned. A human cancels the mission.` };
  if (!REPLAN_DISPOSITIONS.includes(disposition)) return { reason: `${stopped.workId} halted with disposition ${disposition}, which has no replan path.` };
  const usage = entries.filter((entry) => entry.event === "USAGE_RECORDED").map((entry) => entry.data as { modelCalls?: number; costUsd?: number });
  const stateOf = workStateOf(root);
  return {
    workId: stopped.workId,
    sliceId: stopped.sliceId,
    status,
    disposition,
    haltCode,
    haltReason: typeof halted?.reason === "string" ? halted.reason : haltCode,
    modelCalls: usage.reduce((sum, item) => sum + (item.modelCalls ?? 0), 0),
    costUsd: usage.reduce((sum, item) => sum + (item.costUsd ?? 0), 0),
    anySliceAccepted: mission.SLICE_PLAN?.SLICES.some((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status === "ACCEPTED") ?? false,
  };
}

/** The exact supported command(s) that move a BLOCKED mission on; the autopilot and the controller show this text. */
export function blockedMissionAction(root: string, mission: Mission): string {
  const cancel = humanCommand("CANCEL", { as: HUMAN_PLACEHOLDER, mission: mission.MISSION_ID, reason: "..." });
  if (mission.STATUS === "BLOCKED" && mission.SLICE_PLAN?.PARENT_VERIFICATION?.STATUS === "FAIL" && mission.SLICE_PLAN.SLICES.every((slice) => slice.WORK_ID !== undefined) && !stoppedWorkOf(root, mission)) {
    return `Human decision: inspect the failed parent checks (${humanCommand("STATUS")}), fix the cause, then re-run parent verification at HEAD with ${humanCommand("VERIFY", { as: HUMAN_PLACEHOLDER, mission: mission.MISSION_ID })}; or ${cancel}.`;
  }
  const eligible = replanEligibility(root, mission);
  if ("reason" in eligible) return `Human decision: ${eligible.reason} Inspect it with ${humanCommand("INCIDENTS")}, then ${cancel}.`;
  return `Human decision: inspect ${eligible.workId} (${eligible.haltCode}, ${humanCommand("INCIDENTS")}), then plan a fresh work order at HEAD with ${humanCommand("REPLAN", { as: HUMAN_PLACEHOLDER, mission: mission.MISSION_ID, reason: "..." })}; or ${cancel}.`;
}

/**
 * DEC-040 REPLAN, a human decision. The stopped work order, its ledger and every incident stay as history; mission,
 * capability, backlog item, slice, acceptance criteria, scope grant and approval are kept. The slice (or the unsliced
 * mission) gets a fresh work order planned by the autopilot at the current HEAD. Nothing is planned, run, approved or merged
 * here; no model call.
 */
export function replanMission(context: ControllerContext, missionId: string | undefined, actor: HumanActor, reason: string, options: { readonly head: string; readonly environmentId?: string }): ControllerOutcome {
  if (actor.authMode !== "development") return refuse(context, "APPROVER_NOT_HUMAN", "Refusing: set BUNTY_AUTH_MODE=development explicitly (production identity is fail-closed).");
  if (typeof actor.actor !== "string" || !/^USR-[A-Z0-9]{10,}$/.test(actor.actor) || !isBuntyId(actor.actor)) return refuse(context, "APPROVER_NOT_HUMAN", "A human USR-<ID> identity is required; BUNTY and service principals cannot replan a mission.");
  if (!reason.trim()) return refuse(context, "REPLAN_REASON_REQUIRED", "A replan requires --reason \"...\".");
  if (!/^[0-9a-f]{40}$/.test(options.head)) return refuse(context, "MISSION_STATE_MISMATCH", "The current HEAD of the runtime project cannot be resolved; nothing was replanned.");
  const store = new MissionStore(context.root, loadPolicyProject(context.root), context.now);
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
  const holder = activeRunHolder(context.root, eligible.workId);
  if (holder !== null) return refuse(context, "MISSION_STATE_MISMATCH", `REPLAN refused: ${eligible.workId} is running in process ${holder}.`, { missionId: mission.MISSION_ID });
  const checkpoints = new CheckpointStore(context.root, mission.PROJECT_ID, options.environmentId ?? "ENV-LOCAL", context.now);
  let checkpoint: AutopilotCheckpoint;
  try {
    checkpoint = checkpoints.load();
  } catch (error) {
    if (error instanceof CheckpointError) return refuse(context, error.code, `REPLAN refused: ${error.message}`, { missionId: mission.MISSION_ID });
    throw error;
  }

  const target = eligible.sliceId ?? mission.MISSION_ID;
  const record = buildFailureRecord({
    projectId: mission.PROJECT_ID,
    sourceKey: `MISSION:${mission.MISSION_ID}:${eligible.workId}:REPLAN`,
    code: eligible.haltCode,
    summary: `${eligible.workId} stopped at ${eligible.status} with ${eligible.disposition} (${eligible.haltCode}) after ${eligible.modelCalls} model calls ($${eligible.costUsd.toFixed(4)}); replanned by ${actor.actor}: ${reason.trim()}`,
    evidence: [`artifacts/self-dev/${eligible.workId}/ledger.jsonl`],
    missionId: mission.MISSION_ID,
    workId: eligible.workId,
    rootCauseStatus: "PROVEN",
    nextAction: `Historical: ${eligible.workId} is replaced by a fresh work order for ${target} at HEAD ${options.head.slice(0, 12)} (REPLAN by ${actor.actor}). It is never re-run and never counted as ACCEPTED.`,
  });
  const replanned: ImplementationReplannedWork = {
    WORK_ID: eligible.workId,
    STATUS: eligible.status,
    HALT: eligible.haltCode,
    DISPOSITION: eligible.disposition,
    REASON: reason.trim(),
    MODEL_CALLS: eligible.modelCalls,
    COST_USD: Number(eligible.costUsd.toFixed(6)),
    SLICE_ID: eligible.sliceId,
    INCIDENT_ID: record.INCIDENT_ID,
    REPLANNED_BY: actor.actor as BuntyId<"USR">,
    REPLANNED_AT_HEAD: options.head,
    DECISION: "DEC-040",
  };
  const nextAction = `Plan a fresh work order for ${target} at the current HEAD: ${humanCommand("AUTOPILOT", { as: actor.actor, project: mission.PROJECT_ID })}`;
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

/**
 * DEC-041: a human asks to re-run parent verification of a mission blocked by a FAILED parent verification (after fixing
 * the cause at HEAD). The mission returns to VERIFYING; `bunty verify` then runs the probe. No model call.
 */
export function reverifyParentMission(context: ControllerContext, missionId: string | undefined, actor: HumanActor): ControllerOutcome {
  if (actor.authMode !== "development") return refuse(context, "APPROVER_NOT_HUMAN", "Refusing: set BUNTY_AUTH_MODE=development explicitly (production identity is fail-closed).");
  if (typeof actor.actor !== "string" || !/^USR-[A-Z0-9]{10,}$/.test(actor.actor) || !isBuntyId(actor.actor)) return refuse(context, "APPROVER_NOT_HUMAN", "A human USR-<ID> identity is required to re-run parent verification.");
  const store = new MissionStore(context.root, loadPolicyProject(context.root), context.now);
  let state;
  try {
    state = store.load();
  } catch (error) {
    if (error instanceof MissionStateError) return refuse(context, error.code, error.message);
    throw error;
  }
  const mission = state.CURRENT_MISSION;
  if (!mission || mission.MISSION_ID !== missionId) return refuse(context, "MISSION_STATE_MISMATCH", `Mission ${missionId ?? "(none)"} is not the current mission (${mission?.MISSION_ID ?? "none"}).`);
  if (stoppedWorkOf(context.root, mission)) return refuse(context, "MISSION_STATE_MISMATCH", `${mission.MISSION_ID} has a stopped slice work order; replan or cancel it instead.`, { missionId: mission.MISSION_ID });
  const nextAction = `Parent verification runs again at HEAD: ${humanCommand("VERIFY", { as: actor.actor, mission: mission.MISSION_ID })}`;
  let reopened: Mission;
  try {
    reopened = reopenParentVerification(mission, { actor: actor.actor, nextAction });
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const issues = validateMission(reopened);
  if (issues.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `Re-verification refused by the mission contract: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });
  const next = store.commit("PARENT_REVERIFY_REQUESTED", { ...state, CURRENT_MISSION: reopened, PENDING_APPROVAL: { GATE: "PARENT_VERIFICATION", REF: mission.MISSION_ID, ACTION: nextAction }, BLOCKERS: [] }, {}, { decision: "DEC-041", humanDecision: "REVERIFY_PARENT", decidedBy: actor.actor, previous: mission.SLICE_PLAN?.PARENT_VERIFICATION ?? null, modelCalls: 0 });
  return { kind: "RESUMED", mission: reopened, state: next };
}

/** Live run holders of the mission's active work orders; a cancel or replan never races a running work order. */
export function liveRunHolders(root: string, mission: Mission): readonly { readonly workId: string; readonly pid: number }[] {
  return activeWorkIds(mission).flatMap((workId) => {
    const pid = activeRunHolder(root, workId);
    return pid === null ? [] : [{ workId, pid }];
  });
}
