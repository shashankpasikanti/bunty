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
  | "REQUIRES_REVIEW";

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
  readonly failingFiles: readonly string[];
  readonly stackFiles: readonly string[];
  readonly isolation: "DOCKER_SANDBOX" | "LOCAL_PROCESS";
  readonly outputExcerpt: string;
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
  readonly claim: "DEFECT_FIXED" | "NO_DEFECT_NO_CHANGE" | "UNKNOWN";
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
  readonly retries: number;
  readonly limits: { readonly maxModelCalls: number; readonly maxRetries: number; readonly maxRuntimeMs: number };
  readonly exhausted?: string;
}

export interface ExecutorEvidence {
  readonly id: BuntyId<"EVD">;
  readonly type: "INSPECTION" | "REPRODUCTION" | "ROOT_CAUSE" | "CODE_CHANGE" | "BUILD_TEST" | "VERIFIER" | "SECURITY" | "BUDGET";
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
