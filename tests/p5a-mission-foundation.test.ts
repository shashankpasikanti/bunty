import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuntyId, isBuntyId, type BuntyId } from "../packages/contracts/src/ids.js";
import { AuditLedger } from "../services/self-development/src/audit-ledger.js";
import { protectedMatch } from "../services/self-development/src/protected-boundary.js";
import {
  AGENT_RECORD_FIELDS,
  ACCEPTANCE_SPECS_PATH,
  acceptanceReadiness,
  CANONICAL_REGISTRY_PATHS,
  FailurePatternStore,
  IncidentRegistry,
  MISSION_TRANSITIONS,
  MissionStore,
  NEVER_DELEGATED,
  agentIdFor,
  applyAcceptanceSpecProposal,
  applyCapabilityStateProposal,
  approveMission,
  authActionsForRole,
  backfillIncidents,
  buildFailureRecord,
  cancelMission,
  capabilityDoneLabel,
  capabilityStateProposalPath,
  completeMission,
  continueMission,
  createMission,
  delegatedAuthorityFor,
  engineExecutability,
  formatMissionCard,
  incidentEntry,
  linkMissionWork,
  loadCanonicalRegistries,
  loadIncidentSeed,
  loadLessons,
  loadRoleRegistry,
  planBoundedCampaign,
  completionCommandIssues,
  missionIdFor,
  missionCompletionAction,
  patternsFromLessons,
  retrySafety,
  seedEntries,
  selectNextMission,
  syncMission,
  transitionMission,
  validateNextAction,
  validateAgent,
  validateAgentRegistry,
  validateFailureRecord,
  validateMission,
  validatePattern,
  validateRoleRegistry,
  type AgentRecord,
  type ControllerOutcome,
  type Mission,
  type MissionDraft,
  type RoleDefinition,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = { actor: "USR-P5ATESTHUMAN1", authMode: "development" } as const;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function fixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5a-"));
  for (const dir of ["docs/status", "docs/roadmap", "docs/self-improvement", "docs/agents"]) cpSync(join(repoRoot, dir), join(root, dir), { recursive: true });
  return root;
}

function editJson(root: string, path: string, edit: (json: any) => void): void {
  const file = join(root, path);
  const json = JSON.parse(readFileSync(file, "utf8"));
  edit(json);
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
}

/** A fixture with exactly one unambiguous engine-executable candidate (CAP-UX-900 via P5-900) and every other P5 item closed. */
function singleCandidateRoot(): string {
  const root = fixtureRoot();
  editJson(root, CANONICAL_REGISTRY_PATHS.backlog, (json) => {
    for (const item of json.items) if (item.ID.startsWith("P5-")) item.STATUS = "PASS";
    json.items.push({ ID: "P5-900", TITLE: "Fixture UI label helper", STATUS: "PLANNED", PRIORITY: "HIGH", CAPABILITY_REFS: ["CAP-UX-900"], EVIDENCE: [], NOTES: "test fixture" });
  });
  editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
    json.capabilities.push({ CAPABILITY_ID: "CAP-UX-900", NAME: "Fixture label helper", AREA: "UX", PARENT: null, STATUS: "PLANNED", VERIFICATION_LEVEL: "NONE", PRIORITY: "CRITICAL", EVIDENCE: [], DEPENDS_ON: [], BACKLOG_REFS: ["P5-900"], GAP_REFS: [], NOTES: "test fixture", LAST_UPDATED: "2026-10-08" });
  });
  editJson(root, CANONICAL_REGISTRY_PATHS.policy, (json) => {
    json.area_directories.UX = ["packages/language/src/"];
  });
  editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
    json.specs.push({
      CAPABILITY_ID: "CAP-UX-900",
      BACKLOG_ID: "P5-900",
      GOAL: "Implement the fixture label helper for the continue-controller readiness regression.",
      DELIVERABLES: {
        implementation: "packages/language/src/fixture-label-helper.ts",
        test: "tests/p5-fixture-label-helper.test.ts",
      },
      MAX_FILES: 2,
      PROHIBITED: ["services/self-development/src/phase5/continue-controller.ts", "services/engineering-executor/"],
      CRITERIA: [
        {
          ID: "AC-01",
          TOPIC: "fixture helper",
          CRITERION: "AC-01 The fixture runtime implements the Fixture label helper capability recorded in the canonical registry.",
          TEST: "AC-01 proves the fixture label helper",
          SOURCES: [{ doc: "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json", quote: "Fixture label helper" }],
        },
      ],
    });
  });
  return root;
}

function draftableAcceptanceProposal(): { root: string; proposalPath: string; proposal: any; beforeSpecs: string } {
  const root = singleCandidateRoot();
  editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
    json.specs = json.specs.filter((item: any) => item.CAPABILITY_ID !== "CAP-UX-900");
  });
  writeFileSync(
    join(root, "docs", "agents", "FIXTURE_ACCEPTANCE.md"),
    [
      "# Fixture acceptance",
      "",
      "Label helper returns canonical labels for UI entries before a work step is acknowledged.",
      "Label helper reports missing labels without changing persisted mission state.",
    ].join("\n"),
  );
  editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
    const capability = json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
    capability.NOTES = "Design: docs/agents/FIXTURE_ACCEPTANCE.md.";
  });
  const outcome = continueMission({ root });
  assert.equal(outcome.kind, "REQUIRES_REGISTRY_UPDATE");
  const state = new MissionStore(root, "PRJ-BUNTY").load();
  const proposalPath = join(root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", `${state.NEXT_RECOMMENDED_MISSION!.MISSION_ID}.acceptance-spec-proposal.json`);
  return { root, proposalPath, proposal: JSON.parse(readFileSync(proposalPath, "utf8")), beforeSpecs: readFileSync(join(root, ACCEPTANCE_SPECS_PATH), "utf8") };
}

function registryHashes(root: string): string[] {
  return Object.values(CANONICAL_REGISTRY_PATHS).map((path) => sha(readFileSync(join(root, path), "utf8")));
}

function registryCapability(root: string, capabilityId: string): any {
  return JSON.parse(readFileSync(join(root, CANONICAL_REGISTRY_PATHS.capabilities), "utf8")).capabilities.find((item: any) => item.CAPABILITY_ID === capabilityId);
}

function draft(overrides: Partial<MissionDraft> = {}): MissionDraft {
  return {
    projectId: "PRJ-BUNTY",
    runtimeProjectId: "PRJ-PHASE1000",
    capabilityId: "CAP-GAP-001",
    backlogId: "P5-006",
    goal: "Capability registry reader for the gap engine",
    why: "Highest-ranked eligible candidate.",
    priority: "MEDIUM",
    risk: "LOW",
    dependencies: [],
    expectedScope: ["packages/language/src/"],
    executionPath: "SELF_DEV_ENGINE",
    registryHash: sha("registries"),
    createdAt: "2026-10-08T00:00:00.000Z",
    ...overrides,
  };
}

