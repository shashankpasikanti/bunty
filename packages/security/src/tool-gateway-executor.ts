import type { BuntyId } from "../../contracts/src/ids.js";
import type { AuthAuditEvent, AuthenticatedPrincipal, DelegatedAgentAuthority, ResourceScope } from "../../contracts/src/auth.js";
import type {
  ToolActionClass,
  ToolContract,
  ToolInvocationRequest,
  ToolInvocationResult,
} from "../../contracts/src/tool-contracts.js";
import { ToolGateway } from "./tool-gateway.js";

export interface ToolExecutionEnvelope {
  readonly toolId: BuntyId<"TOOL">;
  readonly requestedScope: string;
  readonly actionClass: ToolActionClass;
  readonly input: Readonly<Record<string, unknown>>;
  readonly principal?: AuthenticatedPrincipal;
  readonly resource?: ResourceScope;
  readonly delegatedAgent?: DelegatedAgentAuthority;
  readonly schema: Readonly<Record<string, "string" | "number" | "boolean" | "array" | "object">>;
}

export interface ToolExecutionAudit {
  readonly allowed: boolean;
  readonly reason: string;
  readonly auditEventName?: string;
  readonly authDecision?: string;
  readonly auditEvent?: AuthAuditEvent;
  readonly sanitizedInput: Readonly<Record<string, unknown>>;
}

export class ToolGatewayExecutor {
  private readonly gateway: ToolGateway;
  private readonly tools: ReadonlyMap<BuntyId<"TOOL">, ToolContract>;

  constructor(contracts: readonly ToolContract[]) {
    this.gateway = new ToolGateway(contracts);
    this.tools = new Map(contracts.map((contract) => [contract.toolId, contract]));
  }

  evaluate(envelope: ToolExecutionEnvelope): ToolExecutionAudit {
    const schemaResult = validateSchema(envelope.input, envelope.schema);
    if (!schemaResult.allowed) {
      return {
        allowed: false,
        reason: schemaResult.reason,
        sanitizedInput: redactSecrets(envelope.input),
      };
    }

    const request: ToolInvocationRequest = {
      toolId: envelope.toolId,
      requestedScope: envelope.requestedScope,
      actionClass: envelope.actionClass,
      input: envelope.input,
      ...(envelope.principal ? { principal: envelope.principal } : {}),
      ...(envelope.resource ? { resource: envelope.resource } : {}),
      ...(envelope.delegatedAgent ? { delegatedAgent: envelope.delegatedAgent } : {}),
    };
    const result: ToolInvocationResult = this.gateway.evaluate(request);
    const contract = this.tools.get(envelope.toolId);
    const audit: ToolExecutionAudit = {
      allowed: result.allowed,
      reason: result.reason,
      ...(result.auditEvent ? { authDecision: result.auditEvent.decision, auditEvent: result.auditEvent } : {}),
      sanitizedInput: redactSecrets(envelope.input),
    };
    if (result.allowed && contract) {
      return { ...audit, auditEventName: contract.auditEventName };
    }
    return audit;
  }
}

function validateSchema(
  input: Readonly<Record<string, unknown>>,
  schema: Readonly<Record<string, "string" | "number" | "boolean" | "array" | "object">>,
): ToolInvocationResult {
  for (const [key, expected] of Object.entries(schema)) {
    const value = input[key];
    if (value === undefined || value === null) {
      return { allowed: false, reason: `Missing required tool input: ${key}.` };
    }
    if (expected === "array") {
      if (!Array.isArray(value)) return { allowed: false, reason: `Tool input ${key} must be an array.` };
      continue;
    }
    if (expected === "object") {
      if (Array.isArray(value) || typeof value !== "object") {
        return { allowed: false, reason: `Tool input ${key} must be an object.` };
      }
      continue;
    }
    if (typeof value !== expected) {
      return { allowed: false, reason: `Tool input ${key} must be a ${expected}.` };
    }
  }
  return { allowed: true, reason: "Tool input schema passed." };
}

function redactSecrets(input: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    redacted[key] = /secret|token|password|credential|key/i.test(key) ? "[REDACTED]" : value;
  }
  return redacted;
}
