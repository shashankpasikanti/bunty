import { ModelRegistry, type ModelRegistryEntry } from "../../../intelligence/models/src/model-registry.js";
import type { BudgetSnapshot } from "../../engineering-executor/src/index.js";
import type { WorkOrder } from "./work-order.js";

export type RouteTier = "DETERMINISTIC" | "CHEAP" | "STRONG";
export type SelfDevTask = "INDEX" | "SEARCH" | "CONTEXT" | "BOUNDARY" | "REVIEW" | "VERIFICATION" | "PLANNING" | "PATCHING";

export const TIER_POLICY: Readonly<Record<SelfDevTask, RouteTier>> = {
  INDEX: "DETERMINISTIC",
  SEARCH: "DETERMINISTIC",
  CONTEXT: "DETERMINISTIC",
  BOUNDARY: "DETERMINISTIC",
  REVIEW: "DETERMINISTIC",
  VERIFICATION: "DETERMINISTIC",
  PLANNING: "STRONG",
  PATCHING: "STRONG",
};

export interface RouteDecision {
  readonly task: SelfDevTask;
  readonly tier: RouteTier;
  readonly status: "ROUTED" | "UNAVAILABLE" | "REFUSED";
  readonly model?: string;
  readonly reason: string;
}

export interface RouteOptions {
  readonly registry?: ModelRegistry;
  /** Requested provider or model name; Jev and any model restricted from the task's authority is refused. */
  readonly requestedModel?: string;
  readonly cheapModelConfigured?: boolean;
  /** Request a cheaper tier than the policy, e.g. CHEAP for planning; never escalates above the policy tier. */
  readonly preferTier?: RouteTier;
}

const taskUse: Readonly<Record<SelfDevTask, string>> = {
  INDEX: "deterministic",
  SEARCH: "deterministic",
  CONTEXT: "deterministic",
  BOUNDARY: "deterministic",
  REVIEW: "verification",
  VERIFICATION: "verification",
  PLANNING: "planning",
  PATCHING: "code_change",
};

function isJev(entry: ModelRegistryEntry | undefined, requested: string): boolean {
  return /jev/i.test(requested) || entry?.provider === "typesafe-jev";
}

export function routeTask(task: SelfDevTask, options: RouteOptions = {}): RouteDecision {
  const registry = options.registry ?? new ModelRegistry();
  const policyTier = TIER_POLICY[task];
  const requested = options.requestedModel ?? "";
  const requestedEntry = requested ? registry.entries().find((entry) => entry.provider === requested || entry.modelId === requested || entry.version === requested) : undefined;
  if (requested && isJev(requestedEntry, requested)) {
    return { task, tier: policyTier, status: "REFUSED", reason: "Jev is SHADOW_ONLY with authority NONE; it cannot plan, patch, review, verify or hold workflow, policy, permission or tool authority" };
  }
  if (policyTier === "DETERMINISTIC") {
    if (requested) return { task, tier: policyTier, status: "REFUSED", reason: `${task} is deterministic in Phase 4; no model may decide it` };
    return { task, tier: policyTier, status: "ROUTED", model: "deterministic", reason: `${task} uses deterministic code, not a model` };
  }
  if (requestedEntry && requestedEntry.restrictedUses.includes(taskUse[task])) {
    return { task, tier: policyTier, status: "REFUSED", reason: `${requestedEntry.provider} is restricted from ${taskUse[task]}` };
  }
  if (options.preferTier === "CHEAP") {
    if (!options.cheapModelConfigured) return { task, tier: "CHEAP", status: "UNAVAILABLE", reason: "no local or cheap model is configured; the request is not escalated silently" };
    return { task, tier: "CHEAP", status: "ROUTED", model: "cheap-local", reason: "operator requested the cheap tier" };
  }
  const coding = registry.codingEntry();
  return { task, tier: "STRONG", status: "ROUTED", model: coding ? `${coding.provider}:${coding.version}` : "executor-configured", reason: `${task} uses the configured coding model through the executor under MODEL_BUDGET` };
}

export interface ModelUsageRecord {
  readonly WORK_ID: WorkOrder["WORK_ID"];
  readonly routes: readonly RouteDecision[];
  readonly modelCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly overBudget: readonly string[];
  readonly status: "WITHIN_BUDGET" | "HUMAN_REVIEW_REQUIRED";
}

export function recordModelUsage(order: WorkOrder, snapshots: readonly BudgetSnapshot[], routes: readonly RouteDecision[]): ModelUsageRecord {
  const modelCalls = snapshots.reduce((sum, item) => sum + item.modelCalls, 0);
  const inputTokens = snapshots.reduce((sum, item) => sum + (item.inputTokens ?? 0), 0);
  const outputTokens = snapshots.reduce((sum, item) => sum + (item.outputTokens ?? 0), 0);
  const costUsd = Number(snapshots.reduce((sum, item) => sum + (item.costUsd ?? 0), 0).toFixed(6));
  const budget = order.MODEL_BUDGET;
  const overBudget = [
    ...(modelCalls > budget.maxModelCalls ? [`model calls ${modelCalls} > ${budget.maxModelCalls}`] : []),
    ...(inputTokens > budget.maxInputTokens ? [`input tokens ${inputTokens} > ${budget.maxInputTokens}`] : []),
    ...(costUsd > budget.maxCostUsd ? [`cost $${costUsd} > $${budget.maxCostUsd}`] : []),
    ...snapshots.filter((item) => item.exhausted).map((item) => `executor budget exhausted: ${item.exhausted}`),
  ];
  return { WORK_ID: order.WORK_ID, routes, modelCalls, inputTokens, outputTokens, costUsd, overBudget, status: overBudget.length ? "HUMAN_REVIEW_REQUIRED" : "WITHIN_BUDGET" };
}
