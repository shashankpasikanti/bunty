import { createHash } from "node:crypto";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import type { BuntyErrorClass } from "../../../../packages/errors/src/index.js";
import type { EngineeringErrorRecord } from "../../../engineering-executor/src/types.js";
import { HUMAN_PLACEHOLDER, docsDecision, humanCommand } from "./human-actions.js";

/** Phase 5 failure classes (docs/self-improvement/ERROR_INTELLIGENCE.md). */
export const FAILURE_CLASSES = [
  "CODE_DEFECT",
  "TEST_DEFECT",
  "HARNESS_DEFECT",
  "CONTRACT_DEFECT",
  "MODEL_DEFECT",
  "CONTEXT_DEFECT",
  "DEPENDENCY_FAILURE",
  "RESOURCE_EXHAUSTION",
  "TIMEOUT",
  "NETWORK_FAILURE",
  "AUTH_FAILURE",
  "POLICY_DENIAL",
  "SECURITY_EVENT",
  "DATA_QUALITY",
  "EXTERNAL_PROVIDER",
  "CONFIGURATION",
  "ENVIRONMENT",
  "UNKNOWN",
] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

export const FAILURE_LAYERS = [
  "MODEL",
  "PROMPT",
  "CONTEXT",
  "EXECUTOR",
  "VERIFIER",
  "REVIEW",
  "APPROVAL",
  "ORCHESTRATOR",
  "SANDBOX",
  "HOST",
  "CLI",
  "STORAGE",
  "NETWORK",
  "PROVIDER",
  "POLICY",
  "TEST_SUITE",
  "PRODUCT_CODE",
] as const;
export type FailureLayer = (typeof FAILURE_LAYERS)[number];

export const ROOT_CAUSE_STATUSES = ["UNKNOWN", "SUSPECTED", "REPRODUCED", "PROVEN", "REMEDIATED", "VERIFIED"] as const;
export type RootCauseStatus = (typeof ROOT_CAUSE_STATUSES)[number];

export interface FailureRecord {
  readonly ERROR_ID: BuntyId<"ERR">;
  readonly INCIDENT_ID: BuntyId<"INC">;
  readonly MISSION_ID?: BuntyId<"MSN">;
  readonly WORK_ID?: BuntyId<"WORK">;
  readonly RUN_ID?: BuntyId<"RUN">;
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly CLASS: FailureClass;
  readonly LAYER: FailureLayer;
  readonly ROOT_CAUSE_STATUS: RootCauseStatus;
  readonly SUMMARY: string;
  readonly EVIDENCE: readonly string[];
  readonly RELATED_FAILURES: readonly BuntyId<"ERR">[];
  readonly KNOWN_PATTERN?: BuntyId<"PAT">;
  readonly RETRY_SAFE: boolean;
  readonly ROLLBACK_REQUIRED: boolean;
  readonly HUMAN_REQUIRED: boolean;
  readonly RECOVERY_ACTION: string;
  readonly NEXT_ACTION: string;
  readonly LESSON_ID?: string;
  /** The precise failure inside CLASS for an environment interruption, for example HOST_SUSPENDED (DEC-036). */
  readonly FAILURE_CODE?: string;
  /** Remediation this record links to; earlier incidents are linked, never rewritten. */
  readonly REMEDIATION_ID?: string;
}

const BUNTY_ERROR_CLASS_MAP: Readonly<Record<BuntyErrorClass, FailureClass>> = {
  USER_INPUT: "DATA_QUALITY",
  VALIDATION: "DATA_QUALITY",
  AUTH: "AUTH_FAILURE",
  PERMISSION: "AUTH_FAILURE",
  POLICY: "POLICY_DENIAL",
  NOT_FOUND: "CONFIGURATION",
  CONFLICT: "CONFIGURATION",
  DEPENDENCY: "DEPENDENCY_FAILURE",
  MODEL: "EXTERNAL_PROVIDER",
  TOOL: "HARNESS_DEFECT",
  INTERNAL: "HARNESS_DEFECT",
  TIMEOUT: "TIMEOUT",
  RATE_LIMIT: "EXTERNAL_PROVIDER",
  INTEGRATION: "EXTERNAL_PROVIDER",
  DATABASE: "DEPENDENCY_FAILURE",
  NETWORK: "NETWORK_FAILURE",
  SECURITY: "SECURITY_EVENT",
  UNKNOWN: "UNKNOWN",
};

