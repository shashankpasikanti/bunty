import { createHash } from "node:crypto";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { maxBehaviourCriteria } from "../../../engineering-executor/src/acceptance.js";
import { scopeViolation } from "../protected-boundary.js";
import { PHASE5_SCOPE_POLICY, phase5ScopeEligibility, scopeBeyondGrant, scopeHash, type MissionScopeGrant } from "../scope-authorization.js";
import { WORK_ORDER_LIMITS, type WorkOrderSlice, type WorkOrderStatus } from "../work-order.js";
import { isProjectId } from "./error-intelligence.js";
import { MAX_MISSION_ENVIRONMENT_RECOVERIES } from "./mission-limits.js";

export const MISSION_STATUSES = ["DRAFT", "PLANNED", "APPROVED", "RUNNING", "CHECKPOINTED", "PARTIALLY_VERIFIED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL", "COMPLETE", "BLOCKED", "FAILED", "CANCELLED"] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];
export type MissionLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type ExecutionPath = "SELF_DEV_ENGINE" | "NEEDS_APPROVED_SCOPE_CHANGE";

/** docs/agents/BUNTY_MISSION_CONTRACT.md. Terminal states have no exits; a retry is a new mission. */
export const MISSION_TRANSITIONS: Readonly<Record<MissionStatus, readonly MissionStatus[]>> = {
  DRAFT: ["PLANNED", "CANCELLED"],
  PLANNED: ["APPROVED", "CANCELLED"],
  APPROVED: ["RUNNING", "CANCELLED"],
  RUNNING: ["CHECKPOINTED", "PARTIALLY_VERIFIED", "VERIFYING", "BLOCKED", "FAILED", "CANCELLED"],
  CHECKPOINTED: ["RUNNING"],
  /** DEC-033: some, not all, slices of a sliced mission are ACCEPTED; the next slice runs from here. */
  PARTIALLY_VERIFIED: ["RUNNING", "BLOCKED", "CANCELLED"],
  VERIFYING: ["REVIEW", "BLOCKED", "FAILED", "CANCELLED"],
  REVIEW: ["HUMAN_APPROVAL", "BLOCKED", "FAILED", "CANCELLED"],
  HUMAN_APPROVAL: ["COMPLETE", "BLOCKED", "CANCELLED"],
  BLOCKED: ["PLANNED", "CANCELLED"],
  COMPLETE: [],
  FAILED: [],
  CANCELLED: [],
};

export const OPEN_MISSION_STATUSES: readonly MissionStatus[] = ["DRAFT", "PLANNED", "APPROVED", "RUNNING", "CHECKPOINTED", "PARTIALLY_VERIFIED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL", "BLOCKED"];

export type SliceFileAction = "CREATE" | "MODIFY";

/** One ordered child work-order specification of a sliced mission (DEC-033). */
export interface MissionSlice {
  readonly SLICE_ID: BuntyId<"SLC">;
  readonly INDEX: number;
  readonly ACCEPTANCE_IDS: readonly string[];
  readonly FILES: readonly { readonly PATH: string; readonly ACTION: SliceFileAction }[];
  readonly DEPENDS_ON: BuntyId<"SLC"> | null;
  /** Certified changed-line ceiling of the runtime project; enforced at run time by the executor change budget. */
  readonly MAX_CHANGED_LINES: number;
  /** Set when the slice's governed work order is linked. */
  readonly WORK_ID?: BuntyId<"WORK">;
}

/** A linked work order replaced by the slice plan. It stays a historical failure and never counts as ACCEPTED. */
export interface ContractSupersededWork {
  readonly WORK_ID: BuntyId<"WORK">;
  readonly STATUS: "HUMAN_REVIEW_REQUIRED";
  readonly HALT: "ACCEPTANCE_CONTRACT_REFUSED";
  readonly REASON: string;
  readonly MODEL_CALLS: 0;
  readonly INCIDENT_ID?: BuntyId<"INC">;
  readonly DECISION: "DEC-033";
}

/**
 * DEC-035: a slice work order stopped by a registered harness defect, replaced by a new work order for the same slice
 * after a human SLICE_RETRY decision. Its ledger facts (status, halt, model calls, cost) are recorded as they are; it
 * stays a historical failure and never counts as ACCEPTED.
 */
export interface HarnessRetriedWork {
  readonly WORK_ID: BuntyId<"WORK">;
  readonly STATUS: "HUMAN_REVIEW_REQUIRED";
  readonly HALT: string;
  readonly REASON: string;
  readonly MODEL_CALLS: number;
  readonly COST_USD: number;
  readonly SLICE_ID: BuntyId<"SLC">;
  readonly INCIDENT_ID: BuntyId<"INC">;
  readonly REMEDIATION_ID: string;
  readonly RETRIED_BY: BuntyId<"USR">;
  readonly DECISION: "DEC-035";
}

/**
 * DEC-040/DEC-041 dispositions a human may replan. UNCLASSIFIED is a recorded halt without a gate disposition (resource
 * block, refused acceptance contract, lost run); HUMAN_REJECTED is a work order a human REJECTED. Secret content, the
 * protected boundary and security gate failures are never replanned.
 */
export const REPLAN_DISPOSITIONS = ["IMPLEMENTATION_REPAIR_REQUIRED", "HUMAN_DECISION", "VERIFICATION_CONTINUE", "HARNESS_RECOVERY", "ENVIRONMENT_RECOVERY", "POLICY_BLOCK", "UNCLASSIFIED", "HUMAN_REJECTED"] as const;
export type ReplanDisposition = (typeof REPLAN_DISPOSITIONS)[number];

/**
 * DEC-040: a stopped work order replaced after a human REPLAN decision by a fresh work order for the same slice (or, for an
 * unsliced mission, the same mission) at the current HEAD. It stays a historical failure and never counts as ACCEPTED.
 */
export interface ImplementationReplannedWork {
  readonly WORK_ID: BuntyId<"WORK">;
  readonly STATUS: "HUMAN_REVIEW_REQUIRED" | "REJECTED";
  readonly HALT: string;
  readonly DISPOSITION: ReplanDisposition;
  readonly REASON: string;
  readonly MODEL_CALLS: number;
  readonly COST_USD: number;
  /** null for an unsliced mission (DEC-041). */
  readonly SLICE_ID: BuntyId<"SLC"> | null;
  readonly INCIDENT_ID: BuntyId<"INC">;
  readonly REPLANNED_BY: BuntyId<"USR">;
  readonly REPLANNED_AT_HEAD: string;
  readonly DECISION: "DEC-040";
}

export type SupersededWork = ContractSupersededWork | HarnessRetriedWork | ImplementationReplannedWork;

