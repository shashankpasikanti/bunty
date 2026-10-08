import { createHash } from "node:crypto";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { scopeViolation } from "../protected-boundary.js";
import { PHASE5_SCOPE_POLICY, phase5ScopeEligibility, scopeBeyondGrant, scopeHash, type MissionScopeGrant } from "../scope-authorization.js";
import { WORK_ORDER_LIMITS, type WorkOrderStatus } from "../work-order.js";
import { isProjectId } from "./error-intelligence.js";

export const MISSION_STATUSES = ["DRAFT", "PLANNED", "APPROVED", "RUNNING", "CHECKPOINTED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL", "COMPLETE", "BLOCKED", "FAILED", "CANCELLED"] as const;
export type MissionStatus = (typeof MISSION_STATUSES)[number];
export type MissionLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type ExecutionPath = "SELF_DEV_ENGINE" | "NEEDS_APPROVED_SCOPE_CHANGE";

/** docs/agents/BUNTY_MISSION_CONTRACT.md. Terminal states have no exits; a retry is a new mission. */
export const MISSION_TRANSITIONS: Readonly<Record<MissionStatus, readonly MissionStatus[]>> = {
  DRAFT: ["PLANNED", "CANCELLED"],
  PLANNED: ["APPROVED", "CANCELLED"],
  APPROVED: ["RUNNING", "CANCELLED"],
  RUNNING: ["CHECKPOINTED", "VERIFYING", "BLOCKED", "FAILED"],
  CHECKPOINTED: ["RUNNING"],
  VERIFYING: ["REVIEW", "BLOCKED", "FAILED"],
  REVIEW: ["HUMAN_APPROVAL", "BLOCKED", "FAILED"],
  HUMAN_APPROVAL: ["COMPLETE", "BLOCKED"],
  BLOCKED: ["PLANNED", "CANCELLED"],
  COMPLETE: [],
  FAILED: [],
  CANCELLED: [],
};

export const OPEN_MISSION_STATUSES: readonly MissionStatus[] = ["DRAFT", "PLANNED", "APPROVED", "RUNNING", "CHECKPOINTED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL", "BLOCKED"];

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
  const afterApproval: readonly MissionStatus[] = ["APPROVED", "RUNNING", "CHECKPOINTED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL", "COMPLETE"];
  if (afterApproval.includes(mission.STATUS) && !idOf(mission.APPROVED_BY, "USR")) issues.push(`${mission.STATUS} requires APPROVED_BY to name a human USR identity.`);
  if (afterApproval.includes(mission.STATUS) && mission.SCOPE_HASH === undefined) issues.push(`${mission.STATUS} requires the SCOPE_HASH fixed at human approval.`);
  if (mission.SCOPE_HASH !== undefined && mission.SCOPE_HASH !== scopeHash(mission.EXPECTED_SCOPE ?? [])) issues.push("EXPECTED_SCOPE changed after approval (SCOPE_HASH mismatch).");
  if (mission.SCOPE_GRANT !== undefined) {
    const grant = mission.SCOPE_GRANT;
    if (mission.STATUS === "DRAFT" || mission.STATUS === "PLANNED") issues.push("SCOPE_GRANT exists only after human mission approval.");
    if (grant.APPROVED_BY !== mission.APPROVED_BY || grant.SCOPE_HASH !== mission.SCOPE_HASH || scopeHash(grant.PATHS) !== mission.SCOPE_HASH || grant.CAPABILITY_ID !== mission.CAPABILITY_ID) issues.push("SCOPE_GRANT does not match the approved mission.");
  }
  if (mission.STATUS === "COMPLETE" && !idOf(mission.CLOSED_BY, "USR")) issues.push("COMPLETE requires CLOSED_BY to name a human USR identity.");
  if (typeof mission.NEXT_ACTION !== "string" || mission.NEXT_ACTION.trim() === "") issues.push("NEXT_ACTION is required.");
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
  if (next === "RUNNING" && mission.WORK_IDS.length === 0) throw new Error("A mission runs only through a governed work order; link a WORK_ID first.");
  if (next === "COMPLETE") {
    if (!human) throw new Error("Mission completion requires a human USR identity.");
    const statuses = context.workOrderStatuses ?? {};
    const notAccepted = mission.WORK_IDS.filter((id) => statuses[id] !== "ACCEPTED");
    if (mission.WORK_IDS.length === 0 || notAccepted.length > 0) throw new Error(`Mission cannot complete: work order(s) not ACCEPTED: ${notAccepted.join(", ") || "none linked"}.`);
  }
  if (next === "CANCELLED" && !human) throw new Error("Only a human can cancel a mission.");
  if (next === "PLANNED") {
    const { APPROVED_BY: _approvedBy, SCOPE_HASH: _scopeHash, SCOPE_GRANT: _scopeGrant, ...replanned } = mission;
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

export function linkWorkOrder(mission: Mission, workId: BuntyId<"WORK">, order?: { readonly ALLOWED_SCOPE: readonly string[]; readonly MISSION_ID?: string }): Mission {
  if (!idOf(workId, "WORK")) throw new Error("WORK_ID is malformed.");
  if (mission.STATUS !== "APPROVED" && mission.STATUS !== "RUNNING") throw new Error(`A work order can be linked only to an APPROVED or RUNNING mission (mission is ${mission.STATUS}).`);
  if (mission.SCOPE_GRANT !== undefined) {
    if (!order || order.MISSION_ID !== mission.MISSION_ID) throw new Error(`${workId} must name ${mission.MISSION_ID} to use its scope grant.`);
    const beyond = scopeBeyondGrant(order.ALLOWED_SCOPE, mission.SCOPE_GRANT.PATHS);
    if (beyond.length > 0) throw new Error(`${workId} ALLOWED_SCOPE goes beyond the mission scope grant: ${beyond.join(", ")}.`);
  }
  return mission.WORK_IDS.includes(workId) ? mission : { ...mission, WORK_IDS: [...mission.WORK_IDS, workId] };
}

/** NO_FALSE_DONE (DEC-025): "DONE" is reported only for a capability at VERIFICATION_LEVEL PROVEN. */
export function capabilityDoneLabel(capability: { readonly STATUS: string; readonly VERIFICATION_LEVEL: string }): string {
  if (capability.VERIFICATION_LEVEL === "PROVEN" && (capability.STATUS === "PROVEN" || capability.STATUS === "COMPLETE")) return "DONE";
  return `NOT DONE (STATUS ${capability.STATUS}, VERIFICATION_LEVEL ${capability.VERIFICATION_LEVEL})`;
}