/** Maps, never rewrites, the H1-E operational error class. A MODEL error with evidence of wrong output is MODEL_DEFECT. */
export function classifyBuntyError(errorClass: BuntyErrorClass, options: { readonly wrongModelOutput?: boolean } = {}): FailureClass {
  if (errorClass === "MODEL" && options.wrongModelOutput) return "MODEL_DEFECT";
  return BUNTY_ERROR_CLASS_MAP[errorClass] ?? "UNKNOWN";
}

/** Executor test failures: introduced by the patch counts against the code; present at baseline never does. */
export function classifyExecutorError(record: Pick<EngineeringErrorRecord, "introducedByCurrentPatch" | "status">): { readonly CLASS: FailureClass; readonly LAYER: FailureLayer; readonly ROOT_CAUSE_STATUS: RootCauseStatus } {
  if (record.introducedByCurrentPatch) return { CLASS: "CODE_DEFECT", LAYER: "PRODUCT_CODE", ROOT_CAUSE_STATUS: "SUSPECTED" };
  return { CLASS: record.status === "EXISTING" ? "ENVIRONMENT" : "TEST_DEFECT", LAYER: "TEST_SUITE", ROOT_CAUSE_STATUS: "SUSPECTED" };
}

/** Failure codes raised by the self-development orchestrator and the CONTINUE controller. */
export const CONTROLLER_FAILURE_MAP: Readonly<Record<string, { readonly CLASS: FailureClass; readonly LAYER: FailureLayer }>> = {
  ENVIRONMENT_RESOURCE_BLOCKED: { CLASS: "RESOURCE_EXHAUSTION", LAYER: "HOST" },
  REGISTRY_UNREADABLE: { CLASS: "CONFIGURATION", LAYER: "STORAGE" },
  REGISTRY_CONTRACT_INVALID: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  MISSION_STATE_MISMATCH: { CLASS: "CONTRACT_DEFECT", LAYER: "STORAGE" },
  LEDGER_TAMPERED: { CLASS: "SECURITY_EVENT", LAYER: "STORAGE" },
  PROJECT_NOT_ALLOWED: { CLASS: "POLICY_DENIAL", LAYER: "POLICY" },
  NEEDS_APPROVED_SCOPE_CHANGE: { CLASS: "POLICY_DENIAL", LAYER: "POLICY" },
  APPROVER_NOT_HUMAN: { CLASS: "POLICY_DENIAL", LAYER: "APPROVAL" },
  WORK_REFUSED: { CLASS: "POLICY_DENIAL", LAYER: "ORCHESTRATOR" },
  WORK_REJECTED: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  ACCEPTANCE_CONTRACT_REFUSED: { CLASS: "CONTRACT_DEFECT", LAYER: "VERIFIER" },
  PATH_REJECTED: { CLASS: "MODEL_DEFECT", LAYER: "MODEL" },
  PATCH_REFUSED: { CLASS: "SECURITY_EVENT", LAYER: "EXECUTOR" },
  VALIDATION_REFUSED: { CLASS: "HARNESS_DEFECT", LAYER: "VERIFIER" },
  MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE: { CLASS: "HARNESS_DEFECT", LAYER: "EXECUTOR" },
  MODEL_OUTPUT_TRUNCATED: { CLASS: "HARNESS_DEFECT", LAYER: "EXECUTOR" },
  MODEL_OUTPUT_INVALID: { CLASS: "HARNESS_DEFECT", LAYER: "EXECUTOR" },
  EXECUTOR_INCONCLUSIVE: { CLASS: "HARNESS_DEFECT", LAYER: "EXECUTOR" },
  EMPTY_PATCH: { CLASS: "HARNESS_DEFECT", LAYER: "EXECUTOR" },
  REGRESSION_HARNESS_FAILURE: { CLASS: "HARNESS_DEFECT", LAYER: "VERIFIER" },
  TYPECHECK_HARNESS_FAILURE: { CLASS: "HARNESS_DEFECT", LAYER: "VERIFIER" },
  SECURITY_CHECK_NOT_EXECUTED: { CLASS: "HARNESS_DEFECT", LAYER: "VERIFIER" },
  HOST_SUSPENDED: { CLASS: "ENVIRONMENT", LAYER: "HOST" },
  VERIFICATION_INTERRUPTED: { CLASS: "ENVIRONMENT", LAYER: "SANDBOX" },
  VERIFICATION_NOT_RUN: { CLASS: "ENVIRONMENT", LAYER: "VERIFIER" },
  PROCESS_INTERRUPTED: { CLASS: "ENVIRONMENT", LAYER: "HOST" },
  RUN_INTERRUPTED: { CLASS: "ENVIRONMENT", LAYER: "ORCHESTRATOR" },
  MODEL_CALL_OUTCOME_UNKNOWN: { CLASS: "ENVIRONMENT", LAYER: "PROVIDER" },
  PROVIDER_AUTH_FAILED: { CLASS: "AUTH_FAILURE", LAYER: "PROVIDER" },
  PROVIDER_RATE_LIMITED: { CLASS: "EXTERNAL_PROVIDER", LAYER: "PROVIDER" },
  PROVIDER_TIMEOUT: { CLASS: "TIMEOUT", LAYER: "PROVIDER" },
  PROVIDER_NETWORK_FAILURE: { CLASS: "NETWORK_FAILURE", LAYER: "NETWORK" },
  PROVIDER_UNAVAILABLE: { CLASS: "EXTERNAL_PROVIDER", LAYER: "PROVIDER" },
  PROVIDER_ERROR: { CLASS: "EXTERNAL_PROVIDER", LAYER: "PROVIDER" },
  PROPOSAL_INVALID: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  STATE_CORRUPTION: { CLASS: "DATA_QUALITY", LAYER: "STORAGE" },
  ENVIRONMENT_RECOVERY_EXHAUSTED: { CLASS: "ENVIRONMENT", LAYER: "HOST" },
  VERIFICATION_RUN_LIMIT: { CLASS: "ENVIRONMENT", LAYER: "VERIFIER" },
  STALE_BASE_CONFLICT: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  STALE_BASE_REPLAY_FAILED: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  CONTEXT_INSUFFICIENT: { CLASS: "CONTEXT_DEFECT", LAYER: "CONTEXT" },
  CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY: { CLASS: "CONTEXT_DEFECT", LAYER: "CONTEXT" },
  NO_SURVIVING_PATCH: { CLASS: "CODE_DEFECT", LAYER: "EXECUTOR" },
  TEST_FAILED: { CLASS: "TEST_DEFECT", LAYER: "TEST_SUITE" },
};

