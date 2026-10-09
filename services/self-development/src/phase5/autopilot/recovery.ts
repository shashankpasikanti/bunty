import { createHash } from "node:crypto";
import type { BuntyId, BuntyPrefix } from "../../../../../packages/contracts/src/ids.js";
import { buildFailureRecord, classifyControllerFailure, type FailureClass, type FailureLayer, type FailureRecord } from "../error-intelligence.js";
import { FailurePatternStore, type FailurePattern } from "../failure-patterns.js";
import { IncidentRegistry, type IncidentEntry } from "../incident-registry.js";
import type { AutopilotIncidentRef, AutopilotStage, RetryState } from "./checkpoint.js";

/**
 * Autopilot error recovery (DEC-034). Classifies every stop onto the Phase 5 failure classes, records it in the
 * project's incident registry, and allows automatic recovery only for an explicit allow-list. Anti-thrashing: the same
 * failure signature with no new evidence is never retried, and every recovery spends a bounded budget.
 */
export type RecoveryAction = "ATTEST" | "SLICE" | "SYNC" | "WAIT" | "CHECKPOINT_AND_EXIT" | "REVERIFY" | "REPLAY" | "HUMAN";

export interface RecoveryRule {
  readonly action: Exclude<RecoveryAction, "HUMAN">;
  readonly explanation: string;
}

/** The only failures the autopilot recovers from by itself. Everything else stops for a human. */
export const SAFE_RECOVERY_POLICY: Readonly<Record<string, RecoveryRule>> = {
  ATTESTATION_MISSING: { action: "ATTEST", explanation: "The baseline was never attested at this revision; attesting runs the full suite in the sandbox and changes no code." },
  STALE_ATTESTATION: { action: "ATTEST", explanation: "The baseline attestation is for another revision or environment; a fresh attestation replaces it without changing code." },
  MISSION_TOO_LARGE: { action: "SLICE", explanation: "The mission exceeds the bounded-mission limit; the deterministic slicer cuts it into ordered slices (DEC-033)." },
  ENVIRONMENT_RESOURCE_BLOCKED: { action: "CHECKPOINT_AND_EXIT", explanation: "Resources are below the preflight thresholds; the checkpoint is saved and the next run retries once resources change." },
  DEPENDENCY_NOT_ACCEPTED: { action: "WAIT", explanation: "An earlier slice is not ACCEPTED yet; the mission waits for it." },
  WAITING_FOR_INTEGRATION: { action: "WAIT", explanation: "An accepted slice is not merged yet; a human merges it with node scripts/bunty.mjs merge --as USR-<YOU> --work <WORK_ID>." },
  STALE_PROJECT_STATE: { action: "SYNC", explanation: "Mission state lags the engine's own evidence; it is synchronised from the work-order ledgers." },
  STALE_PENDING_APPROVAL: { action: "SYNC", explanation: "The recorded pending gate no longer matches the evidence; it is synchronised from the work-order ledgers." },
  HOST_SUSPENDED: { action: "REVERIFY", explanation: "The host was suspended while the candidate was being verified; the same preserved patch is verified again with no model call (DEC-036)." },
  VERIFICATION_INTERRUPTED: { action: "REVERIFY", explanation: "Verification was interrupted before it produced a result; the same preserved patch is verified again with no model call (DEC-036)." },
  VERIFICATION_NOT_RUN: { action: "REVERIFY", explanation: "A required check never started; the same preserved patch is verified again with no model call (DEC-036)." },
  PROCESS_INTERRUPTED: { action: "REVERIFY", explanation: "The process stopped after the candidate patch was created and before the run recorded its result; the same preserved patch is verified again with no model call (DEC-038)." },
  STALE_BASE: { action: "REPLAY", explanation: "HEAD moved after the proposal was verified, without touching its files; the same patch is replayed onto HEAD and verified again with no model call (DEC-037)." },
};

export function recoveryFor(code: string): RecoveryAction {
  return SAFE_RECOVERY_POLICY[code]?.action ?? "HUMAN";
}

