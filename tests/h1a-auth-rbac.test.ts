import assert from "node:assert/strict";
import test from "node:test";
import { createDevelopmentPrincipal } from "../packages/domain/src/index.js";
import {
  AuthorizationEngine,
  InMemorySessionStore,
  SessionAuthAdapter,
  ToolGateway,
  createAuthAdapter,
} from "../packages/security/src/index.js";
import { BuntyCore } from "../packages/domain/src/index.js";
import { phase1ToolContracts } from "../packages/contracts/src/index.js";

test("h1a: authentication fails closed unless development mode is explicit", () => {
  const principal = createDevelopmentPrincipal();

  assert.equal(createAuthAdapter({ mode: "production" }).authenticate({}).authenticated, false);
  assert.equal(createAuthAdapter({ mode: "development", developmentPrincipal: principal }).authenticate({}).authenticated, true);
  assert.throws(() => createAuthAdapter({ mode: "development" }), /explicit synthetic principal/);
});

test("h1a: sessions expire revoke and rotate without trusting frontend identity fields", () => {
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

test("h1a: command submission rejects missing auth and forged frontend identity", () => {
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

test("h1a: authorization blocks IDOR cross tenant project user and privilege escalation", () => {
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

test("h1a: tool gateway rejects unauthenticated and reviewer tool execution", () => {
  const gateway = new ToolGateway(phase1ToolContracts);
  const reviewer = createDevelopmentPrincipal({ roles: ["REVIEWER"] });
  const resource = {
    kind: "TOOL" as const,
    resourceId: "TOOL-SANDBOX0001",
    tenantId: reviewer.scope.tenantId,
    projectId: "PRJ-PHASE1000" as const,
    sensitivity: "INTERNAL" as const,
  };

  assert.equal(
    gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: {},
      resource,
    }).allowed,
    false,
  );

  assert.equal(
    gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: {},
      principal: reviewer,
      resource,
    }).allowed,
    false,
  );
});

test("h1a: privileged MCP execution requires approval", () => {
  const authz = new AuthorizationEngine();
  const operator = createDevelopmentPrincipal({ roles: ["OPERATOR"] });

  assert.equal(
    authz.evaluate(operator, {
      action: "MCP_EXECUTE",
      actionClass: "PRIVILEGED",
      resource: {
        kind: "MCP",
        resourceId: "MCP-LOCALREAD",
        tenantId: operator.scope.tenantId,
        projectId: "PRJ-PHASE1000",
        sensitivity: "INTERNAL",
      },
    }).decision,
    "REQUIRE_APPROVAL",
  );
});
