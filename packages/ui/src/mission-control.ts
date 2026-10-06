import { join, normalize, resolve } from "node:path";
import { BuntyCore, createDevelopmentPrincipal } from "../../domain/src/index.js";
import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import type { AuthAction, AuthenticatedPrincipal, ResourceKind, ResourceScope } from "../../contracts/src/auth.js";
import type { EvidenceRecord, Phase1RunSnapshot, TaskRecord } from "../../contracts/src/index.js";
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
  readonly allowedActions: readonly string[];
  readonly restrictedActions: readonly string[];
  readonly risk: "LOW" | "MEDIUM" | "HIGH";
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
  readonly stages: readonly MissionStage[];
  readonly events: readonly MissionEvent[];
  readonly records: readonly RecordDetail[];
  readonly snapshot: Phase1RunSnapshot;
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

export function submitMissionCommand(input: CommandSubmissionInput, root = process.cwd(), receivedAt = new Date().toISOString()): MissionControlResult {
  if (input.userId || input.role || input.principal) {
    throw new Error("Frontend-supplied identity or role fields are not accepted.");
  }
  const project = resolveProject(input.projectId, root);
  const command = input.command.trim();
  if (command.length < 8) throw new Error("Command must describe a scoped BUNTY mission.");
  const requestedMode = input.requestedMode ?? inferCommandMode(command);
  const resolvedMode = inferCommandMode(command, requestedMode);
  const principal = createDevelopmentPrincipal({
    userId: "USR-DEVELOPMENT",
    scope: { tenantId: "ORG-DEVELOPMENT", projectIds: [project.id] },
    roles: ["DEVELOPER"],
  });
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

  const snapshot = new BuntyCore().submitCommand({ command, principal, requestedProjectId: project.id });
  const understanding = buildUnderstanding(command, resolvedMode, project);
  const stages = buildMissionStages(snapshot, understanding);
  const status = missionStatus(snapshot, understanding);
  const events = buildMissionEvents(snapshot, stages, receivedAt);
  const records = buildRecordDetails(snapshot, principal);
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
      verifierResult: snapshot.verifierResult,
    },
    understanding,
    stages,
    events,
    records,
    snapshot,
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
  const hasExternalRisk = /\b(send|email|whatsapp|publish|deploy|production|live|delete|destroy|payment|camera|voice|youtube|spotify)\b/i.test(command);
  const approvalRequirements = hasExternalRisk
    ? ["High-risk or unsupported external/destructive action is blocked until explicit approved capability exists."]
    : mode === "EXECUTE"
      ? ["Reversible local engineering writes use existing Phase 1 policy approval only."]
      : [];
  return {
    project,
    goal: command,
    allowedActions: mode === "EXECUTE" ? project.allowedOperations : ["read authorized records", "explain current state", "produce a plan"],
    restrictedActions: project.restrictedOperations,
    risk: hasExternalRisk ? "HIGH" : mode === "EXECUTE" ? "MEDIUM" : "LOW",
    approvalRequirements,
  };
}

function buildMissionStages(snapshot: Phase1RunSnapshot, understanding: MissionUnderstanding): readonly MissionStage[] {
  const byTitle = (match: string): TaskRecord | undefined => snapshot.tasks.find((task) => task.title.toLowerCase().includes(match));
  const evidenceByType = (type: EvidenceRecord["type"]): EvidenceRecord | undefined => snapshot.evidence.find((item) => item.type === type);
  const blocked = understanding.risk === "HIGH";
  return [
    stage("Understanding", "PASSED", byTitle("compile"), evidenceByType("TASK_GRAPH"), "Command resolved into authenticated BUNTY goal and project scope."),
    stage("Planning", "PASSED", byTitle("plan"), evidenceByType("TASK_GRAPH"), "Dependency-aware Phase 1 task graph is present."),
    stage("Ready", blocked ? "WAITING_FOR_APPROVAL" : "PASSED", byTitle("create context"), evidenceByType("SECURITY"), blocked ? "Unsupported external/destructive action requires separate approval/capability." : "Mission is ready under local controlled scope."),
    stage("Executing", blocked ? "NOT_STARTED" : "PASSED", byTitle("sandbox change"), evidenceByType("CODE_CHANGE"), blocked ? "Execution is not started." : "Controlled Phase 1 execution path completed."),
    stage("Testing", blocked ? "NOT_STARTED" : "PASSED", byTitle("qa browser"), evidenceByType("BUILD_TEST"), blocked ? "Tests are not started." : "Build/test/QA evidence is linked."),
    stage("Verification", blocked ? "NOT_STARTED" : snapshot.verifierResult === "PASSED" ? "PASSED" : "FAILED", byTitle("security verifier"), evidenceByType("VERIFIER"), `Verifier result: ${snapshot.verifierResult}.`),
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

function missionStatus(snapshot: Phase1RunSnapshot, understanding: MissionUnderstanding): MissionLifecycleState {
  if (understanding.risk === "HIGH") return "WAITING_FOR_APPROVAL";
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

function buildRecordDetails(snapshot: Phase1RunSnapshot, principal: AuthenticatedPrincipal): readonly RecordDetail[] {
  const records: RecordDetail[] = [
    authorizeRecord(principal, "GOAL_READ", "GOAL", snapshot.goal.id, "goals", snapshot.goal.state, snapshot.goal.command, snapshot.goal.projectId, snapshot.run.id, snapshot.run.traceId, [], [snapshot.run.id], snapshot.goal.requirements.map((item) => item.id), [
      ["Owner", snapshot.goal.ownerUserId ?? principal.userId],
      ["Requirements", snapshot.goal.requirements.map((item) => item.id).join(", ")],
    ]),
    authorizeRecord(principal, "RUN_READ", "RUN", snapshot.run.id, "runs", snapshot.run.state, `Run for ${snapshot.goal.id}`, snapshot.run.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.goal.id], snapshot.run.taskIds, [snapshot.context.id, ...snapshot.evidence.map((item) => item.id)], [
      ["Goal", snapshot.run.goalId],
      ["Tasks", snapshot.run.taskIds.join(", ")],
    ]),
    authorizeRecord(principal, "TRACE_READ", "TRACE", snapshot.run.traceId, "traces", snapshot.run.state, `Trace for ${snapshot.run.id}`, snapshot.run.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], snapshot.processEvents.map((item) => item.id), snapshot.auditEvents.map((item) => item.id), [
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

  records.push(
    ...snapshot.approvals.map((item) =>
      authorizeRecord(principal, "APPROVAL_READ", "APPROVAL", item.id, "approvals", item.state, `Approval for ${item.actionClass}`, item.projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], [], [item.scope], [
        ["Action class", item.actionClass],
        ["Scope", item.scope],
        ["Approver", item.approver],
      ]),
    ),
  );

  return records;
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
