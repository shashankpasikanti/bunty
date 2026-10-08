import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";

export type ExecutorStageName =
  | "INSPECTING_REPOSITORY"
  | "REPRODUCING_PROBLEM"
  | "ANALYZING_ROOT_CAUSE"
  | "APPLYING_PATCH"
  | "TESTING"
  | "VERIFYING";

export type ExecutorStageState = "RUNNING" | "PASSED" | "FAILED" | "SKIPPED";

export type ExecutorOutcome =
  | "VERIFIED"
  | "FAILED"
  | "PARTIAL"
  | "INCONCLUSIVE"
  | "NO_DEFECT_FOUND"
  | "BUDGET_EXHAUSTED"
  | "INTERRUPTED"
  | "REQUIRES_REVIEW"
  | "NEEDS_CLARIFICATION"
  | "DUPLICATE";

export type EngineeringMissionType = "BUG_FIX" | "FEATURE" | "ENHANCEMENT" | "UX_IMPROVEMENT" | "REFACTOR" | "PERFORMANCE" | "SECURITY_FIX";

export type MissionRelation = "NEW" | "DUPLICATE" | "CONTINUATION" | "CORRECTION" | "REOPEN" | "RETRY";

export interface MissionClassification {
  readonly type: EngineeringMissionType;
  readonly flow: "BUG_FIX" | "BOUNDED_CHANGE";
  readonly confidence: number;
  readonly signals: readonly string[];
  readonly intent: string;
  readonly constraints: readonly string[];
  readonly clarification?: string;
}

export interface AcceptanceCriterion {
  readonly id: string;
  readonly description: string;
  readonly verification: "NAMED_TEST" | "FULL_REGRESSION" | "DIFF_POLICY";
  readonly status: "PENDING" | "MET" | "NOT_MET";
  readonly evidence?: string;
}

export interface MissionTask {
  readonly id: BuntyId<"TASK">;
  readonly title: string;
  readonly scope: string;
  readonly dependsOn: readonly BuntyId<"TASK">[];
  readonly status: "PENDING" | "RUNNING" | "PASSED" | "FAILED" | "SKIPPED";
  readonly evidence: readonly string[];
}

export interface ChangeBudgetSnapshot {
  readonly expectedFiles: number;
  readonly expectedChangedLines: number;
  readonly maxFiles: number;
  readonly maxChangedLines: number;
  readonly actualFiles: number;
  readonly actualChangedLines: number;
  readonly newFailuresIntroduced: number;
  readonly resolvedFailures: number;
  readonly repairAttempts: number;
  readonly rejectedCandidates: number;
  readonly stopReason?: string;
}

export interface EngineeringErrorRecord {
  readonly id: BuntyId<"ERR">;
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly signature: string;
  readonly firstSeen: string;
  readonly symptom: string;
  readonly rootCause?: string;
  readonly duplicateOf?: BuntyId<"ERR">;
  readonly introducedByCurrentPatch: boolean;
  readonly status: "OPEN" | "EXISTING" | "RESOLVED" | "CANDIDATE_REJECTED";
}

export interface MissionHistoryMatch {
  readonly relation: MissionRelation;
  readonly priorRunId?: string;
  readonly priorOutcome?: string;
  readonly similarity: number;
  readonly explanation: string;
}

export type VerifierVerdict = "VERIFIED" | "FAILED" | "PARTIAL" | "INCONCLUSIVE";

export const executorStageOrder: readonly ExecutorStageName[] = [
  "INSPECTING_REPOSITORY",
  "REPRODUCING_PROBLEM",
  "ANALYZING_ROOT_CAUSE",
  "APPLYING_PATCH",
  "TESTING",
  "VERIFYING",
];

export const executorStageLabels: Readonly<Record<ExecutorStageName, string>> = {
  INSPECTING_REPOSITORY: "Inspecting repository",
  REPRODUCING_PROBLEM: "Reproducing problem",
  ANALYZING_ROOT_CAUSE: "Analyzing root cause",
  APPLYING_PATCH: "Applying patch",
  TESTING: "Testing",
  VERIFYING: "Verifying",
};

export const boundedChangeStageLabels: Readonly<Record<ExecutorStageName, string>> = {
  INSPECTING_REPOSITORY: "Inspecting current state",
  REPRODUCING_PROBLEM: "Capturing current behaviour",
  ANALYZING_ROOT_CAUSE: "Defining acceptance criteria",
  APPLYING_PATCH: "Applying change",
  TESTING: "Testing",
  VERIFYING: "Verifying",
};

