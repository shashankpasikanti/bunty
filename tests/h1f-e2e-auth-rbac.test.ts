import assert from "node:assert/strict";
import test from "node:test";
import { UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import { AppService } from "../apps/api/src/app.service.js";
import { ApiAuthGuard, apiAuthAuditSink, type ApiRequest } from "../apps/api/src/auth.guard.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { phase1ToolContracts } from "../packages/contracts/src/index.js";
import {
  InMemoryAuthAuditSink,
  InMemorySessionStore,
  ToolGatewayExecutor,
  validateSubmitCommandPayload,
  type RequestAuthConfig,
} from "../packages/security/src/index.js";
import { buildCommandCenterModel, buildExecutorInput, lookupRecord, submitMissionCommand, type MissionControlResult } from "../packages/ui/src/index.js";
import {
  authorizeRecordRead,
  createLocalDevelopmentPrincipal,
  handleMissionAction,
  handleMissionStreamOpen,
  handleRecordLookup,
  handleSubmitCommand,
  type MissionHttpContext,
  type MissionStorePort,
} from "../packages/ui/src/mission-http.js";

const root = process.cwd();
const project = "PRJ-PHASE1000";
const otherProject = "PRJ-FIXTUREDEFECT";
const tenant = "ORG-DEVELOPMENT";
const executeCommand = "Fix the failing test in the authorized BUNTY project and verify it.";

type PrincipalSeed = Omit<AuthenticatedPrincipal, "sessionId">;

const seeds = {
  alice: { userId: "USR-ALICE", roles: ["DEVELOPER"], scope: { tenantId: tenant, projectIds: [project] } },
  bob: { userId: "USR-BOB", roles: ["DEVELOPER"], scope: { tenantId: tenant, projectIds: [project] } },
  reviewer: { userId: "USR-REVIEWER", roles: ["REVIEWER"], scope: { tenantId: tenant, projectIds: [project] } },
  otherProjectReviewer: { userId: "USR-OTHERREVIEWER", roles: ["REVIEWER"], scope: { tenantId: tenant, projectIds: [otherProject] } },
  otherTenantOwner: { userId: "USR-OTHERTENANT", roles: ["OWNER"], scope: { tenantId: "ORG-OTHERTENANT", projectIds: [project] } },
  readOnly: { userId: "USR-READONLY", roles: ["READ_ONLY"], scope: { tenantId: tenant, projectIds: [project] } },
} satisfies Record<string, PrincipalSeed>;

function memoryStore(): MissionStorePort & { readonly missions: Map<string, MissionControlResult> } {
  const missions = new Map<string, MissionControlResult>();
  return {
    missions,
    async remember(result) {
      missions.set(result.mission.runId, result);
      return result;
    },
    async read(runId) {
      return missions.get(runId);
    },
    async findByRecordId(recordId) {
      return [...missions.values()].find((mission) => mission.records.some((record) => record.id === recordId));
    },
    async recent() {
      return [...missions.values()].sort((a, b) => b.mission.createdAt.localeCompare(a.mission.createdAt));
    },
    async update(runId, updater) {
      const current = missions.get(runId);
      if (!current) return undefined;
      const next = updater(current);
      missions.set(runId, next);
      return next;
    },
  };
}

function harness(mode: RequestAuthConfig["mode"] = "production") {
  const sessions = new InMemorySessionStore();
  const audit = new InMemoryAuthAuditSink();
  const store = memoryStore();
  const tokens = Object.fromEntries(Object.entries(seeds).map(([name, seed]) => [name, sessions.createSession(seed, 60_000).token])) as Record<keyof typeof seeds, string>;
  let nonce = 0;
  const context = (headers: Record<string, string> = {}): MissionHttpContext => ({
    headers: new Headers(headers),
    auth: mode === "production" ? { mode, sessionStore: sessions } : { mode },
    audit,
    store,
    root,
    now: () => `2026-10-07T05:00:${String(nonce).padStart(2, "0")}.000Z`,
    missionNonce: () => `H1F${String(++nonce).padStart(5, "0")}`,
  });
  const as = (name: keyof typeof seeds) => context({ authorization: `Bearer ${tokens[name]}` });
  return { sessions, audit, store, tokens, context, as };
}

async function submitAs(h: ReturnType<typeof harness>, name: keyof typeof seeds, body: Record<string, unknown> = { command: executeCommand, projectId: project, requestedMode: "EXECUTE" }) {
  return handleSubmitCommand(h.as(name), body);
}

test("h1f auth boundary: unconfigured mode, missing, invalid, expired and revoked sessions fail closed with audited 401", async () => {
  const unconfigured = harness("unconfigured");
  const denied = await handleSubmitCommand(unconfigured.context(), { command: executeCommand, projectId: project });
  assert.equal(denied.status, 401);
  assert.equal(unconfigured.audit.events.at(-1)?.principalUserId, "ANONYMOUS");
  assert.equal(unconfigured.audit.events.at(-1)?.decision, "DENY");

  const devWithoutPrincipal = harness("development");
  assert.equal((await handleSubmitCommand(devWithoutPrincipal.context(), { command: executeCommand, projectId: project })).status, 401);

  const h = harness();
  assert.equal((await handleSubmitCommand(h.context(), { command: executeCommand, projectId: project })).status, 401);
  assert.equal((await handleSubmitCommand(h.context({ authorization: "Bearer bunty_forged_token" }), { command: executeCommand, projectId: project })).status, 401);
  assert.equal((await handleSubmitCommand(h.context({ authorization: `Basic ${h.tokens.alice}` }), { command: executeCommand, projectId: project })).status, 401);
  const expired = h.sessions.createSession(seeds.alice, 1, new Date("2020-01-01T00:00:00.000Z"));
  assert.equal((await handleSubmitCommand(h.context({ authorization: `Bearer ${expired.token}` }), { command: executeCommand, projectId: project })).status, 401);
  h.sessions.revoke(h.tokens.bob);
  assert.equal((await submitAs(h, "bob")).status, 401);
  assert.equal(h.audit.events.filter((event) => event.principalUserId === "ANONYMOUS" && event.decision === "DENY").length, 5);
  assert.equal(h.store.missions.size, 0);

  const cookie = await handleSubmitCommand(h.context({ cookie: `theme=dark; bunty_session=${h.tokens.alice}` }), { command: executeCommand, projectId: project, requestedMode: "EXECUTE" });
  assert.equal(cookie.status, 200);
});

test("h1f user/session identity: mission owner is the session principal and client identity fields are rejected", async () => {
  const h = harness();
  const accepted = await submitAs(h, "alice");
  assert.equal(accepted.status, 200);
  const mission = accepted.mission as MissionControlResult;
  const aliceSession = h.sessions.getSession(h.tokens.alice);
  assert.equal(mission.contract.principalUserId, "USR-ALICE");
  assert.equal(mission.contract.sessionId, aliceSession?.sessionId);
  assert.equal(mission.contract.tenantId, tenant);

  for (const forged of [{ userId: "USR-ADMIN" }, { role: "OWNER" }, { principal: { userId: "USR-ADMIN" } }]) {
    const rejected = await submitAs(h, "alice", { command: executeCommand, projectId: project, ...forged });
    assert.equal(rejected.status, 400);
    assert.match(String(rejected.body["reason"]), /identity or role fields are not accepted/i);
    assert.equal(validateSubmitCommandPayload({ command: "Inspect the workspace safely.", ...forged }).allowed, false);
  }
});

test("h1f project isolation: cross-project and unregistered project commands are denied and audited", async () => {
  const h = harness();
  const crossProject = await submitAs(h, "alice", { command: executeCommand, projectId: otherProject, requestedMode: "EXECUTE" });
  assert.equal(crossProject.status, 403);
  assert.equal(crossProject.body["reason"], "Project scope mismatch.");
  assert.equal(h.audit.events.at(-1)?.decision, "DENY");
  assert.equal(h.audit.events.at(-1)?.projectId, otherProject);

  const unregistered = await submitAs(h, "alice", { command: executeCommand, projectId: "PRJ-UNREGISTERED" });
  assert.equal(unregistered.status, 403);
  assert.equal((await submitAs(h, "alice", { command: executeCommand })).status, 403);

  const outsider = { ...seeds.otherProjectReviewer, roles: ["DEVELOPER"] as const, sessionId: "SES-OUTSIDER" as const };
  assert.throws(() => submitMissionCommand({ command: executeCommand, projectId: project }, root, undefined, { principal: outsider }), /Project scope mismatch/);
  assert.equal(h.store.missions.size, 0);
});

test("h1f mission ownership: other users and tenants cannot read, stream, cancel or look up a mission", async () => {
  const h = harness();
  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  const runId = mission.mission.runId;

  assert.equal((await handleMissionStreamOpen(h.as("alice"), runId)).status, 200);
  for (const intruder of ["bob", "otherTenantOwner", "otherProjectReviewer", "readOnly"] as const) {
    assert.equal((await handleMissionStreamOpen(h.as(intruder), runId)).status, 404, `${intruder} stream`);
    assert.equal((await handleMissionAction(h.as(intruder), runId, { action: "CANCEL" })).status, 404, `${intruder} cancel`);
    const lookup = await handleRecordLookup(h.as(intruder), mission.mission.goalId, (current) => buildCommandCenterModel(root, current).records);
    assert.equal(lookup.status, 404, `${intruder} record lookup`);
  }
  assert.equal((await handleMissionStreamOpen(h.context(), runId)).status, 401);
  assert.equal(h.store.missions.get(runId)?.mission.status, "WAITING_FOR_APPROVAL");

  const cancelled = await handleMissionAction(h.as("alice"), runId, { action: "CANCEL" });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.mission?.mission.status, "CANCELLED");
});