export { MAX_MISSION_ENVIRONMENT_RECOVERIES };

/**
 * DEC-036: the work order's verification was interrupted by the host or environment, not failed by the change. The same
 * work order and preserved patch are verified again; the incident that blocked the mission stays historical evidence.
 */
export interface EnvironmentRecovery {
  readonly WORK_ID: BuntyId<"WORK">;
  readonly PATCH_ID: string;
  readonly CODE: string;
  readonly INCIDENT_ID: BuntyId<"INC">;
  readonly PRIOR_INCIDENT_ID?: BuntyId<"INC">;
  readonly REMEDIATION_ID?: string;
  readonly RECOVERED_BY: BuntyId<"USR">;
  readonly DECISION: "DEC-036";
}

export interface ParentVerification {
  readonly STATUS: "PASS" | "FAIL";
  readonly REVISION: string;
  /** The slice work orders whose accepted commits the verified revision contains. */
  readonly SLICE_WORK_IDS: readonly BuntyId<"WORK">[];
  readonly CHECKS: readonly { readonly NAME: string; readonly PASSED: boolean; readonly DETAIL: string }[];
  readonly AT: string;
}

export interface SlicePlan {
  /** sha256 of the acceptance spec the slices were cut from; a changed spec invalidates the plan. */
  readonly SPEC_SHA256: string;
  readonly ACCEPTANCE_IDS: readonly string[];
  readonly SLICES: readonly MissionSlice[];
  readonly SUPERSEDED_WORK: readonly SupersededWork[];
  readonly PARENT_VERIFICATION?: ParentVerification;
}

export interface AssignedAgent {
  readonly AGENT_ID: BuntyId<"AGT">;
  readonly ROLE_ID: string;
}

export interface Mission {
  readonly MISSION_ID: BuntyId<"MSN">;
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly RUNTIME_PROJECT_ID: BuntyId<"PRJ">;
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_ID: string;
  readonly GOAL: string;
  readonly WHY: string;
  readonly PRIORITY: MissionLevel;
  readonly RISK: { readonly LEVEL: MissionLevel; readonly RISK_REFS: readonly string[] };
  readonly STATUS: MissionStatus;
  readonly DEPENDENCIES: readonly string[];
  readonly ASSIGNED_AGENTS: readonly AssignedAgent[];
  readonly MODEL_POLICY: { readonly route: "WORK_ORDER_MODEL_ROUTER"; readonly maxModelCalls: number };
  readonly TOOL_POLICY: { readonly default: "DENY"; readonly allowed: readonly string[] };
  readonly RESOURCE_BUDGET: { readonly preflight: "REQUIRED" };
  readonly COST_BUDGET: { readonly maxCostUsd: number };
  readonly TIME_BUDGET: { readonly maxRuntimeMs: number };
  readonly MAX_RETRIES: number;
  readonly CHECKPOINT_POLICY: { readonly persist: "EVERY_TRANSITION" };
  readonly SECURITY_GATES: readonly string[];
  readonly APPROVAL_GATES: readonly string[];
  readonly ACCEPTANCE_CRITERIA: readonly string[];
  readonly EXPECTED_SCOPE: readonly string[];
  readonly EXECUTION_PATH: ExecutionPath;
  readonly WORK_IDS: readonly BuntyId<"WORK">[];
  readonly RUN_IDS: readonly BuntyId<"RUN">[];
  readonly INCIDENT_IDS: readonly BuntyId<"INC">[];
  readonly EVIDENCE: readonly string[];
  readonly APPROVED_BY?: BuntyId<"USR">;
  /** Hash of EXPECTED_SCOPE fixed at human approval; the scope cannot change afterwards. */
  readonly SCOPE_HASH?: string;
  /** P5-011 grant for protected Phase 5 capability paths, recorded only by the human approval transition. */
  readonly SCOPE_GRANT?: MissionScopeGrant;
  /** DEC-033: present only when the approved mission exceeds certified work-order bounds and was sliced. */
  readonly SLICE_PLAN?: SlicePlan;
  /** DEC-036: recorded environment recoveries; the recovered work order stays linked and keeps its patch. */
  readonly ENVIRONMENT_RECOVERIES?: readonly EnvironmentRecovery[];
  /** DEC-041: replanned work orders of an unsliced mission (a sliced mission records them in SLICE_PLAN). */
  readonly SUPERSEDED_WORK?: readonly ImplementationReplannedWork[];
  readonly CLOSED_BY?: BuntyId<"USR">;
  readonly NEXT_ACTION: string;
  readonly CREATED_AT: string;
}

export interface MissionDraft {
  readonly projectId: BuntyId<"PRJ">;
  readonly runtimeProjectId: BuntyId<"PRJ">;
  readonly capabilityId: string;
  readonly backlogId: string;
  readonly goal: string;
  readonly why: string;
  readonly priority: MissionLevel;
  readonly risk: MissionLevel;
  readonly riskRefs?: readonly string[];
  readonly dependencies: readonly string[];
  readonly expectedScope: readonly string[];
  readonly executionPath: ExecutionPath;
  /** Hash of the canonical registries the recommendation was computed from; same inputs give the same MISSION_ID. */
  readonly registryHash: string;
  readonly createdAt: string;
}

export const MISSION_DEFAULTS = {
  maxModelCalls: 6,
  maxCostUsd: 1,
  maxRuntimeMs: 40 * 60_000,
  maxRetries: 2,
  securityGates: ["FULL_REGRESSION", "SECURITY_CHECK", "INDEPENDENT_REVIEW"],
  approvalGates: ["MISSION_APPROVAL", "WORK_ORDER_DECISION", "MISSION_COMPLETION"],
} as const;

export function missionIdFor(projectId: string, capabilityId: string, backlogId: string, registryHash: string): BuntyId<"MSN"> {
  return createBuntyId("MSN", createHash("sha256").update(JSON.stringify(["MSN", projectId, capabilityId, backlogId, registryHash])).digest("hex"));
}

