import { join, normalize, resolve } from "node:path";
import { BuntyCore, createDevelopmentPrincipal } from "../../domain/src/index.js";
import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import type { AuthAction, AuthenticatedPrincipal, ResourceKind, ResourceScope } from "../../contracts/src/auth.js";
import type { ApprovalRecord, EvidenceRecord, Phase1RunSnapshot, TaskRecord } from "../../contracts/src/index.js";
import type { ToolActionClass } from "../../contracts/src/tool-contracts.js";
import { AuthorizationEngine } from "../../security/src/index.js";

export type CommandMode = "ASK" | "INSPECT" | "PLAN" | "EXECUTE";
export type MissionLifecycleState =
  | "RECEIVED"
  | "UNDERSTANDING"
  | "PLANNING"
  | "READY"
  | "RUNNING"
  | "WAITING_FOR_APPROVAL"
  | "VERIFYING"
  | "VERIFIED"
  | "FAILED"
  | "INTERRUPTED"
  | "CANCELLED";
export type MissionStageState = "PASSED" | "RUNNING" | "WAITING_FOR_APPROVAL" | "FAILED" | "NOT_STARTED";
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
  | "backups";

export interface RegisteredProject {
  readonly id: BuntyId<"PRJ">;
  readonly name: string;
  readonly workspace: string;
  readonly description: string;
  readonly allowedOperations: readonly string[];
  readonly restrictedOperations: readonly string[];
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
  };
  readonly understanding: MissionUnderstanding;
  readonly currentApproval?: MissionApproval;
  readonly stages: readonly MissionStage[];
  readonly events: readonly MissionEvent[];
  readonly records: readonly RecordDetail[];
  readonly snapshot: Phase1RunSnapshot;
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
};

export function getRegisteredProjects(root = process.cwd()): readonly RegisteredProject[] {
  const workspace = resolve(root);
  return [
    {
      id: "PRJ-PHASE1000",
      name: "BUNTY Foundation Workspace",
      workspace,
      description: "Authorized local BUNTY repository for controlled Phase 1/H1 engineering missions.",
      allowedOperations: ["read repository files", "plan local work", "run local tests", "execute scoped reversible code changes through Phase 1 controls"],
      restrictedOperations: ["external communication", "desktop mouse control", "browser computer-use automation", "production deployment", "destructive filesystem changes"],
    },
  ];
}

export function submitMissionCommand(
  input: CommandSubmissionInput,
  root = process.cwd(),
  receivedAt = new Date().toISOString(),
  options: { readonly historicalReplay?: boolean } = {},
): MissionControlResult {
  if (input.userId || input.role || input.principal) {
    throw new Error("Frontend-supplied identity or role fields are not accepted.");
  }
  const project = resolveProject(input.projectId, root);
  const command = input.command.trim();
  if (command.length < 8) throw new Error("Command must describe a scoped BUNTY mission.");
  const requestedMode = input.requestedMode ?? inferCommandMode(command);
  const resolvedMode = inferCommandMode(command, requestedMode);
  const principal = resolveMissionPrincipal(project.id);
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
  };

  const runtimeSnapshot = new BuntyCore().submitCommand({ command, principal, requestedProjectId: project.id });
  const understanding = buildUnderstanding(command, resolvedMode, project);
  const currentApproval = options.historicalReplay ? undefined : buildCurrentApproval(runtimeSnapshot, understanding, receivedAt);
  const snapshot = currentApproval ? gatedSnapshot(runtimeSnapshot, "WAITING_FOR_APPROVAL") : runtimeSnapshot;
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
      currentStage: stages.find((stage) => stage.state === "RUNNING" || stage.state === "WAITING_FOR_APPROVAL")?.label ?? stages.at(-1)?.label ?? "Received",
      verifierResult: currentApproval ? "NOT_RUN" : snapshot.verifierResult,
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
  const executed = new BuntyCore().submitCommand({ command: result.contract.commandText, principal, requestedProjectId: approval.projectId });
  if (executed.run.id !== result.mission.runId || executed.run.traceId !== result.mission.traceId) {
    throw new Error("Runtime continuation produced a different run; refusing to attach it to this mission.");
  }
  const status: MissionLifecycleState = executed.verifierResult === "PASSED" ? "VERIFIED" : "FAILED";
  return withMissionDecision(result, executed, granted, status, "MISSION_APPROVED_AND_RESUMED", `Approval ${granted.id} granted by ${principal.userId} for REVERSIBLE_WRITE on ${granted.scope}; runtime resumed for ${result.mission.runId} (${result.mission.traceId}).`, decidedAt, principal);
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
  return record;
}

export function routeKindForId(id: string): RecordRouteKind | undefined {
  return recordRouteByPrefix[id.split("-")[0] ?? ""];
}

export function recordPath(id: string): string | undefined {
  const kind = routeKindForId(id);
  return kind ? `/${kind}/${encodeURIComponent(id)}` : undefined;
}