function writeWorkOrder(root: string, status: string, options: { project?: string; requester?: string; accepted?: boolean } = {}): BuntyId<"WORK"> {
  const workId = createBuntyId("WORK", sha(`${root}:${status}:${Math.random()}`));
  const dir = join(root, "artifacts", "self-dev", workId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ WORK_ID: workId, PROJECT_ID: options.project ?? "PRJ-PHASE1000", REQUESTER: options.requester ?? HUMAN.actor, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, workId);
  ledger.append("BASELINE", { WORK_ID: workId }, {});
  if (status !== "READY") ledger.append("EXECUTOR_RUN", { WORK_ID: workId }, { runId: createBuntyId("RUN", sha(`${workId}:run`)) });
  if (["PROPOSED", "ACCEPTED"].includes(status)) ledger.append("VERIFIED", { WORK_ID: workId }, {});
  if (options.accepted) ledger.append("DECISION_APPROVED", { WORK_ID: workId, COMMIT_ID: "abc1234def5678" }, { acceptedBranch: `bunty/accepted/${workId}` });
  return workId;
}

function setWorkStatus(root: string, workId: string, status: string): void {
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), STATUS: status }));
}

function planned(outcome: ControllerOutcome): Mission {
  assert.ok(outcome.kind === "PLANNED" || outcome.kind === "RESUMED", `expected a mission, got ${outcome.kind}: ${"message" in outcome ? outcome.message : ""}`);
  return outcome.mission;
}

describe("P5A schemas and stable IDs", () => {
  it("mission schema: a created mission validates, invalid fields fail closed, IDs are stable", () => {
    const mission = createMission(draft());
    assert.deepEqual(validateMission(mission), []);
    assert.equal(mission.STATUS, "PLANNED");
    assert.equal(mission.MISSION_ID, createMission(draft()).MISSION_ID);
    assert.notEqual(mission.MISSION_ID, createMission(draft({ registryHash: sha("changed") })).MISSION_ID);
    assert.equal(mission.MISSION_ID, missionIdFor("PRJ-BUNTY", "CAP-GAP-001", "P5-006", sha("registries")));
    assert.ok(validateMission({ ...mission, GOAL: "short" }).some((issue) => issue.includes("GOAL")));
    assert.ok(validateMission({ ...mission, TOOL_POLICY: { default: "ALLOW" as "DENY", allowed: [] } }).some((issue) => issue.includes("TOOL_POLICY")));
    assert.ok(validateMission({ ...mission, COST_BUDGET: { maxCostUsd: 50 } }).some((issue) => issue.includes("COST_BUDGET")));
    assert.ok(validateMission({ ...mission, STATUS: "APPROVED" }).some((issue) => issue.includes("APPROVED_BY")));
    assert.ok(validateMission({ ...mission, APPROVAL_GATES: ["WORK_ORDER_DECISION"] }).some((issue) => issue.includes("APPROVAL_GATES")));
    assert.ok(validateMission({ ...mission, PROJECT_ID: "bunty" as BuntyId<"PRJ"> }).some((issue) => issue.includes("PROJECT_ID")));
  });

  it("mission lifecycle: approval and completion need a human, completion needs every work order ACCEPTED, terminal states have no exits", () => {
    const mission = createMission(draft());
    assert.throws(() => transitionMission(mission, "APPROVED", { nextAction: "x" }), /human USR identity/);
    assert.throws(() => transitionMission(mission, "APPROVED", { actor: "SVC-IMPLEMENTER01", nextAction: "x" }), /human USR identity/);
    assert.throws(() => transitionMission(createMission(draft({ executionPath: "NEEDS_APPROVED_SCOPE_CHANGE" })), "APPROVED", { actor: HUMAN.actor, nextAction: "x" }), /scope change/);
    assert.throws(() => transitionMission(mission, "COMPLETE", { actor: HUMAN.actor, nextAction: "x" }), /cannot move/);
    const approved = transitionMission(mission, "APPROVED", { actor: HUMAN.actor, nextAction: "x" });
    assert.equal(approved.APPROVED_BY, HUMAN.actor);
    assert.throws(() => transitionMission(approved, "RUNNING", { nextAction: "x" }), /governed work order/);
    const workId = createBuntyId("WORK", sha("w1"));
    let review: Mission = { ...approved, WORK_IDS: [workId] };
    for (const status of ["RUNNING", "VERIFYING", "REVIEW", "HUMAN_APPROVAL"] as const) review = transitionMission(review, status, { nextAction: "x" });
    assert.throws(() => transitionMission(review, "COMPLETE", { actor: HUMAN.actor, workOrderStatuses: { [workId]: "PROPOSED" }, nextAction: "x" }), /not ACCEPTED/);
    assert.throws(() => transitionMission(review, "COMPLETE", { workOrderStatuses: { [workId]: "ACCEPTED" }, nextAction: "x" }), /human USR identity/);
    const complete = transitionMission(review, "COMPLETE", { actor: HUMAN.actor, workOrderStatuses: { [workId]: "ACCEPTED" }, nextAction: "x" });
    assert.deepEqual(validateMission(complete), []);
    for (const terminal of ["COMPLETE", "FAILED", "CANCELLED"] as const) assert.deepEqual(MISSION_TRANSITIONS[terminal], []);
  });

  it("incident schema: failure records carry the required output fields and security failures are never retry-safe", () => {
    const record = buildFailureRecord({ projectId: "PRJ-BUNTY", sourceKey: "TEST:1", code: "PATH_REJECTED", summary: "Path outside approved scope." });
    assert.deepEqual(validateFailureRecord(record), []);
    for (const field of ["ERROR_ID", "INCIDENT_ID", "PROJECT_ID", "CLASS", "EVIDENCE", "RETRY_SAFE", "HUMAN_REQUIRED", "NEXT_ACTION"]) assert.ok(field in record, field);
    assert.ok(isBuntyId(record.ERROR_ID) && record.ERROR_ID.startsWith("ERR-"));
    assert.ok(isBuntyId(record.INCIDENT_ID) && record.INCIDENT_ID.startsWith("INC-"));
    assert.equal(record.ERROR_ID, buildFailureRecord({ projectId: "PRJ-BUNTY", sourceKey: "TEST:1", code: "PATH_REJECTED", summary: "again" }).ERROR_ID);
    assert.ok(validateFailureRecord({ ...record, CLASS: "SECURITY_EVENT", RETRY_SAFE: true, HUMAN_REQUIRED: false }).length > 0);
    assert.ok(validateFailureRecord({ ...record, RETRY_SAFE: true, HUMAN_REQUIRED: true }).length > 0);
    assert.equal(retrySafety("TIMEOUT").RETRY_SAFE, true);
    assert.equal(retrySafety("TIMEOUT", { boundaryCrossed: true }).RETRY_SAFE, false);
    assert.equal(retrySafety("SECURITY_EVENT").HUMAN_REQUIRED, true);
  });

  it("incident registry: per project, hash-chained, idempotent backfill, tamper detected", () => {
    const root = fixtureRoot();
    const registry = new IncidentRegistry(root, "PRJ-BUNTY");
    const seed = loadIncidentSeed(repoRoot);
    const first = backfillIncidents(registry, seed);
    assert.ok(first.recorded >= 8);
    assert.deepEqual(backfillIncidents(registry, seed), { recorded: 0, skipped: first.recorded });
    assert.ok(registry.incidents().length >= 6);
    const other = buildFailureRecord({ projectId: "PRJ-OTHERPROJECT", sourceKey: "X", code: "TEST_FAILED", summary: "other project" });
    assert.throws(() => registry.record(incidentEntry(other, "X")), /never cross projects/);
    const path = join(root, "artifacts", "phase5", "PRJ-BUNTY", "incidents.jsonl");
    writeFileSync(path, readFileSync(path, "utf8").replace("BSD-012-RUN-1", "BSD-012-RUN-9"));
    assert.throws(() => registry.failures(), /failed verification/);
  });

  it("agent schema: zero registered agents, record fields match, permissions stay within the role", () => {
    const roles = loadRoleRegistry(repoRoot);
    assert.deepEqual(roles.agents, []);
    assert.deepEqual(roles.agent_record_fields, [...AGENT_RECORD_FIELDS]);
    const developer = roles.roles.find((role) => role.ROLE_ID === "ROLE-DEVELOPER")!;
    const agent: AgentRecord = {
      AGENT_ID: agentIdFor("PRJ-BUNTY", "ROLE-DEVELOPER", "1"),
      ROLE_ID: "ROLE-DEVELOPER",
      DISPLAY_NAME: "Dev 1",
      PROJECT_ID: "PRJ-BUNTY",
      MISSION_ID: null,
      STATUS: "REGISTERED",
      PERMISSIONS: developer.ALLOWED_ACTIONS.slice(0, 2),
      TOOLS: [],
      MODEL_POLICY: { route: "WORK_ORDER_MODEL_ROUTER", maxModelCalls: 2 },
      CONTEXT_SCOPE: { projectId: "PRJ-BUNTY", missionOnly: true },
      RESOURCE_BUDGET: { preflight: "REQUIRED" },
      COST_BUDGET: { maxCostUsd: 1 },
      CHECKPOINT: null,
      LAST_HEARTBEAT: null,
    };
    assert.deepEqual(validateAgent(agent, roles.roles), []);
    assert.equal(agent.AGENT_ID, agentIdFor("PRJ-BUNTY", "ROLE-DEVELOPER", "1"));
    assert.ok(validateAgent({ ...agent, PERMISSIONS: ["OPERATE_WORKERS"] }, roles.roles).some((issue) => issue.includes("outside role")));
    assert.ok(validateAgent({ ...agent, PERMISSIONS: [developer.FORBIDDEN_ACTIONS[0]!] }, roles.roles).some((issue) => issue.includes("outside role") || issue.includes("forbidden")));
    assert.ok(validateAgent({ ...agent, ROLE_ID: "ROLE-UNKNOWN" }, roles.roles).some((issue) => issue.includes("not in the role registry")));
    assert.ok(validateAgent({ ...agent, CONTEXT_SCOPE: { projectId: "PRJ-PHASE1000", missionOnly: true } }, roles.roles).some((issue) => issue.includes("CONTEXT_SCOPE")));
    assert.ok(validateAgent({ ...agent, STATUS: "RUNNING" }, roles.roles).some((issue) => issue.includes("MISSION_ID")));
    assert.ok(validateAgentRegistry([agent, agent], roles.roles).some((issue) => issue.includes("Duplicate AGENT_ID")));
  });

  it("stable IDs with the new prefixes and no duplicate IDs in the seeded records", () => {
    for (const prefix of ["INC", "MSN", "ROLE", "PAT", "AGT"] as const) assert.ok(isBuntyId(createBuntyId(prefix, sha(prefix))));
    const entries = seedEntries(loadIncidentSeed(repoRoot));
    assert.equal(new Set(entries.map((entry) => entry.ERROR_ID)).size, entries.length);
    assert.deepEqual(seedEntries(loadIncidentSeed(repoRoot)).map((entry) => entry.ERROR_ID), entries.map((entry) => entry.ERROR_ID));
    const patterns = patternsFromLessons("PRJ-BUNTY", loadLessons(repoRoot), entries);
    assert.equal(new Set(patterns.map((pattern) => pattern.PATTERN_ID)).size, patterns.length);
    const roleIds = loadRoleRegistry(repoRoot).roles.map((role) => role.ROLE_ID);
    assert.equal(new Set(roleIds).size, roleIds.length);
  });
});

