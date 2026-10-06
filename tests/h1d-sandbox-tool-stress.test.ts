import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createBuntyId, phase1ToolContracts } from "../packages/contracts/src/index.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/index.js";
import { ToolGateway, ToolGatewayExecutor, verifierRejectsMissingEvidence } from "../packages/security/src/index.js";
import {
  classifySandboxRun,
  defaultSandboxResourceLimits,
  redactSandboxOutput,
  validateSandboxCommand,
  validateSandboxPath,
} from "../services/sandbox/src/docker-sandbox-runner.js";

const principal = createDevelopmentPrincipal();
const sandboxResource = {
  kind: "TOOL" as const,
  resourceId: "TOOL-SANDBOX0001",
  tenantId: principal.scope.tenantId,
  projectId: "PRJ-PHASE1000" as const,
  sensitivity: "INTERNAL" as const,
};

const delegatedAgent = {
  agentId: createBuntyId("AGT", "h1d-agent"),
  missionId: createBuntyId("RUN", "h1d-mission"),
  principalUserId: principal.userId,
  allowedActions: ["TOOL_EXECUTE" as const],
  expiresAt: "2099-01-01T00:00:00.000Z",
};

test("h1d: sandbox preflight enforces resource and network controls", () => {
  const allowed = validateSandboxCommand(
    {
      image: "node:22-alpine",
      workspacePath: "artifacts/phase1b/h1d/allowed",
      command: ["node", "-v"],
      timeoutMs: 1000,
      cpus: "1",
      memory: "256m",
      networkDisabled: true,
      env: { CI: "true" },
    },
    defaultSandboxResourceLimits,
    0,
  );
  assert.equal(allowed.allowed, true);

  const denied = validateSandboxCommand(
    {
      image: "node:22-alpine",
      workspacePath: "../outside",
      command: [],
      timeoutMs: defaultSandboxResourceLimits.maxDurationMs + 1,
      cpus: "1",
      memory: "256m",
      networkDisabled: false,
      env: { OPENAI_API_KEY: "PLACEHOLDER_TEST_SECRET" },
    },
    defaultSandboxResourceLimits,
    defaultSandboxResourceLimits.maxConcurrentJobs,
  );
  assert.equal(denied.allowed, false);
  assert.equal(denied.issues.includes("TIMEOUT_LIMIT_EXCEEDED"), true);
  assert.equal(denied.issues.includes("EMPTY_COMMAND"), true);
  assert.equal(denied.issues.includes("UNAUTHORIZED_WORKSPACE"), true);
  assert.equal(denied.issues.includes("PATH_TRAVERSAL"), true);
  assert.equal(denied.issues.includes("UNSAFE_ENV"), true);
  assert.equal(denied.issues.includes("NETWORK_ENABLED"), true);
  assert.equal(denied.issues.includes("CONCURRENCY_LIMIT_EXCEEDED"), true);
});

test("h1d: filesystem safety rejects escapes and symlink or junction escapes", () => {
  const root = resolve("artifacts", "phase1b", "h1d-fs");
  const inside = join(root, "inside");
  mkdirSync(inside, { recursive: true });
  assert.equal(validateSandboxPath(inside, root).allowed, true);
  assert.equal(validateSandboxPath(`${root}\\..\\..\\outside`, root).issues.includes("PATH_TRAVERSAL"), true);
  assert.equal(validateSandboxPath(resolve("C:/"), root).issues.includes("UNAUTHORIZED_WORKSPACE"), true);

  const linkPath = join(root, "escape-link");
  try {
    symlinkSync(resolve("C:/"), linkPath, "junction");
    assert.equal(validateSandboxPath(linkPath, root).issues.includes("SYMLINK_OR_JUNCTION_ESCAPE"), true);
  } catch {
    assert.equal(validateSandboxPath(resolve("C:/"), root).issues.includes("UNAUTHORIZED_WORKSPACE"), true);
  } finally {
    rmSync(linkPath, { force: true });
  }

  writeFileSync(join(inside, "binary.bin"), Buffer.from([0, 1, 2, 3]));
  assert.equal(validateSandboxPath(join(inside, "binary.bin"), root).allowed, true);
});

