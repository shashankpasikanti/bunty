import { join, normalize, resolve } from "node:path";
import { BuntyCore, createDevelopmentPrincipal } from "../../domain/src/index.js";
import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import type { AuthAction, AuthenticatedPrincipal, ResourceKind, ResourceScope } from "../../contracts/src/auth.js";
import type { ApprovalRecord, EvidenceRecord, Phase1RunSnapshot, TaskRecord } from "../../contracts/src/index.js";
import type { ToolActionClass } from "../../contracts/src/tool-contracts.js";
import { AuthorizationEngine } from "../../security/src/index.js";
import { canonicalEngineeringProject, engineeringProjects, type EngineeringProject } from "../../../services/engineering-executor/src/project-registry.js";
import { classifyEngineeringMission, missionTypeLabel } from "../../../services/engineering-executor/src/mission-classifier.js";
import {
  executorStageOrder,
  executorTaskId,
  runKeyOf,
  stageLabelsFor,
  type EngineeringMissionType,
  type ExecutorEvent,
  type ExecutorOutcome,
  type ExecutorResult,
  type ExecutorStageName,
  type ExecutorStageState,
} from "../../../services/engineering-executor/src/types.js";

export type CommandMode = "ASK" | "INSPECT" | "PLAN" | "EXECUTE";
export type MissionLifecycleState =
  | "RECEIVED"
  | "UNDERSTANDING"
  | "PLANNING"
  | "READY"
  | "RUNNING"
  | "WAITING_FOR_APPROVAL"
  | "EXECUTING"
  | "VERIFYING"
  | "VERIFIED"
  | "FAILED"
  | "PARTIAL"
  | "NO_DEFECT_FOUND"
  | "EXECUTION_NOT_IMPLEMENTED"
  | "BUDGET_EXHAUSTED"
  | "REQUIRES_REVIEW"
  | "NEEDS_CLARIFICATION"
  | "DUPLICATE"
  | "INTERRUPTED"
  | "CANCELLED";
export type MissionStageState = "PASSED" | "RUNNING" | "WAITING_FOR_APPROVAL" | "FAILED" | "SKIPPED" | "NOT_STARTED";
export type MissionExecutorKind = "ENGINEERING_EXECUTOR_V1" | "NOT_IMPLEMENTED";
export const terminalMissionStates: readonly MissionLifecycleState[] = [
  "VERIFIED",
  "FAILED",
  "PARTIAL",
  "NO_DEFECT_FOUND",
  "EXECUTION_NOT_IMPLEMENTED",
  "BUDGET_EXHAUSTED",
  "REQUIRES_REVIEW",
  "NEEDS_CLARIFICATION",
  "DUPLICATE",
  "INTERRUPTED",
  "CANCELLED",
];
export type RecordRouteKind =
  | "goals"
  | "runs"
  | "tasks"
  | "traces"
  | "context"
  | "memory"
  | "evidence"
  | "sources"
  | "documents"
  | "chunks"
  | "tools"
  | "mcp"
  | "approvals"
  | "backups"
  | "files"
  | "findings";

export interface RegisteredProject {
  readonly id: BuntyId<"PRJ">;
  readonly name: string;
  readonly workspace: string;
  readonly description: string;
  readonly allowedOperations: readonly string[];
  readonly restrictedOperations: readonly string[];
  readonly executor: MissionExecutorKind;
}

export interface MissionExecution {
  readonly executor: "ENGINEERING_EXECUTOR_V1";
  readonly flow?: "BUG_FIX" | "BOUNDED_CHANGE";
  readonly startedAt: string;
  readonly stageStates: Readonly<Partial<Record<ExecutorStageName, ExecutorStageState>>>;
  readonly stageDetails: Readonly<Partial<Record<ExecutorStageName, string>>>;
  readonly lastSequence: number;
  readonly result?: ExecutorResult;
  readonly recovery?: string;
}

export interface CommandSubmissionInput {
  readonly command: string;
  readonly projectId: string;
  readonly requestedMode?: CommandMode;
  readonly userId?: string;
  readonly role?: string;
  readonly principal?: unknown;
}

export interface CommandContract {
  readonly commandText: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly requestedMode: CommandMode;
  readonly resolvedMode: CommandMode;
  readonly receivedAt: string;
  readonly correlationId: BuntyId<"TRACE">;
  readonly principalUserId: BuntyId<"USR">;
  readonly tenantId: BuntyId<"ORG">;
  readonly sessionId: BuntyId<"SES">;
  readonly missionSeed?: string;
}

export interface MissionUnderstanding {
  readonly project: RegisteredProject;
  readonly goal: string;
  readonly title: string;
  readonly allowedActions: readonly string[];
  readonly restrictedActions: readonly string[];
  readonly requestedCapabilities: readonly ToolActionClass[];
  readonly restrictedCapabilities: readonly ToolActionClass[];
  readonly risk: "LOW" | "MEDIUM" | "HIGH";
  readonly riskCategory: "READ" | "REVERSIBLE_WRITE" | "EXTERNAL_COMMUNICATION" | "PRIVILEGED" | "FINANCIAL" | "DESTRUCTIVE" | "PHYSICAL";
  readonly riskReason: string;
  readonly approvalRequirements: readonly string[];
  readonly missionType?: EngineeringMissionType;
  readonly missionFlow?: "BUG_FIX" | "BOUNDED_CHANGE";
  readonly clarification?: string;
}

export interface MissionStage {
  readonly label: string;
  readonly state: MissionStageState;
  readonly taskId?: BuntyId<"TASK">;
  readonly evidenceId?: BuntyId<"EVD">;
  readonly summary: string;
}

export interface MissionEvent {
  readonly eventId: BuntyId<"EVT">;
  readonly runId: BuntyId<"RUN">;
  readonly taskId?: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
  readonly timestamp: string;
  readonly type: string;
  readonly state: MissionStageState | MissionLifecycleState;
  readonly detail: string;
}

export interface RecordDetail {
  readonly id: string;
  readonly routeKind: RecordRouteKind;
  readonly type: string;
  readonly status: string;
  readonly summary: string;
  readonly projectId?: BuntyId<"PRJ">;
  readonly runId?: BuntyId<"RUN">;
  readonly traceId?: BuntyId<"TRACE">;
  readonly parentIds: readonly string[];
  readonly childIds: readonly string[];
  readonly relatedIds: readonly string[];
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  readonly authorization: "AUTHORIZED" | "DENIED";
  readonly denialReason?: string;
}

export interface MissionApproval {
  readonly id: BuntyId<"APP">;
  readonly runId: BuntyId<"RUN">;
  readonly traceId: BuntyId<"TRACE">;
  readonly projectId: BuntyId<"PRJ">;
  readonly state: ApprovalRecord["state"] | "CANCELLED";
  readonly actionClass: ToolActionClass;
  readonly scope: string;
  readonly requestedAction: string;
  readonly capability: string;
  readonly reason: string;
  readonly restrictions: readonly string[];
  readonly requestedAt: string;
  readonly decidedAt?: string;
  readonly decidedBy?: BuntyId<"USR">;
  readonly policyDecision: "REQUIRES_HUMAN_APPROVAL" | "BLOCKED_UNSUPPORTED_CAPABILITY" | "NOT_REQUIRED";
}