export function createMission(draft: MissionDraft): Mission {
  return {
    MISSION_ID: missionIdFor(draft.projectId, draft.capabilityId, draft.backlogId, draft.registryHash),
    PROJECT_ID: draft.projectId,
    RUNTIME_PROJECT_ID: draft.runtimeProjectId,
    CAPABILITY_ID: draft.capabilityId,
    BACKLOG_ID: draft.backlogId,
    GOAL: draft.goal.trim(),
    WHY: draft.why.trim(),
    PRIORITY: draft.priority,
    RISK: { LEVEL: draft.risk, RISK_REFS: [...(draft.riskRefs ?? [])] },
    STATUS: "PLANNED",
    DEPENDENCIES: [...draft.dependencies],
    ASSIGNED_AGENTS: [],
    MODEL_POLICY: { route: "WORK_ORDER_MODEL_ROUTER", maxModelCalls: MISSION_DEFAULTS.maxModelCalls },
    TOOL_POLICY: { default: "DENY", allowed: [] },
    RESOURCE_BUDGET: { preflight: "REQUIRED" },
    COST_BUDGET: { maxCostUsd: MISSION_DEFAULTS.maxCostUsd },
    TIME_BUDGET: { maxRuntimeMs: MISSION_DEFAULTS.maxRuntimeMs },
    MAX_RETRIES: MISSION_DEFAULTS.maxRetries,
    CHECKPOINT_POLICY: { persist: "EVERY_TRANSITION" },
    SECURITY_GATES: [...MISSION_DEFAULTS.securityGates],
    APPROVAL_GATES: [...MISSION_DEFAULTS.approvalGates],
    ACCEPTANCE_CRITERIA: [],
    EXPECTED_SCOPE: [...draft.expectedScope],
    EXECUTION_PATH: draft.executionPath,
    WORK_IDS: [],
    RUN_IDS: [],
    INCIDENT_IDS: [],
    EVIDENCE: [],
    NEXT_ACTION: "Human approval required: node scripts/bunty.mjs approve --as USR-<HUMAN> --mission <MISSION_ID>",
    CREATED_AT: draft.createdAt,
  };
}