test("h1f approval authority: only a project-scoped reviewer can grant; developer owner and other-project reviewer are denied", async () => {
  const h = harness();
  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  const runId = mission.mission.runId;
  const approvalId = mission.currentApproval?.id;
  assert.ok(approvalId);

  const ownerApprove = await handleMissionAction(h.as("alice"), runId, { action: "APPROVE", approvalId });
  assert.equal(ownerApprove.status, 403);
  assert.equal(ownerApprove.body["reason"], "Role is not allowed for requested action.");
  assert.equal((await handleMissionAction(h.as("otherProjectReviewer"), runId, { action: "APPROVE", approvalId })).status, 404);
  assert.equal((await handleMissionAction(h.as("otherTenantOwner"), runId, { action: "APPROVE", approvalId })).status, 404);
  assert.equal(h.store.missions.get(runId)?.currentApproval?.state, "REQUESTED");

  assert.equal((await handleMissionStreamOpen(h.as("reviewer"), runId)).status, 200);
  const forged = await handleMissionAction(h.as("reviewer"), runId, { action: "APPROVE", approvalId: "APP-FORGEDAPPROVAL1" });
  assert.equal(forged.status, 400);
  const granted = await handleMissionAction(h.as("reviewer"), runId, { action: "APPROVE", approvalId });
  assert.equal(granted.status, 200);
  assert.equal(granted.mission?.currentApproval?.state, "GRANTED");
  assert.equal(granted.mission?.currentApproval?.decidedBy, "USR-REVIEWER");
  assert.equal(granted.mission?.contract.principalUserId, "USR-ALICE");
});