export interface MissionControlResult {
  readonly contract: CommandContract;
  readonly mission: {
    readonly missionId: BuntyId<"RUN">;
    readonly goalId: BuntyId<"GOAL">;
    readonly runId: BuntyId<"RUN">;
    readonly traceId: BuntyId<"TRACE">;
    readonly status: MissionLifecycleState;
    readonly createdAt: string;
    readonly currentStage: string;
    readonly verifierResult: string;
    readonly runtimePathVerified: boolean;
    readonly missionOutcomeVerified: boolean;
  };
  readonly understanding: MissionUnderstanding;
  readonly currentApproval?: MissionApproval;
  readonly stages: readonly MissionStage[];
  readonly events: readonly MissionEvent[];
  readonly records: readonly RecordDetail[];
  readonly snapshot: Phase1RunSnapshot;
  readonly execution?: MissionExecution;
}

export type MissionActionKind = "APPROVE" | "REJECT" | "CANCEL";

export interface MissionActionInput {
  readonly runId: string;
  readonly approvalId?: string;
  readonly action: MissionActionKind;
  readonly projectId?: string;
  readonly userId?: string;
  readonly role?: string;
  readonly principal?: unknown;
}

const recordRouteByPrefix: Readonly<Record<string, RecordRouteKind>> = {
  GOAL: "goals",
  RUN: "runs",
  TASK: "tasks",
  TRACE: "traces",
  CTX: "context",
  MEM: "memory",
  EVD: "evidence",
  SRC: "sources",
  DOC: "documents",
  CHUNK: "chunks",
  TOOL: "tools",
  MCP: "mcp",
  APP: "approvals",
  BKP: "backups",
  FILE: "files",
  FND: "findings",
};

export function getRegisteredProjects(root = process.cwd()): readonly RegisteredProject[] {
  return engineeringProjects(root).map((project) => registeredProject(project));
}

function registeredProject(project: EngineeringProject): RegisteredProject {
  return {
    id: project.id,
    name: project.name,
    workspace: project.repository,
    description: project.description,
    allowedOperations:
      project.source.kind === "LOCAL_REPOSITORY"
        ? ["inspect tracked repository files", `run ${project.profile.fullSuite.join(" ")} in a network-disabled sandbox`, "modify non-protected source files in an isolated Git worktree of the committed HEAD", "independently verify the result"]
        : ["inspect repository files", "run project tests in a sandbox", "modify source files in an isolated Git worktree", "independently verify the result"],
    restrictedOperations:
      project.source.kind === "LOCAL_REPOSITORY"
        ? ["external communication", "production deployment", "editing the authoritative branch", "modifying the executor, verifier, sandbox, approvals, auth, model routing, gate scripts, migrations, tests or secrets", "dependency or build-configuration changes"]
        : ["external communication", "production deployment", "security-policy or credential changes", "other project access", "editing the authoritative branch"],
    executor: "ENGINEERING_EXECUTOR_V1" as const,
  };
}

export function submitMissionCommand(
  input: CommandSubmissionInput,
  root = process.cwd(),
  receivedAt = new Date().toISOString(),
  options: { readonly historicalReplay?: boolean; readonly missionNonce?: string; readonly principal?: AuthenticatedPrincipal } = {},
): MissionControlResult {
  if (input.userId || input.role || input.principal) {
    throw new Error("Frontend-supplied identity or role fields are not accepted.");
  }
  const project = resolveProject(input.projectId, root);
  const command = input.command.trim();
  if (command.length < 8) throw new Error("Command must describe a scoped BUNTY mission.");
  const requestedMode = input.requestedMode ?? inferCommandMode(command);
  const resolvedMode = inferCommandMode(command, requestedMode);
  const principal = options.principal ?? resolveMissionPrincipal(project.id);
  const missionSeed = options.missionNonce ? `M${options.missionNonce.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}${command}` : undefined;
  const contract: CommandContract = {
    commandText: command,
    projectId: project.id,
    requestedMode,
    resolvedMode,
    receivedAt,
    correlationId: createBuntyId("TRACE", `mission-command:${project.id}:${resolvedMode}:${command}`),
    principalUserId: principal.userId,
    tenantId: principal.scope.tenantId,
    sessionId: principal.sessionId,
    ...(missionSeed ? { missionSeed } : {}),
  };

  const runtimeSnapshot = new BuntyCore().submitCommand({ command, principal, requestedProjectId: project.id, ...(missionSeed ? { seed: missionSeed } : {}) });
  const understanding = buildUnderstanding(command, resolvedMode, project);
  const currentApproval = options.historicalReplay || understanding.clarification ? undefined : buildCurrentApproval(runtimeSnapshot, understanding, receivedAt);
  const snapshot = currentApproval ? gatedSnapshot(runtimeSnapshot, "WAITING_FOR_APPROVAL") : runtimeOnlySnapshot(runtimeSnapshot);
  const stages = buildMissionStages(snapshot, understanding, currentApproval);
  const status = missionStatus(snapshot, understanding, currentApproval);
  const events = buildMissionEvents(snapshot, stages, receivedAt);
  const records = buildRecordDetails(snapshot, principal, currentApproval);
  return {
    contract,
    mission: {
      missionId: snapshot.run.id,
      goalId: snapshot.goal.id,
      runId: snapshot.run.id,
      traceId: snapshot.run.traceId,
      status,
      createdAt: receivedAt,
      currentStage: understanding.clarification ? "Approval required" : stages.find((stage) => stage.state === "RUNNING" || stage.state === "WAITING_FOR_APPROVAL")?.label ?? stages.at(-1)?.label ?? "Received",
      verifierResult: "NOT_RUN",
      runtimePathVerified: !currentApproval && runtimeSnapshot.verifierResult === "PASSED",
      missionOutcomeVerified: false,
    },
    understanding,
    ...(currentApproval ? { currentApproval } : {}),
    stages,
    events,
    records,
    snapshot,
  };
}

export function resolveMissionPrincipal(projectId: BuntyId<"PRJ">): AuthenticatedPrincipal {
  return createDevelopmentPrincipal({
    userId: "USR-DEVELOPMENT",
    scope: { tenantId: "ORG-DEVELOPMENT", projectIds: [projectId] },
    roles: ["DEVELOPER", "REVIEWER"],
  });
}

