import type { AuthAction, AuthenticatedPrincipal, AuthorizationResult, ResourceKind, ResourceScope } from "../../contracts/src/auth.js";
import type { BuntyId } from "../../contracts/src/ids.js";
import { createDevelopmentPrincipal } from "../../domain/src/index.js";
import {
  AuthorizationEngine,
  resolveRequestPrincipal,
  unauthenticatedAuditEvent,
  type AuthAuditChannel,
  type AuthAuditSink,
  type RequestAuthConfig,
  type RequestHeaderSource,
} from "../../security/src/index.js";
import { applyMissionAction, getRegisteredProjects, submitMissionCommand, type MissionControlResult, type RecordDetail } from "./mission-control.js";

export const systemReadModelTenantId: BuntyId<"ORG"> = "ORG-DEVELOPMENT";

export interface MissionStorePort {
  remember(result: MissionControlResult): Promise<MissionControlResult>;
  read(runId: string): Promise<MissionControlResult | undefined>;
  findByRecordId(recordId: string): Promise<MissionControlResult | undefined>;
  recent(): Promise<readonly MissionControlResult[]>;
  update(runId: string, updater: (mission: MissionControlResult) => MissionControlResult): Promise<MissionControlResult | undefined>;
}

export interface MissionHttpContext {
  readonly headers: RequestHeaderSource;
  readonly auth: RequestAuthConfig;
  readonly audit: AuthAuditSink;
  readonly store: MissionStorePort;
  readonly root: string;
  readonly now?: () => string;
  readonly missionNonce?: () => string;
}

export interface MissionHttpResponse {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
  readonly mission?: MissionControlResult;
}

export type RequestPrincipalResult =
  | { readonly ok: true; readonly principal: AuthenticatedPrincipal }
  | { readonly ok: false; readonly response: MissionHttpResponse };

export function createLocalDevelopmentPrincipal(root = process.cwd()): AuthenticatedPrincipal {
  const projectIds = [...new Set([...getRegisteredProjects(root).map((project) => project.id), "PRJ-BUNTY"])] as AuthenticatedPrincipal["scope"]["projectIds"];
  return createDevelopmentPrincipal({
    userId: "USR-DEVELOPMENT",
    roles: ["OWNER", "DEVELOPER", "REVIEWER"],
    scope: { tenantId: systemReadModelTenantId, projectIds },
  });
}

export function authenticateRequest(
  context: Pick<MissionHttpContext, "headers" | "auth" | "audit">,
  action: AuthAction,
  kind: ResourceKind,
  channel: AuthAuditChannel,
  resourceId?: string,
): RequestPrincipalResult {
  const result = resolveRequestPrincipal(context.headers, context.auth);
  if (result.authenticated && result.principal) return { ok: true, principal: result.principal };
  context.audit.record(unauthenticatedAuditEvent(action, kind, result.reason, resourceId), channel);
  return { ok: false, response: { status: 401, body: { status: "UNAUTHENTICATED", reason: result.reason } } };
}

export function missionResource(mission: MissionControlResult, kind: ResourceKind, resourceId: string, ownerScoped: boolean): ResourceScope {
  return {
    kind,
    resourceId,
    tenantId: mission.contract.tenantId,
    projectId: mission.contract.projectId,
    ...(ownerScoped ? { ownerUserId: mission.contract.principalUserId } : {}),
    sensitivity: "INTERNAL",
  };
}

export function authorizeMissionView(principal: AuthenticatedPrincipal, mission: MissionControlResult, audit: AuthAuditSink, channel: AuthAuditChannel): AuthorizationResult {
  const engine = new AuthorizationEngine();
  let decision = engine.evaluate(principal, { action: "RUN_READ", resource: missionResource(mission, "RUN", mission.mission.runId, true) });
  if (decision.decision !== "ALLOW" && decision.reason === "Resource owner mismatch." && mission.currentApproval?.state === "REQUESTED") {
    decision = engine.evaluate(principal, { action: "APPROVAL_READ", resource: missionResource(mission, "APPROVAL", mission.currentApproval.id, false) });
  }
  audit.record(engine.auditEvent(decision, mission.mission.traceId), channel);
  return decision;
}

