import { failureSignature, similarity, type BudgetLimits, type ExecutorOutcome, type ObservedFailure } from "../../engineering-executor/src/index.js";
import type { WorkOrder } from "./work-order.js";

/** Two patches whose changed lines are at least this similar are treated as the same attempt. */
export const MATERIAL_DIFFERENCE_THRESHOLD = 0.85;

/**
 * PATH_REJECTED: the governance layer rejected the attempt before acceptance because it proposed or produced an unapproved
 * path. It is repairable, but only within MAX_REPAIR_ATTEMPTS, the model budget and the unchanged-failure stop.
 */
export type AttemptOutcome = ExecutorOutcome | "PATH_REJECTED";

export const STOP_OUTCOMES: readonly AttemptOutcome[] = ["BUDGET_EXHAUSTED", "FAILED", "REQUIRES_REVIEW", "INTERRUPTED", "INCONCLUSIVE"];

export interface AttemptRecord {
  readonly attempt: number;
  readonly executorOutcome?: AttemptOutcome;
  readonly patchSha256?: string;
  /** Only the added and removed lines of the patch, used for the material-difference check. */
  readonly changedLines: string;
  readonly failureSignatures: readonly string[];
  readonly rootCause: string;
  readonly boundaryDenied: boolean;
  readonly modelCalls: number;
}

export interface AttemptLedger {
  readonly workId: WorkOrder["WORK_ID"];
  readonly maxRepairAttempts: number;
  readonly maxModelCalls: number;
  readonly attempts: readonly AttemptRecord[];
}

export type AttemptDecision =
  | { readonly decision: "CONTINUE"; readonly reason: string }
  | { readonly decision: "STOP"; readonly status: "HUMAN_REVIEW_REQUIRED" | "PROPOSE"; readonly reason: string };

export function createAttemptLedger(order: WorkOrder): AttemptLedger {
  return { workId: order.WORK_ID, maxRepairAttempts: order.MAX_REPAIR_ATTEMPTS, maxModelCalls: order.MODEL_BUDGET.maxModelCalls, attempts: [] };
}

/** Executor in-run repair is capped by the work order, so a single run cannot exceed its declared repair or model budget. */
export function executorBudgetFor(order: WorkOrder): BudgetLimits {
  return { maxModelCalls: order.MODEL_BUDGET.maxModelCalls, maxRetries: order.MAX_REPAIR_ATTEMPTS, maxRuntimeMs: order.TOOL_BUDGET.maxRuntimeMs };
}

export function changedLinesOf(patch: string): string {
  return patch
    .split(/\r?\n/)
    .filter((line) => (line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---"))
    .join("\n");
}

export function signaturesOf(failures: readonly ObservedFailure[]): string[] {
  return [...new Set(failures.map(failureSignature))].sort();
}

export function recordAttempt(ledger: AttemptLedger, attempt: Omit<AttemptRecord, "attempt">): AttemptLedger {
  return { ...ledger, attempts: [...ledger.attempts, { ...attempt, attempt: ledger.attempts.length + 1 }] };
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item));

/**
 * Decides whether one more attempt is permitted. Another attempt requires changed failures, a materially different patch,
 * remaining repair and model budget, and no terminal executor or boundary stop. Every stop requires a human.
 */
export function assessNextAttempt(ledger: AttemptLedger): AttemptDecision {
  const latest = ledger.attempts.at(-1);
  if (!latest) return { decision: "CONTINUE", reason: "no attempt has been made yet" };
  if (latest.boundaryDenied) return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `attempt ${latest.attempt} crossed the protected boundary; no further modification` };
  if (latest.failureSignatures.length === 0 && latest.patchSha256 && latest.executorOutcome === "VERIFIED") return { decision: "STOP", status: "PROPOSE", reason: `attempt ${latest.attempt} has no failures; propose it for review` };
  if (latest.executorOutcome && STOP_OUTCOMES.includes(latest.executorOutcome)) return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `executor reported ${latest.executorOutcome} on attempt ${latest.attempt}` };
  const modelCalls = ledger.attempts.reduce((sum, item) => sum + item.modelCalls, 0);
  if (modelCalls >= ledger.maxModelCalls) return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `model budget exhausted (${modelCalls}/${ledger.maxModelCalls} calls)` };
  const repairs = ledger.attempts.length - 1;
  if (repairs >= ledger.maxRepairAttempts) return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `MAX_REPAIR_ATTEMPTS (${ledger.maxRepairAttempts}) reached` };
  const previous = ledger.attempts.at(-2);
  if (previous) {
    if (latest.patchSha256 && ledger.attempts.slice(0, -1).some((item) => item.patchSha256 === latest.patchSha256)) {
      return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `attempt ${latest.attempt} repeats an earlier patch exactly` };
    }
    if (sameSet(latest.failureSignatures, previous.failureSignatures)) {
      return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `failures did not change between attempts ${previous.attempt} and ${latest.attempt} (${latest.rootCause})` };
    }
    const score = similarity(latest.changedLines, previous.changedLines);
    if (score >= MATERIAL_DIFFERENCE_THRESHOLD) {
      return { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `attempt ${latest.attempt} is not materially different from attempt ${previous.attempt} (similarity ${score.toFixed(2)})` };
    }
  }
  return { decision: "CONTINUE", reason: `failures changed and ${ledger.maxRepairAttempts - repairs} repair attempt(s) remain` };
}