test("h1d: sandbox result classification distinguishes timeout failure interruption and success", () => {
  assert.equal(classifySandboxRun({ exitCode: 0, timedOut: false, stdout: "ok", stderr: "" }).state, "SUCCEEDED");
  assert.equal(classifySandboxRun({ exitCode: 1, timedOut: false, stdout: "", stderr: "boom" }).state, "FAILED");
  assert.equal(classifySandboxRun({ exitCode: null, timedOut: true, stdout: "", stderr: "" }).state, "TIMED_OUT");
  assert.equal(classifySandboxRun({ exitCode: null, timedOut: false, stdout: "", stderr: "" }, true).state, "INTERRUPTED");
});

test("h1d: sandbox and tool outputs redact secrets", () => {
  const redacted = redactSandboxOutput("OPENAI_API_KEY=PLACEHOLDER_TEST_SECRET token=abc123 secret-key-canary-12345678901234567890");
  assert.equal(redacted.includes("PLACEHOLDER_TEST_SECRET"), false);
  assert.equal(redacted.includes("abc123"), false);
  assert.equal(redacted.includes("[REDACTED:API_KEY]"), true);

  const executor = new ToolGatewayExecutor(phase1ToolContracts);
  const audit = executor.evaluate({
    toolId: "TOOL-SANDBOX0001",
    requestedScope: "sandbox:phase-1",
    actionClass: "REVERSIBLE_WRITE",
    input: { runId: "RUN-H1D", token: "abc123", path: "artifacts/phase1b/h1d" },
    principal,
    resource: sandboxResource,
    delegatedAgent,
    schema: { runId: "string", token: "string", path: "string" },
  });
  assert.equal(audit.sanitizedInput.token, "[REDACTED]");
  assert.equal(audit.allowed, true);
  assert.equal(audit.authDecision, "ALLOW");
});

test("h1d: Tool Gateway verifies principal delegation scope action approval and audit", () => {
  const gateway = new ToolGateway(phase1ToolContracts);
  const allowed = gateway.evaluate({
    toolId: "TOOL-SANDBOX0001",
    requestedScope: "sandbox:phase-1",
    actionClass: "REVERSIBLE_WRITE",
    input: { runId: "RUN-H1D" },
    principal,
    resource: sandboxResource,
    delegatedAgent,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.auditEvent?.decision, "ALLOW");
  assert.equal(allowed.auditEvent?.principalUserId, principal.userId);

  const selfGranted = gateway.evaluate({
    toolId: "TOOL-SANDBOX0001",
    requestedScope: "sandbox:phase-1",
    actionClass: "DESTRUCTIVE",
    input: { llmClaimsApproval: true },
    principal,
    resource: sandboxResource,
    delegatedAgent,
  });
  assert.equal(selfGranted.allowed, false);
  assert.match(selfGranted.reason, /approval|action class|allowed/i);
});

test("h1d: bounded concurrent tool simulations keep authority and lineage isolated", async () => {
  const executor = new ToolGatewayExecutor(phase1ToolContracts);
  const runs = await Promise.all(
    Array.from({ length: 8 }, async (_, index) => {
      const runId = createBuntyId("RUN", `h1d-concurrent-${index}`);
      const result = executor.evaluate({
        toolId: "TOOL-SANDBOX0001",
        requestedScope: "sandbox:phase-1",
        actionClass: "REVERSIBLE_WRITE",
        input: { runId, workspacePath: `artifacts/phase1b/h1d/${runId}` },
        principal,
        resource: sandboxResource,
        delegatedAgent: { ...delegatedAgent, missionId: runId },
        schema: { runId: "string", workspacePath: "string" },
      });
      return { runId, result };
    }),
  );

  assert.equal(new Set(runs.map((item) => item.runId)).size, runs.length);
  assert.equal(runs.every((item) => item.result.allowed), true);
  assert.equal(runs.every((item) => item.result.authDecision === "ALLOW"), true);
});

test("h1d: verifier rejects known-bad evidence and self-report is not proof", () => {
  assert.equal(
    verifierRejectsMissingEvidence([
      {
        id: createBuntyId("EVD", "h1d-self-report"),
        type: "VERIFIER",
        title: "Self-report is not execution proof",
        summary: "Model says tests passed.",
        refs: ["chat:self-report"],
      },
    ]),
    true,
  );
});