export function classifyControllerFailure(code: string): { readonly CLASS: FailureClass; readonly LAYER: FailureLayer } {
  return CONTROLLER_FAILURE_MAP[code] ?? { CLASS: "UNKNOWN", LAYER: "ORCHESTRATOR" };
}

/**
 * Verification never executed or was stopped by the host (DEC-036), or the process stopped after the candidate was
 * created (DEC-038): re-verify the same candidate, never call a model.
 */
export const ENVIRONMENT_INTERRUPTION_FAILURES: readonly string[] = ["HOST_SUSPENDED", "VERIFICATION_INTERRUPTED", "VERIFICATION_NOT_RUN", "PROCESS_INTERRUPTED"];

export function isEnvironmentInterruption(code: string | null | undefined): boolean {
  return typeof code === "string" && ENVIRONMENT_INTERRUPTION_FAILURES.includes(code);
}

export interface RetryContext {
  readonly boundaryCrossed?: boolean;
  readonly repeatedSignatures?: boolean;
  readonly budgetExhausted?: boolean;
  readonly partialWritesOutsideWorktree?: boolean;
}

export interface RetryDecision {
  readonly RETRY_SAFE: boolean;
  readonly ROLLBACK_REQUIRED: boolean;
  readonly HUMAN_REQUIRED: boolean;
  readonly reason: string;
}

const RETRYABLE_CLASSES: readonly FailureClass[] = ["TIMEOUT", "NETWORK_FAILURE", "EXTERNAL_PROVIDER"];
const HUMAN_CLASSES: readonly FailureClass[] = ["SECURITY_EVENT", "POLICY_DENIAL", "AUTH_FAILURE", "UNKNOWN"];