const LEVELS: readonly MissionLevel[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const idOf = (value: unknown, prefix: string) => typeof value === "string" && isBuntyId(value) && value.startsWith(`${prefix}-`);

/** Fails closed: any missing, malformed or over-budget field makes the mission invalid. */
export function validateMission(mission: Mission): readonly string[] {
  const issues: string[] = [];
  if (!idOf(mission.MISSION_ID, "MSN")) issues.push("MISSION_ID is malformed.");
  if (!isProjectId(mission.PROJECT_ID)) issues.push("PROJECT_ID is malformed.");
  if (!isProjectId(mission.RUNTIME_PROJECT_ID)) issues.push("RUNTIME_PROJECT_ID is malformed.");
  if (!/^CAP-[A-Z]+(-[A-Z]+)*-\d{3}$/.test(mission.CAPABILITY_ID ?? "")) issues.push("CAPABILITY_ID is malformed.");
  if (typeof mission.BACKLOG_ID !== "string" || mission.BACKLOG_ID.trim() === "") issues.push("BACKLOG_ID is required.");
  if (typeof mission.GOAL !== "string" || mission.GOAL.trim().length < 12) issues.push("GOAL must describe the mission in at least 12 characters.");
  if (typeof mission.WHY !== "string" || mission.WHY.trim() === "") issues.push("WHY is required.");
  if (!LEVELS.includes(mission.PRIORITY)) issues.push("PRIORITY is invalid.");
  if (!mission.RISK || !LEVELS.includes(mission.RISK.LEVEL)) issues.push("RISK is invalid.");
  if (!MISSION_STATUSES.includes(mission.STATUS)) issues.push("STATUS is invalid.");
  if (!mission.MODEL_POLICY || mission.MODEL_POLICY.route !== "WORK_ORDER_MODEL_ROUTER" || !(mission.MODEL_POLICY.maxModelCalls >= 1 && mission.MODEL_POLICY.maxModelCalls <= WORK_ORDER_LIMITS.maxModelCalls)) issues.push("MODEL_POLICY must route through the work order model router within Phase 4 limits.");
  if (!mission.TOOL_POLICY || mission.TOOL_POLICY.default !== "DENY") issues.push("TOOL_POLICY must deny by default.");
  if (!mission.COST_BUDGET || !(mission.COST_BUDGET.maxCostUsd >= 0 && mission.COST_BUDGET.maxCostUsd <= WORK_ORDER_LIMITS.maxCostUsd)) issues.push("COST_BUDGET exceeds the work order limit.");
  if (!mission.TIME_BUDGET || !(mission.TIME_BUDGET.maxRuntimeMs >= 1 && mission.TIME_BUDGET.maxRuntimeMs <= WORK_ORDER_LIMITS.maxRuntimeMs)) issues.push("TIME_BUDGET exceeds the work order limit.");
  if (!Number.isInteger(mission.MAX_RETRIES) || mission.MAX_RETRIES < 1 || mission.MAX_RETRIES > WORK_ORDER_LIMITS.maxRepairAttempts) issues.push(`MAX_RETRIES must be between 1 and ${WORK_ORDER_LIMITS.maxRepairAttempts}.`);
  if (!(mission.APPROVAL_GATES ?? []).includes("MISSION_APPROVAL") || !(mission.APPROVAL_GATES ?? []).includes("MISSION_COMPLETION")) issues.push("APPROVAL_GATES must include human mission approval and completion.");
  if (!["SELF_DEV_ENGINE", "NEEDS_APPROVED_SCOPE_CHANGE"].includes(mission.EXECUTION_PATH)) issues.push("EXECUTION_PATH is invalid.");
  if ((mission.WORK_IDS ?? []).some((id) => !idOf(id, "WORK"))) issues.push("WORK_IDS contains a malformed ID.");
  if ((mission.RUN_IDS ?? []).some((id) => !idOf(id, "RUN"))) issues.push("RUN_IDS contains a malformed ID.");
  if ((mission.INCIDENT_IDS ?? []).some((id) => !idOf(id, "INC"))) issues.push("INCIDENT_IDS contains a malformed ID.");
  if ((mission.ASSIGNED_AGENTS ?? []).some((agent) => !idOf(agent.AGENT_ID, "AGT") || !/^ROLE-[A-Z]+(-[A-Z]+)*$/.test(agent.ROLE_ID))) issues.push("ASSIGNED_AGENTS needs AGENT_ID and ROLE_ID.");
  const afterApproval: readonly MissionStatus[] = ["APPROVED", "RUNNING", "CHECKPOINTED", "PARTIALLY_VERIFIED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL", "COMPLETE"];
  if (mission.SLICE_PLAN !== undefined) issues.push(...slicePlanIssues(mission));
  else if (mission.STATUS === "PARTIALLY_VERIFIED") issues.push("PARTIALLY_VERIFIED exists only for a sliced mission.");
  if (afterApproval.includes(mission.STATUS) && !idOf(mission.APPROVED_BY, "USR")) issues.push(`${mission.STATUS} requires APPROVED_BY to name a human USR identity.`);
  if (afterApproval.includes(mission.STATUS) && mission.SCOPE_HASH === undefined) issues.push(`${mission.STATUS} requires the SCOPE_HASH fixed at human approval.`);
  if (mission.SCOPE_HASH !== undefined && mission.SCOPE_HASH !== scopeHash(mission.EXPECTED_SCOPE ?? [])) issues.push("EXPECTED_SCOPE changed after approval (SCOPE_HASH mismatch).");
  if (mission.SCOPE_GRANT !== undefined) {
    const grant = mission.SCOPE_GRANT;
    if (mission.STATUS === "DRAFT" || mission.STATUS === "PLANNED") issues.push("SCOPE_GRANT exists only after human mission approval.");
    if (grant.APPROVED_BY !== mission.APPROVED_BY || grant.SCOPE_HASH !== mission.SCOPE_HASH || scopeHash(grant.PATHS) !== mission.SCOPE_HASH || grant.CAPABILITY_ID !== mission.CAPABILITY_ID) issues.push("SCOPE_GRANT does not match the approved mission.");
  }
  if (mission.STATUS === "COMPLETE" && !idOf(mission.CLOSED_BY, "USR")) issues.push("COMPLETE requires CLOSED_BY to name a human USR identity.");
  issues.push(...environmentRecoveryIssues(mission));
  if (mission.SUPERSEDED_WORK !== undefined) {
    if (mission.SLICE_PLAN !== undefined) issues.push("A sliced mission records superseded work in SLICE_PLAN.SUPERSEDED_WORK only.");
    for (const item of mission.SUPERSEDED_WORK) {
      if (!(mission.WORK_IDS ?? []).includes(item.WORK_ID)) issues.push(`Superseded ${item.WORK_ID} is not linked to the mission.`);
      if (item.SLICE_ID !== null) issues.push(`Replanned ${item.WORK_ID} of an unsliced mission cannot name a slice.`);
      issues.push(...replannedIssues(item));
    }
  }
  if (typeof mission.NEXT_ACTION !== "string" || mission.NEXT_ACTION.trim() === "") issues.push("NEXT_ACTION is required.");
  return issues;
}

function replannedIssues(item: ImplementationReplannedWork): string[] {
  const issues: string[] = [];
  if (item.DECISION !== "DEC-040") issues.push(`Replanned ${item.WORK_ID} must be a DEC-040 decision.`);
  if (!["HUMAN_REVIEW_REQUIRED", "REJECTED"].includes(item.STATUS) || !REPLAN_DISPOSITIONS.includes(item.DISPOSITION) || !/^[A-Z][A-Z_]+$/.test(item.HALT ?? "") || !Number.isInteger(item.MODEL_CALLS) || item.MODEL_CALLS < 0 || !(item.COST_USD >= 0)) issues.push(`Replanned ${item.WORK_ID} must stay a historical stopped work order with its recorded halt, disposition, model calls and cost.`);
  if (item.DISPOSITION === "HUMAN_REJECTED" ? item.STATUS !== "REJECTED" : item.STATUS !== "HUMAN_REVIEW_REQUIRED") issues.push(`Replanned ${item.WORK_ID}: status ${item.STATUS} does not match disposition ${item.DISPOSITION}.`);
  if (!idOf(item.INCIDENT_ID, "INC") || !idOf(item.REPLANNED_BY, "USR") || !/^[0-9a-f]{40}$/.test(item.REPLANNED_AT_HEAD ?? "") || !(item.REASON ?? "").trim()) issues.push(`Replanned ${item.WORK_ID} needs its incident, the deciding human, a reason and the HEAD it was replanned at.`);
  return issues;
}

function environmentRecoveryIssues(mission: Mission): string[] {
  const issues: string[] = [];
  const recoveries = mission.ENVIRONMENT_RECOVERIES ?? [];
  for (const item of recoveries) {
    if (item.DECISION !== "DEC-036" || !(mission.WORK_IDS ?? []).includes(item.WORK_ID)) issues.push(`Environment recovery of ${item.WORK_ID} must be a DEC-036 recovery of a linked work order.`);
    if (!/^PATCH-[A-Z0-9]{10,}$/.test(item.PATCH_ID ?? "") || !/^[A-Z][A-Z_]+$/.test(item.CODE ?? "")) issues.push(`Environment recovery of ${item.WORK_ID} must name the preserved PATCH_ID and the interruption code.`);
    if (!idOf(item.INCIDENT_ID, "INC") || !idOf(item.RECOVERED_BY, "USR") || (item.PRIOR_INCIDENT_ID !== undefined && !idOf(item.PRIOR_INCIDENT_ID, "INC"))) issues.push(`Environment recovery of ${item.WORK_ID} needs its incident and the human who decided it.`);
    if (item.REMEDIATION_ID !== undefined && !/^REM-HARNESS-\d{3}$/.test(item.REMEDIATION_ID)) issues.push(`Environment recovery of ${item.WORK_ID} names a malformed remediation.`);
  }
  const recoveryKey = (item: EnvironmentRecovery) => `${item.WORK_ID}:${item.REMEDIATION_ID ?? item.CODE}`;
  for (const key of new Set(recoveries.map(recoveryKey))) {
    const matching = recoveries.filter((item) => recoveryKey(item) === key);
    if (matching.length > MAX_MISSION_ENVIRONMENT_RECOVERIES) issues.push(`${matching[0]!.WORK_ID} exceeds ${MAX_MISSION_ENVIRONMENT_RECOVERIES} environment recoveries for ${matching[0]!.REMEDIATION_ID ?? matching[0]!.CODE}; a human decides.`);
  }
  return issues;
}

/** At most this many ordered slices; a mission that needs more is NEEDS_HUMAN_DECOMPOSITION. */
export const MAX_MISSION_SLICES = 4;
const SLICE_ID_FORMAT = /^SLC-[A-Z0-9]{10,}$/;
const ACCEPTANCE_ID_FORMAT = /^AC-(\d{2,3})$/;
const DELIVERABLE_TEST = /^tests\/[\w.-]+\.test\.ts$/;

const covers = (path: string, entries: readonly string[]) => entries.some((entry) => path === entry || (entry.endsWith("/") && path.startsWith(entry)));
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

export const supersededWorkIds = (mission: Pick<Mission, "SLICE_PLAN"> & { readonly SUPERSEDED_WORK?: Mission["SUPERSEDED_WORK"] }): readonly string[] => [...(mission.SLICE_PLAN?.SUPERSEDED_WORK ?? []), ...(mission.SUPERSEDED_WORK ?? [])].map((item) => item.WORK_ID);

/** Linked work orders that count for completion: superseded (historical) work orders never do. */
export const activeWorkIds = (mission: Pick<Mission, "WORK_IDS" | "SLICE_PLAN"> & { readonly SUPERSEDED_WORK?: Mission["SUPERSEDED_WORK"] }): BuntyId<"WORK">[] => mission.WORK_IDS.filter((id) => !supersededWorkIds(mission).includes(id));

/** PASS parent-level verification that covers exactly the slices' linked work orders. */
export function parentVerified(mission: Pick<Mission, "SLICE_PLAN">): boolean {
  const plan = mission.SLICE_PLAN;
  const verification = plan?.PARENT_VERIFICATION;
  if (!plan || !verification || verification.STATUS !== "PASS") return false;
  const sliceWork = plan.SLICES.map((slice) => slice.WORK_ID);
  return sliceWork.every((id): id is BuntyId<"WORK"> => id !== undefined) && sameList(verification.SLICE_WORK_IDS, sliceWork);
}

/** Structural DEC-033 rules for a recorded slice plan. Fails closed on any drift. */
export function slicePlanIssues(mission: Mission): string[] {
  const plan = mission.SLICE_PLAN!;
  const issues: string[] = [];
  if (mission.STATUS === "DRAFT" || mission.STATUS === "PLANNED") issues.push("SLICE_PLAN exists only after human mission approval.");
  if (typeof plan.SPEC_SHA256 !== "string" || !/^[a-f0-9]{64}$/.test(plan.SPEC_SHA256)) issues.push("SLICE_PLAN.SPEC_SHA256 is malformed.");
  const slices = Array.isArray(plan.SLICES) ? plan.SLICES : [];
  if (slices.length < 2 || slices.length > MAX_MISSION_SLICES) issues.push(`SLICE_PLAN must hold 2 to ${MAX_MISSION_SLICES} slices.`);
  const ids = Array.isArray(plan.ACCEPTANCE_IDS) ? plan.ACCEPTANCE_IDS : [];
  let previous = -1;
  for (const id of ids) {
    const number = Number(ACCEPTANCE_ID_FORMAT.exec(id)?.[1] ?? Number.NaN);
    if (!(number > previous)) issues.push(`SLICE_PLAN.ACCEPTANCE_IDS must be unique AC-NN IDs in ascending order (${id}).`);
    previous = number;
  }
  if (!sameList(slices.flatMap((slice) => slice.ACCEPTANCE_IDS ?? []), ids)) issues.push("Every acceptance ID must appear exactly once across the slices, in canonical order.");
  const paths = (slice: MissionSlice) => (slice.FILES ?? []).map((file) => file.PATH);
  const grant = mission.SCOPE_GRANT?.PATHS ?? mission.EXPECTED_SCOPE;
  slices.forEach((slice, position) => {
    const label = `Slice ${position + 1}`;
    if (slice.INDEX !== position + 1) issues.push(`${label}: INDEX must be ${position + 1}.`);
    if (!SLICE_ID_FORMAT.test(slice.SLICE_ID ?? "") || slices.filter((other) => other.SLICE_ID === slice.SLICE_ID).length > 1) issues.push(`${label}: SLICE_ID is malformed or not unique.`);
    if (slice.DEPENDS_ON !== (position === 0 ? null : slices[position - 1]?.SLICE_ID)) issues.push(`${label}: must depend on ${position === 0 ? "nothing" : "the previous slice"}.`);
    const count = slice.ACCEPTANCE_IDS?.length ?? 0;
    if (count === 0 || count > maxBehaviourCriteria) issues.push(`${label}: holds ${count} acceptance criteria; a work order holds 1 to ${maxBehaviourCriteria}.`);
    if (!Number.isInteger(slice.MAX_CHANGED_LINES) || slice.MAX_CHANGED_LINES < 1) issues.push(`${label}: MAX_CHANGED_LINES is missing.`);
    if ((slice.FILES ?? []).length === 0 || !sameList(paths(slice), paths(slices[0]!))) issues.push(`${label}: every slice owns the same deliverable files.`);
    for (const file of slice.FILES ?? []) {
      if (file.ACTION !== (position === 0 ? "CREATE" : "MODIFY")) issues.push(`${label}: ${file.PATH} must be ${position === 0 ? "CREATE" : "MODIFY"} (created once, then modified).`);
      if (!covers(file.PATH, grant) && !(DELIVERABLE_TEST.test(file.PATH) && scopeViolation(file.PATH) === undefined)) issues.push(`${label}: ${file.PATH} is outside the approved scope.`);
    }
    if (slice.WORK_ID !== undefined) {
      if (!mission.WORK_IDS.includes(slice.WORK_ID)) issues.push(`${label}: ${slice.WORK_ID} is not linked to the mission.`);
      if (position > 0 && slices[position - 1]?.WORK_ID === undefined) issues.push(`${label}: linked before the slice it depends on.`);
    }
  });
  for (const item of plan.SUPERSEDED_WORK ?? []) {
    if (!mission.WORK_IDS.includes(item.WORK_ID)) issues.push(`Superseded ${item.WORK_ID} is not linked to the mission.`);
    if (slices.some((slice) => slice.WORK_ID === item.WORK_ID)) issues.push(`Superseded ${item.WORK_ID} cannot be a slice work order.`);
    if (item.DECISION === "DEC-035") {
      if (item.STATUS !== "HUMAN_REVIEW_REQUIRED" || !/^[A-Z][A-Z_]+$/.test(item.HALT ?? "") || !Number.isInteger(item.MODEL_CALLS) || item.MODEL_CALLS < 0 || !(item.COST_USD >= 0)) issues.push(`Retried ${item.WORK_ID} must stay a historical HUMAN_REVIEW_REQUIRED failure with its recorded halt, model calls and cost.`);
      if (!slices.some((slice) => slice.SLICE_ID === item.SLICE_ID)) issues.push(`Retried ${item.WORK_ID} names a slice outside the plan.`);
      if (!idOf(item.INCIDENT_ID, "INC") || !/^REM-HARNESS-\d{3}$/.test(item.REMEDIATION_ID ?? "") || !idOf(item.RETRIED_BY, "USR")) issues.push(`Retried ${item.WORK_ID} needs its incident, a registered harness remediation and the human who decided the retry.`);
    } else if (item.DECISION === "DEC-040") {
      issues.push(...replannedIssues(item));
      if (!slices.some((slice) => slice.SLICE_ID === item.SLICE_ID)) issues.push(`Replanned ${item.WORK_ID} names a slice outside the plan.`);
    } else if (item.STATUS !== "HUMAN_REVIEW_REQUIRED" || item.HALT !== "ACCEPTANCE_CONTRACT_REFUSED" || item.MODEL_CALLS !== 0 || item.DECISION !== "DEC-033") issues.push(`Superseded ${(item as SupersededWork).WORK_ID} must stay a historical ACCEPTANCE_CONTRACT_REFUSED failure with 0 model calls.`);
  }
  const retried = (plan.SUPERSEDED_WORK ?? []).filter((item): item is HarnessRetriedWork => item.DECISION === "DEC-035");
  if (new Set(retried.map((item) => `${item.SLICE_ID}:${item.REMEDIATION_ID}`)).size !== retried.length) issues.push("A slice is retried at most once per harness remediation.");
  const unaccounted = mission.WORK_IDS.filter((id) => !supersededWorkIds(mission).includes(id) && !slices.some((slice) => slice.WORK_ID === id));
  if (unaccounted.length > 0) issues.push(`Linked work order(s) ${unaccounted.join(", ")} belong to neither a slice nor the superseded history.`);
  const verification = plan.PARENT_VERIFICATION;
  if (verification !== undefined && (!["PASS", "FAIL"].includes(verification.STATUS) || !Array.isArray(verification.CHECKS) || verification.CHECKS.length === 0)) issues.push("PARENT_VERIFICATION is malformed.");
  return issues;
}

export interface TransitionContext {
  readonly actor?: string | undefined;
  readonly workOrderStatuses?: Readonly<Record<string, WorkOrderStatus>>;
  readonly nextAction: string;
}

/** Applies one lifecycle step with its gate. Throws instead of moving forward when a gate is not met. */
export function transitionMission(mission: Mission, next: MissionStatus, context: TransitionContext): Mission {
  if (!MISSION_TRANSITIONS[mission.STATUS].includes(next)) throw new Error(`Mission ${mission.MISSION_ID} cannot move from ${mission.STATUS} to ${next}.`);
  const human = idOf(context.actor, "USR");
  let approval: { readonly SCOPE_HASH: string; readonly SCOPE_GRANT?: MissionScopeGrant } | undefined;
  if (next === "APPROVED") {
    if (!human) throw new Error("Mission approval requires a human USR identity; BUNTY cannot approve its own mission.");
    if (mission.EXECUTION_PATH !== "SELF_DEV_ENGINE") throw new Error(`Mission ${mission.MISSION_ID} needs an approved scope change before it can run through the self-development engine.`);
    if (mission.SCOPE_GRANT !== undefined || mission.SCOPE_HASH !== undefined) throw new Error(`Mission ${mission.MISSION_ID} already carries a scope grant; scope is fixed once, at human approval.`);
    const hash = scopeHash(mission.EXPECTED_SCOPE);
    const protectedScope = mission.EXPECTED_SCOPE.filter((path) => scopeViolation(path) !== undefined);
    if (protectedScope.length > 0) {
      const eligibility = phase5ScopeEligibility(mission.PROJECT_ID, mission.CAPABILITY_ID, protectedScope);
      if (!eligibility.eligible || protectedScope.length !== mission.EXPECTED_SCOPE.length || mission.RUNTIME_PROJECT_ID !== PHASE5_SCOPE_POLICY.runtimeProjectId) {
        throw new Error(`Mission ${mission.MISSION_ID} targets protected paths that cannot be authorized: ${[...eligibility.reasons, ...scopeBeyondGrant(mission.EXPECTED_SCOPE, protectedScope)].join(" ") || "mixed protected and unprotected scope"}`);
      }
      approval = {
        SCOPE_HASH: hash,
        SCOPE_GRANT: { PATHS: [...mission.EXPECTED_SCOPE], CAPABILITY_ID: mission.CAPABILITY_ID, PROJECT_ID: mission.PROJECT_ID, RUNTIME_PROJECT_ID: mission.RUNTIME_PROJECT_ID, DECISION: PHASE5_SCOPE_POLICY.decision, APPROVED_BY: context.actor as string, SCOPE_HASH: hash },
      };
    } else approval = { SCOPE_HASH: hash };
  }
  if (next === "RUNNING" && activeWorkIds(mission).length === 0) throw new Error("A mission runs only through a governed work order; link a WORK_ID first.");
  if (next === "REVIEW" && mission.SLICE_PLAN !== undefined && !parentVerified(mission)) throw new Error(`Mission ${mission.MISSION_ID} is sliced: accepted slices alone do not prove the parent; parent-level verification must PASS first.`);
  if (next === "COMPLETE") {
    if (!human) throw new Error("Mission completion requires a human USR identity.");
    const statuses = context.workOrderStatuses ?? {};
    const required = activeWorkIds(mission);
    const notAccepted = required.filter((id) => statuses[id] !== "ACCEPTED");
    if (required.length === 0 || notAccepted.length > 0) throw new Error(`Mission cannot complete: work order(s) not ACCEPTED: ${notAccepted.join(", ") || "none linked"}.`);
    if (mission.SLICE_PLAN !== undefined) {
      const unlinked = mission.SLICE_PLAN.SLICES.filter((slice) => slice.WORK_ID === undefined).map((slice) => `SLICE-${String(slice.INDEX).padStart(2, "0")}`);
      if (unlinked.length > 0) throw new Error(`Mission cannot complete: slice(s) ${unlinked.join(", ")} have no ACCEPTED work order.`);
      if (!parentVerified(mission)) throw new Error("Mission cannot complete: parent-level verification of the full acceptance contract has not passed.");
    }
  }
  if (next === "CANCELLED" && !human) throw new Error("Only a human can cancel a mission.");
  if (next === "PLANNED") {
    const { APPROVED_BY: _approvedBy, SCOPE_HASH: _scopeHash, SCOPE_GRANT: _scopeGrant, SLICE_PLAN: _slicePlan, ...replanned } = mission;
    return { ...replanned, STATUS: next, NEXT_ACTION: context.nextAction };
  }
  return {
    ...mission,
    STATUS: next,
    ...(next === "APPROVED" ? { APPROVED_BY: context.actor as BuntyId<"USR">, ...approval } : {}),
    ...(next === "COMPLETE" || next === "CANCELLED" ? { CLOSED_BY: context.actor as BuntyId<"USR"> } : {}),
    NEXT_ACTION: context.nextAction,
  };
}

/**
 * DEC-035 SLICE_RETRY: the one exit from BLOCKED that keeps the approval. Allowed only for a sliced mission whose blocked
 * slice work order is replaced after a registered harness defect; human approval, SCOPE_HASH, SCOPE_GRANT, acceptance
 * criteria and the slice plan are kept unchanged. The mission resumes at APPROVED, or PARTIALLY_VERIFIED when an earlier
 * slice is already ACCEPTED, with the slice unlinked so a new work order can be planned for it.
 */
export function retrySliceAfterHarnessDefect(mission: Mission, retried: HarnessRetriedWork, context: { readonly actor: string | undefined; readonly anySliceAccepted: boolean; readonly nextAction: string }): Mission {
  if (mission.STATUS !== "BLOCKED") throw new Error(`Only a BLOCKED mission can retry a slice (mission is ${mission.STATUS}).`);
  if (!idOf(context.actor, "USR") || retried.RETRIED_BY !== context.actor) throw new Error("A slice retry requires the deciding human USR identity.");
  const plan = mission.SLICE_PLAN;
  if (!plan) throw new Error(`Mission ${mission.MISSION_ID} has no slice plan; an unsliced mission is replanned (node scripts/bunty.mjs replan) instead.`);
  if (!idOf(mission.APPROVED_BY, "USR") || mission.SCOPE_HASH === undefined || mission.SCOPE_HASH !== scopeHash(mission.EXPECTED_SCOPE)) throw new Error(`Mission ${mission.MISSION_ID} lost its human approval or its scope changed; it cannot keep its approval (node scripts/bunty.mjs cancel).`);
  const slice = plan.SLICES.find((item) => item.SLICE_ID === retried.SLICE_ID);
  if (!slice || slice.WORK_ID !== retried.WORK_ID) throw new Error(`${retried.WORK_ID} is not the work order of slice ${retried.SLICE_ID}.`);
  if (plan.SLICES.some((item) => item.INDEX > slice.INDEX && item.WORK_ID !== undefined)) throw new Error(`A later slice is already linked; ${retried.SLICE_ID} cannot be retried.`);
  const slices = plan.SLICES.map((item) => {
    if (item.SLICE_ID !== slice.SLICE_ID) return item;
    const { WORK_ID: _replaced, ...unlinked } = item;
    return unlinked;
  });
  return {
    ...mission,
    STATUS: context.anySliceAccepted ? "PARTIALLY_VERIFIED" : "APPROVED",
    INCIDENT_IDS: mission.INCIDENT_IDS.includes(retried.INCIDENT_ID) ? mission.INCIDENT_IDS : [...mission.INCIDENT_IDS, retried.INCIDENT_ID],
    SLICE_PLAN: { ...plan, SLICES: slices, SUPERSEDED_WORK: [...plan.SUPERSEDED_WORK, retried] },
    NEXT_ACTION: context.nextAction,
  };
}

/**
 * DEC-040 REPLAN: an exit from BLOCKED that keeps the approval when the blocked slice work order failed a concrete check
 * (IMPLEMENTATION_REPAIR_REQUIRED). Human approval, SCOPE_HASH, SCOPE_GRANT, acceptance criteria and the slice plan are
 * kept; the work order is superseded, never rewritten, and the slice is unlinked so a fresh work order is planned at HEAD.
 */
export function replanSliceAfterImplementationFailure(mission: Mission, replanned: ImplementationReplannedWork, context: { readonly actor: string | undefined; readonly anySliceAccepted: boolean; readonly nextAction: string }): Mission {
  if (mission.STATUS !== "BLOCKED") throw new Error(`Only a BLOCKED mission can be replanned (mission is ${mission.STATUS}).`);
  if (!idOf(context.actor, "USR") || replanned.REPLANNED_BY !== context.actor) throw new Error("A replan requires the deciding human USR identity.");
  if (!replanned.REASON.trim()) throw new Error("A replan requires a reason.");
  if (!idOf(mission.APPROVED_BY, "USR") || mission.SCOPE_HASH === undefined || mission.SCOPE_HASH !== scopeHash(mission.EXPECTED_SCOPE)) throw new Error(`Mission ${mission.MISSION_ID} lost its human approval or its scope changed; it cannot keep its approval.`);
  const plan = mission.SLICE_PLAN;
  if (!plan) {
    if (replanned.SLICE_ID !== null) throw new Error(`${mission.MISSION_ID} is unsliced; the replanned work order cannot name a slice.`);
    if (activeWorkIds(mission).at(-1) !== replanned.WORK_ID) throw new Error(`${replanned.WORK_ID} is not the active work order of ${mission.MISSION_ID}.`);
    return {
      ...mission,
      STATUS: "APPROVED",
      INCIDENT_IDS: mission.INCIDENT_IDS.includes(replanned.INCIDENT_ID) ? mission.INCIDENT_IDS : [...mission.INCIDENT_IDS, replanned.INCIDENT_ID],
      SUPERSEDED_WORK: [...(mission.SUPERSEDED_WORK ?? []), replanned],
      NEXT_ACTION: context.nextAction,
    };
  }
  const slice = plan.SLICES.find((item) => item.SLICE_ID === replanned.SLICE_ID);
  if (!slice || slice.WORK_ID !== replanned.WORK_ID) throw new Error(`${replanned.WORK_ID} is not the work order of slice ${replanned.SLICE_ID}.`);
  if (plan.SLICES.some((item) => item.INDEX > slice.INDEX && item.WORK_ID !== undefined)) throw new Error(`A later slice is already linked; ${replanned.SLICE_ID} cannot be replanned.`);
  const slices = plan.SLICES.map((item) => {
    if (item.SLICE_ID !== slice.SLICE_ID) return item;
    const { WORK_ID: _replaced, ...unlinked } = item;
    return unlinked;
  });
  return {
    ...mission,
    STATUS: context.anySliceAccepted ? "PARTIALLY_VERIFIED" : "APPROVED",
    INCIDENT_IDS: mission.INCIDENT_IDS.includes(replanned.INCIDENT_ID) ? mission.INCIDENT_IDS : [...mission.INCIDENT_IDS, replanned.INCIDENT_ID],
    SLICE_PLAN: { ...plan, SLICES: slices, SUPERSEDED_WORK: [...plan.SUPERSEDED_WORK, replanned] },
    NEXT_ACTION: context.nextAction,
  };
}

/**
 * DEC-036 ENVIRONMENT_RECOVERY: a second exit from BLOCKED that keeps the approval. The blocked work order was interrupted
 * by the environment; it stays linked with its preserved patch and the mission resumes at RUNNING (PARTIALLY_VERIFIED when an
 * earlier slice is ACCEPTED). Approval, SCOPE_HASH, SCOPE_GRANT, acceptance criteria and the slice plan are unchanged.
 */
export function resumeAfterEnvironmentInterruption(mission: Mission, recovery: EnvironmentRecovery, context: { readonly actor: string | undefined; readonly anySliceAccepted: boolean; readonly nextAction: string }): Mission {
  if (mission.STATUS !== "BLOCKED") throw new Error(`Only a BLOCKED mission can resume after an environment interruption (mission is ${mission.STATUS}).`);
  if (!idOf(context.actor, "USR") || recovery.RECOVERED_BY !== context.actor) throw new Error("An environment recovery requires the deciding human USR identity.");
  if (!idOf(mission.APPROVED_BY, "USR") || mission.SCOPE_HASH === undefined || mission.SCOPE_HASH !== scopeHash(mission.EXPECTED_SCOPE)) throw new Error(`Mission ${mission.MISSION_ID} lost its human approval or its scope changed; it cannot keep its approval (node scripts/bunty.mjs cancel).`);
  if (!activeWorkIds(mission).includes(recovery.WORK_ID)) throw new Error(`${recovery.WORK_ID} is not an active work order of ${mission.MISSION_ID}.`);
  const previous = (mission.ENVIRONMENT_RECOVERIES ?? []).filter((item) => item.WORK_ID === recovery.WORK_ID && item.CODE === recovery.CODE && (item.REMEDIATION_ID ?? null) === (recovery.REMEDIATION_ID ?? null)).length;
  if (previous >= MAX_MISSION_ENVIRONMENT_RECOVERIES) throw new Error(`${recovery.WORK_ID} already used ${previous} environment recoveries for ${recovery.REMEDIATION_ID ?? recovery.CODE}; a human decides.`);
  return {
    ...mission,
    STATUS: mission.SLICE_PLAN !== undefined && context.anySliceAccepted ? "PARTIALLY_VERIFIED" : "RUNNING",
    INCIDENT_IDS: mission.INCIDENT_IDS.includes(recovery.INCIDENT_ID) ? mission.INCIDENT_IDS : [...mission.INCIDENT_IDS, recovery.INCIDENT_ID],
    ENVIRONMENT_RECOVERIES: [...(mission.ENVIRONMENT_RECOVERIES ?? []), recovery],
    NEXT_ACTION: context.nextAction,
  };
}

/**
 * DEC-041: a sliced mission blocked by a FAILED parent verification goes back to VERIFYING on a human request, so parent
 * verification runs again at the current HEAD. The FAIL record stays in the mission ledger; nothing else changes.
 */
export function reopenParentVerification(mission: Mission, context: { readonly actor: string | undefined; readonly nextAction: string }): Mission {
  if (mission.STATUS !== "BLOCKED") throw new Error(`Only a BLOCKED mission can re-run parent verification (mission is ${mission.STATUS}).`);
  if (!idOf(context.actor, "USR")) throw new Error("Re-running parent verification requires a human USR identity.");
  const plan = mission.SLICE_PLAN;
  if (!plan || plan.PARENT_VERIFICATION?.STATUS !== "FAIL") throw new Error(`${mission.MISSION_ID} was not blocked by a failed parent verification.`);
  if (plan.SLICES.some((slice) => slice.WORK_ID === undefined)) throw new Error(`${mission.MISSION_ID} has an unlinked slice; parent verification needs every slice.`);
  if (!idOf(mission.APPROVED_BY, "USR") || mission.SCOPE_HASH === undefined || mission.SCOPE_HASH !== scopeHash(mission.EXPECTED_SCOPE)) throw new Error(`Mission ${mission.MISSION_ID} lost its human approval or its scope changed.`);
  return { ...mission, STATUS: "VERIFYING", NEXT_ACTION: context.nextAction };
}

export function linkWorkOrder(mission: Mission, workId: BuntyId<"WORK">, order?: { readonly ALLOWED_SCOPE: readonly string[]; readonly MISSION_ID?: string; readonly SLICE?: WorkOrderSlice }): Mission {
  if (!idOf(workId, "WORK")) throw new Error("WORK_ID is malformed.");
  if (mission.STATUS !== "APPROVED" && mission.STATUS !== "RUNNING" && mission.STATUS !== "PARTIALLY_VERIFIED") throw new Error(`A work order can be linked only to an APPROVED, RUNNING or PARTIALLY_VERIFIED mission (mission is ${mission.STATUS}).`);
  if (mission.SCOPE_GRANT !== undefined) {
    if (!order || order.MISSION_ID !== mission.MISSION_ID) throw new Error(`${workId} must name ${mission.MISSION_ID} to use its scope grant.`);
    const beyond = scopeBeyondGrant(order.ALLOWED_SCOPE, mission.SCOPE_GRANT.PATHS);
    if (beyond.length > 0) throw new Error(`${workId} ALLOWED_SCOPE goes beyond the mission scope grant: ${beyond.join(", ")}.`);
  }
  const plan = mission.SLICE_PLAN;
  if (plan === undefined) {
    if (order?.SLICE !== undefined) throw new Error(`${workId} is a slice work order, but ${mission.MISSION_ID} has no slice plan.`);
    return mission.WORK_IDS.includes(workId) ? mission : { ...mission, WORK_IDS: [...mission.WORK_IDS, workId] };
  }
  const slice = order?.SLICE;
  if (!slice) throw new Error(`${mission.MISSION_ID} is sliced; only a slice work order from bunty prepare can be linked.`);
  const position = plan.SLICES.findIndex((item) => item.SLICE_ID === slice.SLICE_ID);
  const recorded = plan.SLICES[position];
  if (!recorded || recorded.INDEX !== slice.INDEX || plan.SLICES.length !== slice.COUNT || recorded.DEPENDS_ON !== slice.DEPENDS_ON) throw new Error(`${workId} names slice ${slice.SLICE_ID}, which does not match the mission's slice plan.`);
  if (recorded.WORK_ID === workId) return mission;
  if (recorded.WORK_ID !== undefined) throw new Error(`SLICE-${String(recorded.INDEX).padStart(2, "0")} is already linked to ${recorded.WORK_ID}.`);
  const pending = plan.SLICES.find((item) => item.WORK_ID === undefined);
  if (pending?.SLICE_ID !== recorded.SLICE_ID) throw new Error(`Slices run in order: SLICE-${String(recorded.INDEX).padStart(2, "0")} cannot be linked before SLICE-${String(pending?.INDEX ?? 0).padStart(2, "0")}.`);
  const slices = plan.SLICES.map((item, index) => (index === position ? { ...item, WORK_ID: workId } : item));
  return { ...mission, WORK_IDS: mission.WORK_IDS.includes(workId) ? mission.WORK_IDS : [...mission.WORK_IDS, workId], SLICE_PLAN: { ...plan, SLICES: slices } };
}

/** NO_FALSE_DONE (DEC-025): "DONE" is reported only for a capability at VERIFICATION_LEVEL PROVEN. */
export function capabilityDoneLabel(capability: { readonly STATUS: string; readonly VERIFICATION_LEVEL: string }): string {
  if (capability.VERIFICATION_LEVEL === "PROVEN" && (capability.STATUS === "PROVEN" || capability.STATUS === "COMPLETE")) return "DONE";
  return `NOT DONE (STATUS ${capability.STATUS}, VERIFICATION_LEVEL ${capability.VERIFICATION_LEVEL})`;
}
