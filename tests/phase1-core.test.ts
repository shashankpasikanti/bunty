import assert from "node:assert/strict";
import test from "node:test";
import { createBuntyId } from "../packages/contracts/src/index.js";
import { BuntyCore, allPhase1EvidencePresent, createDevelopmentPrincipal } from "../packages/domain/src/index.js";
import {
  AuthorizationEngine,
  InMemorySessionStore,
  SessionAuthAdapter,
  ToolGateway,
  createAuthAdapter,
} from "../packages/security/src/index.js";
import { phase1ToolContracts } from "../packages/contracts/src/index.js";

test("command creates goal, context, run, task graph and evidence bundle", () => {
  const principal = createDevelopmentPrincipal();
  const snapshot = new BuntyCore().submitCommand({
    command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
    principal,
    requestedProjectId: "PRJ-PHASE1000",
  });

  assert.equal(snapshot.principal.userId, principal.userId);
  assert.equal(snapshot.goal.ownerUserId, principal.userId);
  assert.equal(snapshot.goal.tenantId, principal.scope.tenantId);
  assert.equal(snapshot.goal.projectId, "PRJ-PHASE1000");
  assert.match(snapshot.goal.id, /^GOAL-/);
  assert.match(snapshot.context.id, /^CTX-/);
  assert.match(snapshot.run.id, /^RUN-/);
  assert.match(snapshot.run.traceId, /^TRACE-/);
  assert.equal(snapshot.tasks.length, 6);
  assert.equal(snapshot.tasks.every((task) => task.state === "PASSED"), true);
  assert.equal(allPhase1EvidencePresent(snapshot.evidence), true);
  assert.equal(snapshot.verifierResult, "PASSED");
  assert.equal(snapshot.securityFindings.length, 0);
  assert.equal(snapshot.authAuditEvents.every((event) => event.decision === "ALLOW"), true);
});

test("tool gateway requires authenticated principal and blocks unrestricted host shell", () => {
  const gateway = new ToolGateway(phase1ToolContracts);
  const principal = createDevelopmentPrincipal();

  assert.equal(
    gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: {},
      principal,
      resource: {
        kind: "TOOL",
        resourceId: "TOOL-SANDBOX0001",
        tenantId: principal.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        sensitivity: "INTERNAL",
      },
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
      resource: {
        kind: "TOOL",
        resourceId: "TOOL-SANDBOX0001",
        tenantId: principal.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        sensitivity: "INTERNAL",
      },
    }).allowed,
    false,
  );

  assert.equal(
    gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: {},
      resource: {
        kind: "TOOL",
        resourceId: "TOOL-SANDBOX0001",
        tenantId: principal.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        sensitivity: "INTERNAL",
      },
    }).allowed,
    false,
  );
});

test("stable BUNTY IDs keep prefix and deterministic seed", () => {
  assert.equal(createBuntyId("GOAL", "same command"), createBuntyId("GOAL", "same command"));
});

test("authentication fails closed unless development mode is explicit", () => {
  const principal = createDevelopmentPrincipal();

  assert.equal(createAuthAdapter({ mode: "production" }).authenticate({}).authenticated, false);
  assert.equal(createAuthAdapter({ mode: "development", developmentPrincipal: principal }).authenticate({}).authenticated, true);
  assert.throws(() => createAuthAdapter({ mode: "development" }), /explicit synthetic principal/);
});

test("sessions expire revoke and rotate without trusting frontend identity fields", () => {
  const sessions = new InMemorySessionStore();
  const principal = createDevelopmentPrincipal();
  const { sessionId: _sessionId, ...principalWithoutSession } = principal;
  const now = new Date("2026-10-06T00:00:00.000Z");
  const session = sessions.createSession(principalWithoutSession, 1000, now);
  const adapter = new SessionAuthAdapter(sessions);

  assert.equal(adapter.authenticate({ sessionToken: session.token, now }).authenticated, true);
  assert.equal(adapter.authenticate({ sessionToken: session.token, now: new Date(now.getTime() + 1001) }).authenticated, false);

  const active = sessions.createSession(principalWithoutSession, 1000, now);
  const rotated = sessions.rotate(active.token, 1000, now);
  assert.ok(rotated);
  assert.notEqual(rotated.token, active.token);
  assert.equal(adapter.authenticate({ sessionToken: active.token, now }).authenticated, false);
  assert.equal(adapter.authenticate({ sessionToken: rotated.token, now }).authenticated, true);

  assert.equal(sessions.revoke(rotated.token, now), true);
  assert.equal(adapter.authenticate({ sessionToken: rotated.token, now }).authenticated, false);
});

test("command submission rejects missing auth and forged frontend identity", () => {
  const core = new BuntyCore();
  const command = "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile";

  assert.throws(() => core.submitCommand({ command }), /Authenticated principal/);
  assert.throws(
    () =>
      core.submitCommand({
        command,
        principal: createDevelopmentPrincipal(),
        userId: "USR-FORGEDUSER",
        role: "SYSTEM_ADMIN",
      }),
    /not trusted/,
  );
});

test("authorization blocks IDOR cross tenant project user and privilege escalation", () => {
  const authz = new AuthorizationEngine();
  const principal = createDevelopmentPrincipal({ roles: ["USER"] });

  assert.equal(
    authz.evaluate(principal, {
      action: "MEMORY_READ",
      resource: {
        kind: "MEMORY",
        resourceId: "MEM-OTHERUSER",
        tenantId: principal.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        ownerUserId: "USR-OTHERUSER",
        sensitivity: "CONFIDENTIAL",
      },
    }).decision,
    "DENY",
  );

  assert.equal(
    authz.evaluate(principal, {
      action: "RAG_READ",
      resource: {
        kind: "RAG",
        resourceId: "SRC-OTHERPROJECT",
        tenantId: principal.scope.tenantId,
        projectId: "PRJ-OTHERPROJECT",
        sensitivity: "INTERNAL",
      },
    }).decision,
    "DENY",
  );

  assert.equal(
    authz.evaluate(principal, {
      action: "APPROVAL_GRANT",
      resource: {
        kind: "APPROVAL",
        resourceId: "APP-PRIVESC",
        tenantId: "ORG-OTHERTENANT",
        projectId: "PRJ-PHASE1000",
        sensitivity: "RESTRICTED",
      },
    }).decision,
    "DENY",
  );
});

test("high risk tool and MCP execution require approval or stronger role", () => {
  const authz = new AuthorizationEngine();
  const operator = createDevelopmentPrincipal({ roles: ["OPERATOR"] });
  const reviewer = createDevelopmentPrincipal({ roles: ["REVIEWER"] });

  assert.equal(
    authz.evaluate(operator, {
      action: "MCP_EXECUTE",
      actionClass: "PRIVILEGED",
      resource: {
        kind: "MCP",
        resourceId: "TOOL-MCP0000001",
        tenantId: operator.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        sensitivity: "INTERNAL",
      },
    }).decision,
    "REQUIRE_APPROVAL",
  );

  assert.equal(
    authz.evaluate(reviewer, {
      action: "TOOL_EXECUTE",
      resource: {
        kind: "TOOL",
        resourceId: "TOOL-SANDBOX0001",
        tenantId: reviewer.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        sensitivity: "INTERNAL",
      },
    }).decision,
    "DENY",
  );
});
