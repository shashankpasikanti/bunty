import type { BuntyId } from "../../contracts/src/ids.js";
import type {
  ToolContract,
  ToolInvocationRequest,
  ToolInvocationResult,
} from "../../contracts/src/tool-contracts.js";
import { AuthorizationEngine } from "./auth.js";

export class ToolGateway {
  private readonly tools: ReadonlyMap<BuntyId<"TOOL">, ToolContract>;
  private readonly authz = new AuthorizationEngine();

  constructor(contracts: readonly ToolContract[]) {
    this.tools = new Map(contracts.map((contract) => [contract.toolId, contract]));
  }

  evaluate(request: ToolInvocationRequest): ToolInvocationResult {
    if (!request.principal || !request.resource) {
      return { allowed: false, reason: "Authenticated principal and resource scope are required for tool execution." };
    }

    const authorizationRequest = {
      action: request.resource.kind === "MCP" ? "MCP_EXECUTE" : "TOOL_EXECUTE",
      resource: request.resource,
      actionClass: request.actionClass,
      ...(request.delegatedAgent ? { delegatedAgent: request.delegatedAgent } : {}),
    } as const;
    const authorization = this.authz.evaluate(request.principal, authorizationRequest);
    const auditEvent = this.authz.auditEvent(authorization);
    if (authorization.decision === "DENY") {
      return { allowed: false, reason: authorization.reason, auditEvent };
    }
    if (authorization.decision === "REQUIRE_APPROVAL") {
      return { allowed: false, requiresApproval: true, reason: authorization.reason, auditEvent };
    }

    const contract = this.tools.get(request.toolId);
    if (!contract) {
      return { allowed: false, reason: "Tool is not in the Phase 1 allowlist.", auditEvent };
    }

    if (contract.actionClass !== request.actionClass) {
      return { allowed: false, reason: "Requested action class does not match registered tool contract.", auditEvent };
    }

    if (contract.forbiddenScopes.some((scope) => matchesScope(scope, request.requestedScope))) {
      return { allowed: false, reason: "Requested scope is explicitly forbidden.", auditEvent };
    }

    if (!contract.allowedScopes.some((scope) => matchesScope(scope, request.requestedScope))) {
      return { allowed: false, reason: "Requested scope is outside the tool allowlist.", auditEvent };
    }

    if (contract.approvalRequired) {
      return { allowed: false, requiresApproval: true, reason: "Tool requires explicit approval before execution.", auditEvent };
    }

    return { allowed: true, reason: "Tool invocation allowed by authenticated Phase 1 policy.", auditEvent };
  }
}

function matchesScope(pattern: string, scope: string): boolean {
  if (pattern.endsWith("*")) {
    return scope.startsWith(pattern.slice(0, -1));
  }
  return pattern === scope;
}
