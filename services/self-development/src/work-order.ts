import { createHash } from "node:crypto";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { engineeringProjects, isTestFile } from "../../engineering-executor/src/index.js";
import { acceptanceContractIssues } from "./acceptance-evidence.js";
import { normalizeRepoPath, scopeViolation } from "./protected-boundary.js";
import type { ScopeGrant } from "./scope-authorization.js";
import { requirementIdIssues } from "./test-identity.js";

export type WorkOrderStatus = "DRAFT" | "READY" | "RUNNING" | "PROPOSED" | "HUMAN_REVIEW_REQUIRED" | "REJECTED" | "ACCEPTED";
export type WorkOrderRisk = "LOW" | "MEDIUM" | "HIGH";

export interface ModelBudget {
  readonly maxModelCalls: number;
  readonly maxInputTokens: number;
  readonly maxCostUsd: number;
}

export interface ToolBudget {
  readonly maxRuntimeMs: number;
  readonly maxVerificationRuns: number;
}

export interface WorkOrder {
  readonly WORK_ID: BuntyId<"WORK">;
  readonly GOAL: string;
  readonly REQUESTER: BuntyId<"USR">;
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly ACCEPTANCE_CRITERIA: readonly string[];
  /** Workspace-relative files or directory prefixes the implementer may change. */
  readonly ALLOWED_SCOPE: readonly string[];
  readonly PROHIBITED_SCOPE: readonly string[];
  readonly RISK_LEVEL: WorkOrderRisk;
  readonly MAX_FILES: number;
  readonly MAX_REPAIR_ATTEMPTS: number;
  /** Test names (or name prefixes) that must appear as passing in verification output. */
  readonly TEST_REQUIREMENTS: readonly string[];
  readonly MODEL_BUDGET: ModelBudget;
  readonly TOOL_BUDGET: ToolBudget;
  readonly REQUIRES_HUMAN_APPROVAL: true;
  readonly STATUS: WorkOrderStatus;
  readonly CREATED_AT: string;
  /** Human-approved PRJ-BUNTY mission whose scope grant (P5-011) this order relies on. */
  readonly MISSION_ID?: BuntyId<"MSN">;
}

export const WORK_ORDER_LIMITS = {
  maxGoalLength: 2000,
  maxCriteria: 12,
  maxScopeEntries: 12,
  maxFiles: 5,
  maxRepairAttempts: 3,
  maxModelCalls: 12,
  maxInputTokens: 200_000,
  maxCostUsd: 5,
  maxRuntimeMs: 45 * 60_000,
  maxVerificationRuns: 4,
} as const;

export interface WorkOrderDraft {
  readonly goal: string;
  readonly requester: BuntyId<"USR">;
  readonly projectId: BuntyId<"PRJ">;
  readonly acceptanceCriteria: readonly string[];
  readonly allowedScope: readonly string[];
  readonly prohibitedScope?: readonly string[];
  readonly riskLevel?: WorkOrderRisk;
  readonly maxFiles?: number;
  readonly maxRepairAttempts?: number;
  readonly testRequirements: readonly string[];
  readonly modelBudget?: Partial<ModelBudget>;
  readonly toolBudget?: Partial<ToolBudget>;
  readonly createdAt?: string;
  readonly missionId?: BuntyId<"MSN">;
}

export function createWorkOrder(draft: WorkOrderDraft): WorkOrder {
  const createdAt = draft.createdAt ?? new Date().toISOString();
  const seed = createHash("sha256").update(JSON.stringify([draft.goal, draft.requester, draft.projectId, createdAt])).digest("hex");
  return {
    WORK_ID: createBuntyId("WORK", seed),
    GOAL: draft.goal.trim(),
    REQUESTER: draft.requester,
    PROJECT_ID: draft.projectId,
    ACCEPTANCE_CRITERIA: draft.acceptanceCriteria.map((item) => item.trim()).filter(Boolean),
    ALLOWED_SCOPE: draft.allowedScope.map(normalizeRepoPath),
    PROHIBITED_SCOPE: (draft.prohibitedScope ?? []).map(normalizeRepoPath),
    RISK_LEVEL: draft.riskLevel ?? "LOW",
    MAX_FILES: draft.maxFiles ?? 3,
    MAX_REPAIR_ATTEMPTS: draft.maxRepairAttempts ?? 2,
    TEST_REQUIREMENTS: draft.testRequirements.map((item) => item.trim()).filter(Boolean),
    MODEL_BUDGET: { maxModelCalls: 6, maxInputTokens: 60_000, maxCostUsd: 1, ...draft.modelBudget },
    TOOL_BUDGET: { maxRuntimeMs: 40 * 60_000, maxVerificationRuns: 3, ...draft.toolBudget },
    REQUIRES_HUMAN_APPROVAL: true,
    STATUS: "DRAFT",
    CREATED_AT: createdAt,
    ...(draft.missionId !== undefined ? { MISSION_ID: draft.missionId } : {}),
  };
}

