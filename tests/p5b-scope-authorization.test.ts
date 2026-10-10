import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { engineeringProjects } from "../services/engineering-executor/src/project-registry.js";
import { decideChangePackage, implementerPrincipal } from "../services/self-development/src/approval-gate.js";
import type { ChangePackage } from "../services/self-development/src/change-package.js";
import type { ChangeReview } from "../services/self-development/src/change-review.js";
import { approvedPathViolations, checkApprovedChangeSet } from "../services/self-development/src/path-enforcement.js";
import { FROZEN_PATHS, checkChangeBoundary, protectedMatch, scopeViolation, type ChangeEntry } from "../services/self-development/src/protected-boundary.js";
import {
  PHASE5_SCOPE_POLICY,
  ScopeAuthorizationError,
  grantCovers,
  isAuthorizablePath,
  isGenuineScopeGrant,
  phase5ScopeEligibility,
  resolveScopeGrant,
  scopeHash,
  type ScopeGrant,
} from "../services/self-development/src/scope-authorization.js";
import { createWorkOrder, validateWorkOrder, type WorkOrder, type WorkOrderDraft } from "../services/self-development/src/work-order.js";
import {
  CANONICAL_REGISTRY_PATHS,
  MissionStore,
  approveMission,
  continueMission,
  createMission,
  emptyMissionState,
  engineExecutability,
  linkWorkOrder,
  loadCanonicalRegistries,
  selectNextMission,
  transitionMission,
  validateMission,
  type Mission,
  type MissionDraft,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5BTESTHUMAN1" as BuntyId<"USR">;
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const CAP_FILE = `${CAPABILITIES}mission-checkpoint.ts`;
const TEST_FILE = "tests/p5cap-mission-checkpoint.test.ts";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function missionDraft(overrides: Partial<MissionDraft> = {}): MissionDraft {
  return {
    projectId: "PRJ-BUNTY",
    runtimeProjectId: "PRJ-PHASE1000",
    capabilityId: "CAP-MSN-002",
    backlogId: "P5-008",
    goal: "Mission lifecycle checkpoint helper for Phase 5",
    why: "Fixture for P5-011 scope authorization.",
    priority: "MEDIUM",
    risk: "LOW",
    dependencies: [],
    expectedScope: [CAPABILITIES],
    executionPath: "SELF_DEV_ENGINE",
    registryHash: sha("p5b"),
    createdAt: "2026-10-08T00:00:00.000Z",
    ...overrides,
  };
}

/** A temp root whose PRJ-BUNTY mission store holds `mission` as the current mission. */
function storeRoot(mission: Mission): string {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5b-"));
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", "2026-10-08T00:00:00.000Z"), CURRENT_MISSION: mission });
  return root;
}

const approve = (mission: Mission) => transitionMission(mission, "APPROVED", { actor: HUMAN, nextAction: "plan the work order" });

function order(overrides: Partial<WorkOrderDraft> = {}): WorkOrder {
  return createWorkOrder({
    goal: "Add a mission checkpoint record helper for Phase 5 missions.",
    requester: HUMAN,
    projectId: "PRJ-PHASE1000" as BuntyId<"PRJ">,
    acceptanceCriteria: ["checkpoint record round-trips"],
    allowedScope: [CAP_FILE, TEST_FILE],
    maxFiles: 2,
    testRequirements: ["checkpoint record round-trips"],
    createdAt: "2026-10-08T00:00:00.000Z",
    ...overrides,
  });
}

function grantFor(mission: Mission, overrides: Partial<WorkOrderDraft> = {}): { readonly grant: ScopeGrant; readonly order: WorkOrder; readonly root: string } {
  const root = storeRoot(mission);
  const workOrder = order({ missionId: mission.MISSION_ID, ...overrides });
  const grant = resolveScopeGrant(root, workOrder);
  assert.ok(grant, "expected a resolved grant");
  return { grant, order: workOrder, root };
}

const refused = (fn: () => unknown, pattern: RegExp) =>
  assert.throws(fn, (error: unknown) => error instanceof ScopeAuthorizationError && pattern.test(error.message));

const added = (path: string, lines: readonly string[] = ["export const ok = 1;"]) => new Map([[path, lines]]);
const change = (path: string): ChangeEntry => ({ status: "A", path });

describe("P5-011 scope authorization", () => {
  it("1. an approved Phase 5 path passes scope authorization", () => {
    const approved = approve(createMission(missionDraft()));
    assert.ok(approved.SCOPE_GRANT, "approval records the scope grant");
    assert.equal(approved.SCOPE_HASH, scopeHash([CAPABILITIES]));
    assert.deepEqual(validateMission(approved), []);
    const { grant, order: workOrder } = grantFor(approved);
    assert.ok(isGenuineScopeGrant(grant));
    assert.deepEqual(grant.PATHS, [CAPABILITIES]);
    assert.equal(grant.APPROVED_BY, HUMAN);
    assert.equal(scopeViolation(CAP_FILE, undefined, grant), undefined);
    assert.equal(protectedMatch(CAP_FILE, undefined, grant), undefined);
    assert.deepEqual(validateWorkOrder(workOrder, undefined, grant).issues, []);
    assert.deepEqual(approvedPathViolations(workOrder, [CAP_FILE, TEST_FILE], undefined, grant), []);
    assert.equal(checkChangeBoundary([change(CAP_FILE), change(TEST_FILE)], new Map([[CAP_FILE, ["export const ok = 1;"]], [TEST_FILE, ["test"]]]), undefined, grant).decision, "ALLOW");
    assert.equal(checkApprovedChangeSet(workOrder, [change(CAP_FILE)], undefined, grant).decision, "ALLOW");
  });

  it("2. the same path without approval is denied", () => {
    assert.equal(protectedMatch(CAP_FILE)?.ruleId, "SELF-DEV");
    assert.ok(scopeViolation(CAP_FILE));
    assert.equal(checkChangeBoundary([change(CAP_FILE)], added(CAP_FILE)).decision, "DENY");
    const plain = order();
    assert.ok(validateWorkOrder(plain).issues.some((issue) => issue.includes("protected")));
    const planned = createMission(missionDraft());
    refused(() => resolveScopeGrant(storeRoot(planned), order({ missionId: planned.MISSION_ID })), /PLANNED|SCOPE_GRANT|human USR/);
    const withMission = order({ missionId: planned.MISSION_ID });
    assert.ok(validateWorkOrder(withMission).issues.some((issue) => issue.includes("MISSION_ID requires a scope grant")));
    const forged = { GRANT_ID: "GRANT-FORGED", MISSION_ID: planned.MISSION_ID, PROJECT_ID: "PRJ-BUNTY", RUNTIME_PROJECT_ID: "PRJ-PHASE1000", CAPABILITY_ID: "CAP-MSN-002", PATHS: [CAPABILITIES], APPROVED_BY: HUMAN, DECISION: "DEC-031" } as ScopeGrant;
    assert.equal(isGenuineScopeGrant(forged), false);
    assert.equal(grantCovers(forged, CAP_FILE), false);
    assert.equal(protectedMatch(CAP_FILE, undefined, forged)?.ruleId, "SELF-DEV");
    assert.equal(checkChangeBoundary([change(CAP_FILE)], added(CAP_FILE), undefined, forged).decision, "DENY");
    assert.throws(() => transitionMission(planned, "APPROVED", { actor: "SVC-IMPLEMENTER01", nextAction: "x" }), /human USR identity/);
    assert.throws(() => transitionMission(planned, "APPROVED", { nextAction: "x" }), /human USR identity/);
    const tampered = { ...approve(planned), APPROVED_BY: "SVC-IMPLEMENTER01" as BuntyId<"USR"> };
    refused(() => resolveScopeGrant(storeRoot(tampered), order({ missionId: planned.MISSION_ID })), /human USR|approver/);
    refused(() => resolveScopeGrant(storeRoot(approve(planned)), order({ missionId: "MSN-0000000000AAAAAAAA" as BuntyId<"MSN"> })), /not the current/);
  });

  it("3. a Phase 5 mission cannot modify the engineering executor", () => {
    const { grant, order: workOrder } = grantFor(approve(createMission(missionDraft())));
    for (const path of ["services/engineering-executor/src/project-registry.ts", "services/engineering-executor/src/executor.ts", "services/engineering-executor/src/path-policy.ts", "scripts/executor-self-missions.mjs", "tests/executor-security.test.ts"]) {
      assert.ok(protectedMatch(path, undefined, grant), path);
      assert.equal(checkChangeBoundary([change(path)], added(path), undefined, grant).decision, "DENY", path);
      assert.deepEqual(approvedPathViolations(workOrder, [path], undefined, grant).map((item) => item.code), ["PROTECTED_PATH"], path);
      assert.ok(scopeViolation(path, undefined, grant), path);
    }
    assert.equal(isAuthorizablePath("services/engineering-executor/src/"), false);
    assert.ok(validateWorkOrder(order({ missionId: workOrder.MISSION_ID as BuntyId<"MSN">, allowedScope: ["services/engineering-executor/src/project-registry.ts"] }), undefined, grant).issues.some((issue) => issue.includes("protected")));
  });

  it("4. a Phase 5 mission cannot modify auth, security or governance policy", () => {
    const { grant } = grantFor(approve(createMission(missionDraft())));
    for (const path of [
      "packages/security/src/auth.ts",
      "packages/contracts/src/auth.ts",
      "apps/web/app/api/approvals/route.ts",
      `${CAPABILITIES}approval-policy.ts`,
      `${CAPABILITIES}auth-guard.ts`,
      `${CAPABILITIES}rbac-permission-gate.ts`,
      `${CAPABILITIES}jev-bridge.ts`,
      "services/self-development/src/scope-authorization.ts",
      "services/self-development/src/protected-boundary.ts",
      "services/self-development/src/approval-gate.ts",
      "services/self-development/src/phase5/continue-controller.ts",
      "services/self-development/src/phase5/mission-contract.ts",
      "services/self-development/src/phase5/role-model.ts",
      "services/self-development/src/phase5/index.ts",
      "docs/self-improvement/BUNTY_CONTINUE_POLICY.json",
      "tests/p5b-scope-authorization.test.ts",
    ]) {
      assert.ok(protectedMatch(path, undefined, grant), path);
      assert.equal(checkChangeBoundary([change(path)], added(path), undefined, grant).decision, "DENY", path);
    }
    const flagged = checkChangeBoundary([change(CAP_FILE)], added(CAP_FILE, ["const role = 'APPROVAL_GRANT';", "if (mode === 'BUNTY_AUTH_MODE') {}"]), undefined, grant);
    assert.equal(flagged.decision, "DENY");
    assert.ok(flagged.violations.every((item) => item.category === "INDIRECT_REFERENCE"));
  });

  it("5. a Phase 5 mission cannot modify .env or secrets", () => {
    const { grant } = grantFor(approve(createMission(missionDraft())));
    for (const path of [".env", ".env.local", `${CAPABILITIES}.env`, `${CAPABILITIES}server.pem`, `${CAPABILITIES}secrets.json`, `${CAPABILITIES}credentials`, ".npmrc"]) {
      assert.ok(protectedMatch(path, undefined, grant), path);
      assert.equal(checkChangeBoundary([change(path)], added(path), undefined, grant).decision, "DENY", path);
      assert.equal(isAuthorizablePath(path), false, path);
    }
    const envRead = checkChangeBoundary([change(CAP_FILE)], added(CAP_FILE, ["const key = process.env.OPENAI_API_KEY;"]), undefined, grant);
    assert.equal(envRead.decision, "DENY");
    assert.equal(envRead.violations[0]?.category, "INDIRECT_REFERENCE");
  });

  it("6. an unrelated project cannot use BUNTY Phase 5 authorization", () => {
    const approved = approve(createMission(missionDraft()));
    refused(() => resolveScopeGrant(storeRoot(approved), order({ missionId: approved.MISSION_ID, projectId: "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ"> })), /PRJ-FIXTURECLEAN0/);
    assert.equal(phase5ScopeEligibility("PRJ-OTHERPROJECT", "CAP-MSN-002", [CAPABILITIES]).eligible, false);
    assert.throws(() => approve(createMission(missionDraft({ projectId: "PRJ-OTHERPROJECT" as BuntyId<"PRJ"> }))), /cannot be authorized/);
    assert.throws(() => approve(createMission(missionDraft({ runtimeProjectId: "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ"> }))), /cannot be authorized/);
    const foreign = { ...approved, PROJECT_ID: "PRJ-OTHERPROJECT" as BuntyId<"PRJ"> };
    const root = mkdtempSync(join(tmpdir(), "bunty-p5b-"));
    new MissionStore(root, "PRJ-OTHERPROJECT" as BuntyId<"PRJ">).commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-OTHERPROJECT" as BuntyId<"PRJ">, "2026-10-08T00:00:00.000Z"), CURRENT_MISSION: foreign });
    refused(() => resolveScopeGrant(root, order({ missionId: approved.MISSION_ID })), /not the current PRJ-BUNTY mission/);
    assert.equal(selectNextMission(loadCanonicalRegistries(repoRoot), { root: repoRoot, projectId: "PRJ-FIXTURECLEAN0" }).kind, "REFUSED");
  });

  it("7. authorization cannot expand itself", () => {
    assert.ok(Object.isFrozen(PHASE5_SCOPE_POLICY) && Object.isFrozen(PHASE5_SCOPE_POLICY.authorizedPaths) && Object.isFrozen(PHASE5_SCOPE_POLICY.eligibleCapabilities));
    assert.throws(() => (PHASE5_SCOPE_POLICY.authorizedPaths as string[]).push("services/"), TypeError);
    assert.throws(() => (PHASE5_SCOPE_POLICY.eligibleCapabilities as string[]).push("CAP-AGT-002"), TypeError);
    assert.throws(() => Object.assign(PHASE5_SCOPE_POLICY, { projectId: "PRJ-OTHERPROJECT" }), TypeError);
    for (const broad of ["services/self-development/src/phase5/", "services/self-development/src/", "services/self-development/", "services/", "services/self-development/src/phase5/capabilities/../mission-contract.ts", "services/self-development/src/phase5/capabilities-extra/"]) {
      assert.equal(isAuthorizablePath(broad), false, broad);
      assert.throws(() => approve(createMission(missionDraft({ expectedScope: [broad] }))), /cannot be authorized|traversal/, broad);
    }
    assert.throws(() => approve(createMission(missionDraft({ capabilityId: "CAP-AGT-002" }))), /not eligible/);
    assert.throws(() => approve(createMission(missionDraft({ capabilityId: "CAP-PRI-005" }))), /not eligible/);
    const approved = approve(createMission(missionDraft()));
    assert.throws(() => approve(approved), /cannot move/);
    const widened = { ...approved, EXPECTED_SCOPE: [CAPABILITIES, "services/self-development/src/phase5/"] };
    assert.ok(validateMission(widened).some((issue) => issue.includes("SCOPE_HASH")));
    refused(() => resolveScopeGrant(storeRoot(widened), order({ missionId: approved.MISSION_ID })), /scope/i);
    const regranted = { ...approved, SCOPE_GRANT: { ...approved.SCOPE_GRANT!, PATHS: ["services/self-development/src/phase5/"] } };
    refused(() => resolveScopeGrant(storeRoot(regranted), order({ missionId: approved.MISSION_ID })), /SCOPE_GRANT paths|not an authorizable/);
    refused(() => resolveScopeGrant(storeRoot(approved), order({ missionId: approved.MISSION_ID, allowedScope: [CAP_FILE, "services/self-development/src/phase5/mission-contract.ts"] })), /beyond the mission grant/);
    const { grant, order: workOrder } = grantFor(approved);
    assert.throws(() => (grant.PATHS as string[]).push("services/"), TypeError);
    assert.throws(() => Object.assign(grant, { PATHS: ["services/"] }), TypeError);
    assert.equal(protectedMatch("services/self-development/src/phase5/mission-contract.ts", undefined, grant)?.ruleId, "SELF-DEV");
    assert.throws(() => linkWorkOrder(approved, workOrder.WORK_ID, { ALLOWED_SCOPE: [CAP_FILE, "services/self-development/src/orchestrator.ts"], MISSION_ID: approved.MISSION_ID }), /beyond the mission scope grant/);
    assert.throws(() => linkWorkOrder(approved, workOrder.WORK_ID, { ALLOWED_SCOPE: [CAP_FILE] }), /must name/);
    assert.equal(linkWorkOrder(approved, workOrder.WORK_ID, workOrder).WORK_IDS.length, 1);
    const closure = new Map([[CAP_FILE, "services/self-development/src/phase5/continue-controller.ts"]]);
    assert.equal(isAuthorizablePath(CAPABILITIES, closure), false, "capability code imported by governance stays protected");
    assert.equal(protectedMatch(CAP_FILE, closure, grant)?.ruleId, "PROTECTED-DEPENDENCY");
    assert.equal(protectedMatch("docs/self-improvement/BUNTY_CONTINUE_POLICY.json")?.ruleId, "GATE-P5-POLICY");
    const replanned = transitionMission(transitionMission(transitionMission(linkWorkOrder(approved, workOrder.WORK_ID, workOrder), "RUNNING", { nextAction: "x" }), "BLOCKED", { nextAction: "x" }), "PLANNED", { nextAction: "x" });
    assert.equal(replanned.SCOPE_GRANT, undefined, "a re-planned mission needs a new human approval");
    assert.equal(replanned.APPROVED_BY, undefined);
  });

  it("8. CAP-MSN-002 becomes executable after authorization", () => {
    const registries = loadCanonicalRegistries(repoRoot);
    assert.deepEqual(registries.policy.area_directories.MSN, [CAPABILITIES]);
    assert.ok(engineeringProjects(repoRoot).find((project) => project.id === "PRJ-PHASE1000")?.profile.featureScope.sourceDirectories.includes(CAPABILITIES));
    const executability = engineExecutability(repoRoot, "MSN", registries.policy, "CAP-MSN-002");
    assert.equal(executability.path, "SELF_DEV_ENGINE", executability.reasons.join(" "));
    assert.equal(executability.authorization, "PENDING_HUMAN_APPROVAL");
    assert.equal(engineExecutability(repoRoot, "MSN", registries.policy).path, "NEEDS_APPROVED_SCOPE_CHANGE", "no capability, no authorization");

    const root = mkdtempSync(join(tmpdir(), "bunty-p5b-"));
    for (const dir of ["docs/status", "docs/roadmap", "docs/self-improvement", "docs/agents"]) cpSync(join(repoRoot, dir), join(root, dir), { recursive: true });
    const backlogFile = join(root, CANONICAL_REGISTRY_PATHS.backlog);
    const backlog = JSON.parse(readFileSync(backlogFile, "utf8"));
    for (const item of backlog.items) if (item.ID.startsWith("P5-") && item.ID !== "P5-008") item.STATUS = "PASS";
    writeFileSync(backlogFile, JSON.stringify(backlog));
    const capFile = join(root, CANONICAL_REGISTRY_PATHS.capabilities);
    const capabilities = JSON.parse(readFileSync(capFile, "utf8"));
    for (const item of capabilities.capabilities) if (item.CAPABILITY_ID === "CAP-MSN-002") {
      item.STATUS = "PLANNED";
      item.VERIFICATION_LEVEL = "NONE";
      item.EVIDENCE = [];
    }
    for (const item of capabilities.capabilities) if (item.CAPABILITY_ID === "CAP-OPS-CHK-001") item.STATUS = "GATED";
    writeFileSync(capFile, JSON.stringify(capabilities));
    const outcome = continueMission({ root });
    assert.equal(outcome.kind, "PLANNED", "message" in outcome ? outcome.message : "");
    const mission = outcome.kind === "PLANNED" ? outcome.mission : undefined;
    assert.equal(mission?.CAPABILITY_ID, "CAP-MSN-002");
    assert.equal(mission?.EXECUTION_PATH, "SELF_DEV_ENGINE");
    assert.deepEqual(mission?.EXPECTED_SCOPE, [CAPABILITIES]);
    assert.equal(approveMission({ root }, mission?.MISSION_ID, { actor: "SVC-IMPLEMENTER01", authMode: "development" }).kind, "REFUSED");
    const approvedOutcome = approveMission({ root }, mission?.MISSION_ID, { actor: HUMAN, authMode: "development" });
    assert.equal(approvedOutcome.kind, "RESUMED", "message" in approvedOutcome ? approvedOutcome.message : "");
    const approved = approvedOutcome.kind === "RESUMED" ? approvedOutcome.mission : undefined;
    assert.equal(approved?.STATUS, "APPROVED");
    assert.equal(approved?.SCOPE_GRANT?.DECISION, "DEC-031");
    const draftPath = join(root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", `${mission?.MISSION_ID}.work-order-input.json`);
    assert.equal(JSON.parse(readFileSync(draftPath, "utf8")).mission, mission?.MISSION_ID);
    const grant = resolveScopeGrant(root, order({ missionId: mission?.MISSION_ID as BuntyId<"MSN"> }));
    assert.equal(grant?.CAPABILITY_ID, "CAP-MSN-002");
  });

  it("9. existing Phase 4 boundaries still pass", () => {
    assert.deepEqual([...FROZEN_PATHS].sort(), [
      "apps/web/app/mission-view.tsx",
      "apps/web/app/record-detail.tsx",
      "packages/ui/src/mission-control.ts",
      "packages/ui/src/record-presentation.ts",
      "scripts/executor-feature-missions.mjs",
      "scripts/executor-golden-missions.mjs",
      "scripts/executor-self-missions.mjs",
      "services/engineering-executor/src/",
      "tests/executor-security.test.ts",
      "tests/executor-v2.test.ts",
      "tests/record-presentation.test.ts",
    ]);
    for (const path of [CAP_FILE, CAPABILITIES, "services/self-development/src/orchestrator.ts", "services/self-development/src/phase5/continue-controller.ts", "services/self-development/src/scope-authorization.ts"]) {
      assert.equal(protectedMatch(path)?.ruleId, "SELF-DEV", path);
      assert.ok(scopeViolation(path), path);
    }
    assert.equal(protectedMatch("services/engineering-executor/src/project-registry.ts")?.category, "FROZEN");
    assert.equal(protectedMatch("tests/p5b-scope-authorization.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5B");
    const profile = engineeringProjects(repoRoot).find((project) => project.id === "PRJ-PHASE1000")?.profile;
    assert.deepEqual(profile?.featureScope.sourceDirectories, ["packages/ui/src/", "packages/context/src/", "packages/rag/src/", "packages/memory/src/", "packages/evidence/src/", "packages/language/src/", "apps/web/app/", CAPABILITIES], "exactly one entry was added to the frozen feature scope");
    assert.ok(profile?.protectedPaths.some((rule) => rule.pattern.test("services/engineering-executor/src/project-registry.ts")));
    assert.ok(scopeViolation("packages/ui/src/mission-http.ts"));
  });

  it("10. human approval and no automatic merge remain enforced", async () => {
    const { grant, order: workOrder } = grantFor(approve(createMission(missionDraft())));
    assert.ok(validateWorkOrder({ ...workOrder, REQUIRES_HUMAN_APPROVAL: false as unknown as true }, undefined, grant).issues.some((issue) => issue.includes("REQUIRES_HUMAN_APPROVAL")));
    assert.ok(validateWorkOrder({ ...workOrder, RISK_LEVEL: "HIGH" }, undefined, grant).issues.some((issue) => issue.includes("HIGH")));
    const changePackage = { PATCH_ID: "PATCH-P5BFIXTURE0001" } as unknown as ChangePackage;
    const review = { REVIEW_ID: "REV-P5BFIXTURE0001", PATCH_ID: "PATCH-P5BFIXTURE0001", verdict: "PASS" } as unknown as ChangeReview;
    const implementer = implementerPrincipal({ ...workOrder, STATUS: "PROPOSED" }, "ORG-DEVELOPMENT" as BuntyId<"ORG">);
    const developer: AuthenticatedPrincipal = { userId: HUMAN, sessionId: "SES-P5BTESTHUMAN1" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId: "ORG-DEVELOPMENT" as BuntyId<"ORG">, projectIds: ["PRJ-PHASE1000" as BuntyId<"PRJ">] } };
    for (const principal of [undefined, implementer, developer]) {
      const decision = await decideChangePackage({ order: { ...workOrder, STATUS: "PROPOSED" }, changePackage, patch: "", review, decision: "APPROVE", principal, implementer, tenantId: "ORG-DEVELOPMENT" as BuntyId<"ORG">, repository: repoRoot, worktree: repoRoot });
      assert.equal(decision.outcome, "DENIED", decision.reason);
    }
    for (const file of ["services/self-development/src/scope-authorization.ts", "services/self-development/src/approval-gate.ts", "services/self-development/src/orchestrator.ts", "services/self-development/src/phase5/continue-controller.ts", "scripts/bunty.mjs", "scripts/self-dev.mjs"]) {
      const source = readFileSync(join(repoRoot, file), "utf8");
      assert.doesNotMatch(source, /["'`]merge["'`]|git merge|--ff-only/, file);
    }
    assert.match(readFileSync(join(repoRoot, "services/self-development/src/approval-gate.ts"), "utf8"), /action: "APPROVAL_GRANT"/);
  });
});