/** Only adds stops on top of anti-thrashing and the work order budgets; it never permits what they refuse. */
export function retrySafety(failureClass: FailureClass, context: RetryContext = {}): RetryDecision {
  const rollback = context.partialWritesOutsideWorktree === true;
  if (context.boundaryCrossed) return { RETRY_SAFE: false, ROLLBACK_REQUIRED: rollback, HUMAN_REQUIRED: true, reason: "protected boundary crossed" };
  if (context.repeatedSignatures) return { RETRY_SAFE: false, ROLLBACK_REQUIRED: rollback, HUMAN_REQUIRED: true, reason: "same failure signatures as the previous attempt" };
  if (context.budgetExhausted) return { RETRY_SAFE: false, ROLLBACK_REQUIRED: rollback, HUMAN_REQUIRED: true, reason: "repair or model budget exhausted" };
  if (HUMAN_CLASSES.includes(failureClass)) return { RETRY_SAFE: false, ROLLBACK_REQUIRED: rollback, HUMAN_REQUIRED: true, reason: `${failureClass} requires a human` };
  if (failureClass === "RESOURCE_EXHAUSTION") return { RETRY_SAFE: false, ROLLBACK_REQUIRED: rollback, HUMAN_REQUIRED: false, reason: "retry only after the resource preflight passes" };
  if (RETRYABLE_CLASSES.includes(failureClass) && !rollback) return { RETRY_SAFE: true, ROLLBACK_REQUIRED: false, HUMAN_REQUIRED: false, reason: "transient failure; retry with backoff within budget" };
  return { RETRY_SAFE: false, ROLLBACK_REQUIRED: rollback, HUMAN_REQUIRED: true, reason: `${failureClass} needs a remediation before the same work is retried` };
}

/** Project IDs are catalog names (PRJ-BUNTY, PRJ-PHASE1000), not hashed instance IDs. */
export function isProjectId(value: unknown): value is BuntyId<"PRJ"> {
  return typeof value === "string" && /^PRJ-[A-Z0-9]+(-[A-Z0-9]+)*$/.test(value);
}