describe("P5A failure memory and role model", () => {
  it("failure patterns come from VERIFIED lessons, link incidents, persist and refuse duplicates", () => {
    const root = fixtureRoot();
    const lessons = loadLessons(repoRoot);
    const entries = seedEntries(loadIncidentSeed(repoRoot));
    const patterns = patternsFromLessons("PRJ-BUNTY", lessons, entries);
    assert.equal(patterns.length, lessons.filter((lesson) => lesson.STATUS === "VERIFIED").length);
    assert.ok(patterns.some((pattern) => pattern.INCIDENT_IDS.length > 0));
    for (const pattern of patterns) assert.deepEqual(validatePattern(pattern), []);
    const store = FailurePatternStore.forProject(root, "PRJ-BUNTY");
    assert.deepEqual(store.seed(patterns), { added: patterns.length, skipped: 0 });
    assert.deepEqual(FailurePatternStore.forProject(root, "PRJ-BUNTY").seed(patterns), { added: 0, skipped: patterns.length });
    assert.throws(() => store.add(patterns[0]!), /Duplicate failure pattern/);
    assert.throws(() => store.add({ ...patterns[0]!, SCOPE: "PORTFOLIO" }), /PORTFOLIO/);
    assert.throws(() => store.setStatus(patterns[0]!.PATTERN_ID, "RETIRED", " "), /reason/);
    store.setStatus(patterns[0]!.PATTERN_ID, "RETIRED", "superseded by test");
    assert.equal(FailurePatternStore.forProject(root, "PRJ-BUNTY").list().length, patterns.length);
    const linked = patterns.find((pattern) => pattern.INCIDENT_IDS.length > 0)!;
    assert.ok(store.linkedTo(linked.INCIDENT_IDS[0]!).length > 0);
  });

  it("role registry is valid and maps to existing AuthActions without ever delegating approval", () => {
    const roles = loadRoleRegistry(repoRoot);
    assert.deepEqual(validateRoleRegistry(roles), []);
    for (const role of roles.roles) for (const action of authActionsForRole(role)) assert.ok(!NEVER_DELEGATED.includes(action), `${role.ROLE_ID} ${action}`);
    const owner: RoleDefinition = { ...roles.roles[0]!, ROLE_ID: "ROLE-OWNERISH", AUTH_ROLE: "OWNER" };
    assert.ok(validateRoleRegistry({ ...roles, roles: [...roles.roles, owner] }).some((issue) => issue.includes("not allowed")));
    assert.ok(validateRoleRegistry({ ...roles, roles: [...roles.roles, roles.roles[0]!] }).some((issue) => issue.includes("Duplicate ROLE_ID")));
    assert.ok(validateRoleRegistry({ ...roles, roles: [{ ...roles.roles[0]!, ALLOWED_ACTIONS: ["APPROVE_MERGE"] }] }).some((issue) => issue.includes("approval")));
    const developer = roles.roles.find((role) => role.ROLE_ID === "ROLE-DEVELOPER")!;
    const request = { agentId: agentIdFor("PRJ-BUNTY", "ROLE-DEVELOPER", "1"), role: developer, permissions: [...developer.ALLOWED_ACTIONS, "UNKNOWN_VERB", "APPROVE_MERGE"], runId: createBuntyId("RUN", sha("run")), principalUserId: HUMAN.actor as BuntyId<"USR">, expiresAt: "2026-10-09T00:00:00.000Z" };
    const authority = delegatedAuthorityFor(request);
    assert.equal(authority.missionId, request.runId);
    assert.ok(authority.allowedActions.length > 0);
    assert.ok(!authority.allowedActions.includes("APPROVAL_GRANT"));
    assert.throws(() => delegatedAuthorityFor({ ...request, principalUserId: "SVC-IMPLEMENTER01" as BuntyId<"USR"> }), /human USR principal/);
    assert.throws(() => delegatedAuthorityFor({ ...request, runId: createBuntyId("WORK", sha("w")) as unknown as BuntyId<"RUN"> }), /one RUN/);
  });
});