export function applyMissionAction(
  result: MissionControlResult,
  input: MissionActionInput,
  decidedAt = new Date().toISOString(),
  principal: AuthenticatedPrincipal = resolveMissionPrincipal(result.contract.projectId),
): MissionControlResult {
  if (input.userId || input.role || input.principal) {
    throw new Error("Frontend-supplied identity or role fields are not accepted.");
  }
  if (!["APPROVE", "REJECT", "CANCEL"].includes(input.action)) throw new Error("Unknown mission action.");
  if (input.runId !== result.mission.runId) throw new Error("Mission run ID does not match an active mission.");
  if (input.projectId && input.projectId !== result.contract.projectId) throw new Error("Approval project does not match the mission project.");

  if (input.action === "CANCEL") {
    if (result.mission.status !== "WAITING_FOR_APPROVAL") throw new Error(`Cancel is only available before execution starts; mission is ${result.mission.status}.`);
    requireAuthorization(principal, "RUN_WRITE", "RUN", result.mission.runId, result.contract.projectId);
    const approval = result.currentApproval ? decideApproval(result.currentApproval, "CANCELLED", principal.userId, decidedAt) : undefined;
    return withMissionDecision(result, gatedSnapshot(result.snapshot, "CANCELLED"), approval, "CANCELLED", "MISSION_CANCELLED", "Mission cancelled before code execution.", decidedAt, principal);
  }

  const approval = result.currentApproval;
  if (!approval) throw new Error("No current mission approval is available.");
  if (input.approvalId !== approval.id) throw new Error("Approval ID does not match the current mission approval.");
  if (approval.state !== "REQUESTED") throw new Error(`Approval is already ${approval.state}.`);
  if (approval.projectId !== result.contract.projectId || approval.scope !== result.contract.projectId) throw new Error("Approval scope does not match the mission project.");
  requireAuthorization(principal, "APPROVAL_GRANT", "APPROVAL", approval.id, approval.projectId);

  if (input.action === "REJECT") {
    return withMissionDecision(result, gatedSnapshot(result.snapshot, "CANCELLED"), decideApproval(approval, "DENIED", principal.userId, decidedAt), "CANCELLED", "MISSION_APPROVAL_REJECTED", "Approval rejected; gated code change was not executed.", decidedAt, principal);
  }

  if (approval.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY" || approval.actionClass !== "REVERSIBLE_WRITE") {
    throw new Error(`${approval.capability} is not supported by the current runtime; only REVERSIBLE_WRITE on the mission project can be approved.`);
  }
  const granted = decideApproval(approval, "GRANTED", principal.userId, decidedAt);
  const grantDetail = `Approval ${granted.id} granted by ${principal.userId} for REVERSIBLE_WRITE on ${granted.scope}`;
  if (result.understanding.project.executor === "ENGINEERING_EXECUTOR_V1") {
    const flow = result.understanding.missionFlow ?? classifyEngineeringMission(result.contract.commandText).flow;
    const execution: MissionExecution = { executor: "ENGINEERING_EXECUTOR_V1", flow, startedAt: decidedAt, stageStates: {}, stageDetails: {}, lastSequence: 0 };
    return withMissionDecision(result, executorSnapshot(result.snapshot, execution), granted, "EXECUTING", "MISSION_APPROVED_EXECUTION_STARTED", `${grantDetail}; engineering executor started for ${result.mission.runId} (${result.mission.traceId}).`, decidedAt, principal, { runtimePathVerified: false, missionOutcomeVerified: false, execution });
  }
  const executed = new BuntyCore().submitCommand({
    command: result.contract.commandText,
    principal,
    requestedProjectId: approval.projectId,
    ...(result.contract.missionSeed ? { seed: result.contract.missionSeed } : {}),
  });
  if (executed.run.id !== result.mission.runId || executed.run.traceId !== result.mission.traceId) {
    throw new Error("Runtime continuation produced a different run; refusing to attach it to this mission.");
  }
  const runtimePathVerified = executed.verifierResult === "PASSED";
  const status: MissionLifecycleState = runtimePathVerified ? "EXECUTION_NOT_IMPLEMENTED" : "FAILED";
  return withMissionDecision(
    result,
    runtimeOnlySnapshot(executed),
    granted,
    status,
    "MISSION_APPROVED_AND_RESUMED",
    `${grantDetail}; runtime resumed for ${result.mission.runId} (${result.mission.traceId}). Real code execution is not implemented for ${result.understanding.project.name}; no code was changed and the mission outcome is not verified.`,
    decidedAt,
    principal,
    { runtimePathVerified, missionOutcomeVerified: false },
  );
}

export function isExecutorMission(result: MissionControlResult): boolean {
  return result.understanding.project.executor === "ENGINEERING_EXECUTOR_V1";
}

export function recordExecutorEvent(result: MissionControlResult, event: ExecutorEvent): MissionControlResult {
  const execution = result.execution;
  if (!execution || result.mission.status !== "EXECUTING") throw new Error("Mission is not executing.");
  if (event.sequence <= execution.lastSequence) return result;
  const nextExecution: MissionExecution = {
    ...execution,
    stageStates: { ...execution.stageStates, [event.stage]: event.state },
    stageDetails: { ...execution.stageDetails, [event.stage]: event.detail },
    lastSequence: event.sequence,
  };
  const snapshot = executorSnapshot(result.snapshot, nextExecution);
  const stages = buildMissionStages(snapshot, result.understanding, result.currentApproval, nextExecution);
  const missionEvent: MissionEvent = {
    eventId: createBuntyId("EVT", `${runKeyOf(result.mission.runId)}E${String(event.sequence).padStart(3, "0")}${event.stage}`),
    runId: result.mission.runId,
    taskId: event.taskId,
    traceId: result.mission.traceId,
    timestamp: event.timestamp,
    type: `EXECUTOR_${event.stage}`,
    state: event.state,
    detail: event.detail,
  };
  return {
    ...result,
    execution: nextExecution,
    snapshot,
    stages,
    mission: { ...result.mission, currentStage: stageLabelsFor(nextExecution.flow)[event.stage] },
    events: [...result.events, missionEvent],
    records: buildRecordDetails(snapshot, resolveMissionPrincipal(result.contract.projectId), result.currentApproval, nextExecution),
  };
}

const outcomeStatus: Readonly<Record<ExecutorOutcome, MissionLifecycleState>> = {
  VERIFIED: "VERIFIED",
  FAILED: "FAILED",
  PARTIAL: "PARTIAL",
  INCONCLUSIVE: "REQUIRES_REVIEW",
  NO_DEFECT_FOUND: "NO_DEFECT_FOUND",
  BUDGET_EXHAUSTED: "BUDGET_EXHAUSTED",
  INTERRUPTED: "INTERRUPTED",
  REQUIRES_REVIEW: "REQUIRES_REVIEW",
  NEEDS_CLARIFICATION: "NEEDS_CLARIFICATION",
  DUPLICATE: "DUPLICATE",
};