/** Autopilot failure codes on top of the controller codes (CONTROLLER_FAILURE_MAP). */
export const AUTOPILOT_FAILURE_MAP: Readonly<Record<string, { readonly CLASS: FailureClass; readonly LAYER: FailureLayer }>> = {
  ATTESTATION_MISSING: { CLASS: "ENVIRONMENT", LAYER: "SANDBOX" },
  STALE_ATTESTATION: { CLASS: "ENVIRONMENT", LAYER: "SANDBOX" },
  ATTESTATION_FAILED: { CLASS: "TEST_DEFECT", LAYER: "TEST_SUITE" },
  ATTESTATION_TAMPERED: { CLASS: "SECURITY_EVENT", LAYER: "STORAGE" },
  MISSION_TOO_LARGE: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  DEPENDENCY_NOT_ACCEPTED: { CLASS: "DEPENDENCY_FAILURE", LAYER: "ORCHESTRATOR" },
  WAITING_FOR_INTEGRATION: { CLASS: "DEPENDENCY_FAILURE", LAYER: "ORCHESTRATOR" },
  STALE_PROJECT_STATE: { CLASS: "DATA_QUALITY", LAYER: "STORAGE" },
  STALE_PENDING_APPROVAL: { CLASS: "DATA_QUALITY", LAYER: "STORAGE" },
  PREPARE_NEEDS_HUMAN: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  PLAN_INVALID: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  LINK_REFUSED: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  PREFLIGHT_HUMAN_DECISION: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  PREFLIGHT_POLICY_BLOCKED: { CLASS: "POLICY_DENIAL", LAYER: "POLICY" },
  RUN_INTERRUPTED: { CLASS: "ENVIRONMENT", LAYER: "ORCHESTRATOR" },
  PROCESS_INTERRUPTED: { CLASS: "ENVIRONMENT", LAYER: "HOST" },
  STATE_DIVERGENCE: { CLASS: "DATA_QUALITY", LAYER: "STORAGE" },
  HOST_SUSPENDED: { CLASS: "ENVIRONMENT", LAYER: "HOST" },
  VERIFICATION_INTERRUPTED: { CLASS: "ENVIRONMENT", LAYER: "SANDBOX" },
  VERIFICATION_NOT_RUN: { CLASS: "ENVIRONMENT", LAYER: "VERIFIER" },
  ENVIRONMENT_RECOVERY_EXHAUSTED: { CLASS: "ENVIRONMENT", LAYER: "HOST" },
  ENVIRONMENT_RECOVERY_REFUSED: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  VERIFICATION_RUN_LIMIT: { CLASS: "ENVIRONMENT", LAYER: "VERIFIER" },
  STALE_BASE: { CLASS: "CONFIGURATION", LAYER: "ORCHESTRATOR" },
  STALE_BASE_CONFLICT: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  STALE_BASE_REFUSED: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  STALE_BASE_REPLAY_FAILED: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  CHECKPOINT_TAMPERED: { CLASS: "SECURITY_EVENT", LAYER: "STORAGE" },
  CHECKPOINT_MISMATCH: { CLASS: "CONTRACT_DEFECT", LAYER: "STORAGE" },
  CHECKPOINT_NOT_PORTABLE: { CLASS: "CONFIGURATION", LAYER: "STORAGE" },
  STEP_BUDGET_EXHAUSTED: { CLASS: "HARNESS_DEFECT", LAYER: "ORCHESTRATOR" },
  TIMEOUT: { CLASS: "TIMEOUT", LAYER: "HOST" },
  NETWORK_FAILURE: { CLASS: "NETWORK_FAILURE", LAYER: "NETWORK" },
  AUTH_FAILURE: { CLASS: "AUTH_FAILURE", LAYER: "PROVIDER" },
  DOCKER_UNAVAILABLE: { CLASS: "ENVIRONMENT", LAYER: "SANDBOX" },
  UNEXPECTED_ERROR: { CLASS: "UNKNOWN", LAYER: "ORCHESTRATOR" },
  STATE_CORRUPTION: { CLASS: "DATA_QUALITY", LAYER: "STORAGE" },
  STATE_CORRUPTION_RECOVERED: { CLASS: "DATA_QUALITY", LAYER: "STORAGE" },
  PROPOSAL_INVALID: { CLASS: "CONTRACT_DEFECT", LAYER: "ORCHESTRATOR" },
  LEASE_LOST: { CLASS: "ENVIRONMENT", LAYER: "ORCHESTRATOR" },
  MODEL_CALL_OUTCOME_UNKNOWN: { CLASS: "ENVIRONMENT", LAYER: "PROVIDER" },
};

export function classifyAutopilotFailure(code: string): { readonly CLASS: FailureClass; readonly LAYER: FailureLayer } {
  return AUTOPILOT_FAILURE_MAP[code] ?? classifyControllerFailure(code);
}