describe("P5A CONTINUE controller", () => {
  it("reads the canonical registries and selects only eligible PRJ-BUNTY Phase 5 candidates", () => {
    const registries = loadCanonicalRegistries(repoRoot);
    const result = selectNextMission(registries, { root: repoRoot, projectId: "PRJ-BUNTY" });
    assert.notEqual(result.kind, "REFUSED", "REFUSED" === result.kind ? result.reason : "");
    if (result.kind === "SELECTED" || result.kind === "AMBIGUOUS") {
      const byId = new Map(registries.capabilities.map((capability) => [capability.CAPABILITY_ID, capability]));
      for (const candidate of result.considered) {
        assert.ok(candidate.backlog.ID.startsWith("P5-"));
        assert.ok(!["PROVEN", "COMPLETE", "BLOCKED", "GATED", "DEFERRED", "REJECTED"].includes(candidate.capability.STATUS));
        assert.notEqual(candidate.backlog.REQUIRES_FROZEN_CHANGE, "YES");
        for (const dependency of candidate.capability.DEPENDS_ON) {
          const record = byId.get(dependency)!;
          assert.ok(["PROVEN", "COMPLETE"].includes(record.STATUS) || registries.policy.verification_level_order.indexOf(record.VERIFICATION_LEVEL) >= registries.policy.verification_level_order.indexOf("FULL_REGRESSION_VERIFIED"), `${candidate.capability.CAPABILITY_ID} -> ${dependency}`);
        }
      }
      assert.ok(result.considered.every((candidate) => candidate.capability.CAPABILITY_ID !== "CAP-MSN-002"));
    }
    const capMsn002 = registries.capabilities.find((capability) => capability.CAPABILITY_ID === "CAP-MSN-002")!;
    assert.deepEqual([capMsn002.STATUS, capMsn002.VERIFICATION_LEVEL], ["COMPLETE", "PROVEN"]);
    assert.ok(registries.backlog.filter((item) => item.REQUIRES_FROZEN_CHANGE === "YES").every((item) => !("considered" in result) || result.considered.every((candidate) => candidate.backlog.ID !== item.ID)));
  });

  it("respects dependencies and ignores BLOCKED, GATED and PROVEN capabilities", () => {
    const root = singleCandidateRoot();
    editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
      const candidate = json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
      candidate.DEPENDS_ON = ["CAP-GAP-004"];
    });
    let result = selectNextMission(loadCanonicalRegistries(root), { root, projectId: "PRJ-BUNTY" });
    assert.equal(result.kind, "NONE");
    assert.ok(result.kind === "NONE" && result.excluded.some((item) => item.id.startsWith("CAP-UX-900") && item.reason.includes("Dependencies not satisfied")));
    for (const status of ["BLOCKED", "GATED", "PROVEN"]) {
      editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
        const candidate = json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
        candidate.DEPENDS_ON = [];
        candidate.STATUS = status;
        if (status === "PROVEN") candidate.VERIFICATION_LEVEL = "PROVEN";
      });
      result = selectNextMission(loadCanonicalRegistries(root), { root, projectId: "PRJ-BUNTY" });
      assert.equal(result.kind, "NONE", status);
      assert.ok(result.kind === "NONE" && result.excluded.some((item) => item.reason.includes(`status ${status}`)), status);
    }
  });

  it("an ambiguous selection stops without creating a mission", () => {
    const root = singleCandidateRoot();
    editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
      json.capabilities.push({ ...json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900"), CAPABILITY_ID: "CAP-UX-901", BACKLOG_REFS: ["P5-900"] });
    });
    editJson(root, CANONICAL_REGISTRY_PATHS.backlog, (json) => {
      json.items.find((item: any) => item.ID === "P5-900").CAPABILITY_REFS = ["CAP-UX-900", "CAP-UX-901"];
    });
    const outcome = continueMission({ root });
    assert.equal(outcome.kind, "AMBIGUOUS");
    assert.ok(outcome.kind === "AMBIGUOUS" && outcome.selection?.kind === "AMBIGUOUS" && outcome.selection.tied.length === 2);
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION, null);
  });

  it("acts on PRJ-BUNTY only and records a POLICY_DENIAL incident otherwise", () => {
    const root = singleCandidateRoot();
    const outcome = continueMission({ root, projectId: "PRJ-PHASE1000" });
    assert.equal(outcome.kind, "REFUSED");
    assert.ok(outcome.kind === "REFUSED" && outcome.failure.CLASS === "POLICY_DENIAL" && outcome.failure.HUMAN_REQUIRED && !outcome.failure.RETRY_SAFE);
    assert.equal(new IncidentRegistry(root, "PRJ-BUNTY").failures().length, 1);
    assert.equal(selectNextMission(loadCanonicalRegistries(root), { root, projectId: "PRJ-FIXTURECLEAN0" }).kind, "REFUSED");
  });

  it("cannot bypass human approval", () => {
    const root = singleCandidateRoot();
    const mission = planned(continueMission({ root }));
    assert.equal(mission.STATUS, "PLANNED");
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().PENDING_APPROVAL?.GATE, "MISSION_APPROVAL");
    assert.ok(formatMissionCard(mission, undefined).includes("APPROVAL_REQUIRED: YES"));
    assert.equal(approveMission({ root }, mission.MISSION_ID, { actor: HUMAN.actor, authMode: undefined }).kind, "REFUSED");
    assert.equal(approveMission({ root }, mission.MISSION_ID, { actor: "SVC-IMPLEMENTER01", authMode: "development" }).kind, "REFUSED");
    assert.equal(approveMission({ root }, mission.MISSION_ID, { actor: "bunty", authMode: "development" }).kind, "REFUSED");
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, writeWorkOrder(root, "READY")).kind, "REFUSED");
    assert.equal(completeMission({ root }, mission.MISSION_ID, HUMAN).kind, "REFUSED");
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION?.STATUS, "PLANNED");
  });

  it("pre-approval readiness allows a candidate with a valid committed acceptance spec", () => {
    const root = singleCandidateRoot();
    const outcome = continueMission({ root });
    const mission = planned(outcome);
    const state = new MissionStore(root, "PRJ-BUNTY").load();
    assert.equal(mission.CAPABILITY_ID, "CAP-UX-900");
    assert.equal(state.CURRENT_MISSION?.MISSION_ID, mission.MISSION_ID);
    assert.equal(state.PENDING_APPROVAL?.GATE, "MISSION_APPROVAL");
    assert.equal(state.BLOCKERS.length, 0);
  });

  it("pre-approval readiness reports missing canonical docs when no acceptance spec can be drafted", () => {
    const root = singleCandidateRoot();
    editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
      json.specs = json.specs.filter((item: any) => item.CAPABILITY_ID !== "CAP-UX-900");
    });
    const outcome = continueMission({ root });
    assert.equal(outcome.kind, "REQUIRES_REGISTRY_UPDATE");
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /EXECUTION_READY=NO/);
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /could not safely draft an acceptance contract/);
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /No Design: <path>\.md source is recorded/);
    const state = new MissionStore(root, "PRJ-BUNTY").load();
    assert.equal(state.CURRENT_MISSION, null);
    assert.equal(state.PENDING_APPROVAL, null);
    assert.equal(state.NEXT_RECOMMENDED_MISSION?.CAPABILITY_ID, "CAP-UX-900");
    assert.equal(existsSync(join(root, "artifacts", "self-dev")), false);
    assert.ok(new MissionStore(root, "PRJ-BUNTY").history().some((entry) => entry.event === "EXECUTION_READINESS_BLOCKED"));
  });

  it("pre-approval readiness drafts a source-backed acceptance-spec proposal without creating a mission", () => {
    const root = singleCandidateRoot();
    editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
      json.specs = json.specs.filter((item: any) => item.CAPABILITY_ID !== "CAP-UX-900");
    });
    writeFileSync(
      join(root, "docs", "agents", "FIXTURE_ACCEPTANCE.md"),
      [
        "# Fixture acceptance",
        "",
        "Label helper returns canonical labels for UI entries before a work step is acknowledged.",
        "Label helper reports missing labels without changing persisted mission state.",
      ].join("\n"),
    );
    editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
      const capability = json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
      capability.NOTES = "Design: docs/agents/FIXTURE_ACCEPTANCE.md.";
    });
    const outcome = continueMission({ root });
    assert.equal(outcome.kind, "REQUIRES_REGISTRY_UPDATE");
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /DRAFT acceptance-contract proposal/);
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /node scripts\/bunty\.mjs acceptance-spec apply/);
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /--decision APPROVE/);
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /--decision REJECT/);
    const state = new MissionStore(root, "PRJ-BUNTY").load();
    assert.equal(state.CURRENT_MISSION, null);
    assert.equal(state.PENDING_APPROVAL, null);
    assert.equal(state.NEXT_RECOMMENDED_MISSION?.CAPABILITY_ID, "CAP-UX-900");
    assert.equal(existsSync(join(root, "artifacts", "self-dev")), false);
    assert.ok(new MissionStore(root, "PRJ-BUNTY").history().some((entry) => entry.event === "ACCEPTANCE_SPEC_DRAFT_PROPOSED"));
    const proposalPath = join(root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", `${state.NEXT_RECOMMENDED_MISSION!.MISSION_ID}.acceptance-spec-proposal.json`);
    assert.equal(existsSync(proposalPath), true);
    const proposal = JSON.parse(readFileSync(proposalPath, "utf8"));
    assert.equal(proposal.STATUS, "DRAFT_HUMAN_REVIEW_REQUIRED");
    assert.equal(proposal.MODEL_CALLS, 0);
    assert.equal(proposal.TARGET, ACCEPTANCE_SPECS_PATH);
    assert.equal(proposal.SPEC.CAPABILITY_ID, "CAP-UX-900");
    assert.ok(proposal.SPEC.CRITERIA.length > 0);
    assert.ok(proposal.SPEC.CRITERIA.length <= 6);
    const sourceText = readFileSync(join(root, "docs", "agents", "FIXTURE_ACCEPTANCE.md"), "utf8").replace(/\s+/g, " ");
    for (const criterion of proposal.SPEC.CRITERIA) {
      assert.equal(criterion.SOURCES.length, 1);
      assert.equal(criterion.SOURCES[0].doc, "docs/agents/FIXTURE_ACCEPTANCE.md");
      assert.ok(sourceText.includes(criterion.SOURCES[0].quote.replace(/\s+/g, " ")));
    }
    const committed = JSON.parse(readFileSync(join(root, ACCEPTANCE_SPECS_PATH), "utf8"));
    assert.equal(committed.specs.some((item: any) => item.CAPABILITY_ID === "CAP-UX-900"), false);
  });

  it("governed acceptance-spec apply requires a human, applies the exact reviewed SPEC, and creates no mission before approval", () => {
    const { root, proposalPath, proposal, beforeSpecs } = draftableAcceptanceProposal();
    const rejected = applyAcceptanceSpecProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "REJECT", actor: HUMAN.actor, reason: "fixture rejection", now: () => "2026-10-11T00:00:00.000Z" });
    assert.equal(rejected.status, "REJECTED");
    assert.equal(readFileSync(join(root, ACCEPTANCE_SPECS_PATH), "utf8"), beforeSpecs, "REJECT records an audit decision and changes no acceptance spec");

    assert.equal(applyAcceptanceSpecProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "APPROVE", actor: "SVC-IMPLEMENTER01" }).status, "REFUSED");
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION, null);

    const applied = applyAcceptanceSpecProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "APPROVE", actor: HUMAN.actor, now: () => "2026-10-11T00:00:01.000Z" });
    assert.equal(applied.status, "APPLIED", applied.status === "REFUSED" ? applied.issues.join(" ") : "");
    assert.equal(applied.status === "APPLIED" && applied.capabilityId, "CAP-UX-900");
    const committed = JSON.parse(readFileSync(join(root, ACCEPTANCE_SPECS_PATH), "utf8"));
    assert.deepEqual(committed.specs.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900"), proposal.SPEC, "APPROVE applies exactly the reviewed proposal SPEC");
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION, null, "acceptance-spec approval never approves or creates the mission");

    const next = continueMission({ root });
    assert.equal(next.kind, "PLANNED");
    assert.equal(planned(next).CAPABILITY_ID, "CAP-UX-900");
  });

  it("governed acceptance-spec apply fails closed for stale proposals and wrong capabilities", () => {
    const stale = draftableAcceptanceProposal();
    writeFileSync(join(stale.root, "docs", "agents", "FIXTURE_ACCEPTANCE.md"), "Label helper changed after review, so the old source quote is stale.\n");
    const staleResult = applyAcceptanceSpecProposal({ root: stale.root, projectId: "PRJ-BUNTY", proposalPath: stale.proposalPath, decision: "APPROVE", actor: HUMAN.actor });
    assert.equal(staleResult.status, "REFUSED");
    assert.equal(staleResult.status === "REFUSED" && staleResult.code, "PROPOSAL_STALE");
    assert.equal(JSON.parse(readFileSync(join(stale.root, ACCEPTANCE_SPECS_PATH), "utf8")).specs.some((item: any) => item.CAPABILITY_ID === "CAP-UX-900"), false);

    const wrong = draftableAcceptanceProposal();
    const wrongProposal = { ...wrong.proposal, SPEC: { ...wrong.proposal.SPEC, CAPABILITY_ID: "CAP-OTHER-001" } };
    const wrongPath = join(wrong.root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", "wrong-capability.acceptance-spec-proposal.json");
    writeFileSync(wrongPath, `${JSON.stringify(wrongProposal, null, 2)}\n`);
    const wrongResult = applyAcceptanceSpecProposal({ root: wrong.root, projectId: "PRJ-BUNTY", proposalPath: wrongPath, decision: "APPROVE", actor: HUMAN.actor });
    assert.equal(wrongResult.status, "REFUSED");
    assert.equal(wrongResult.status === "REFUSED" && wrongResult.code, "PROPOSAL_INVALID");
    assert.equal(JSON.parse(readFileSync(join(wrong.root, ACCEPTANCE_SPECS_PATH), "utf8")).specs.some((item: any) => item.CAPABILITY_ID === "CAP-UX-900"), false);
  });

  it("pre-approval readiness fails closed on an unverifiable source quote", () => {
    const root = singleCandidateRoot();
    editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
      const spec = json.specs.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
      spec.CRITERIA[0].SOURCES[0].quote = "Fixture quote that is not in the canonical registry";
    });
    const outcome = continueMission({ root });
    assert.equal(outcome.kind, "REQUIRES_REGISTRY_UPDATE");
    assert.match(outcome.kind === "REQUIRES_REGISTRY_UPDATE" ? outcome.message : "", /architecture requirement missing/);
    const state = new MissionStore(root, "PRJ-BUNTY").load();
    assert.equal(state.CURRENT_MISSION, null);
    assert.equal(state.PENDING_APPROVAL, null);
  });

  it("has no execution path except the certified self-development engine", () => {
    const sources = [readFileSync(join(repoRoot, "services/self-development/src/phase5/continue-controller.ts"), "utf8"), readFileSync(join(repoRoot, "scripts/bunty.mjs"), "utf8")];
    for (const source of sources) {
      for (const forbidden of [/node:child_process/, /\brunWorkOrder\b/, /\bdecideWorkOrder\b/, /\brunEngineeringMission\b/, /\bcreateCodingModelAdapter\b/, /\bloadModelEnv\b/, /\bspawn(Sync)?\(/, /\bexec(Sync|File)?\(/]) assert.doesNotMatch(source, forbidden);
    }
    assert.equal(protectedMatch("tests/p5a-mission-foundation.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5A");
    assert.equal(protectedMatch("services/self-development/src/phase5/continue-controller.ts")?.ruleId, "SELF-DEV");
    assert.equal(protectedMatch("scripts/bunty.mjs")?.ruleId, "GATE-SCRIPTS");
    const policy = loadCanonicalRegistries(repoRoot).policy;
    assert.equal(engineExecutability(repoRoot, "ERR", policy).path, "NEEDS_APPROVED_SCOPE_CHANGE");
    assert.equal(engineExecutability(repoRoot, "ERR", policy, "CAP-ERR-003").path, "SELF_DEV_ENGINE");
    assert.equal(engineExecutability(repoRoot, "ERR", policy, "CAP-ERR-003").authorization, "PENDING_HUMAN_APPROVAL");
    assert.equal(engineExecutability(repoRoot, "AGT", policy, "CAP-AGT-003").path, "NEEDS_APPROVED_SCOPE_CHANGE");
    assert.equal(engineExecutability(repoRoot, "NOT-AN-AREA", policy).path, "NEEDS_APPROVED_SCOPE_CHANGE");
    for (const governance of ["services/self-development/src/phase5/", "services/self-development/src/phase5/continue-controller.ts", "services/self-development/src/", "services/engineering-executor/src/"]) {
      assert.equal(engineExecutability(repoRoot, "MSN", { ...policy, area_directories: { MSN: [governance] } }, "CAP-MSN-002").path, "NEEDS_APPROVED_SCOPE_CHANGE", governance);
    }
    const root = singleCandidateRoot();
    editJson(root, CANONICAL_REGISTRY_PATHS.policy, (json) => {
      json.area_directories.UX = ["services/self-development/src/phase5/"];
    });
    const mission = planned(continueMission({ root }));
    assert.equal(mission.EXECUTION_PATH, "NEEDS_APPROVED_SCOPE_CHANGE");
    const refused = approveMission({ root }, mission.MISSION_ID, HUMAN);
    assert.ok(refused.kind === "REFUSED" && refused.failure.CLASS === "POLICY_DENIAL");
  });

  it("persists the mission across reloads and refuses a state file that disagrees with the ledger", () => {
    const root = singleCandidateRoot();
    const mission = planned(continueMission({ root }));
    const resumed = continueMission({ root });
    assert.equal(resumed.kind, "RESUMED");
    assert.equal(planned(resumed).MISSION_ID, mission.MISSION_ID);
    const statePath = join(root, "artifacts", "phase5", "PRJ-BUNTY", "mission-state.json");
    rmSync(statePath);
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION?.MISSION_ID, mission.MISSION_ID);
    assert.equal(planned(continueMission({ root })).MISSION_ID, mission.MISSION_ID);
    planned(approveMission({ root }, mission.MISSION_ID, HUMAN));
    const stored = JSON.parse(readFileSync(statePath, "utf8"));
    stored.CURRENT_MISSION.STATUS = "PLANNED";
    writeFileSync(statePath, JSON.stringify(stored));
    const mismatch = continueMission({ root });
    assert.ok(mismatch.kind === "REFUSED" && mismatch.failure.CLASS === "CONTRACT_DEFECT");
    assert.ok(new IncidentRegistry(root, "PRJ-BUNTY").failures().some((failure) => failure.CLASS === "CONTRACT_DEFECT"));
    const ledgerPath = join(root, "artifacts", "phase5", "PRJ-BUNTY", "missions.jsonl");
    writeFileSync(ledgerPath, readFileSync(ledgerPath, "utf8").replace("MISSION_PLANNED", "MISSION_APPROVED"));
    assert.equal(continueMission({ root }).kind, "REFUSED");
  });

  it("NO_FALSE_DONE: DONE only at VERIFICATION_LEVEL PROVEN", () => {
    assert.equal(capabilityDoneLabel({ STATUS: "PROVEN", VERIFICATION_LEVEL: "PROVEN" }), "DONE");
    assert.match(capabilityDoneLabel({ STATUS: "IMPLEMENTED", VERIFICATION_LEVEL: "SECURITY_VERIFIED" }), /^NOT DONE/);
    assert.match(capabilityDoneLabel({ STATUS: "COMPLETE", VERIFICATION_LEVEL: "IMPLEMENTED" }), /^NOT DONE/);
    const card = formatMissionCard(createMission(draft()), { STATUS: "PLANNED", VERIFICATION_LEVEL: "NONE" });
    assert.ok(card.some((line) => line.startsWith("CAPABILITY_STATE: NOT DONE")));
  });

  it("runs the full governed flow without promoting any registry status", () => {
    const root = singleCandidateRoot();
    const before = registryHashes(root);
    const mission = planned(continueMission({ root }));
    assert.equal(mission.EXECUTION_PATH, "SELF_DEV_ENGINE");
    const approved = planned(approveMission({ root }, mission.MISSION_ID, HUMAN));
    assert.equal(approved.STATUS, "APPROVED");
    const draftFile = join(root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", `${mission.MISSION_ID}.work-order-input.json`);
    assert.ok(existsSync(draftFile));
    const draftInput = JSON.parse(readFileSync(draftFile, "utf8"));
    assert.deepEqual([draftInput.criteria, draftInput.tests, draftInput.project], [[], [], "PRJ-PHASE1000"]);
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, writeWorkOrder(root, "READY", { project: "PRJ-FIXTURECLEAN0" })).kind, "REFUSED");
    const workId = writeWorkOrder(root, "PROPOSED");
    planned(linkMissionWork({ root }, mission.MISSION_ID, workId));
    const review = planned(syncMission({ root }));
    assert.equal(review.STATUS, "REVIEW");
    assert.equal(review.RUN_IDS.length, 1);
    assert.equal(completeMission({ root }, mission.MISSION_ID, HUMAN).kind, "REFUSED");
    assert.throws(() => transitionMission(review, "COMPLETE", { actor: HUMAN.actor, workOrderStatuses: { [workId]: "PROPOSED" }, nextAction: "x" }), /cannot move from REVIEW to COMPLETE/);
    assert.equal(validateNextAction({ mission: review, nextAction: missionCompletionAction(review.MISSION_ID), workOrderStatuses: { [workId]: "PROPOSED" } }).ok, false);
    assert.match(completionCommandIssues(review, { [workId]: "PROPOSED" }).join(" "), /HUMAN_APPROVAL.*not ACCEPTED/);
    setWorkStatus(root, workId, "ACCEPTED");
    AuditLedger.forWorkOrder(root, workId).append("DECISION_APPROVED", { WORK_ID: workId, COMMIT_ID: "abc1234def5678" }, { acceptedBranch: `bunty/accepted/${workId}` });
    const awaiting = planned(syncMission({ root }));
    assert.equal(awaiting.STATUS, "HUMAN_APPROVAL");
    assert.equal(validateNextAction({ mission: awaiting, nextAction: missionCompletionAction(awaiting.MISSION_ID), workOrderStatuses: { [workId]: "ACCEPTED" } }).ok, true);
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().LAST_ACCEPTED_COMMIT?.COMMIT_ID, "abc1234def5678");
    assert.equal(completeMission({ root }, mission.MISSION_ID, { actor: "SVC-IMPLEMENTER01", authMode: "development" }).kind, "REFUSED");
    const done = planned(completeMission({ root }, mission.MISSION_ID, HUMAN));
    assert.equal(done.STATUS, "COMPLETE");
    assert.match(done.NEXT_ACTION, /Capability state proposal pending/);
    const capabilityProposalPath = capabilityStateProposalPath(root, done.PROJECT_ID, done.MISSION_ID);
    assert.equal(existsSync(capabilityProposalPath), true);
    const capabilityProposal = JSON.parse(readFileSync(capabilityProposalPath, "utf8"));
    assert.equal(capabilityProposal.KIND, "CAPABILITY_STATE_UPDATE_PROPOSAL");
    assert.equal(capabilityProposal.STATUS, "DRAFT_HUMAN_REVIEW_REQUIRED");
    assert.equal(capabilityProposal.CAPABILITY_ID, "CAP-UX-900");
    assert.equal(capabilityProposal.MODEL_CALLS, 0);
    assert.equal(capabilityProposal.PROPOSED.VERIFICATION_LEVEL, "IMPLEMENTED");
    assert.ok(capabilityProposal.MISSING_FOR_PROVEN.some((item: string) => item.includes("PATCH evidence is missing")));
    const state = new MissionStore(root, "PRJ-BUNTY").load();
    assert.equal(state.CURRENT_MISSION, null);
    assert.equal(state.LAST_COMPLETED_MISSION?.MISSION_ID, mission.MISSION_ID);
    assert.equal(continueMission({ root }).kind, "REQUIRES_REGISTRY_UPDATE");
    assert.deepEqual(registryHashes(root), before);
    const capability = loadCanonicalRegistries(root).capabilities.find((item) => item.CAPABILITY_ID === "CAP-UX-900")!;
    assert.deepEqual([capability.STATUS, capability.VERIFICATION_LEVEL], ["PLANNED", "NONE"]);
  });

  it("reconciles a cancelled mission through the governed capability-state proposal without false completion", () => {
    const root = singleCandidateRoot();
    editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
      const capability = json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
      capability.STATUS = "PARTIAL";
      capability.VERIFICATION_LEVEL = "IMPLEMENTED";
    });
    const mission = planned(continueMission({ root }));
    planned(approveMission({ root }, mission.MISSION_ID, HUMAN));
    const workId = writeWorkOrder(root, "RUNNING");
    const patchId = "PATCH-FIXTURE-CANCELLED";
    AuditLedger.forWorkOrder(root, workId).append("PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchId }, {});
    const workOrderBefore = readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8");
    const workLedgerBefore = readFileSync(join(root, "artifacts", "self-dev", workId, "ledger.jsonl"), "utf8");
    planned(linkMissionWork({ root }, mission.MISSION_ID, workId));
    assert.equal(planned(syncMission({ root })).STATUS, "RUNNING");
    const cancelled = planned(cancelMission({ root }, mission.MISSION_ID, HUMAN, "fixture cancellation"));
    assert.equal(cancelled.STATUS, "CANCELLED");
    assert.deepEqual([registryCapability(root, "CAP-UX-900").STATUS, registryCapability(root, "CAP-UX-900").VERIFICATION_LEVEL], ["PARTIAL", "IMPLEMENTED"]);

    const blocked = continueMission({ root });
    assert.equal(blocked.kind, "REQUIRES_REGISTRY_UPDATE");
    assert.match(blocked.kind === "REQUIRES_REGISTRY_UPDATE" ? blocked.message : "", /capability-state apply --as USR-<YOU> --proposal/);
    const proposalPath = capabilityStateProposalPath(root, "PRJ-BUNTY", mission.MISSION_ID);
    const proposal = JSON.parse(readFileSync(proposalPath, "utf8"));
    assert.deepEqual([proposal.PROPOSED.STATUS, proposal.PROPOSED.VERIFICATION_LEVEL], ["PARTIAL", "IMPLEMENTED"]);
    assert.ok(proposal.EVIDENCE.includes(mission.MISSION_ID));
    assert.ok(proposal.EVIDENCE.includes(workId));
    assert.ok(proposal.EVIDENCE.includes(patchId));
    assert.ok(proposal.EVIDENCE.some((item: string) => item.startsWith("MISSION_CANCELLED seq ")));
    assert.equal(proposal.MODEL_CALLS, 0);

    const applied = applyCapabilityStateProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "APPROVE", actor: HUMAN.actor, effectiveDate: "2026-10-16", now: () => "2026-10-16T00:00:00.000Z" });
    assert.equal(applied.status, "APPLIED", applied.status === "REFUSED" ? applied.issues.join(" ") : "");
    assert.deepEqual([registryCapability(root, "CAP-UX-900").STATUS, registryCapability(root, "CAP-UX-900").VERIFICATION_LEVEL], ["PARTIAL", "IMPLEMENTED"]);
    assert.ok(registryCapability(root, "CAP-UX-900").EVIDENCE.includes(patchId));
    assert.equal(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8"), workOrderBefore);
    assert.equal(readFileSync(join(root, "artifacts", "self-dev", workId, "ledger.jsonl"), "utf8"), workLedgerBefore);
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().LAST_COMPLETED_MISSION?.STATUS, "CANCELLED");
    const fresh = planned(continueMission({ root }));
    assert.notEqual(fresh.MISSION_ID, mission.MISSION_ID);
    assert.match(capabilityDoneLabel(registryCapability(root, "CAP-UX-900")), /^NOT DONE/);
  });

  it("governed capability-state apply changes only the approved target entry and fails closed when stale", () => {
    const root = singleCandidateRoot();
    const designDoc = "docs/agents/FIXTURE_ACCEPTANCE.md";
    const designQuote = "The fixture label helper preserves canonical labels before a work step is acknowledged.";
    writeFileSync(join(root, designDoc), `${designQuote}\n`);
    editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
      const capability = json.capabilities.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
      capability.NOTES = `Design: ${designDoc}.`;
    });
    editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
      const spec = json.specs.find((item: any) => item.CAPABILITY_ID === "CAP-UX-900");
      spec.CRITERIA[0].SOURCES = [{ doc: designDoc, quote: designQuote }];
    });
    const before = registryHashes(root);
    const mission = planned(continueMission({ root }));
    planned(approveMission({ root }, mission.MISSION_ID, HUMAN));
    const workId = writeWorkOrder(root, "PROPOSED");
    planned(linkMissionWork({ root }, mission.MISSION_ID, workId));
    setWorkStatus(root, workId, "ACCEPTED");
    AuditLedger.forWorkOrder(root, workId).append("DECISION_APPROVED", { WORK_ID: workId, COMMIT_ID: "abc1234def5678" }, { acceptedBranch: `bunty/accepted/${workId}` });
    planned(syncMission({ root }));
    const done = planned(completeMission({ root }, mission.MISSION_ID, HUMAN));
    const proposalPath = capabilityStateProposalPath(root, done.PROJECT_ID, done.MISSION_ID);
    const rejected = applyCapabilityStateProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "REJECT", actor: HUMAN.actor, reason: "fixture rejection", effectiveDate: "2026-10-11", now: () => "2026-10-11T00:00:00.000Z" });
    assert.equal(rejected.status, "REJECTED");
    assert.deepEqual(registryHashes(root), before, "reject records an audit decision and changes no registry");

    const applied = applyCapabilityStateProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "APPROVE", actor: HUMAN.actor, effectiveDate: "2026-10-11", now: () => "2026-10-11T00:00:01.000Z" });
    assert.equal(applied.status, "APPLIED", applied.status === "REFUSED" ? applied.issues.join(" ") : "");
    assert.equal(applied.status === "APPLIED" && applied.capabilityId, "CAP-UX-900");
    const changed = registryCapability(root, "CAP-UX-900");
    assert.deepEqual([changed.STATUS, changed.VERIFICATION_LEVEL, changed.LAST_UPDATED], ["IMPLEMENTED", "IMPLEMENTED", "2026-10-11"]);
    assert.ok(changed.EVIDENCE.includes(done.MISSION_ID));
    assert.equal(changed.NOTES, `Design: ${designDoc}.`);
    const readiness = acceptanceReadiness(root, done, loadCanonicalRegistries(root), { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) });
    assert.equal(readiness.ready, true, readiness.missing.join(" "));
    const registry = JSON.parse(readFileSync(join(root, CANONICAL_REGISTRY_PATHS.capabilities), "utf8"));
    assert.deepEqual(registry.capabilities.filter((item: any) => item.CAPABILITY_ID !== "CAP-UX-900"), JSON.parse(readFileSync(join(repoRoot, CANONICAL_REGISTRY_PATHS.capabilities), "utf8")).capabilities.filter((item: any) => item.CAPABILITY_ID !== "CAP-UX-900"));

    const stale = applyCapabilityStateProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "APPROVE", actor: HUMAN.actor, effectiveDate: "2026-10-11" });
    assert.equal(stale.status, "REFUSED");
    assert.equal(stale.status === "REFUSED" && stale.code, "PROPOSAL_STALE");
    assert.equal(applyCapabilityStateProposal({ root, projectId: "PRJ-BUNTY", proposalPath, decision: "APPROVE", actor: "SVC-IMPLEMENTER01", effectiveDate: "2026-10-11" }).status, "REFUSED");
  });

  it("bounded campaign proof stops at human gates, checkpoints progress in memory, and never selects completed capabilities again", () => {
    const root = singleCandidateRoot();
    editJson(root, CANONICAL_REGISTRY_PATHS.backlog, (json) => {
      json.items.push({ ID: "P5-901", TITLE: "Second fixture helper", STATUS: "PLANNED", PRIORITY: "MEDIUM", CAPABILITY_REFS: ["CAP-UX-901"], EVIDENCE: [], NOTES: "test fixture" });
    });
    editJson(root, CANONICAL_REGISTRY_PATHS.capabilities, (json) => {
      json.capabilities.push({ CAPABILITY_ID: "CAP-UX-901", NAME: "Second fixture helper", AREA: "UX", PARENT: null, STATUS: "PLANNED", VERIFICATION_LEVEL: "NONE", PRIORITY: "MEDIUM", EVIDENCE: [], DEPENDS_ON: [], BACKLOG_REFS: ["P5-901"], GAP_REFS: [], NOTES: "Design: docs/agents/FIXTURE_CAMPAIGN.md.", LAST_UPDATED: "2026-10-08" });
    });
    writeFileSync(join(root, "docs", "agents", "FIXTURE_CAMPAIGN.md"), "Second helper records checkpoint progress before resuming the next capability.\n");
    editJson(root, ACCEPTANCE_SPECS_PATH, (json) => {
      json.specs = json.specs.filter((item: any) => item.CAPABILITY_ID !== "CAP-UX-901");
    });
    const registries = loadCanonicalRegistries(root);
    const first = planBoundedCampaign({ root }, registries, { count: 3 });
    assert.deepEqual([first.stop, first.missionPersisted, first.modelCalls], ["HUMAN_MISSION_DECISION", false, 0]);
    const approved = { mission: ["CAP-UX-900", "CAP-UX-901"], workOrder: ["CAP-UX-900", "CAP-UX-901"], merge: ["CAP-UX-900", "CAP-UX-901"], capabilityState: ["CAP-UX-900", "CAP-UX-901"], acceptanceSpec: ["CAP-UX-901"] };
    const campaign = planBoundedCampaign({ root }, registries, { count: 2, approvals: approved });
    assert.equal(campaign.stop, "COUNT_REACHED");
    assert.deepEqual(campaign.completed, ["CAP-UX-900", "CAP-UX-901"]);
    assert.equal(campaign.steps.filter((item) => item.stage === "capability_state_proposal").length, 2);
    assert.equal(campaign.steps.some((item) => item.stage === "acceptance_proposal" && item.capabilityId === "CAP-UX-901"), true);
    assert.equal(new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION, null);
  });

  it("classifies a stopped work order into an incident and blocks the mission; a human may cancel it", () => {
    const root = singleCandidateRoot();
    const mission = planned(continueMission({ root }));
    planned(approveMission({ root }, mission.MISSION_ID, HUMAN));
    const workId = writeWorkOrder(root, "RUNNING");
    planned(linkMissionWork({ root }, mission.MISSION_ID, workId));
    setWorkStatus(root, workId, "HUMAN_REVIEW_REQUIRED");
    AuditLedger.forWorkOrder(root, workId).append("PATCH_REFUSED", { WORK_ID: workId }, {});
    const blocked = planned(syncMission({ root }));
    assert.equal(blocked.STATUS, "BLOCKED");
    assert.equal(blocked.INCIDENT_IDS.length, 1);
    const failure = new IncidentRegistry(root, "PRJ-BUNTY").failures().find((item) => item.INCIDENT_ID === blocked.INCIDENT_IDS[0]);
    assert.ok(failure && failure.WORK_ID === workId && failure.MISSION_ID === mission.MISSION_ID && !failure.RETRY_SAFE);
    assert.equal(cancelMission({ root }, mission.MISSION_ID, { actor: undefined, authMode: "development" }, "x").kind, "REFUSED");
    assert.equal(planned(cancelMission({ root }, mission.MISSION_ID, HUMAN, "work order stopped")).STATUS, "CANCELLED");
  });
});