export function completeMissionExecution(result: MissionControlResult, executorResult: ExecutorResult): MissionControlResult {
  const execution = result.execution;
  if (!execution || result.mission.status !== "EXECUTING") throw new Error("Mission is not executing.");
  const status = outcomeStatus[executorResult.outcome];
  const missionOutcomeVerified = executorResult.outcome === "VERIFIED" && executorResult.missionOutcomeVerified && executorResult.verifier?.verdict === "VERIFIED" && (executorResult.verifier.claim === "DEFECT_FIXED" || executorResult.verifier.claim === "FEATURE_IMPLEMENTED");
  const nextExecution: MissionExecution = { ...execution, result: executorResult };
  const snapshot = executorSnapshot(result.snapshot, nextExecution);
  const stages = buildMissionStages(snapshot, result.understanding, result.currentApproval, nextExecution);
  const finalEvent: MissionEvent = {
    eventId: createBuntyId("EVT", `${runKeyOf(result.mission.runId)}F${status}`),
    runId: result.mission.runId,
    traceId: result.mission.traceId,
    timestamp: executorResult.completedAt,
    type: `MISSION_${status}`,
    state: status,
    detail: executorResult.verifier ? `Verifier ${executorResult.verifier.verdict}: ${executorResult.verifier.reasons.join("; ")}` : executorResult.problemFound,
  };
  return {
    ...result,
    execution: nextExecution,
    snapshot,
    stages,
    mission: {
      ...result.mission,
      status,
      currentStage: stages.at(-1)?.label ?? result.mission.currentStage,
      verifierResult: executorResult.verifier?.verdict ?? "NOT_RUN",
      runtimePathVerified: !executorResult.error,
      missionOutcomeVerified,
    },
    events: [...result.events, finalEvent],
    records: buildRecordDetails(snapshot, resolveMissionPrincipal(result.contract.projectId), result.currentApproval, nextExecution),
  };
}

export function recoverInterruptedMission(result: MissionControlResult, recoveredAt = new Date().toISOString()): MissionControlResult {
  if (result.mission.status !== "EXECUTING" || !result.execution) return result;
  const states = result.execution.stageStates;
  const hasWorkEvidence = Boolean(states.APPLYING_PATCH || states.TESTING || states.VERIFYING);
  const status: MissionLifecycleState = hasWorkEvidence ? "REQUIRES_REVIEW" : "INTERRUPTED";
  const stageStates = Object.fromEntries(Object.entries(states).map(([stage, state]) => [stage, state === "RUNNING" ? "FAILED" : state])) as MissionExecution["stageStates"];
  const recovery = hasWorkEvidence
    ? "The server stopped after the executor modified or tested the worktree. The worktree and evidence are preserved for human review."
    : "The server stopped before the executor changed any code. The worktree is preserved; the mission can be resubmitted.";
  const nextExecution: MissionExecution = { ...result.execution, stageStates, recovery };
  const snapshot = executorSnapshot(result.snapshot, nextExecution, status);
  const stages = buildMissionStages(snapshot, result.understanding, result.currentApproval, nextExecution);
  const event: MissionEvent = {
    eventId: createBuntyId("EVT", `${runKeyOf(result.mission.runId)}R${status}`),
    runId: result.mission.runId,
    traceId: result.mission.traceId,
    timestamp: recoveredAt,
    type: "MISSION_RECOVERED_AFTER_RESTART",
    state: status,
    detail: recovery,
  };
  return {
    ...result,
    execution: nextExecution,
    snapshot,
    stages,
    mission: { ...result.mission, status, verifierResult: "NOT_RUN", runtimePathVerified: false, missionOutcomeVerified: false },
    events: [...result.events, event],
    records: buildRecordDetails(snapshot, resolveMissionPrincipal(result.contract.projectId), result.currentApproval, nextExecution),
  };
}

const planningTaskTitles = ["compile", "create context", "plan"];

function isPlanningTask(task: TaskRecord): boolean {
  return planningTaskTitles.some((title) => task.title.toLowerCase().includes(title));
}

function runtimeOnlySnapshot(snapshot: Phase1RunSnapshot): Phase1RunSnapshot {
  return {
    ...snapshot,
    goal: { ...snapshot.goal, state: "NEEDS_HUMAN" },
    tasks: snapshot.tasks.map((task) => (isPlanningTask(task) ? task : { ...task, state: "SKIPPED" })),
    evidence: snapshot.evidence.filter((item) => item.type === "TASK_GRAPH" || item.type === "SANDBOX" || item.type === "SECURITY"),
  };
}

const executorAgents: Readonly<Record<ExecutorStageName, TaskRecord["ownerAgent"]>> = {
  INSPECTING_REPOSITORY: "DEVELOPER",
  REPRODUCING_PROBLEM: "QA",
  ANALYZING_ROOT_CAUSE: "DEVELOPER",
  APPLYING_PATCH: "DEVELOPER",
  TESTING: "QA",
  VERIFYING: "VERIFIER",
};

function executorSnapshot(base: Phase1RunSnapshot, execution: MissionExecution, recoveredStatus?: MissionLifecycleState): Phase1RunSnapshot {
  const runId = base.run.id;
  const planning = base.tasks.filter(isPlanningTask);
  const lastPlanning = planning.at(-1)?.id;
  const executorTasks: TaskRecord[] = executorStageOrder.map((stageName, index) => {
    const state = execution.stageStates[stageName];
    const previous = index === 0 ? lastPlanning : executorTaskId(runId, executorStageOrder[index - 1] as ExecutorStageName);
    return {
      id: executorTaskId(runId, stageName),
      ...(base.run.tenantId ? { tenantId: base.run.tenantId } : {}),
      ...(base.run.projectId ? { projectId: base.run.projectId } : {}),
      title: stageLabelsFor(execution.flow)[stageName],
      ownerAgent: executorAgents[stageName],
      state: state === "RUNNING" ? "RUNNING" : state === "PASSED" ? "PASSED" : state === "FAILED" ? "FAILED" : state === "SKIPPED" ? "SKIPPED" : execution.result || recoveredStatus ? "SKIPPED" : "PENDING",
      dependsOn: previous ? [previous] : [],
    };
  });
  const outcome = execution.result?.outcome;
  const executorEvidence = (execution.result?.evidence ?? []).map((item) => ({
    id: item.id,
    ...(base.run.tenantId ? { tenantId: base.run.tenantId } : {}),
    ...(base.run.projectId ? { projectId: base.run.projectId } : {}),
    ...(base.principal?.userId ? { ownerUserId: base.principal.userId } : {}),
    type: item.type,
    title: item.title,
    summary: item.summary,
    refs: item.refs,
  }));
  const tasks = [...planning, ...executorTasks];
  const finished = Boolean(outcome) || Boolean(recoveredStatus);
  return {
    ...base,
    goal: {
      ...base.goal,
      state: !finished ? "RUNNING" : outcome === "VERIFIED" ? "PASSED" : outcome === "NO_DEFECT_FOUND" || outcome === "DUPLICATE" ? "CLOSED" : outcome === "FAILED" || outcome === "BUDGET_EXHAUSTED" ? "FAILED" : "NEEDS_HUMAN",
    },
    run: {
      ...base.run,
      state: !finished ? "EXECUTING" : outcome === "VERIFIED" || outcome === "NO_DEFECT_FOUND" || outcome === "DUPLICATE" ? "PASSED" : outcome === "NEEDS_CLARIFICATION" ? "CANCELLED" : "FAILED",
      taskIds: tasks.map((task) => task.id),
    },
    tasks,
    evidence: [...base.evidence.filter((item) => item.type === "TASK_GRAPH"), ...executorEvidence],
    verifierResult: execution.result?.verifier?.verdict === "VERIFIED" ? "PASSED" : "FAILED",
  };
}