/** Maps an exception thrown by an engine operation onto a failure code. Unrecognised errors stay UNEXPECTED_ERROR (UNKNOWN). */
export function codeForError(error: unknown): string {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (error instanceof Error && error.name === "LedgerCorruptionError") return "STATE_CORRUPTION";
  if (/ETIMEDOUT|timed? ?out/i.test(message)) return "TIMEOUT";
  if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|network/i.test(message)) return "NETWORK_FAILURE";
  if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden|credential/i.test(message)) return "AUTH_FAILURE";
  if (/docker/i.test(message)) return "DOCKER_UNAVAILABLE";
  return "UNEXPECTED_ERROR";
}

/** Stable failure signature: volatile parts (IDs, hashes, numbers, timestamps, paths) are removed so a repeat is recognised. */
export function failureSignature(stage: AutopilotStage, code: string, detail: string): string {
  const normalized = detail
    .replace(/\b[A-Z]+-[A-Z0-9]{10,}\b/g, "<ID>")
    .replace(/\b[0-9a-f]{7,64}\b/gi, "<SHA>")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<TIME>")
    .replace(/[A-Za-z]:[\\/][^\s"']*/g, "<PATH>")
    .replace(/\d+/g, "<N>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return createHash("sha256").update(JSON.stringify([stage, code, normalized])).digest("hex").slice(0, 16);
}

export interface RetryBudget {
  /** Automatic recoveries of one failure signature. */
  readonly perSignature: number;
  /** Automatic recoveries per autopilot run. */
  readonly perRun: number;
}

export const DEFAULT_RETRY_BUDGET: RetryBudget = { perSignature: 2, perRun: 4 };

export interface RetryAttemptInput {
  readonly signature: string;
  readonly stage: AutopilotStage;
  readonly code: string;
  /** Material evidence at this attempt: revision, attestation, input hash, resource readings. */
  readonly evidenceKey: string;
}

export type RetryVerdict = "RETRY" | "NO_MORE_BLIND_RETRY" | "RETRY_BUDGET_EXHAUSTED";

export interface RetryDecisionResult {
  readonly verdict: RetryVerdict;
  readonly retryCount: number;
  readonly state: RetryState;
  readonly reason: string;
}

/**
 * Anti-thrashing gate before any automatic recovery. The same signature with unchanged evidence is a blind retry and is
 * refused; so is a signature or run that has spent its budget. A refused retry escalates to a human.
 */
export function decideRetry(state: RetryState, attempt: RetryAttemptInput, budget: RetryBudget, at: string, knownIdentical = false): RetryDecisionResult {
  const prior = state.ATTEMPTS.find((item) => item.SIGNATURE === attempt.signature);
  const count = prior?.COUNT ?? 0;
  if ((prior && prior.EVIDENCE_KEY === attempt.evidenceKey) || knownIdentical) return { verdict: "NO_MORE_BLIND_RETRY", retryCount: count, state, reason: "The same failure happened again and nothing material changed since (same revision, attestation, input and resources)." };
  if (count >= budget.perSignature) return { verdict: "RETRY_BUDGET_EXHAUSTED", retryCount: count, state, reason: `This failure was already recovered ${count} time(s), the limit for one failure.` };
  if (state.RUN_RECOVERIES >= budget.perRun) return { verdict: "RETRY_BUDGET_EXHAUSTED", retryCount: count, state, reason: `This run already performed ${state.RUN_RECOVERIES} automatic recoveries, the limit for one run.` };
  const updated = { SIGNATURE: attempt.signature, STAGE: attempt.stage, CODE: attempt.code, COUNT: count + 1, EVIDENCE_KEY: attempt.evidenceKey, FIRST_AT: prior?.FIRST_AT ?? at, LAST_AT: at };
  return {
    verdict: "RETRY",
    retryCount: count + 1,
    state: { ATTEMPTS: [...state.ATTEMPTS.filter((item) => item.SIGNATURE !== attempt.signature), updated], RUN_RECOVERIES: state.RUN_RECOVERIES + 1 },
    reason: "New evidence since the last attempt and budget remaining.",
  };
}

export interface AutopilotFailureInput {
  readonly root: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly stage: AutopilotStage;
  readonly code: string;
  readonly detail: string;
  readonly evidenceKey: string;
  readonly evidence?: readonly string[];
  readonly missionId?: string | null;
  readonly sliceId?: string | null;
  readonly workId?: string | null;
  readonly runId?: string | null;
  readonly retryCount?: number;
  readonly humanRequired?: boolean;
  readonly nextAction?: string;
  readonly now?: () => string;
}

export interface RecordedFailure {
  readonly record: FailureRecord;
  readonly ref: AutopilotIncidentRef;
  /** The identical failure (signature and evidence) was already in the incident registry. */
  readonly known: boolean;
  readonly pattern?: FailurePattern;
}

const idOrUndefined = <P extends BuntyPrefix>(value: string | null | undefined, prefix: P): BuntyId<P> | undefined => (typeof value === "string" && new RegExp(`^${prefix}-[A-Z0-9]{10,}$`).test(value) ? (value as BuntyId<P>) : undefined);

/** Records the failure in the project's incident registry, idempotent by signature and evidence, and links a known pattern. */
export function recordAutopilotFailure(input: AutopilotFailureInput): RecordedFailure {
  const signature = failureSignature(input.stage, input.code, input.detail);
  const sourceKey = `AUTOPILOT:${input.stage}:${signature}:${createHash("sha256").update(input.evidenceKey).digest("hex").slice(0, 16)}`;
  const classification = classifyAutopilotFailure(input.code);
  const registry = new IncidentRegistry(input.root, input.projectId, input.now);
  const missionId = idOrUndefined(input.missionId, "MSN");
  const workId = idOrUndefined(input.workId, "WORK");
  const runId = idOrUndefined(input.runId, "RUN");
  const built = buildFailureRecord({
    projectId: input.projectId,
    sourceKey,
    code: input.code,
    summary: input.detail || input.code,
    evidence: [...(input.evidence ?? []), `artifacts/phase5/${input.projectId}/autopilot/autopilot.jsonl`],
    classification,
    ...(missionId ? { missionId } : {}),
    ...(workId ? { workId } : {}),
    ...(runId ? { runId } : {}),
    ...(input.humanRequired ? { retryContext: { repeatedSignatures: true } } : {}),
    ...(input.nextAction ? { nextAction: input.nextAction } : {}),
  });
  const patterns = safePatterns(input.root, input.projectId);
  const pattern = patterns.find((item) => item.STATUS === "ACTIVE" && item.INCIDENT_IDS.includes(built.INCIDENT_ID)) ?? patterns.find((item) => item.STATUS === "ACTIVE" && item.CLASSES.includes(built.CLASS) && item.LAYERS.includes(built.LAYER));
  const record: FailureRecord = { ...built, ...(pattern ? { KNOWN_PATTERN: pattern.PATTERN_ID, LESSON_ID: pattern.LESSON_ID } : {}) };
  const entry: IncidentEntry = { ...record, SOURCE_KEY: sourceKey, SIGNATURES: [signature] };
  const result = registry.record(entry);
  const at = (input.now ?? (() => new Date().toISOString()))();
  return {
    record: result.entry,
    known: !result.recorded,
    ...(pattern ? { pattern } : {}),
    ref: {
      INCIDENT_ID: result.entry.INCIDENT_ID,
      ERROR_ID: result.entry.ERROR_ID,
      CLASS: result.entry.CLASS,
      SIGNATURE: signature,
      MISSION_ID: missionId ?? null,
      SLICE_ID: input.sliceId ?? null,
      WORK_ID: workId ?? null,
      RUN_ID: runId ?? null,
      RETRY_COUNT: input.retryCount ?? 0,
      HUMAN_REQUIRED: result.entry.HUMAN_REQUIRED,
      NEXT_ACTION: result.entry.NEXT_ACTION,
      AT: at,
    },
  };
}

/** Whether the identical failure (signature and evidence) is already recorded, even if the checkpoint was lost. */
export function knownIdenticalFailure(root: string, projectId: BuntyId<"PRJ">, stage: AutopilotStage, code: string, detail: string, evidenceKey: string): boolean {
  const signature = failureSignature(stage, code, detail);
  const sourceKey = `AUTOPILOT:${stage}:${signature}:${createHash("sha256").update(evidenceKey).digest("hex").slice(0, 16)}`;
  try {
    return new IncidentRegistry(root, projectId).failures().some((item) => item.SOURCE_KEY === sourceKey);
  } catch {
    return false;
  }
}

function safePatterns(root: string, projectId: BuntyId<"PRJ">): FailurePattern[] {
  try {
    return FailurePatternStore.forProject(root, projectId).list();
  } catch {
    return [];
  }
}
