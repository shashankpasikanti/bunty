import { createHash } from "node:crypto";
import { createBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { maxBehaviourCriteria } from "../../../engineering-executor/src/acceptance.js";
import { runGit } from "../../../engineering-executor/src/workspace.js";
import type { WorkOrder, WorkOrderSlice, WorkOrderStatus } from "../work-order.js";
import { MAX_MISSION_SLICES, type Mission, type MissionSlice, type SlicePlan, type SupersededWork } from "./mission-contract.js";
import { missionCompletionAction } from "./next-action-validator.js";

/**
 * Bounded mission slicing (DEC-033). Deterministic and model-free: a mission whose canonical acceptance contract exceeds
 * the certified bounded-mission limit is cut into ordered, contiguous slices in canonical AC order. Wording and IDs are
 * never changed, files are created by the first slice and modified by later ones, and each slice depends on the previous.
 * When the certified limits cannot be met deterministically the result is NEEDS_HUMAN_DECOMPOSITION; nothing is guessed.
 */

export interface SliceBounds {
  /** Behavioural criteria per work order (the frozen executor's bounded-mission limit). */
  readonly maxCriteria: number;
  readonly maxSlices: number;
  /** min(acceptance spec MAX_FILES, runtime project maxFiles). */
  readonly maxFiles: number;
  /** Runtime project's certified changed-line ceiling. */
  readonly maxChangedLines: number;
  readonly modelCalls: number;
  readonly maxModelCalls: number;
}

export interface SliceRequest {
  readonly missionId: BuntyId<"MSN">;
  readonly scopeHash: string;
  readonly specSha256: string;
  readonly acceptanceIds: readonly string[];
  readonly implementation: string;
  readonly test: string;
  /** Optional declared estimate per acceptance ID; a slice whose sum exceeds the ceiling cannot be cut safely. */
  readonly estimatedChangedLines?: Readonly<Record<string, number>>;
}

export type SliceOutcome =
  | { readonly kind: "SINGLE" }
  | { readonly kind: "SLICED"; readonly plan: SlicePlan }
  | { readonly kind: "NEEDS_HUMAN_DECOMPOSITION"; readonly reasons: readonly string[] };

export const sliceLabel = (index: number) => `SLICE-${String(index).padStart(2, "0")}`;

export function defaultSliceBounds(overrides: Partial<SliceBounds> & Pick<SliceBounds, "maxFiles" | "maxChangedLines" | "modelCalls" | "maxModelCalls">): SliceBounds {
  return { maxCriteria: maxBehaviourCriteria, maxSlices: MAX_MISSION_SLICES, ...overrides };
}

export function sliceIdFor(missionId: string, scopeHash: string, specSha256: string, index: number, acceptanceIds: readonly string[]): BuntyId<"SLC"> {
  return createBuntyId("SLC", createHash("sha256").update(JSON.stringify(["SLC", missionId, scopeHash, specSha256, index, acceptanceIds])).digest("hex"));
}

/** Sizes of k contiguous, balanced chunks of n items; earlier chunks take the remainder. */
export function balancedSizes(n: number, k: number): number[] {
  return Array.from({ length: k }, (_, index) => Math.floor(n / k) + (index < n % k ? 1 : 0));
}

export function planSlices(request: SliceRequest, bounds: SliceBounds): SliceOutcome {
  const ids = request.acceptanceIds;
  const reasons: string[] = [];
  const files = [request.implementation, request.test];
  if (files.length > bounds.maxFiles) reasons.push(`each slice must own ${files.length} files, above the certified limit of ${bounds.maxFiles}.`);
  if (!(bounds.modelCalls >= 1 && bounds.modelCalls <= bounds.maxModelCalls)) reasons.push(`a slice needs ${bounds.modelCalls} model calls, outside the limit of 1 to ${bounds.maxModelCalls}.`);
  if (ids.length <= bounds.maxCriteria) return reasons.length > 0 ? { kind: "NEEDS_HUMAN_DECOMPOSITION", reasons } : { kind: "SINGLE" };
  const count = Math.ceil(ids.length / bounds.maxCriteria);
  if (count > bounds.maxSlices) reasons.push(`${ids.length} acceptance criteria need ${count} slices of at most ${bounds.maxCriteria}; at most ${bounds.maxSlices} ordered slices are cut automatically.`);
  if (reasons.length > 0) return { kind: "NEEDS_HUMAN_DECOMPOSITION", reasons };
  const slices: MissionSlice[] = [];
  let start = 0;
  for (const [position, size] of balancedSizes(ids.length, count).entries()) {
    const index = position + 1;
    const acceptanceIds = ids.slice(start, start + size);
    start += size;
    const estimate = request.estimatedChangedLines;
    if (estimate) {
      const lines = acceptanceIds.reduce((sum, id) => sum + (estimate[id] ?? Number.NaN), 0);
      if (!(lines <= bounds.maxChangedLines)) reasons.push(`${sliceLabel(index)} (${acceptanceIds.join(", ")}) is estimated at ${Number.isNaN(lines) ? "an undeclared number of" : lines} changed lines, above the certified ceiling of ${bounds.maxChangedLines}.`);
    }
    slices.push({
      SLICE_ID: sliceIdFor(request.missionId, request.scopeHash, request.specSha256, index, acceptanceIds),
      INDEX: index,
      ACCEPTANCE_IDS: acceptanceIds,
      FILES: files.map((path) => ({ PATH: path, ACTION: index === 1 ? "CREATE" : "MODIFY" })),
      DEPENDS_ON: slices.at(-1)?.SLICE_ID ?? null,
      MAX_CHANGED_LINES: bounds.maxChangedLines,
    });
  }
  if (reasons.length > 0) return { kind: "NEEDS_HUMAN_DECOMPOSITION", reasons };
  return { kind: "SLICED", plan: { SPEC_SHA256: request.specSha256, ACCEPTANCE_IDS: [...ids], SLICES: slices, SUPERSEDED_WORK: [] } };
}

/** The slice identity carried by the slice's work order. */
export function workOrderSliceFor(mission: Pick<Mission, "MISSION_ID">, plan: SlicePlan, slice: MissionSlice): WorkOrderSlice {
  return {
    SLICE_ID: slice.SLICE_ID,
    PARENT_MISSION_ID: mission.MISSION_ID,
    INDEX: slice.INDEX,
    COUNT: plan.SLICES.length,
    DEPENDS_ON: slice.DEPENDS_ON,
    INHERITED_ACCEPTANCE_IDS: plan.SLICES.filter((item) => item.INDEX < slice.INDEX).flatMap((item) => item.ACCEPTANCE_IDS),
  };
}

export interface LedgerFacts {
  readonly event: string;
  readonly data: unknown;
}

/**
 * A linked work order may be superseded by a slice plan only if it stopped at HUMAN_REVIEW_REQUIRED because its acceptance
 * contract exceeded the bounded-mission limit, before any executor run or model call. Anything else needs a human.
 */
export function supersessionFor(order: Pick<WorkOrder, "WORK_ID" | "STATUS" | "ACCEPTANCE_CRITERIA">, entries: readonly LedgerFacts[], incidentId?: BuntyId<"INC">): SupersededWork | string {
  if (order.STATUS !== "HUMAN_REVIEW_REQUIRED") return `${order.WORK_ID} is ${order.STATUS}, not a work order stopped before execution.`;
  const refusal = entries.filter((entry) => entry.event === "ACCEPTANCE_CONTRACT_REFUSED").at(-1);
  if (!refusal) return `${order.WORK_ID} did not stop with ACCEPTANCE_CONTRACT_REFUSED.`;
  if (entries.some((entry) => entry.event === "EXECUTOR_RUN")) return `${order.WORK_ID} reached the executor, so it is not superseded automatically.`;
  const modelCalls = entries.filter((entry) => entry.event === "USAGE_RECORDED").reduce((sum, entry) => sum + Number((entry.data as { modelCalls?: unknown }).modelCalls ?? Number.NaN), 0);
  if (modelCalls !== 0) return `${order.WORK_ID} recorded model calls (${Number.isNaN(modelCalls) ? "unknown" : modelCalls}), so it is not superseded automatically.`;
  const behavioural = order.ACCEPTANCE_CRITERIA.filter((text) => /^AC-\d{2,3}\s/.test(text)).length;
  if (behavioural <= maxBehaviourCriteria) return `${order.WORK_ID} holds ${behavioural} acceptance criteria, within the bounded-mission limit; slicing does not supersede it.`;
  const issues = (refusal.data as { issues?: unknown }).issues;
  const reason = Array.isArray(issues) && issues.length > 0 ? issues.map(String).join(" ") : `${behavioural} canonical criteria exceed the bounded-mission limit of ${maxBehaviourCriteria}.`;
  return { WORK_ID: order.WORK_ID, STATUS: "HUMAN_REVIEW_REQUIRED", HALT: "ACCEPTANCE_CONTRACT_REFUSED", REASON: reason, MODEL_CALLS: 0, ...(incidentId ? { INCIDENT_ID: incidentId } : {}), DECISION: "DEC-033" };
}

export interface SliceWorkState {
  readonly status: WorkOrderStatus;
  /** Accepted commit on bunty/accepted/<WORK_ID>, when the human decision approved it. */
  readonly commit: string | null;
}

export type SliceStatus = "READY" | "IN_PROGRESS" | "ACCEPTED" | "WAITING_FOR_INTEGRATION" | `WAITING_FOR_SLICE_${number}`;

export interface SliceProgress {
  readonly slice: MissionSlice;
  readonly label: string;
  readonly status: SliceStatus;
  readonly work: SliceWorkState | null;
  readonly integrated: boolean;
}

/** Read-only progress of every slice from the engine's own work-order states and the integration of accepted commits. */
export function sliceProgress(plan: SlicePlan, stateOf: (workId: string) => SliceWorkState | undefined, isIntegrated: (commit: string) => boolean): SliceProgress[] {
  const progress: SliceProgress[] = [];
  for (const slice of plan.SLICES) {
    const work = slice.WORK_ID ? stateOf(slice.WORK_ID) ?? null : null;
    const accepted = work?.status === "ACCEPTED";
    const integrated = accepted && work?.commit !== null && work?.commit !== undefined && isIntegrated(work.commit);
    const previous = progress.at(-1);
    let status: SliceStatus;
    if (slice.WORK_ID) status = accepted ? "ACCEPTED" : "IN_PROGRESS";
    else if (!previous) status = "READY";
    else if (previous.status === "ACCEPTED") status = previous.integrated ? "READY" : "WAITING_FOR_INTEGRATION";
    else status = `WAITING_FOR_SLICE_${previous.slice.INDEX}`;
    progress.push({ slice, label: sliceLabel(slice.INDEX), status, work, integrated });
  }
  return progress;
}

/** Why a slice work order may not be planned, linked or run yet: every earlier slice must be ACCEPTED and integrated into HEAD. */
export function sliceGateIssues(mission: Mission, slice: WorkOrderSlice | undefined, workId: string | undefined, stateOf: (workId: string) => SliceWorkState | undefined, isIntegrated: (commit: string) => boolean): string[] {
  const plan = mission.SLICE_PLAN;
  if (!slice) return plan ? [`${mission.MISSION_ID} is sliced; only a slice work order from bunty prepare is accepted.`] : [];
  if (!plan) return [`${mission.MISSION_ID} has no slice plan, so slice ${slice.SLICE_ID} is refused.`];
  const recorded = plan.SLICES.find((item) => item.SLICE_ID === slice.SLICE_ID);
  if (!recorded || recorded.INDEX !== slice.INDEX || plan.SLICES.length !== slice.COUNT || recorded.DEPENDS_ON !== slice.DEPENDS_ON) return [`Slice ${slice.SLICE_ID} does not match the slice plan of ${mission.MISSION_ID}.`];
  const expected = workOrderSliceFor(mission, plan, recorded);
  const issues: string[] = [];
  if (JSON.stringify(expected.INHERITED_ACCEPTANCE_IDS) !== JSON.stringify(slice.INHERITED_ACCEPTANCE_IDS)) issues.push(`${sliceLabel(recorded.INDEX)} must inherit exactly ${expected.INHERITED_ACCEPTANCE_IDS.join(", ") || "nothing"}.`);
  if (recorded.WORK_ID !== undefined && recorded.WORK_ID !== workId) issues.push(`${sliceLabel(recorded.INDEX)} already has work order ${recorded.WORK_ID}.`);
  for (const earlier of plan.SLICES.filter((item) => item.INDEX < recorded.INDEX)) {
    const work = earlier.WORK_ID ? stateOf(earlier.WORK_ID) : undefined;
    if (work?.status !== "ACCEPTED") issues.push(`${sliceLabel(recorded.INDEX)} depends on ${sliceLabel(earlier.INDEX)} ACCEPTED; it is ${work?.status ?? "not started"}.`);
    else if (!work.commit || !isIntegrated(work.commit)) issues.push(`${sliceLabel(recorded.INDEX)} depends on ${sliceLabel(earlier.INDEX)}'s accepted commit ${work.commit ?? "(none)"} being merged into HEAD by a human.`);
  }
  return issues;
}

/** The single next step of a sliced mission, so nobody has to remember which slice comes next. */
export function nextSliceAction(mission: Pick<Mission, "MISSION_ID" | "SLICE_PLAN" | "STATUS">, progress: readonly SliceProgress[], parentPassed: boolean): string {
  const id = mission.MISSION_ID;
  const current = progress.find((item) => item.status !== "ACCEPTED");
  if (!current) {
    const unmerged = progress.find((item) => !item.integrated);
    if (unmerged) return `Human: merge the accepted ${unmerged.label} (${unmerged.slice.WORK_ID}) with node scripts/bunty.mjs merge --as USR-<HUMAN> --work ${unmerged.slice.WORK_ID}, then run parent verification at the new HEAD: node scripts/bunty.mjs verify --mission ${id} (the autopilot attests the new HEAD and runs it too: node scripts/bunty.mjs autopilot --as USR-<HUMAN>)`;
    if (!parentPassed) return `All ${progress.length} slices are ACCEPTED. Run parent-level verification of the full acceptance contract: node scripts/bunty.mjs verify --mission ${id}`;
    if (mission.STATUS !== "HUMAN_APPROVAL") return `Parent verification PASS is recorded for ${id}; run node scripts/bunty.mjs sync to advance ${mission.STATUS} to HUMAN_APPROVAL before completion.`;
    return missionCompletionAction(id);
  }
  if (current.status === "READY") return `${current.label} (${current.slice.ACCEPTANCE_IDS[0]}..${current.slice.ACCEPTANCE_IDS.at(-1)}) is next: node scripts/bunty.mjs prepare --mission ${id}; review the slice draft, then node scripts/self-dev.mjs plan --as USR-<HUMAN> --input <draft>; then node scripts/bunty.mjs link --mission ${id}`;
  if (current.status === "IN_PROGRESS") return `${current.label} is in progress as ${current.slice.WORK_ID} (${current.work?.status ?? "unknown"}): node scripts/self-dev.mjs run --as USR-<HUMAN> --work ${current.slice.WORK_ID}, then the human decision, then node scripts/bunty.mjs sync`;
  const previous = progress[progress.indexOf(current) - 1];
  if (current.status === "WAITING_FOR_INTEGRATION" && previous) return `Human: merge the accepted ${previous.label} (${previous.slice.WORK_ID}, commit ${previous.work?.commit ?? "?"}) with node scripts/bunty.mjs merge --as USR-<HUMAN> --work ${previous.slice.WORK_ID}, then run the autopilot for ${current.label}: node scripts/bunty.mjs autopilot --as USR-<HUMAN>`;
  return `${current.label} waits for ${previous?.label ?? "the previous slice"}; run the autopilot again when it has finished: node scripts/bunty.mjs autopilot --as USR-<HUMAN>`;
}

/** Commits (from the list) that are ancestors of HEAD in the repository. Unreachable Git means nothing is integrated. */
export async function integratedCommits(repository: string, commits: readonly string[]): Promise<ReadonlySet<string>> {
  const integrated = new Set<string>();
  for (const commit of new Set(commits)) {
    if (!/^[0-9a-f]{7,40}$/i.test(commit)) continue;
    if ((await runGit(["merge-base", "--is-ancestor", commit, "HEAD"], repository)).exitCode === 0) integrated.add(commit);
  }
  return integrated;
}