test("h1f role enforcement: READ_ONLY cannot submit, and a downgraded owner session cannot read trace records", async () => {
  const h = harness();
  const readOnlySubmit = await submitAs(h, "readOnly");
  assert.equal(readOnlySubmit.status, 403);
  assert.equal(readOnlySubmit.body["reason"], "Role is not allowed for requested action.");

  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  const trace = mission.records.find((record) => record.type === "TRACE");
  assert.ok(trace);
  const downgraded = h.sessions.createSession({ ...seeds.alice, roles: ["READ_ONLY"] }, 60_000);
  const lookup = await handleRecordLookup(h.context({ authorization: `Bearer ${downgraded.token}` }), trace.id, (current) => buildCommandCenterModel(root, current).records);
  assert.equal(lookup.status, 403);
  assert.equal(lookup.body["reason"], "Role is not allowed for requested action.");
  const ownerLookup = await handleRecordLookup(h.as("alice"), trace.id, (current) => buildCommandCenterModel(root, current).records);
  assert.equal(ownerLookup.status, 200);
});

test("h1f tool gateway: executor acts as the mission owner scoped to one project and tool escalation is denied with audit events", async () => {
  const h = harness();
  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  const approved = (await handleMissionAction(h.as("reviewer"), mission.mission.runId, { action: "APPROVE", approvalId: mission.currentApproval?.id })).mission as MissionControlResult;
  const input = buildExecutorInput(approved, root);
  assert.equal(input.principal.userId, "USR-ALICE");
  assert.deepEqual(input.principal.scope.projectIds, [project]);
  assert.deepEqual(input.principal.roles, ["DEVELOPER"]);

  const gateway = new ToolGatewayExecutor(phase1ToolContracts);
  const envelope = { toolId: "TOOL-SANDBOX0001" as const, requestedScope: "sandbox:phase-1", actionClass: "REVERSIBLE_WRITE" as const, input: { command: "npm test" }, schema: { command: "string" as const } };
  const allowed = gateway.evaluate({ ...envelope, principal: input.principal, resource: { kind: "TOOL", tenantId: tenant, projectId: project, sensitivity: "INTERNAL" } });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.auditEvent?.decision, "ALLOW");
  assert.equal(allowed.auditEvent?.principalUserId, "USR-ALICE");

  const crossProject = gateway.evaluate({ ...envelope, principal: input.principal, resource: { kind: "TOOL", tenantId: tenant, projectId: otherProject, sensitivity: "INTERNAL" } });
  assert.equal(crossProject.allowed, false);
  assert.equal(crossProject.auditEvent?.decision, "DENY");
  const mcp = gateway.evaluate({ ...envelope, principal: input.principal, resource: { kind: "MCP", tenantId: tenant, projectId: project, sensitivity: "INTERNAL" } });
  assert.equal(mcp.allowed, false);
  assert.equal(mcp.auditEvent?.reason, "Role is not allowed for requested action.");
  const anonymous = gateway.evaluate({ ...envelope, resource: { kind: "TOOL", tenantId: tenant, projectId: project, sensitivity: "INTERNAL" } });
  assert.equal(anonymous.allowed, false);
});

