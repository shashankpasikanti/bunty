import { randomUUID } from "node:crypto";
import { createBuntyId } from "../../contracts/src/ids.js";
import type {
  AuthAction,
  AuthAuditEvent,
  AuthDecision,
  AuthRole,
  AuthenticatedPrincipal,
  AuthorizationRequest,
  AuthorizationResult,
  DelegatedAgentAuthority,
  ResourceKind,
  ResourceScope,
} from "../../contracts/src/auth.js";
import type { BuntyId } from "../../contracts/src/ids.js";

export type AuthMode = "production" | "development";

export interface AuthenticationRequest {
  readonly sessionToken?: string;
  readonly authorizationHeader?: string;
  readonly now?: Date;
}

export interface AuthenticationResult {
  readonly authenticated: boolean;
  readonly principal?: AuthenticatedPrincipal;
  readonly reason: string;
}

export interface AuthAdapter {
  readonly name: string;
  authenticate(request: AuthenticationRequest): AuthenticationResult;
}

export interface SessionRecord {
  readonly sessionId: BuntyId<"SES">;
  readonly token: string;
  readonly principal: AuthenticatedPrincipal;
  readonly expiresAt: Date;
  readonly revokedAt?: Date;
}

export interface SessionCookiePolicy {
  readonly name: string;
  readonly httpOnly: true;
  readonly sameSite: "strict";
  readonly secure: true;
  readonly path: "/";
}

export const sessionCookiePolicy: SessionCookiePolicy = {
  name: "__Host-bunty_session",
  httpOnly: true,
  sameSite: "strict",
  secure: true,
  path: "/",
};

export class InMemorySessionStore {
  private readonly sessions = new Map<string, SessionRecord>();

  createSession(principalWithoutSession: Omit<AuthenticatedPrincipal, "sessionId">, ttlMs: number, now = new Date()): SessionRecord {
    if (ttlMs <= 0) {
      throw new Error("Session TTL must be positive.");
    }

    const sessionId = createBuntyId("SES", randomUUID());
    const token = `bunty_${randomUUID()}_${randomUUID()}`;
    const principal: AuthenticatedPrincipal = {
      ...principalWithoutSession,
      sessionId,
    };
    const record: SessionRecord = {
      sessionId,
      token,
      principal,
      expiresAt: new Date(now.getTime() + ttlMs),
    };
    this.sessions.set(token, record);
    return record;
  }

  getSession(token: string, now = new Date()): SessionRecord | undefined {
    const record = this.sessions.get(token);
    if (!record || record.revokedAt || record.expiresAt.getTime() <= now.getTime()) {
      return undefined;
    }
    return record;
  }

  revoke(token: string, now = new Date()): boolean {
    const record = this.sessions.get(token);
    if (!record) return false;
    this.sessions.set(token, { ...record, revokedAt: now });
    return true;
  }

  rotate(token: string, ttlMs: number, now = new Date()): SessionRecord | undefined {
    const record = this.getSession(token, now);
    if (!record) return undefined;
    this.revoke(token, now);
    const { sessionId: _sessionId, ...principalWithoutSession } = record.principal;
    return this.createSession(principalWithoutSession, ttlMs, now);
  }
}

export class SessionAuthAdapter implements AuthAdapter {
  readonly name = "session";

  constructor(private readonly sessions: InMemorySessionStore) {}

  authenticate(request: AuthenticationRequest): AuthenticationResult {
    const token = request.sessionToken ?? bearerToken(request.authorizationHeader);
    if (!token) {
      return { authenticated: false, reason: "Missing session token." };
    }

    const session = this.sessions.getSession(token, request.now);
    if (!session) {
      return { authenticated: false, reason: "Session is missing, expired or revoked." };
    }

    return { authenticated: true, principal: session.principal, reason: "Session authenticated." };
  }
}

export class DevelopmentAuthAdapter implements AuthAdapter {
  readonly name = "development";

  constructor(private readonly principal: AuthenticatedPrincipal) {}

  authenticate(): AuthenticationResult {
    return { authenticated: true, principal: this.principal, reason: "Explicit development authentication." };
  }
}

export class FailClosedAuthAdapter implements AuthAdapter {
  readonly name = "fail-closed";

  authenticate(): AuthenticationResult {
    return { authenticated: false, reason: "No production authentication adapter configured." };
  }
}

export function createAuthAdapter(config: {
  readonly mode: AuthMode;
  readonly productionAdapter?: AuthAdapter;
  readonly developmentPrincipal?: AuthenticatedPrincipal;
}): AuthAdapter {
  if (config.mode === "development") {
    if (!config.developmentPrincipal) {
      throw new Error("Development auth requires an explicit synthetic principal.");
    }
    return new DevelopmentAuthAdapter(config.developmentPrincipal);
  }

  return config.productionAdapter ?? new FailClosedAuthAdapter();
}