export function stageLabelsFor(flow: "BUG_FIX" | "BOUNDED_CHANGE" | undefined): Readonly<Record<ExecutorStageName, string>> {
  return flow === "BOUNDED_CHANGE" ? boundedChangeStageLabels : executorStageLabels;
}

export interface ExecutorApproval {
  readonly id: BuntyId<"APP">;
  readonly state: string;
  readonly actionClass: string;
  readonly scope: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly runId: BuntyId<"RUN">;
}

export interface ExecutorInput {
  readonly principal: AuthenticatedPrincipal;
  readonly projectId: BuntyId<"PRJ">;
  readonly runId: BuntyId<"RUN">;
  readonly traceId: BuntyId<"TRACE">;
  readonly approval: ExecutorApproval;
  readonly goal: string;
  readonly restrictions: readonly string[];
  readonly root: string;
  /** Work Order acceptance criteria; when present they replace goal-derived criteria verbatim. */
  readonly acceptance?: CanonicalAcceptanceContract;
  /**
   * Incremental repair of an earlier candidate (bounded-change flow only): the candidate files are restored on top of the
   * base revision after the baseline is captured, and the model is asked only for edits that address the evidence.
   */
  readonly repairOf?: CandidateRepair;
}

export interface CandidateRepair {
  readonly files: readonly { readonly path: string; readonly content: string }[];
  readonly evidence: readonly string[];
}

/** Why a run stopped without a candidate when the cause is not the change itself. */
export interface ExecutorStop {
  readonly class: "HARNESS" | "ENVIRONMENT" | "POLICY";
  readonly code: string;
  readonly detail: string;
}

export interface CanonicalAcceptanceCriterion {
  readonly id: string;
  readonly description: string;
  readonly testRequirement?: string;
}

export interface CanonicalAcceptanceContract {
  readonly criteria: readonly CanonicalAcceptanceCriterion[];
  readonly scope: readonly string[];
}

export interface ExecutorEvent {
  readonly sequence: number;
  readonly stage: ExecutorStageName;
  readonly state: ExecutorStageState;
  readonly detail: string;
  readonly timestamp: string;
  readonly taskId: BuntyId<"TASK">;
  readonly refs: readonly string[];
}

export interface ToolInvocationRecord {
  readonly toolId: BuntyId<"TOOL">;
  readonly scope: string;
  readonly allowed: boolean;
  readonly reason: string;
  readonly summary: string;
  readonly at: string;
}

export interface TestRunRecord {
  readonly testId: BuntyId<"EVD">;
  readonly label: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly tests?: number;
  readonly pass?: number;
  readonly fail?: number;
  readonly failingTests: readonly string[];
  readonly passingTests?: readonly string[];
  readonly failingFiles: readonly string[];
  readonly stackFiles: readonly string[];
  readonly isolation: "DOCKER_SANDBOX" | "LOCAL_PROCESS";
  readonly outputExcerpt: string;
  /** Present when the run was split into per-file shards. */
  readonly shards?: readonly TestShardSummary[];
}

export interface TestShardSummary {
  readonly file: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly tests?: number;
  readonly fail?: number;
}

/** Which test files a candidate change must pass, decided outside the executor. FULL means every shard of the suite. */
export interface StagedSelection {
  readonly mode: "TARGETED" | "FULL";
  readonly files: readonly string[];
  readonly reasons: readonly string[];
  readonly selectionSha256: string;
}

/**
 * Opt-in staged validation for feature missions: a verified attestation already proves the complete baseline, so the
 * executor runs per-file shards instead of the single full-suite command. The caller remains responsible for the
 * complete regression before anything is proposed.
 */
export interface StagedValidation {
  readonly attestationId: string;
  readonly baselineFiles: readonly string[];
  readonly select: (changedPaths: readonly string[], workspaceRoot: string) => StagedSelection;
}

