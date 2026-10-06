import assert from "node:assert/strict";
import test from "node:test";
import { createBuntyId } from "../packages/contracts/src/index.js";
import { BuntyCore, allPhase1EvidencePresent, createDevelopmentPrincipal } from "../packages/domain/src/index.js";
import { ToolGateway } from "../packages/security/src/index.js";
import { phase1ToolContracts } from "../packages/contracts/src/index.js";

test("command creates goal, context, run, task graph and evidence bundle", () => {
  const principal = createDevelopmentPrincipal();
  const snapshot = new BuntyCore().submitCommand({
    command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
    principal,
    requestedProjectId: "PRJ-PHASE1000",
  });

  assert.equal(snapshot.principal?.userId, principal.userId);
  assert.equal(snapshot.goal.ownerUserId, principal.userId);
  assert.match(snapshot.goal.id, /^GOAL-/);
  assert.match(snapshot.context.id, /^CTX-/);
  assert.match(snapshot.run.id, /^RUN-/);
  assert.match(snapshot.run.traceId, /^TRACE-/);
  assert.equal(snapshot.tasks.length, 6);
  assert.equal(snapshot.tasks.every((task) => task.state === "PASSED"), true);
  assert.equal(allPhase1EvidencePresent(snapshot.evidence), true);
  assert.equal(snapshot.verifierResult, "PASSED");
  assert.equal(snapshot.securityFindings.length, 0);
});

test("tool gateway allows scoped sandbox and blocks unrestricted host shell", () => {
  const gateway = new ToolGateway(phase1ToolContracts);
  const principal = createDevelopmentPrincipal();
  const resource = {
    kind: "TOOL" as const,
    resourceId: "TOOL-SANDBOX0001",
    tenantId: principal.scope.tenantId,
    projectId: "PRJ-PHASE1000" as const,
    sensitivity: "INTERNAL" as const,
  };

  assert.equal(
    gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: {},
      principal,
      resource,
    }).allowed,
    true,
  );

  assert.equal(
    gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "host:unrestricted",
      actionClass: "REVERSIBLE_WRITE",
      input: {},
      principal,
      resource,
    }).allowed,
    false,
  );
});

test("stable BUNTY IDs keep prefix and deterministic seed", () => {
  assert.equal(createBuntyId("GOAL", "same command"), createBuntyId("GOAL", "same command"));
});