function requireAuthorization(principal: AuthenticatedPrincipal, action: AuthAction, kind: ResourceKind, resourceId: string, projectId: BuntyId<"PRJ">): void {
  const decision = new AuthorizationEngine().evaluate(principal, {
    action,
    resource: { kind, resourceId, tenantId: principal.scope.tenantId, projectId, sensitivity: "INTERNAL" },
  });
  if (decision.decision !== "ALLOW") throw new Error(`Not authorized: ${decision.reason}`);
}

function gatedSnapshot(snapshot: Phase1RunSnapshot, runState: "WAITING_FOR_APPROVAL" | "CANCELLED"): Phase1RunSnapshot {
  const planningTitles = ["compile", "create context", "plan"];
  const isPlanning = (task: TaskRecord) => planningTitles.some((title) => task.title.toLowerCase().includes(title));
  return {
    ...snapshot,
    goal: { ...snapshot.goal, state: runState === "CANCELLED" ? "CLOSED" : "AUTHORIZATION_REQUIRED" },
    run: { ...snapshot.run, state: runState },
    tasks: snapshot.tasks.map((task) => (isPlanning(task) ? task : { ...task, state: runState === "CANCELLED" ? "SKIPPED" : "BLOCKED" })),
    evidence: snapshot.evidence.filter((item) => item.type === "TASK_GRAPH"),
    processEvents: snapshot.processEvents.slice(0, 3),
    auditEvents: snapshot.auditEvents.slice(0, 2),
    verifierResult: "FAILED",
  };
}

export function inferCommandMode(command: string, requestedMode?: CommandMode): CommandMode {
  if (requestedMode) return requestedMode;
  const text = command.toLowerCase();
  if (/\b(plan|proposal|steps|approach)\b/.test(text)) return "PLAN";
  if (/\b(fix|implement|change|update|run|verify|repair)\b/.test(text)) return "EXECUTE";
  if (/\b(check|inspect|find|identify|diagnose|compare|audit)\b/.test(text)) return "INSPECT";
  return "ASK";
}

export function lookupRecord(id: string, records: readonly RecordDetail[], principal?: AuthenticatedPrincipal): RecordDetail | undefined {
  const record = records.find((item) => item.id === id);
  if (!record) return undefined;
  if (!principal || record.authorization === "AUTHORIZED") return record;
  return undefined;
}

export function routeKindForId(id: string): RecordRouteKind | undefined {
  return recordRouteByPrefix[id.split("-")[0] ?? ""];
}

export function recordPath(id: string): string | undefined {
  const kind = routeKindForId(id);
  return kind ? `/${kind}/${encodeURIComponent(id)}` : undefined;
}

function resolveProject(projectId: string, root: string): RegisteredProject {
  const project = getRegisteredProjects(root).find((item) => item.id === projectId) ??
    (projectId === "PRJ-BUNTY" ? registeredProject(canonicalEngineeringProject(projectId, root)) : undefined);
  if (!project) throw new Error("Project is not registered or authorized for BUNTY mission execution.");
  const workspace = normalize(project.workspace);
  const rootPath = normalize(resolve(root));
  if (!workspace.startsWith(rootPath)) {
    throw new Error("Registered project workspace escapes the authoritative BUNTY root.");
  }
  return project;
}

function buildUnderstanding(command: string, mode: CommandMode, project: RegisteredProject): MissionUnderstanding {
  const positiveText = stripNegativeConstraints(command);
  const category = classifyRiskCategory(positiveText, mode);
  const hasBlockedRisk = category !== "READ" && category !== "REVERSIBLE_WRITE";
  const approvalRequirements = hasBlockedRisk
    ? [`${category} is outside this Mission UX runtime and requires a different explicit capability.`]
    : mode === "EXECUTE"
      ? ["Local reversible source-code modification requires human approval before execution."]
      : [];
  const classification = project.executor === "ENGINEERING_EXECUTOR_V1" && mode === "EXECUTE" && !hasBlockedRisk ? classifyEngineeringMission(command) : undefined;
  return {
    project,
    title: missionTitle(command, mode, project, classification),
    goal: command,
    allowedActions: mode === "EXECUTE" ? project.allowedOperations : ["read authorized records", "explain current state", "produce a plan"],
    restrictedActions: project.restrictedOperations,
    requestedCapabilities: mode === "EXECUTE" ? ["REVERSIBLE_WRITE"] : ["READ"],
    restrictedCapabilities: ["DESTRUCTIVE", "EXTERNAL_COMMUNICATION"],
    risk: hasBlockedRisk ? "HIGH" : mode === "EXECUTE" ? "MEDIUM" : "LOW",
    riskCategory: category,
    riskReason: riskReason(category, mode),
    approvalRequirements,
    ...(classification ? { missionType: classification.type, missionFlow: classification.flow } : {}),
    ...(classification?.clarification ? { clarification: classification.clarification } : {}),
  };
}

const stageEvidenceTypes: Readonly<Record<ExecutorStageName, EvidenceRecord["type"]>> = {
  INSPECTING_REPOSITORY: "INSPECTION",
  REPRODUCING_PROBLEM: "REPRODUCTION",
  ANALYZING_ROOT_CAUSE: "ROOT_CAUSE",
  APPLYING_PATCH: "CODE_CHANGE",
  TESTING: "BUILD_TEST",
  VERIFYING: "VERIFIER",
};

function buildMissionStages(snapshot: Phase1RunSnapshot, understanding: MissionUnderstanding, approval?: MissionApproval, execution?: MissionExecution): readonly MissionStage[] {
  const byTitle = (match: string): TaskRecord | undefined => snapshot.tasks.find((task) => task.title.toLowerCase().includes(match));
  const evidenceByType = (type: EvidenceRecord["type"]): EvidenceRecord | undefined => snapshot.evidence.find((item) => item.type === type);
  const waiting = approval?.state === "REQUESTED";
  const deniedOrCancelled = approval?.state === "DENIED" || approval?.state === "CANCELLED";
  const blocked = waiting || deniedOrCancelled || approval?.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY";
  const approvalState: MissionStageState = deniedOrCancelled ? "FAILED" : waiting ? "WAITING_FOR_APPROVAL" : approval ? "PASSED" : understanding.clarification ? "FAILED" : "SKIPPED";
  const approvalSummary =
    approval?.state === "GRANTED"
      ? "Human approval granted for local reversible code change."
      : approval?.state === "DENIED"
        ? "Approval rejected; execution remains stopped."
        : approval?.state === "CANCELLED"
          ? "Mission cancelled before code execution."
          : approval
            ? "No code has been changed yet. Local reversible write approval is required."
            : understanding.clarification
              ? `Clarification required before approval: ${understanding.clarification}`
            : "No approval was required for this read-only request.";
  const leading = [
    stage("Understanding", "PASSED", byTitle("compile"), evidenceByType("TASK_GRAPH"), "Command resolved into authenticated BUNTY goal and project scope."),
    stage("Planning", "PASSED", byTitle("plan"), evidenceByType("TASK_GRAPH"), "Dependency-aware task graph is present."),
    stage("Approval required", approvalState, byTitle("create context"), evidenceByType("SECURITY"), approvalSummary),
  ];

  if (understanding.project.executor === "ENGINEERING_EXECUTOR_V1") {
    return [
      ...leading,
      ...executorStageOrder.map((stageName) => {
        const state = execution?.stageStates[stageName];
        const mapped: MissionStageState = state ?? (blocked || !execution ? "NOT_STARTED" : execution.result || execution.recovery ? "SKIPPED" : "NOT_STARTED");
        const summary = execution?.stageDetails[stageName] ?? (blocked ? "Waiting for approval; nothing has run." : execution?.result || execution?.recovery ? "Not needed for this outcome." : execution ? "Queued." : "Only EXECUTE missions run the engineering executor.");
        const task = snapshot.tasks.find((item) => item.id === executorTaskId(snapshot.run.id, stageName));
        return stage(stageLabelsFor(execution?.flow ?? understanding.missionFlow)[stageName], mapped, task, evidenceByType(stageEvidenceTypes[stageName]), summary);
      }),
    ];
  }

  const notImplemented = "Real code execution is not implemented for this project; no code was changed.";
  return [
    ...leading,
    stage("Executing", blocked ? "NOT_STARTED" : "SKIPPED", byTitle("sandbox change"), undefined, blocked ? "Execution has not started." : notImplemented),
    stage("Testing", blocked ? "NOT_STARTED" : "SKIPPED", byTitle("qa browser"), undefined, blocked ? "Tests are not started." : "No tests were run for this mission."),
    stage("Verification", blocked ? "NOT_STARTED" : "SKIPPED", byTitle("security verifier"), undefined, blocked ? "Verification is waiting for execution." : "Mission outcome is not verified; only the runtime path completed."),
  ];
}