const recordReadAction: Partial<Record<string, AuthAction>> = {
  GOAL: "GOAL_READ",
  RUN: "RUN_READ",
  TASK: "TASK_READ",
  TRACE: "TRACE_READ",
  CONTEXT: "CONTEXT_READ",
  MEMORY: "MEMORY_READ",
  RAG: "RAG_READ",
  SOURCE: "SOURCE_READ",
  DOCUMENT: "DOCUMENT_READ",
  CHUNK: "CHUNK_READ",
  EVIDENCE: "EVIDENCE_READ",
  ARTIFACT: "ARTIFACT_READ",
  TOOL: "ARTIFACT_READ",
  MCP: "ARTIFACT_READ",
  APPROVAL: "APPROVAL_READ",
  BACKUP: "BACKUP_READ",
  SYSTEM_HEALTH: "SYSTEM_HEALTH_READ",
};

export function authorizeRecordRead(
  principal: AuthenticatedPrincipal,
  record: RecordDetail,
  mission: MissionControlResult | undefined,
  audit: AuthAuditSink,
  channel: AuthAuditChannel,
): AuthorizationResult {
  const engine = new AuthorizationEngine();
  const kind = (record.type in recordReadAction ? record.type : "ARTIFACT") as ResourceKind;
  const action = recordReadAction[record.type] ?? "ARTIFACT_READ";
  const ownsRecord = Boolean(mission && record.runId === mission.mission.runId);
  const resource: ResourceScope = ownsRecord && mission
    ? missionResource(mission, kind, record.id, kind !== "APPROVAL")
    : {
        kind,
        resourceId: record.id,
        tenantId: systemReadModelTenantId,
        ...(record.projectId ? { projectId: record.projectId } : {}),
        ...(kind === "MEMORY" || kind === "EVIDENCE" || kind === "ARTIFACT" ? { ownerUserId: principal.userId } : {}),
        sensitivity: "INTERNAL",
      };
  const decision = engine.evaluate(principal, { action, resource });
  audit.record(engine.auditEvent(decision, record.traceId), channel);
  return decision;
}

export async function readAccessibleMission(context: MissionHttpContext, principal: AuthenticatedPrincipal, runId: string, channel: AuthAuditChannel): Promise<MissionHttpResponse> {
  const mission = await context.store.read(runId);
  if (!mission) return { status: 404, body: { status: "NOT_FOUND", reason: "Mission not found." } };
  const decision = authorizeMissionView(principal, mission, context.audit, channel);
  if (decision.decision !== "ALLOW") return { status: 404, body: { status: "NOT_FOUND", reason: "Mission not found." } };
  return { status: 200, body: { status: "FOUND" }, mission };
}

export async function readLatestAccessibleMission(context: MissionHttpContext, principal: AuthenticatedPrincipal, channel: AuthAuditChannel): Promise<MissionControlResult | undefined> {
  const engine = new AuthorizationEngine();
  for (const mission of await context.store.recent()) {
    const decision = engine.evaluate(principal, { action: "RUN_READ", resource: missionResource(mission, "RUN", mission.mission.runId, true) });
    if (decision.decision === "ALLOW") {
      context.audit.record(engine.auditEvent(decision, mission.mission.traceId), channel);
      return mission;
    }
  }
  return undefined;
}

export async function handleSubmitCommand(context: MissionHttpContext, body: unknown): Promise<MissionHttpResponse> {
  const auth = authenticateRequest(context, "COMMAND_SUBMIT", "COMMAND", "HTTP_WEB");
  if (!auth.ok) return auth.response;
  const principal = auth.principal;
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const projectId = typeof input["projectId"] === "string" ? (input["projectId"] as string) : "";
  const engine = new AuthorizationEngine();
  const decision = engine.evaluate(principal, {
    action: "COMMAND_SUBMIT",
    resource: { kind: "COMMAND", tenantId: principal.scope.tenantId, ...(projectId ? { projectId: projectId as BuntyId<"PRJ"> } : {}), sensitivity: "INTERNAL" },
  });
  context.audit.record(engine.auditEvent(decision), "HTTP_WEB");
  if (decision.decision !== "ALLOW" || !projectId) {
    return { status: 403, body: { status: "DENIED", reason: projectId ? decision.reason : "Project ID is required." } };
  }
  try {
    const result = await context.store.remember(
      submitMissionCommand(body as Parameters<typeof submitMissionCommand>[0], context.root, context.now?.() ?? new Date().toISOString(), {
        ...(context.missionNonce ? { missionNonce: context.missionNonce() } : {}),
        principal,
      }),
    );
    return { status: 200, body: { status: "ACCEPTED", ...missionPayload(result) }, mission: result };
  } catch (error) {
    return { status: 400, body: { status: "REJECTED", reason: String(error instanceof Error ? error.message : error) } };
  }
}