test("h1f data access: lookupRecord honours the principal and system records fail closed for another tenant", async () => {
  const h = harness();
  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  const record = mission.records[0];
  assert.ok(record);
  const deniedCopy = { ...record, authorization: "DENIED" as const, denialReason: "Tenant scope mismatch." };
  assert.equal(lookupRecord(record.id, [deniedCopy], h.sessions.getSession(h.tokens.bob)?.principal), undefined);
  assert.equal(lookupRecord(record.id, [deniedCopy])?.id, record.id);

  const systemRecord = buildCommandCenterModel(root).records.find((item) => item.type === "EVIDENCE" && !mission.records.some((owned) => owned.id === item.id));
  assert.ok(systemRecord);
  const otherTenant = h.sessions.getSession(h.tokens.otherTenantOwner)?.principal;
  assert.ok(otherTenant);
  assert.equal(authorizeRecordRead(otherTenant, systemRecord, undefined, h.audit, "HTTP_WEB").decision, "DENY");
  const lookup = await handleRecordLookup(h.as("otherTenantOwner"), systemRecord.id, (current) => buildCommandCenterModel(root, current).records);
  assert.equal(lookup.status, 403);
  assert.equal(lookup.body["reason"], "Tenant scope mismatch.");
});

test("h1f unauthorized actions: unknown mission actions and client identity in actions are rejected without state change", async () => {
  const h = harness();
  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  const runId = mission.mission.runId;
  const unknown = await handleMissionAction(h.as("reviewer"), runId, { action: "DEPLOY", approvalId: mission.currentApproval?.id });
  assert.equal(unknown.status, 400);
  assert.match(String(unknown.body["reason"]), /Unknown mission action/);
  const forgedIdentity = await handleMissionAction(h.as("reviewer"), runId, { action: "APPROVE", approvalId: mission.currentApproval?.id, userId: "USR-ADMIN" });
  assert.equal(forgedIdentity.status, 400);
  assert.equal(h.store.missions.get(runId)?.currentApproval?.state, "REQUESTED");
  assert.equal((await handleMissionAction(h.as("alice"), "RUN-DOESNOTEXIST01", { action: "CANCEL" })).status, 404);
});