function stage(label: string, state: MissionStageState, task: TaskRecord | undefined, evidence: EvidenceRecord | undefined, summary: string): MissionStage {
  return {
    label,
    state,
    ...(task ? { taskId: task.id } : {}),
    ...(evidence ? { evidenceId: evidence.id } : {}),
    summary,
  };
}

function missionStatus(snapshot: Phase1RunSnapshot, understanding: MissionUnderstanding, approval?: MissionApproval): MissionLifecycleState {
  if (understanding.clarification) return "NEEDS_CLARIFICATION";
  if (approval?.state === "REQUESTED") return "WAITING_FOR_APPROVAL";
  if (approval?.state === "DENIED" || approval?.state === "CANCELLED") return "CANCELLED";
  if (approval?.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY") return "WAITING_FOR_APPROVAL";
  return snapshot.run.state === "FAILED" ? "FAILED" : "EXECUTION_NOT_IMPLEMENTED";
}

function buildMissionEvents(snapshot: Phase1RunSnapshot, stages: readonly MissionStage[], startedAt: string): readonly MissionEvent[] {
  return stages.map((stageItem, index) => ({
    eventId: createBuntyId("EVT", `${index}:${stageItem.label}:${stageItem.state}:${snapshot.run.id}`),
    runId: snapshot.run.id,
    ...(stageItem.taskId ? { taskId: stageItem.taskId } : {}),
    traceId: snapshot.run.traceId,
    timestamp: new Date(Date.parse(startedAt) + index * 1000).toISOString(),
    type: `MISSION_${stageItem.label.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`,
    state: stageItem.state,
    detail: stageItem.summary,
  }));
}

function buildRecordDetails(snapshot: Phase1RunSnapshot, principal: AuthenticatedPrincipal, currentApproval?: MissionApproval, execution?: MissionExecution): readonly RecordDetail[] {
  const base = buildBaseRecordDetails(snapshot, principal, currentApproval);
  const result = execution?.result;
  if (!result) return base;
  const runId = snapshot.run.id;
  const traceId = snapshot.run.traceId;
  const projectId = snapshot.run.projectId;
  const detailedEvidence = new Map<string, readonly (readonly [string, string])[]>();
  const tests = [...(result.reproduction ? [result.reproduction] : []), ...result.testsRun];
  for (const test of tests) {
    detailedEvidence.set(test.testId, [
      ["Command", test.command],
      ["Exit code", String(test.exitCode)],
      ["Duration", `${test.durationMs} ms`],
      ["Tests", test.tests === undefined ? "NOT_REPORTED" : `${test.tests} total, ${test.pass ?? 0} pass, ${test.fail ?? 0} fail`],
      ["Failing tests", test.failingTests.join("; ") || "NONE"],
      ["Isolation", test.isolation],
      ["Output excerpt", test.outputExcerpt],
    ]);
  }
  if (result.verifier) {
    detailedEvidence.set(result.verifier.evidenceId, [
      ["Verdict", result.verifier.verdict],
      ["Claim", result.verifier.claim],
      ...result.verifier.checks.map((check) => [check.name, `${check.passed ? "PASS" : "FAIL"} — ${check.detail}`] as const),
    ]);
  }
  const records = base.map((record) => {
    const extra = detailedEvidence.get(record.id);
    return extra ? { ...record, fields: [...record.fields, ...extra.map(([label, value]) => ({ label, value }))] } : record;
  });
  for (const file of result.filesChanged) {
    records.push(
      authorizeRecord(principal, "ARTIFACT_READ", "ARTIFACT", file.fileId, "files", "MODIFIED", `${file.path}: ${file.reason}`, projectId, runId, traceId, [executorTaskId(runId, "APPLYING_PATCH")], [], result.evidence.filter((item) => item.refs.includes(file.fileId)).map((item) => item.id), [
        ["Path", file.path],
        ["Reason", file.reason],
        ["Lines", `+${file.additions} / -${file.deletions}`],
        ["Worktree branch", result.workspace?.branch ?? "NOT_REPORTED"],
        ["Source commit", result.workspace?.sourceCommit ?? "NOT_REPORTED"],
      ], principal.userId),
    );
  }
  if (result.rootCause) {
    const finding = result.rootCause;
    records.push(
      authorizeRecord(principal, "EVIDENCE_READ", "EVIDENCE", finding.findingId, "findings", finding.status, finding.summary, projectId, runId, traceId, [executorTaskId(runId, "ANALYZING_ROOT_CAUSE")], [], finding.supportingEvidenceIds, [
        ["Affected files", finding.affectedFiles.join(", ") || "NONE"],
        ["Reasoning", finding.reasoning],
        ["Confidence", finding.confidence.toFixed(2)],
        ["Status", finding.status],
      ], principal.userId),
    );
  }
  for (const toolId of [...new Set(result.tools.map((tool) => tool.toolId))]) {
    const calls = result.tools.filter((tool) => tool.toolId === toolId);
    if (records.some((record) => record.id === toolId)) continue;
    records.push(
      authorizeRecord(principal, "ARTIFACT_READ", "TOOL", toolId, "tools", calls.every((call) => call.allowed) ? "ALLOWED" : "PARTIALLY_DENIED", `Executor tool used ${calls.length} time(s) in ${runId}`, projectId, runId, traceId, [runId], [], [], [
        ["Scope", calls[0]?.scope ?? "NOT_REPORTED"],
        ["Allowed calls", String(calls.filter((call) => call.allowed).length)],
        ["Denied calls", String(calls.filter((call) => !call.allowed).length)],
        ["Recent", calls.slice(-5).map((call) => `${call.allowed ? "ALLOW" : "DENY"} ${call.summary}`).join("; ")],
      ]),
    );
  }
  return records;
}

function buildBaseRecordDetails(snapshot: Phase1RunSnapshot, principal: AuthenticatedPrincipal, currentApproval?: MissionApproval): RecordDetail[] {
  const records: RecordDetail[] = [
    authorizeRecord(principal, "GOAL_READ", "GOAL", snapshot.goal.id, "goals", snapshot.goal.state, snapshot.goal.command, snapshot.goal.projectId, snapshot.run.id, snapshot.run.traceId, [], [snapshot.run.id], snapshot.goal.requirements.map((item) => item.id), [
      ["Owner", snapshot.goal.ownerUserId ?? principal.userId],
      ["Requirements", snapshot.goal.requirements.map((item) => item.id).join(", ")],
    ]),
    authorizeRecord(principal, "RUN_READ", "RUN", snapshot.run.id, "runs", snapshot.run.state, `Run for ${snapshot.goal.id}`, snapshot.run.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.goal.id], snapshot.run.taskIds, [snapshot.context.id, ...snapshot.evidence.map((item) => item.id)], [
      ["Goal", snapshot.run.goalId],
      ["Tasks", snapshot.run.taskIds.join(", ")],
    ]),
    authorizeRecord(principal, "TRACE_READ", "TRACE", snapshot.run.traceId, "traces", snapshot.run.state, `Trace for ${snapshot.run.id}`, snapshot.run.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], snapshot.processEvents.map((item) => item.id), [...snapshot.evidence.map((item) => item.id), ...snapshot.auditEvents.map((item) => item.id)], [
      ["Run", snapshot.run.id],
      ["Audit events", String(snapshot.auditEvents.length)],
      ["Process events", String(snapshot.processEvents.length)],
    ]),
    authorizeRecord(principal, "CONTEXT_READ", "CONTEXT", snapshot.context.id, "context", "RECORDED", `Context for ${snapshot.goal.id}`, snapshot.context.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.goal.id], snapshot.context.items.map((item) => item.sourceId), snapshot.evidence.map((item) => item.id), [
      ["Token budget", String(snapshot.context.tokenBudget)],
      ["Items", snapshot.context.items.map((item) => `${item.sourceId}:${item.trust}`).join(", ")],
    ]),
  ];

  records.push(
    ...snapshot.tasks.map((task) =>
      authorizeRecord(principal, "TASK_READ", "TASK", task.id, "tasks", task.state, task.title, task.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id, ...task.dependsOn], [], snapshot.evidence.filter((item) => item.refs.includes(task.id)).map((item) => item.id), [
        ["Owner agent", task.ownerAgent],
        ["Depends on", task.dependsOn.join(", ") || "EMPTY"],
      ]),
    ),
  );

  records.push(
    ...snapshot.evidence.map((item) =>
      authorizeRecord(principal, "EVIDENCE_READ", "EVIDENCE", item.id, "evidence", "RECORDED", item.summary, item.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], item.refs, item.refs, [
        ["Type", item.type],
        ["Title", item.title],
        ["Refs", item.refs.join(", ")],
      ], item.ownerUserId),
    ),
  );

  const currentApprovalRecord = currentApproval ? approvalRecordFromMission(currentApproval, principal) : undefined;
  records.push(
    ...(currentApprovalRecord ? [currentApprovalRecord] : []),
    ...snapshot.approvals.map((item) =>
      authorizeRecord(principal, "APPROVAL_READ", "APPROVAL", item.id, "approvals", item.state, `Standing ${item.approver.toLowerCase()} approval for ${item.actionClass} on ${item.scope}; not the current mission approval`, item.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], [], [item.scope], [
        ["Approval group", "HISTORICAL / OTHER"],
        ["Action class", item.actionClass],
        ["Scope", item.scope],
        ["Approver", item.approver],
      ]),
    ),
  );

  return records;
}

