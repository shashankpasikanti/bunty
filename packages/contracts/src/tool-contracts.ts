import type { BuntyId } from "./ids.js";
import type { AuthAuditEvent, AuthenticatedPrincipal, DelegatedAgentAuthority, ResourceScope } from "./auth.js";

export type ToolActionClass =
  | "READ"
  | "REVERSIBLE_WRITE"
  | "EXTERNAL_COMMUNICATION"
  | "PRIVILEGED"
  | "FINANCIAL"
  | "DESTRUCTIVE"
  | "PHYSICAL";

export interface ToolContract {
  readonly toolId: BuntyId<"TOOL">;
  readonly version: string;
  readonly name: string;
  readonly purpose: string;
  readonly actionClass: ToolActionClass;
  readonly allowedScopes: readonly string[];
  readonly forbiddenScopes: readonly string[];
  readonly timeoutMs: number;
  readonly approvalRequired: boolean;
  readonly auditEventName: string;
}

export interface ToolInvocationRequest {
  readonly toolId: BuntyId<"TOOL">;
  readonly requestedScope: string;
  readonly actionClass: ToolActionClass;
  readonly input: Readonly<Record<string, unknown>>;
  readonly principal?: AuthenticatedPrincipal;
  readonly resource?: ResourceScope;
  readonly delegatedAgent?: DelegatedAgentAuthority;
}

export interface ToolInvocationResult {
  readonly allowed: boolean;
  readonly reason: string;
  readonly requiresApproval?: boolean;
  readonly evidenceRef?: BuntyId<"EVD">;
  readonly auditEvent?: AuthAuditEvent;
}

export const phase1ToolContracts: readonly ToolContract[] = [
  {
    toolId: "TOOL-SANDBOX0001",
    version: "1.0.0",
    name: "docker-sandbox-workspace",
    purpose: "Create and operate a scoped sandbox workspace for a Phase 1 engineering mission.",
    actionClass: "REVERSIBLE_WRITE",
    allowedScopes: ["sandbox:phase-1"],
    forbiddenScopes: ["host:unrestricted", "prod:*", "secrets:*"],
    timeoutMs: 120000,
    approvalRequired: false,
    auditEventName: "tool.invocation.completed",
  },
  {
    toolId: "TOOL-PLAYWRIGHT01",
    version: "1.0.0",
    name: "playwright-viewport-qa",
    purpose: "Capture desktop, tablet and mobile browser QA evidence.",
    actionClass: "READ",
    allowedScopes: ["qa:browser:phase-1"],
    forbiddenScopes: ["prod:*", "secrets:*"],
    timeoutMs: 120000,
    approvalRequired: false,
    auditEventName: "tool.invocation.completed",
  },
  {
    toolId: "TOOL-APPROVAL001",
    version: "1.0.0",
    name: "scoped-human-approval",
    purpose: "Request and record scoped human approval for high-impact actions.",
    actionClass: "READ",
    allowedScopes: ["approval:phase-1"],
    forbiddenScopes: ["approval:blanket", "prod:*"],
    timeoutMs: 30000,
    approvalRequired: false,
    auditEventName: "approval.requested",
  },
];
