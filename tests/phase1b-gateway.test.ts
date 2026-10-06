import { strict as assert } from "node:assert";
import { phase1ToolContracts } from "../packages/contracts/src/index.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/index.js";
import { ToolGatewayExecutor } from "../packages/security/src/index.js";

const gateway = new ToolGatewayExecutor(phase1ToolContracts);
const principal = createDevelopmentPrincipal();
const sandboxResource = {
  kind: "TOOL" as const,
  resourceId: "TOOL-SANDBOX0001",
  tenantId: principal.scope.tenantId,
  projectId: "PRJ-PHASE1000" as const,
  sensitivity: "INTERNAL" as const,
};

const allowed = gateway.evaluate({
  toolId: "TOOL-SANDBOX0001",
  requestedScope: "sandbox:phase-1",
  actionClass: "REVERSIBLE_WRITE",
  input: { runId: "RUN-GATEWAYTEST", workspacePath: "artifacts/phase1b/worktrees/run" },
  principal,
  resource: sandboxResource,
  schema: { runId: "string", workspacePath: "string" },
});

assert.equal(allowed.allowed, true);
assert.equal(allowed.auditEventName, "tool.invocation.completed");

const deniedScope = gateway.evaluate({
  toolId: "TOOL-SANDBOX0001",
  requestedScope: "host:unrestricted",
  actionClass: "REVERSIBLE_WRITE",
  input: { runId: "RUN-GATEWAYTEST", workspacePath: "C:/" },
  principal,
  resource: sandboxResource,
  schema: { runId: "string", workspacePath: "string" },
});

assert.equal(deniedScope.allowed, false);

const malformed = gateway.evaluate({
  toolId: "TOOL-PLAYWRIGHT01",
  requestedScope: "qa:browser:phase-1",
  actionClass: "READ",
  input: { runId: "RUN-GATEWAYTEST", viewports: "desktop" },
  schema: { runId: "string", viewports: "array" },
});

assert.equal(malformed.allowed, false);
assert.match(malformed.reason, /array/);

const redacted = gateway.evaluate({
  toolId: "TOOL-APPROVAL001",
  requestedScope: "approval:phase-1",
  actionClass: "READ",
  input: { runId: "RUN-GATEWAYTEST", token: "do-not-leak" },
  schema: { runId: "string", token: "string" },
});

assert.equal(redacted.sanitizedInput.token, "[REDACTED]");

console.log("Phase 1B gateway execution tests passed.");