const seedHash = (parts: readonly unknown[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function incidentIdFor(projectId: string, sourceKey: string): BuntyId<"INC"> {
  return createBuntyId("INC", seedHash(["INC", projectId, sourceKey]));
}

export function errorIdFor(projectId: string, sourceKey: string, code: string): BuntyId<"ERR"> {
  return createBuntyId("ERR", seedHash(["ERR", projectId, sourceKey, code]));
}

export interface FailureInput {
  readonly projectId: BuntyId<"PRJ">;
  readonly sourceKey: string;
  readonly code: string;
  readonly summary: string;
  readonly evidence?: readonly string[];
  readonly missionId?: BuntyId<"MSN">;
  readonly workId?: BuntyId<"WORK">;
  readonly runId?: BuntyId<"RUN">;
  readonly classification?: { readonly CLASS: FailureClass; readonly LAYER: FailureLayer };
  readonly rootCauseStatus?: RootCauseStatus;
  readonly retryContext?: RetryContext;
  readonly nextAction?: string;
  readonly relatedFailures?: readonly BuntyId<"ERR">[];
  readonly remediationId?: string;
}

/** Builds a classified failure record with deterministic ERROR_ID and INCIDENT_ID. */
export function buildFailureRecord(input: FailureInput): FailureRecord {
  const classification = input.classification ?? classifyControllerFailure(input.code);
  const interruption = isEnvironmentInterruption(input.code) && classification.CLASS === "ENVIRONMENT" && !input.retryContext?.repeatedSignatures && !input.retryContext?.budgetExhausted;
  const retry = interruption ? { RETRY_SAFE: true, ROLLBACK_REQUIRED: false, HUMAN_REQUIRED: false, reason: "verification did not execute; re-verify the same preserved candidate with no model call" } : retrySafety(classification.CLASS, input.retryContext);
  const autopilot = humanCommand("AUTOPILOT", { as: HUMAN_PLACEHOLDER });
  const providerFailed = input.code.startsWith("PROVIDER_") && classification.CLASS !== "AUTH_FAILURE";
  const nextAction =
    input.nextAction ??
    (providerFailed
      ? `The model provider failed the request (${classification.CLASS}); it is never re-sent automatically. When the provider is available again: ${humanCommand("REPLAN", { as: HUMAN_PLACEHOLDER, mission: "MSN-<MISSION>", reason: "provider failure" })}, or ${humanCommand("CANCEL", { as: HUMAN_PLACEHOLDER, mission: "MSN-<MISSION>", reason: "..." })}.`
      : retry.HUMAN_REQUIRED
      ? classification.CLASS === "AUTH_FAILURE"
        ? `${docsDecision("CREDENTIAL", `set the missing or rejected credential (${retry.reason})`)} Then ${autopilot}.`
        : `Human review required: ${retry.reason}. Inspect it with ${humanCommand("INCIDENTS")}, then ${autopilot}.`
      : retry.RETRY_SAFE
        ? `The autopilot retries this within the remaining budget: ${autopilot}.`
        : `Resolve before retrying (${retry.reason}), then ${autopilot}.`);
  return {
    ERROR_ID: errorIdFor(input.projectId, input.sourceKey, input.code),
    INCIDENT_ID: incidentIdFor(input.projectId, input.sourceKey),
    ...(input.missionId ? { MISSION_ID: input.missionId } : {}),
    ...(input.workId ? { WORK_ID: input.workId } : {}),
    ...(input.runId ? { RUN_ID: input.runId } : {}),
    PROJECT_ID: input.projectId,
    CLASS: classification.CLASS,
    LAYER: classification.LAYER,
    ROOT_CAUSE_STATUS: input.rootCauseStatus ?? (classification.CLASS === "UNKNOWN" ? "UNKNOWN" : "SUSPECTED"),
    SUMMARY: input.summary.slice(0, 400),
    EVIDENCE: [...(input.evidence ?? [])],
    RELATED_FAILURES: [...(input.relatedFailures ?? [])],
    RETRY_SAFE: retry.RETRY_SAFE,
    ROLLBACK_REQUIRED: retry.ROLLBACK_REQUIRED,
    HUMAN_REQUIRED: retry.HUMAN_REQUIRED,
    RECOVERY_ACTION: retry.reason,
    NEXT_ACTION: nextAction,
    ...(classification.CLASS === "ENVIRONMENT" && CONTROLLER_FAILURE_MAP[input.code] ? { FAILURE_CODE: input.code } : {}),
    ...(input.remediationId ? { REMEDIATION_ID: input.remediationId } : {}),
  };
}

/** Fails closed on any missing or out-of-vocabulary field. */
export function validateFailureRecord(record: FailureRecord): readonly string[] {
  const issues: string[] = [];
  const idOf = (value: unknown, prefix: string) => typeof value === "string" && isBuntyId(value) && value.startsWith(`${prefix}-`);
  if (!idOf(record.ERROR_ID, "ERR")) issues.push("ERROR_ID is malformed.");
  if (!idOf(record.INCIDENT_ID, "INC")) issues.push("INCIDENT_ID is malformed.");
  if (!isProjectId(record.PROJECT_ID)) issues.push("PROJECT_ID is malformed.");
  if (record.MISSION_ID !== undefined && !idOf(record.MISSION_ID, "MSN")) issues.push("MISSION_ID is malformed.");
  if (record.WORK_ID !== undefined && !idOf(record.WORK_ID, "WORK")) issues.push("WORK_ID is malformed.");
  if (record.RUN_ID !== undefined && !idOf(record.RUN_ID, "RUN")) issues.push("RUN_ID is malformed.");
  if (!FAILURE_CLASSES.includes(record.CLASS)) issues.push("CLASS is not a Phase 5 failure class.");
  if (!FAILURE_LAYERS.includes(record.LAYER)) issues.push("LAYER is not a known layer.");
  if (!ROOT_CAUSE_STATUSES.includes(record.ROOT_CAUSE_STATUS)) issues.push("ROOT_CAUSE_STATUS is invalid.");
  if (typeof record.SUMMARY !== "string" || record.SUMMARY.trim() === "") issues.push("SUMMARY is required.");
  if (!Array.isArray(record.EVIDENCE)) issues.push("EVIDENCE must be a list.");
  for (const flag of ["RETRY_SAFE", "ROLLBACK_REQUIRED", "HUMAN_REQUIRED"] as const) if (typeof record[flag] !== "boolean") issues.push(`${flag} must be boolean.`);
  if (record.RETRY_SAFE && record.HUMAN_REQUIRED) issues.push("A failure cannot be both RETRY_SAFE and HUMAN_REQUIRED.");
  if (["SECURITY_EVENT", "POLICY_DENIAL"].includes(record.CLASS) && (record.RETRY_SAFE || !record.HUMAN_REQUIRED)) issues.push(`${record.CLASS} must require a human and must not be retry-safe.`);
  if (typeof record.NEXT_ACTION !== "string" || record.NEXT_ACTION.trim() === "") issues.push("NEXT_ACTION is required.");
  return issues;
}
