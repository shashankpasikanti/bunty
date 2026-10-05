export type GoalState =
  | "CREATED"
  | "CONTEXT_READY"
  | "PLANNED"
  | "AUTHORIZATION_REQUIRED"
  | "AUTHORIZED"
  | "RUNNING"
  | "VERIFYING"
  | "PASSED"
  | "NEEDS_REPAIR"
  | "NEEDS_HUMAN"
  | "FAILED"
  | "CLOSED";

export type RunState =
  | "CREATED"
  | "CONTEXT_ASSEMBLING"
  | "READY_TO_PLAN"
  | "PLANNING"
  | "WAITING_FOR_APPROVAL"
  | "EXECUTING"
  | "VERIFYING"
  | "REPAIRING"
  | "PASSED"
  | "FAILED"
  | "CANCELLED"
  | "ARCHIVED";

export type TaskState =
  | "PENDING"
  | "READY"
  | "RUNNING"
  | "BLOCKED"
  | "VERIFYING"
  | "PASSED"
  | "NEEDS_REPAIR"
  | "FAILED"
  | "SKIPPED";

export type ApprovalState = "REQUESTED" | "GRANTED" | "DENIED" | "EXPIRED";

export const allowedGoalTransitions: Record<GoalState, readonly GoalState[]> = {
  CREATED: ["CONTEXT_READY", "FAILED"],
  CONTEXT_READY: ["PLANNED", "FAILED"],
  PLANNED: ["AUTHORIZATION_REQUIRED", "AUTHORIZED", "FAILED"],
  AUTHORIZATION_REQUIRED: ["AUTHORIZED", "NEEDS_HUMAN", "FAILED"],
  AUTHORIZED: ["RUNNING", "FAILED"],
  RUNNING: ["VERIFYING", "NEEDS_REPAIR", "FAILED"],
  VERIFYING: ["PASSED", "NEEDS_REPAIR", "NEEDS_HUMAN", "FAILED"],
  PASSED: ["CLOSED"],
  NEEDS_REPAIR: ["RUNNING", "FAILED"],
  NEEDS_HUMAN: ["AUTHORIZED", "FAILED", "CLOSED"],
  FAILED: ["CLOSED"],
  CLOSED: [],
};

export function canTransitionGoal(from: GoalState, to: GoalState): boolean {
  return allowedGoalTransitions[from].includes(to);
}