function buildCurrentApproval(snapshot: Phase1RunSnapshot, understanding: MissionUnderstanding, requestedAt: string): MissionApproval | undefined {
  if (understanding.approvalRequirements.length === 0) return undefined;
  return {
    id: createBuntyId("APP", `mission:${snapshot.run.id}:${understanding.riskCategory}:${understanding.project.id}`),
    runId: snapshot.run.id,
    traceId: snapshot.run.traceId,
    projectId: understanding.project.id,
    state: "REQUESTED",
    actionClass: understanding.riskCategory === "REVERSIBLE_WRITE" ? "REVERSIBLE_WRITE" : "EXTERNAL_COMMUNICATION",
    scope: understanding.project.id,
    requestedAction:
      understanding.riskCategory !== "REVERSIBLE_WRITE"
        ? `Requested ${understanding.riskCategory} capability.`
        : understanding.project.executor === "ENGINEERING_EXECUTOR_V1"
          ? `Modify source files in an isolated Git worktree of ${understanding.project.name}.`
          : "Modify source files inside the authorized BUNTY project workspace.",
    capability: understanding.riskCategory,
    reason: understanding.riskCategory === "REVERSIBLE_WRITE" ? "Source-code modification is required to continue." : understanding.riskReason,
    restrictions: ["No deployment", "No external communication", "No other project access", "No security-policy modification"],
    requestedAt,
    policyDecision: understanding.riskCategory === "REVERSIBLE_WRITE" ? "REQUIRES_HUMAN_APPROVAL" : "BLOCKED_UNSUPPORTED_CAPABILITY",
  };
}

function approvalRecordFromMission(approval: MissionApproval, principal: AuthenticatedPrincipal): RecordDetail {
  return authorizeRecord(principal, "APPROVAL_READ", "APPROVAL", approval.id, "approvals", approval.state, `Current mission approval: ${approval.requestedAction}`, approval.projectId, approval.runId, approval.traceId, [approval.runId], [], [approval.scope], [
    ["Approval group", "CURRENT MISSION"],
    ["Action class", approval.actionClass],
    ["Scope", approval.scope],
    ["Capability", approval.capability],
    ["Reason", approval.reason],
    ["Restrictions", approval.restrictions.join("; ")],
    ["Policy decision", approval.policyDecision],
    ["Requested at", approval.requestedAt],
    ["Decided at", approval.decidedAt ?? "PENDING"],
    ["Decided by", approval.decidedBy ?? "PENDING"],
  ]);
}

function decideApproval(approval: MissionApproval, state: MissionApproval["state"], decidedBy: BuntyId<"USR">, decidedAt: string): MissionApproval {
  return { ...approval, state, decidedAt, decidedBy };
}

