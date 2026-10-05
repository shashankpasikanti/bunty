import type { BuntyId } from "./ids.js";
import type { ToolActionClass } from "./tool-contracts.js";

export type IdentityKind = "USER" | "SERVICE" | "AGENT" | "DEVICE" | "SESSION";

export type AuthRole =
  | "SYSTEM_ADMIN"
  | "OWNER"
  | "OPERATOR"
  | "DEVELOPER"
  | "REVIEWER"
  | "USER"
  | "READ_ONLY";

export type AuthDecision = "ALLOW" | "DENY" | "REQUIRE_APPROVAL";

export type AuthAction =
  | "COMMAND_SUBMIT"
  | "GOAL_READ"
  | "GOAL_WRITE"
  | "RUN_READ"
  | "RUN_WRITE"
  | "TASK_READ"
  | "TASK_WRITE"
  | "TRACE_READ"
  | "CONTEXT_READ"
  | "MEMORY_READ"
  | "MEMORY_WRITE"
  | "RAG_READ"
  | "SOURCE_READ"
  | "DOCUMENT_READ"
  | "CHUNK_READ"
  | "EVIDENCE_READ"
  | "EVIDENCE_WRITE"
  | "ARTIFACT_READ"
  | "TOOL_EXECUTE"
  | "MCP_EXECUTE"
  | "APPROVAL_READ"
  | "APPROVAL_GRANT"
  | "BACKUP_READ"
  | "SYSTEM_HEALTH_READ";

export type ResourceKind =
  | "GOAL"
  | "RUN"
  | "TASK"
  | "TRACE"
  | "CONTEXT"
  | "MEMORY"
  | "RAG"
  | "SOURCE"
  | "DOCUMENT"
  | "CHUNK"
  | "EVIDENCE"
  | "ARTIFACT"
  | "TOOL"
  | "MCP"
  | "APPROVAL"
  | "BACKUP"
  | "SYSTEM_HEALTH"
  | "COMMAND";

export interface PrincipalScope {
  readonly tenantId: BuntyId<"ORG">;
  readonly projectIds: readonly BuntyId<"PRJ">[];
}

export interface AuthenticatedPrincipal {
  readonly userId: BuntyId<"USR">;
  readonly sessionId: BuntyId<"SES">;
  readonly roles: readonly AuthRole[];
  readonly scope: PrincipalScope;
  readonly deviceId?: BuntyId<"DEV">;
  readonly serviceId?: BuntyId<"SVC">;
}

export interface DelegatedAgentAuthority {
  readonly agentId: BuntyId<"AGT">;
  readonly missionId: BuntyId<"RUN">;
  readonly principalUserId: BuntyId<"USR">;
  readonly allowedActions: readonly AuthAction[];
  readonly expiresAt: string;
}

export interface ResourceScope {
  readonly kind: ResourceKind;
  readonly resourceId?: string;
  readonly tenantId: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly ownerUserId?: BuntyId<"USR">;
  readonly sensitivity: "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";
}

export interface AuthorizationRequest {
  readonly action: AuthAction;
  readonly resource: ResourceScope;
  readonly actionClass?: ToolActionClass;
  readonly delegatedAgent?: DelegatedAgentAuthority;
}

export interface AuthorizationResult {
  readonly decision: AuthDecision;
  readonly reason: string;
  readonly principalUserId?: BuntyId<"USR">;
  readonly sessionId?: BuntyId<"SES">;
  readonly roles: readonly AuthRole[];
  readonly resource: ResourceScope;
  readonly action: AuthAction;
}

export interface AuthAuditEvent {
  readonly principalUserId: BuntyId<"USR"> | "ANONYMOUS";
  readonly sessionId?: BuntyId<"SES">;
  readonly roles: readonly AuthRole[];
  readonly resourceKind: ResourceKind;
  readonly resourceId?: string;
  readonly action: AuthAction;
  readonly decision: AuthDecision;
  readonly reason: string;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly traceId?: BuntyId<"TRACE">;
}