function resolveProject(projectId: string, root: string): RegisteredProject {
  const project = getRegisteredProjects(root).find((item) => item.id === projectId);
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
  return {
    project,
    title: missionTitle(command, mode),
    goal: command,
    allowedActions: mode === "EXECUTE" ? project.allowedOperations : ["read authorized records", "explain current state", "produce a plan"],
    restrictedActions: project.restrictedOperations,
    requestedCapabilities: mode === "EXECUTE" ? ["REVERSIBLE_WRITE"] : ["READ"],
    restrictedCapabilities: ["DESTRUCTIVE", "EXTERNAL_COMMUNICATION"],
    risk: hasBlockedRisk ? "HIGH" : mode === "EXECUTE" ? "MEDIUM" : "LOW",
    riskCategory: category,
    riskReason: riskReason(category, mode),
    approvalRequirements,
  };
}

function buildMissionStages(snapshot: Phase1RunSnapshot, understanding: MissionUnderstanding, approval?: MissionApproval): readonly MissionStage[] {
  const byTitle = (match: string): TaskRecord | undefined => snapshot.tasks.find((task) => task.title.toLowerCase().includes(match));
  const evidenceByType = (type: EvidenceRecord["type"]): EvidenceRecord | undefined => snapshot.evidence.find((item) => item.type === type);
  const waiting = approval?.state === "REQUESTED";
  const deniedOrCancelled = approval?.state === "DENIED" || approval?.state === "CANCELLED";
  const blocked = waiting || deniedOrCancelled || approval?.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY";
  const approvalState: MissionStageState = deniedOrCancelled ? "FAILED" : waiting ? "WAITING_FOR_APPROVAL" : "PASSED";
  const afterApprovalState: MissionStageState = blocked ? "NOT_STARTED" : "PASSED";
  return [
    stage("Understanding", "PASSED", byTitle("compile"), evidenceByType("TASK_GRAPH"), "Command resolved into authenticated BUNTY goal and project scope."),
    stage("Planning", "PASSED", byTitle("plan"), evidenceByType("TASK_GRAPH"), "Dependency-aware Phase 1 task graph is present."),
    stage("Approval required", approvalState, byTitle("create context"), evidenceByType("SECURITY"), approval?.state === "GRANTED" ? "Human approval granted for local reversible code change." : approval?.state === "DENIED" ? "Approval rejected; execution remains stopped." : approval?.state === "CANCELLED" ? "Mission cancelled before code execution." : "No code has been changed yet. Local reversible write approval is required."),
    stage("Executing", afterApprovalState, byTitle("sandbox change"), evidenceByType("CODE_CHANGE"), blocked ? "Execution has not started." : "Controlled Phase 1 execution path completed."),
    stage("Testing", afterApprovalState, byTitle("qa browser"), evidenceByType("BUILD_TEST"), blocked ? "Tests are not started." : "Build/test/QA evidence is linked."),
    stage("Verification", blocked ? "NOT_STARTED" : snapshot.verifierResult === "PASSED" ? "PASSED" : "FAILED", byTitle("security verifier"), evidenceByType("VERIFIER"), blocked ? "Verification is waiting for execution." : `Verifier result: ${snapshot.verifierResult}.`),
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
  if (approval?.state === "REQUESTED") return "WAITING_FOR_APPROVAL";
  if (approval?.state === "DENIED" || approval?.state === "CANCELLED") return "CANCELLED";
  if (approval?.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY") return "WAITING_FOR_APPROVAL";
  if (snapshot.verifierResult === "PASSED") return "VERIFIED";
  return "FAILED";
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

function buildRecordDetails(snapshot: Phase1RunSnapshot, principal: AuthenticatedPrincipal, currentApproval?: MissionApproval): readonly RecordDetail[] {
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
    requestedAction: understanding.riskCategory === "REVERSIBLE_WRITE" ? "Modify source files inside the authorized BUNTY project workspace." : `Requested ${understanding.riskCategory} capability.`,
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
): MissionControlResult {
  const stages = buildMissionStages(snapshot, result.understanding, approval);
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
  const records = buildRecordDetails(snapshot, principal, approval);
  return {
    ...result,
    ...(approval ? { currentApproval: approval } : {}),
    mission: {
      ...result.mission,
      status,
      currentStage: stages.find((stageItem) => stageItem.state === "RUNNING" || stageItem.state === "WAITING_FOR_APPROVAL")?.label ?? stages.at(-1)?.label ?? result.mission.currentStage,
      verifierResult: status === "VERIFIED" || status === "FAILED" ? snapshot.verifierResult : "NOT_RUN",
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

function missionTitle(command: string, mode: CommandMode): string {
  const lower = command.toLowerCase();
  if (mode === "EXECUTE" && /\b(failing test|defect|fix|repair)\b/.test(lower)) return "Find and fix one reproducible BUNTY defect";
  if (mode === "EXECUTE") return "Complete a controlled BUNTY code mission";
  if (mode === "PLAN") return "Plan the next BUNTY mission";
  if (mode === "INSPECT") return "Inspect the BUNTY workspace";
  return "Answer a BUNTY workspace question";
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