const actionRoles: Record<AuthAction, readonly AuthRole[]> = {
  COMMAND_SUBMIT: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER"],
  GOAL_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER", "READ_ONLY"],
  GOAL_WRITE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER"],
  RUN_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER", "READ_ONLY"],
  RUN_WRITE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER"],
  TASK_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER", "READ_ONLY"],
  TASK_WRITE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER"],
  TRACE_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER"],
  CONTEXT_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER"],
  MEMORY_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER"],
  MEMORY_WRITE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR"],
  RAG_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER"],
  SOURCE_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER", "READ_ONLY"],
  DOCUMENT_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER", "READ_ONLY"],
  CHUNK_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER"],
  EVIDENCE_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "READ_ONLY"],
  EVIDENCE_WRITE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER"],
  ARTIFACT_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "READ_ONLY"],
  TOOL_EXECUTE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER"],
  MCP_EXECUTE: ["SYSTEM_ADMIN", "OWNER", "OPERATOR"],
  APPROVAL_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "REVIEWER"],
  APPROVAL_GRANT: ["SYSTEM_ADMIN", "OWNER", "REVIEWER"],
  BACKUP_READ: ["SYSTEM_ADMIN", "OWNER"],
  SYSTEM_HEALTH_READ: ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "READ_ONLY"],
};

const userScopedResources: ReadonlySet<ResourceKind> = new Set(["MEMORY", "EVIDENCE", "ARTIFACT"]);
const approvalActionClasses = new Set(["PRIVILEGED", "FINANCIAL", "DESTRUCTIVE", "PHYSICAL"]);

export class AuthorizationEngine {
  evaluate(principal: AuthenticatedPrincipal | undefined, request: AuthorizationRequest): AuthorizationResult {
    if (!principal) {
      return denied("Missing authenticated principal.", request);
    }

    if (principal.scope.tenantId !== request.resource.tenantId) {
      return denied("Tenant scope mismatch.", request, principal);
    }

    if (request.resource.projectId && !principal.scope.projectIds.includes(request.resource.projectId)) {
      return denied("Project scope mismatch.", request, principal);
    }

    if (
      request.resource.ownerUserId &&
      request.resource.ownerUserId !== principal.userId &&
      !hasAnyRole(principal, ["SYSTEM_ADMIN", "OWNER", "OPERATOR"])
    ) {
      return denied("Resource owner mismatch.", request, principal);
    }

    if (
      userScopedResources.has(request.resource.kind) &&
      !request.resource.ownerUserId &&
      !hasAnyRole(principal, ["SYSTEM_ADMIN", "OWNER"])
    ) {
      return denied("User-scoped resource requires owner scope.", request, principal);
    }

    if (!hasAnyRole(principal, actionRoles[request.action])) {
      return denied("Role is not allowed for requested action.", request, principal);
    }

    if (!delegationAllows(principal, request.delegatedAgent, request.action)) {
      return denied("Delegated agent authority is missing, expired or out of scope.", request, principal);
    }

    if (request.actionClass && approvalActionClasses.has(request.actionClass)) {
      return result("REQUIRE_APPROVAL", "High-risk action class requires approval.", request, principal);
    }

    if (request.resource.sensitivity === "RESTRICTED" && !hasAnyRole(principal, ["SYSTEM_ADMIN", "OWNER"])) {
      return result("REQUIRE_APPROVAL", "Restricted resource requires elevated approval.", request, principal);
    }

    return result("ALLOW", "Authorization policy allowed the request.", request, principal);
  }

  auditEvent(result: AuthorizationResult, traceId?: BuntyId<"TRACE">): AuthAuditEvent {
    const event: AuthAuditEvent = {
      principalUserId: result.principalUserId ?? "ANONYMOUS",
      roles: result.roles,
      resourceKind: result.resource.kind,
      action: result.action,
      decision: result.decision,
      reason: result.reason,
    };
    return {
      ...event,
      ...(result.sessionId ? { sessionId: result.sessionId } : {}),
      ...(result.resource.resourceId ? { resourceId: result.resource.resourceId } : {}),
      tenantId: result.resource.tenantId,
      ...(result.resource.projectId ? { projectId: result.resource.projectId } : {}),
      ...(traceId ? { traceId } : {}),
    };
  }
}

export function redactResourceForPrincipal<T extends Record<string, unknown>>(
  principal: AuthenticatedPrincipal | undefined,
  resource: ResourceScope,
  value: T,
): T | { readonly id: string | undefined; readonly redacted: true; readonly reason: string } {
  const decision = new AuthorizationEngine().evaluate(principal, { action: "EVIDENCE_READ", resource });
  if (decision.decision === "ALLOW") return value;
  return { id: resource.resourceId, redacted: true, reason: decision.reason };
}

function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return undefined;
  return token;
}

function hasAnyRole(principal: AuthenticatedPrincipal, roles: readonly AuthRole[]): boolean {
  return principal.roles.some((role) => roles.includes(role));
}

function delegationAllows(
  principal: AuthenticatedPrincipal,
  delegation: DelegatedAgentAuthority | undefined,
  action: AuthAction,
): boolean {
  if (!delegation) return true;
  return (
    delegation.principalUserId === principal.userId &&
    delegation.allowedActions.includes(action) &&
    Date.parse(delegation.expiresAt) > Date.now()
  );
}

function denied(
  reason: string,
  request: AuthorizationRequest,
  principal?: AuthenticatedPrincipal,
): AuthorizationResult {
  return result("DENY", reason, request, principal);
}

function result(
  decision: AuthDecision,
  reason: string,
  request: AuthorizationRequest,
  principal?: AuthenticatedPrincipal,
): AuthorizationResult {
  const base = {
    decision,
    reason,
    roles: principal?.roles ?? [],
    resource: request.resource,
    action: request.action,
  };

  return principal
    ? {
        ...base,
        principalUserId: principal.userId,
        sessionId: principal.sessionId,
      }
    : base;
}
