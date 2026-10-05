import type { BuntyId } from "../../contracts/src/ids.js";
import type {
  ToolContract,
  ToolInvocationRequest,
  ToolInvocationResult,
} from "../../contracts/src/tool-contracts.js";

export class ToolGateway {
  private readonly tools: ReadonlyMap<BuntyId<"TOOL">, ToolContract>;

  constructor(contracts: readonly ToolContract[]) {
    this.tools = new Map(contracts.map((contract) => [contract.toolId, contract]));
  }

  evaluate(request: ToolInvocationRequest): ToolInvocationResult {
    const contract = this.tools.get(request.toolId);
    if (!contract) {
      return { allowed: false, reason: "Tool is not in the Phase 1 allowlist." };
    }

    if (contract.actionClass !== request.actionClass) {
      return { allowed: false, reason: "Requested action class does not match registered tool contract." };
    }

    if (contract.forbiddenScopes.some((scope) => matchesScope(scope, request.requestedScope))) {
      return { allowed: false, reason: "Requested scope is explicitly forbidden." };
    }

    if (!contract.allowedScopes.some((scope) => matchesScope(scope, request.requestedScope))) {
      return { allowed: false, reason: "Requested scope is outside the tool allowlist." };
    }

    if (contract.approvalRequired) {
      return { allowed: false, reason: "Tool requires explicit approval before execution." };
    }

    return { allowed: true, reason: "Tool invocation allowed by Phase 1 policy." };
  }
}

function matchesScope(pattern: string, scope: string): boolean {
  if (pattern.endsWith("*")) {
    return scope.startsWith(pattern.slice(0, -1));
  }
  return pattern === scope;
}