export async function handleMissionAction(context: MissionHttpContext, runId: string, body: unknown): Promise<MissionHttpResponse> {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const isCancel = input["action"] === "CANCEL";
  const auth = authenticateRequest(context, isCancel ? "RUN_WRITE" : "APPROVAL_GRANT", isCancel ? "RUN" : "APPROVAL", "MISSION_ACTION", runId);
  if (!auth.ok) return auth.response;
  const principal = auth.principal;
  const existing = await context.store.read(runId);
  if (!existing || authorizeMissionView(principal, existing, context.audit, "MISSION_ACTION").decision !== "ALLOW") {
    return { status: 404, body: { status: "NOT_FOUND", reason: "Mission not found." } };
  }
  const engine = new AuthorizationEngine();
  const decision = isCancel
    ? engine.evaluate(principal, { action: "RUN_WRITE", resource: missionResource(existing, "RUN", existing.mission.runId, true) })
    : engine.evaluate(principal, { action: "APPROVAL_GRANT", resource: missionResource(existing, "APPROVAL", existing.currentApproval?.id ?? existing.mission.runId, false) });
  context.audit.record(engine.auditEvent(decision, existing.mission.traceId), "MISSION_ACTION");
  if (decision.decision !== "ALLOW") return { status: 403, body: { status: "DENIED", reason: decision.reason } };
  try {
    const result = await context.store.update(runId, (mission) =>
      applyMissionAction(mission, { ...(input as object), runId } as Parameters<typeof applyMissionAction>[1], context.now?.() ?? new Date().toISOString(), principal),
    );
    if (!result) return { status: 404, body: { status: "NOT_FOUND", reason: "Mission not found." } };
    return { status: 200, body: { status: "UPDATED", ...missionPayload(result), execution: result.execution }, mission: result };
  } catch (error) {
    return { status: 400, body: { status: "REJECTED", reason: String(error instanceof Error ? error.message : error) } };
  }
}

export async function handleMissionStreamOpen(context: MissionHttpContext, runId: string): Promise<MissionHttpResponse> {
  const auth = authenticateRequest(context, "RUN_READ", "RUN", "SSE", runId);
  if (!auth.ok) return auth.response;
  return readAccessibleMission(context, auth.principal, runId, "SSE");
}

export async function handleRecordLookup(
  context: MissionHttpContext,
  recordId: string,
  buildRecords: (mission: MissionControlResult | undefined) => readonly RecordDetail[],
  channel: AuthAuditChannel = "HTTP_WEB",
): Promise<MissionHttpResponse & { readonly record?: RecordDetail }> {
  const auth = authenticateRequest(context, "ARTIFACT_READ", "ARTIFACT", channel, recordId);
  if (!auth.ok) return auth.response;
  const principal = auth.principal;
  const owning = await context.store.findByRecordId(recordId);
  const ownerVisible = owning && authorizeMissionView(principal, owning, context.audit, channel).decision === "ALLOW" ? owning : undefined;
  const mission = owning ? ownerVisible : await readLatestAccessibleMission(context, principal, channel);
  if (owning && !ownerVisible) {
    return { status: 404, body: { status: "NOT_FOUND", id: recordId } };
  }
  const record = buildRecords(mission).find((item) => item.id === recordId);
  if (!record) return { status: 404, body: { status: "NOT_FOUND", id: recordId } };
  const decision = authorizeRecordRead(principal, record, mission, context.audit, channel);
  if (decision.decision !== "ALLOW" || record.authorization !== "AUTHORIZED") {
    return { status: 403, body: { status: "DENIED", id: recordId, reason: decision.decision !== "ALLOW" ? decision.reason : record.denialReason }, ...(mission ? { mission } : {}) };
  }
  return { status: 200, body: { status: "FOUND", record }, record, ...(mission ? { mission } : {}) };
}

function missionPayload(result: MissionControlResult) {
  return {
    contract: result.contract,
    mission: result.mission,
    understanding: result.understanding,
    currentApproval: result.currentApproval,
    stages: result.stages,
    events: result.events,
    records: result.records,
  };
}