export interface FileChangeRecord {
  readonly fileId: BuntyId<"FILE">;
  readonly path: string;
  readonly reason: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface RootCauseRecord {
  readonly findingId: BuntyId<"FND">;
  readonly summary: string;
  readonly reasoning: string;
  readonly affectedFiles: readonly string[];
  readonly confidence: number;
  readonly status: "SUPPORTED_BY_EVIDENCE" | "HYPOTHESIS" | "REJECTED";
  readonly supportingEvidenceIds: readonly string[];
}

export interface VerifierReport {
  readonly verdict: VerifierVerdict;
  readonly claim: "DEFECT_FIXED" | "NO_DEFECT_NO_CHANGE" | "FEATURE_IMPLEMENTED" | "UNKNOWN";
  readonly reasons: readonly string[];
  readonly evidenceId: BuntyId<"EVD">;
  readonly checks: readonly { readonly name: string; readonly passed: boolean; readonly detail: string }[];
}

export interface BudgetSnapshot {
  readonly modelCalls: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly costUsd?: number;
  readonly elapsedMs: number;
  /** Repair retries only: a re-ask after a real failure (policy rejection, failing focused tests, induced regression). */
  readonly retries: number;
  /** Re-asks for a complete but unusable model reply; never repairs. */
  readonly formatRetries?: number;
  readonly limits: { readonly maxModelCalls: number; readonly maxRetries: number; readonly maxRuntimeMs: number };
  readonly exhausted?: string;
}

export interface ExecutorEvidence {
  readonly id: BuntyId<"EVD">;
  readonly type: "INSPECTION" | "REPRODUCTION" | "ROOT_CAUSE" | "CODE_CHANGE" | "BUILD_TEST" | "VERIFIER" | "SECURITY" | "BUDGET" | "BASELINE" | "ACCEPTANCE" | "TASK_GRAPH" | "ERROR_RECORD" | "MISSION_HISTORY";
  readonly title: string;
  readonly summary: string;
  readonly refs: readonly string[];
}

export interface WorkspaceRecord {
  readonly projectId: BuntyId<"PRJ">;
  readonly runId: BuntyId<"RUN">;
  readonly sourceCommit: string;
  readonly branch: string;
  readonly internalPath: string;
  readonly sourceKind?: "FIXTURE" | "LOCAL_REPOSITORY";
  readonly uncommittedChangesExcluded?: number;
}

export interface ExecutorResult {
  readonly outcome: ExecutorOutcome;
  readonly missionOutcomeVerified: boolean;
  readonly classification?: MissionClassification;
  readonly history?: MissionHistoryMatch;
  readonly acceptanceCriteria?: readonly AcceptanceCriterion[];
  readonly tasks?: readonly MissionTask[];
  readonly changeBudget?: ChangeBudgetSnapshot;
  readonly errors?: readonly EngineeringErrorRecord[];
  readonly plan?: { readonly summary: string; readonly gap: string };
  readonly problemFound: string;
  readonly reproduction?: TestRunRecord;
  readonly rootCause?: RootCauseRecord;
  readonly filesChanged: readonly FileChangeRecord[];
  readonly diff: string;
  readonly testsRun: readonly TestRunRecord[];
  readonly verifier?: VerifierReport;
  readonly remainingRisk: readonly string[];
  readonly budget: BudgetSnapshot;
  readonly model?: { readonly provider: string; readonly model: string };
  readonly workspace?: WorkspaceRecord;
  readonly evidence: readonly ExecutorEvidence[];
  readonly tools: readonly ToolInvocationRecord[];
  readonly deniedModelRequests: readonly string[];
  readonly startedAt: string;
  readonly completedAt: string;
  readonly error?: string;
  readonly stop?: ExecutorStop;
}

const stageCodes: Readonly<Record<ExecutorStageName, string>> = {
  INSPECTING_REPOSITORY: "INSPECT",
  REPRODUCING_PROBLEM: "REPRO",
  ANALYZING_ROOT_CAUSE: "ROOTCAUSE",
  APPLYING_PATCH: "PATCH",
  TESTING: "TEST",
  VERIFYING: "VERIFY",
};

export function runKeyOf(runId: string): string {
  return runId.replace(/^RUN-/, "").slice(0, 9);
}

export function executorTaskId(runId: string, stage: ExecutorStageName): BuntyId<"TASK"> {
  return createBuntyId("TASK", `${runKeyOf(runId)}${stageCodes[stage]}`);
}

export function executorArtifactId<TPrefix extends "EVD" | "FILE" | "FND">(prefix: TPrefix, runId: string, suffix: string): BuntyId<TPrefix> {
  return createBuntyId(prefix, `${runKeyOf(runId)}${suffix}`);
}