export interface WorkOrderValidation {
  readonly valid: boolean;
  readonly issues: readonly string[];
}

const positiveInteger = (value: number, max: number): boolean => Number.isInteger(value) && value >= 1 && value <= max;

/** Fails closed: any missing, malformed or over-limit field makes the work order invalid. */
export function validateWorkOrder(order: WorkOrder, closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): WorkOrderValidation {
  const issues: string[] = [];
  if (!/^WORK-[A-Z0-9]{10,}$/.test(order.WORK_ID ?? "")) issues.push("WORK_ID is malformed.");
  if (order.MISSION_ID !== undefined && !/^MSN-[A-Z0-9]{10,}$/.test(order.MISSION_ID)) issues.push("MISSION_ID is malformed.");
  if (order.MISSION_ID !== undefined && grant?.MISSION_ID !== order.MISSION_ID) issues.push("MISSION_ID requires a scope grant resolved from the human-approved mission.");
  if (grant !== undefined && grant.MISSION_ID !== order.MISSION_ID) issues.push("The scope grant belongs to a different mission.");
  if (typeof order.GOAL !== "string" || order.GOAL.trim().length < 12) issues.push("GOAL must describe the change in at least 12 characters.");
  else if (order.GOAL.length > WORK_ORDER_LIMITS.maxGoalLength) issues.push("GOAL is too long.");
  if (!isBuntyId(order.REQUESTER ?? "") || !order.REQUESTER.startsWith("USR-")) issues.push("REQUESTER must be a USR- identity.");
  const project = engineeringProjects().find((item) => item.id === order.PROJECT_ID);
  if (!project) issues.push("PROJECT_ID is not a registered engineering project.");
  const featureScope = project?.profile.featureScope;
  const criteria = order.ACCEPTANCE_CRITERIA ?? [];
  if (criteria.length === 0) issues.push("ACCEPTANCE_CRITERIA must list at least one observable criterion.");
  if (criteria.length > WORK_ORDER_LIMITS.maxCriteria) issues.push("Too many ACCEPTANCE_CRITERIA.");
  const scope = order.ALLOWED_SCOPE ?? [];
  if (scope.length === 0) issues.push("ALLOWED_SCOPE must name at least one path.");
  if (scope.length > WORK_ORDER_LIMITS.maxScopeEntries) issues.push("ALLOWED_SCOPE has too many entries.");
  for (const entry of scope) {
    const violation = scopeViolation(entry, closure, grant);
    if (violation) issues.push(`ALLOWED_SCOPE rejected: ${violation}.`);
    const directories = [...(featureScope?.sourceDirectories ?? []), ...(featureScope?.testDirectories ?? [])];
    if (featureScope && !directories.some((directory) => entry.startsWith(directory))) issues.push(`ALLOWED_SCOPE ${entry} is outside the project's feature scope.`);
  }
  for (const entry of order.PROHIBITED_SCOPE ?? []) {
    if (entry.length === 0 || entry.includes("..")) issues.push(`PROHIBITED_SCOPE entry is malformed: ${entry}.`);
    if (scope.some((allowed) => allowed === entry || allowed.startsWith(entry))) issues.push(`ALLOWED_SCOPE overlaps PROHIBITED_SCOPE at ${entry}.`);
  }
  if (order.RISK_LEVEL === "HIGH") issues.push("RISK_LEVEL HIGH work orders are not permitted during the Phase 4 bootstrap.");
  else if (order.RISK_LEVEL !== "LOW" && order.RISK_LEVEL !== "MEDIUM") issues.push("RISK_LEVEL is invalid.");
  const projectMaxFiles = featureScope?.maxFiles ?? WORK_ORDER_LIMITS.maxFiles;
  if (!positiveInteger(order.MAX_FILES, Math.min(WORK_ORDER_LIMITS.maxFiles, projectMaxFiles))) issues.push("MAX_FILES must be between 1 and the project and Phase 4 limits.");
  if (!positiveInteger(order.MAX_REPAIR_ATTEMPTS, WORK_ORDER_LIMITS.maxRepairAttempts)) issues.push(`MAX_REPAIR_ATTEMPTS must be between 1 and ${WORK_ORDER_LIMITS.maxRepairAttempts}.`);
  if ((order.TEST_REQUIREMENTS ?? []).length === 0) issues.push("TEST_REQUIREMENTS must name at least one test that proves the change.");
  issues.push(...requirementIdIssues(order.TEST_REQUIREMENTS ?? []));
  issues.push(...acceptanceContractIssues(order, (path) => (featureScope?.testFilePattern.test(path) ?? false) || isTestFile(path)));
  const model = order.MODEL_BUDGET;
  if (!model || !positiveInteger(model.maxModelCalls, WORK_ORDER_LIMITS.maxModelCalls) || !positiveInteger(model.maxInputTokens, WORK_ORDER_LIMITS.maxInputTokens) || !(model.maxCostUsd >= 0 && model.maxCostUsd <= WORK_ORDER_LIMITS.maxCostUsd)) {
    issues.push("MODEL_BUDGET is missing or exceeds Phase 4 limits.");
  }
  const tool = order.TOOL_BUDGET;
  if (!tool || !positiveInteger(tool.maxRuntimeMs, WORK_ORDER_LIMITS.maxRuntimeMs) || !positiveInteger(tool.maxVerificationRuns, WORK_ORDER_LIMITS.maxVerificationRuns)) {
    issues.push("TOOL_BUDGET is missing or exceeds Phase 4 limits.");
  }
  if (order.REQUIRES_HUMAN_APPROVAL !== true) issues.push("REQUIRES_HUMAN_APPROVAL must be true in Phase 4.");
  if (!["DRAFT", "READY", "RUNNING", "PROPOSED", "HUMAN_REVIEW_REQUIRED", "REJECTED", "ACCEPTED"].includes(order.STATUS)) issues.push("STATUS is invalid.");
  return { valid: issues.length === 0, issues };
}