test("h1f fail closed: Nest API guard and service reject requests without an authenticated principal", () => {
  const previous = process.env["BUNTY_AUTH_MODE"];
  delete process.env["BUNTY_AUTH_MODE"];
  try {
    const guard = new ApiAuthGuard();
    const contextFor = (request: ApiRequest) => ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
    const before = apiAuthAuditSink.events.length;
    assert.throws(() => guard.canActivate(contextFor({ method: "POST", url: "/api/missions/commands", headers: {} })), UnauthorizedException);
    assert.equal(apiAuthAuditSink.events.length, before + 1);
    assert.equal(apiAuthAuditSink.events.at(-1)?.decision, "DENY");
    assert.equal(guard.canActivate(contextFor({ method: "GET", url: "/api/health", headers: {} })), true);

    process.env["BUNTY_AUTH_MODE"] = "development";
    const request: ApiRequest = { method: "POST", url: "/api/missions/commands", headers: {} };
    assert.equal(guard.canActivate(contextFor(request)), true);
    assert.equal(request.buntyPrincipal?.userId, "USR-DEVELOPMENT");

    process.env["BUNTY_AUTH_MODE"] = "enabled";
    assert.throws(() => guard.canActivate(contextFor({ method: "POST", url: "/api/commands", headers: {} })), UnauthorizedException);

    const service = new AppService();
    assert.throws(() => service.submitMission({ command: executeCommand, projectId: project }), UnauthorizedException);
    assert.throws(() => service.submitCommand({ command: "Inspect one scoped issue in the workspace." }), UnauthorizedException);
  } finally {
    if (previous === undefined) delete process.env["BUNTY_AUTH_MODE"];
    else process.env["BUNTY_AUTH_MODE"] = previous;
  }
});

test("h1f local development principal is explicit, registry-scoped and never derived from client input", () => {
  const principal = createLocalDevelopmentPrincipal(root);
  assert.equal(principal.userId, "USR-DEVELOPMENT");
  assert.equal(principal.scope.tenantId, tenant);
  assert.deepEqual(principal.roles, ["OWNER", "DEVELOPER", "REVIEWER"]);
  assert.ok(principal.scope.projectIds.includes(project));
  assert.equal(principal.scope.projectIds.includes("PRJ-ANYCLIENTVALUE" as never), false);
});

test("h1f auditability: every allow and deny decision records principal, action, resource, decision and reason", async () => {
  const h = harness();
  const mission = (await submitAs(h, "alice")).mission as MissionControlResult;
  await handleMissionStreamOpen(h.as("bob"), mission.mission.runId);
  await handleMissionAction(h.as("alice"), mission.mission.runId, { action: "APPROVE", approvalId: mission.currentApproval?.id });
  await handleMissionAction(h.as("reviewer"), mission.mission.runId, { action: "REJECT", approvalId: mission.currentApproval?.id });
  await handleSubmitCommand(h.context(), { command: executeCommand, projectId: project });

  const events = h.audit.events;
  assert.ok(events.some((event) => event.principalUserId === "USR-ALICE" && event.action === "COMMAND_SUBMIT" && event.decision === "ALLOW"));
  assert.ok(events.some((event) => event.principalUserId === "USR-BOB" && event.channel === "SSE" && event.decision === "DENY" && event.resourceId === mission.currentApproval?.id));
  assert.ok(events.some((event) => event.principalUserId === "USR-ALICE" && event.action === "APPROVAL_GRANT" && event.decision === "DENY"));
  assert.ok(events.some((event) => event.principalUserId === "USR-REVIEWER" && event.action === "APPROVAL_GRANT" && event.decision === "ALLOW"));
  assert.ok(events.some((event) => event.principalUserId === "ANONYMOUS" && event.decision === "DENY"));
  for (const event of events) {
    assert.match(event.id, /^AUD-[0-9A-F]{20}$/);
    assert.ok(event.reason.length > 0);
    assert.ok(event.action && event.resourceKind && event.decision && event.channel && event.occurredAt);
  }
  assert.equal(new Set(events.map((event) => event.id)).size, events.length);
});