function withMissionDecision(
  result: MissionControlResult,
  snapshot: Phase1RunSnapshot,
  approval: MissionApproval | undefined,
  status: MissionLifecycleState,
  eventType: string,
  eventDetail: string,
  decidedAt: string,
  principal: AuthenticatedPrincipal,
  extras: { readonly runtimePathVerified: boolean; readonly missionOutcomeVerified: boolean; readonly execution?: MissionExecution } = { runtimePathVerified: false, missionOutcomeVerified: false },
): MissionControlResult {
  const stages = buildMissionStages(snapshot, result.understanding, approval, extras.execution);
  const decisionEvent: MissionEvent = {
    eventId: createBuntyId("EVT", `${result.mission.runId}:${approval?.id ?? "cancel"}:${eventType}:${decidedAt}`),
    runId: result.mission.runId,
    traceId: result.mission.traceId,
    timestamp: decidedAt,
    type: eventType,
    state: status,
    detail: eventDetail,
  };
  const stageEvents: MissionEvent[] = stages
    .filter((stageItem) => result.stages.find((previous) => previous.label === stageItem.label)?.state !== stageItem.state)
    .map((stageItem, index) => ({
      eventId: createBuntyId("EVT", `${result.mission.runId}:${eventType}:${stageItem.label}:${stageItem.state}`),
      runId: result.mission.runId,
      ...(stageItem.taskId ? { taskId: stageItem.taskId } : {}),
      traceId: result.mission.traceId,
      timestamp: new Date(Date.parse(decidedAt) + (index + 1) * 1000).toISOString(),
      type: `MISSION_${stageItem.label.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`,
      state: stageItem.state,
      detail: stageItem.summary,
    }));
  const records = buildRecordDetails(snapshot, principal, approval, extras.execution);
  return {
    ...result,
    ...(approval ? { currentApproval: approval } : {}),
    ...(extras.execution ? { execution: extras.execution } : {}),
    mission: {
      ...result.mission,
      status,
      currentStage: stages.find((stageItem) => stageItem.state === "RUNNING" || stageItem.state === "WAITING_FOR_APPROVAL")?.label ?? stages.at(-1)?.label ?? result.mission.currentStage,
      verifierResult: "NOT_RUN",
      runtimePathVerified: extras.runtimePathVerified,
      missionOutcomeVerified: extras.missionOutcomeVerified,
    },
    stages,
    events: [...result.events, decisionEvent, ...stageEvents],
    records,
    snapshot,
  };
}

function stripNegativeConstraints(command: string): string {
  return command
    .replace(/\bdo not\b[^.!\n]*(?:[.!\n]|$)/gi, " ")
    .replace(/\bdon't\b[^.!\n]*(?:[.!\n]|$)/gi, " ")
    .replace(/\bmust not\b[^.!\n]*(?:[.!\n]|$)/gi, " ")
    .replace(/\bno\s+(deployment|external communication|external messages|other project access|security-policy changes|security policy changes|voice|camera|whatsapp|email|media)\b/gi, " ");
}

function classifyRiskCategory(text: string, mode: CommandMode): MissionUnderstanding["riskCategory"] {
  if (/\b(camera|microphone|physical|robot|hardware)\b/i.test(text)) return "PHYSICAL";
  if (/\b(payment|bank|invoice|purchase|charge|financial)\b/i.test(text)) return "FINANCIAL";
  if (/\b(delete|destroy|wipe|drop database|remove all|reset --hard)\b/i.test(text)) return "DESTRUCTIVE";
  if (/\b(email|whatsapp|send message|publish|post to|external communication)\b/i.test(text)) return "EXTERNAL_COMMUNICATION";
  if (/\b(deploy|production|security policy|admin|privilege|credential|secret)\b/i.test(text)) return "PRIVILEGED";
  return mode === "EXECUTE" ? "REVERSIBLE_WRITE" : "READ";
}

function riskReason(category: MissionUnderstanding["riskCategory"], mode: CommandMode): string {
  if (category === "READ") return "Read-only mode only needs authorized project data access.";
  if (category === "REVERSIBLE_WRITE") return "The request asks BUNTY to modify source code inside the authorized local workspace.";
  if (category === "EXTERNAL_COMMUNICATION") return "The request asks for communication outside the local workspace.";
  if (category === "PRIVILEGED") return "The request asks for deployment, production, security-policy, or credential authority.";
  if (category === "FINANCIAL") return "The request asks for a financial or payment action.";
  if (category === "DESTRUCTIVE") return "The request asks for destructive mutation.";
  return "The request asks for physical device or sensor authority.";
}

function missionTitle(command: string, mode: CommandMode, project: RegisteredProject, classification?: ReturnType<typeof classifyEngineeringMission>): string {
  const lower = command.toLowerCase();
  if (project.executor === "ENGINEERING_EXECUTOR_V1") {
    if (classification?.flow === "BOUNDED_CHANGE") {
      if (classification.clarification) return `Clarify the requested change for ${project.name}`;
      return `${missionTypeLabel(classification.type)}: ${shortIntent(classification.intent)} (${project.name})`;
    }
    if (mode === "EXECUTE" && /\b(failing test|defect|bug|fix|repair)\b/.test(lower)) return `Find and fix one reproducible defect in ${project.name}`;
    if (mode === "EXECUTE") return `Complete a controlled code mission in ${project.name}`;
    return `Inspect ${project.name}`;
  }
  if (mode === "EXECUTE" && /\b(failing test|defect|fix|repair)\b/.test(lower)) return "Find and fix one reproducible BUNTY defect";
  if (mode === "EXECUTE") return "Complete a controlled BUNTY code mission";
  if (mode === "PLAN") return "Plan the next BUNTY mission";
  if (mode === "INSPECT") return "Inspect the BUNTY workspace";
  return "Answer a BUNTY workspace question";
}

function shortIntent(intent: string): string {
  const text = intent.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
  return text.length > 70 ? `${text.slice(0, 67).trimEnd()}...` : text;
}

function authorizeRecord(
  principal: AuthenticatedPrincipal,
  action: AuthAction,
  kind: ResourceKind,
  id: string,
  routeKind: RecordRouteKind,
  status: string,
  summary: string,
  projectId: BuntyId<"PRJ"> | undefined,
  runId: BuntyId<"RUN">,
  traceId: BuntyId<"TRACE">,
  parentIds: readonly string[],
  childIds: readonly string[],
  relatedIds: readonly string[],
  fields: readonly (readonly [string, string])[],
  ownerUserId?: BuntyId<"USR">,
): RecordDetail {
  const resource: ResourceScope = {
    kind,
    resourceId: id,
    tenantId: principal.scope.tenantId,
    ...(projectId ? { projectId } : {}),
    ...(ownerUserId ? { ownerUserId } : {}),
    sensitivity: "INTERNAL",
  };
  const decision = new AuthorizationEngine().evaluate(principal, { action, resource });
  return {
    id,
    routeKind,
    type: kind,
    status,
    summary,
    ...(projectId ? { projectId } : {}),
    runId,
    traceId,
    parentIds,
    childIds,
    relatedIds,
    fields: fields.map(([label, value]) => ({ label, value })),
    authorization: decision.decision === "ALLOW" ? "AUTHORIZED" : "DENIED",
    ...(decision.decision === "ALLOW" ? {} : { denialReason: decision.reason }),
  };
}