const transitions: Readonly<Record<WorkOrderStatus, readonly WorkOrderStatus[]>> = {
  DRAFT: ["READY", "REJECTED"],
  READY: ["RUNNING", "REJECTED"],
  RUNNING: ["PROPOSED", "HUMAN_REVIEW_REQUIRED", "REJECTED"],
  PROPOSED: ["ACCEPTED", "REJECTED", "HUMAN_REVIEW_REQUIRED"],
  HUMAN_REVIEW_REQUIRED: ["REJECTED", "READY"],
  REJECTED: [],
  ACCEPTED: [],
};

export function transitionWorkOrder(order: WorkOrder, next: WorkOrderStatus): WorkOrder {
  if (!transitions[order.STATUS].includes(next)) throw new Error(`Work order ${order.WORK_ID} cannot move from ${order.STATUS} to ${next}.`);
  return { ...order, STATUS: next };
}

/** DRAFT -> READY only when validation passes; invalid orders are never runnable. */
export function readyWorkOrder(order: WorkOrder, closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): WorkOrder {
  const validation = validateWorkOrder(order, closure, grant);
  if (!validation.valid) throw new Error(`Work order ${order.WORK_ID} is invalid: ${validation.issues.join(" ")}`);
  return transitionWorkOrder(order, "READY");
}

export function inScope(order: WorkOrder, path: string): boolean {
  const posix = normalizeRepoPath(path);
  const matches = (entry: string) => posix === entry || posix.startsWith(entry.endsWith("/") ? entry : `${entry}/`);
  return order.ALLOWED_SCOPE.some(matches) && !order.PROHIBITED_SCOPE.some(matches);
}
