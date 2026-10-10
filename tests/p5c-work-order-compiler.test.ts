import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { runGit } from "../services/engineering-executor/src/index.js";
import { acceptanceContractIssues } from "../services/self-development/src/acceptance-evidence.js";
import { draftFromInput, parseSelfDevInput, SelfDevInputError } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { resolveScopeGrant } from "../services/self-development/src/scope-authorization.js";
import { requirementIdentity } from "../services/self-development/src/test-identity.js";
import { createWorkOrder, readyWorkOrder, validateWorkOrder } from "../services/self-development/src/work-order.js";
import {
  ACCEPTANCE_SPECS_PATH,
  CANONICAL_REGISTRY_PATHS,
  MissionStore,
  compileWorkOrderDraft,
  createMission,
  draftProvenanceIssues,
  emptyMissionState,
  linkMissionWork,
  linkWorkOrder,
  prepareMissionWorkOrder,
  transitionMission,
  type CompiledWorkOrderDraft,
  type Mission,
  type MissionDraft,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5CTESTHUMAN1" as BuntyId<"USR">;
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const CAP_GAP_IMPLEMENTATION = `${CAPABILITIES}capability-registry-runtime.ts`;
const CAP_GAP_TEST_FILE = "tests/p5-capability-registry-runtime.test.ts";
const AC_IDS = ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05", "AC-06", "AC-07", "AC-08", "AC-09", "AC-10"];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () =>
  (closurePromise ??= (async () => {
    const index = await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true });
    if ((await runGit(["rev-parse", "--verify", "HEAD^{commit}"], repoRoot)).exitCode === 0) assert.equal(index.source, "GIT", "a resolvable repository is always indexed from Git");
    return protectedDependencyClosure(index);
  })());

function missionDraft(overrides: Partial<MissionDraft> = {}): MissionDraft {
  return {
    projectId: "PRJ-BUNTY",
    runtimeProjectId: "PRJ-PHASE1000",
    capabilityId: "CAP-MSN-002",
    backlogId: "P5-008",
    goal: "Mission lifecycle and checkpointing for Phase 5",
    why: "Fixture for the mission-to-work-order compiler.",
    priority: "MEDIUM",
    risk: "MEDIUM",
    dependencies: ["CAP-MSN-001"],
    expectedScope: [CAPABILITIES],
    executionPath: "SELF_DEV_ENGINE",
    registryHash: sha("p5c"),
    createdAt: "2026-10-08T00:00:00.000Z",
    ...overrides,
  };
}

function capGapMissionDraft(overrides: Partial<MissionDraft> = {}): MissionDraft {
  return missionDraft({
    capabilityId: "CAP-GAP-001",
    backlogId: "P5-006",
    goal: "Capability registry runtime for the gap engine",
    why: "Fixture for the CAP-GAP-001 acceptance contract.",
    priority: "MEDIUM",
    risk: "MEDIUM",
    dependencies: [],
    expectedScope: [CAPABILITIES],
    registryHash: sha("p5c-cap-gap"),
    ...overrides,
  });
}

const approve = (mission: Mission) => transitionMission(mission, "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });

/** A temp root with a copy of the committed docs and `mission` as the current PRJ-BUNTY mission. */
function missionRoot(mission: Mission): string {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5c-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", "2026-10-08T00:00:00.000Z"), CURRENT_MISSION: mission });
  return root;
}

function editSpec(root: string, edit: (spec: Record<string, any>) => void): void {
  const path = join(root, ACCEPTANCE_SPECS_PATH);
  const json = JSON.parse(readFileSync(path, "utf8"));
  edit(json.specs.find((item: { CAPABILITY_ID: string }) => item.CAPABILITY_ID === "CAP-MSN-002"));
  writeFileSync(path, JSON.stringify(json, null, 2));
}

/** CAP-MSN-002 holds 10 criteria, above the bounded-mission limit of 6 (DEC-033): it compiles to SLICED with SLICE-01 READY. */
function ready(compiled: CompiledWorkOrderDraft) {
  assert.equal(compiled.status, "SLICED", compiled.missing.join(" | "));
  assert.equal(compiled.slices.length, 2);
  assert.equal(compiled.slices[0]?.status, "READY");
  assert.ok(compiled.input);
  assert.deepEqual(compiled.slices[0]?.input, compiled.input);
  return compiled.input;
}

const SLICE_1_IDS = AC_IDS.slice(0, 5);
const draftFile = (root: string, missionId: string) => join(root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", `${missionId}.work-order-input.json`);
const sliceDraftFile = (root: string, missionId: string, index: number) => join(root, "artifacts", "phase5", "PRJ-BUNTY", "drafts", `${missionId}.slice-0${index}.work-order-input.json`);
const storedMission = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;

describe("P5 mission-to-work-order compiler", () => {
  it("1. an APPROVED mission compiles into a valid READY work-order draft", async () => {
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, await committedClosure());
    const input = ready(prepared.compiled);
    assert.equal(prepared.path, sliceDraftFile(root, mission.MISSION_ID, 1));
    assert.ok(!existsSync(draftFile(root, mission.MISSION_ID)));
    assert.deepEqual(parseSelfDevInput(readFileSync(prepared.path!, "utf8")), input);
    assert.equal(input.project, "PRJ-PHASE1000");
    assert.equal(input.criteria.length, 7);
    assert.equal(input.tests.length, 5);
    assert.deepEqual(input.criteria.slice(5), [`Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`]);
    assert.deepEqual([input.maxFiles, input.maxRepairs, input.maxModelCalls, input.risk], [2, 2, 6, "MEDIUM"]);
    assert.ok(input.goal.length >= 12 && input.prohibited && input.prohibited.length > 0);
    const state = new MissionStore(root, "PRJ-BUNTY").load();
    assert.equal(state.PENDING_APPROVAL?.GATE, "WORK_ORDER_DRAFT");
    assert.equal(state.CURRENT_MISSION?.STATUS, "APPROVED");
    assert.equal(state.CURRENT_MISSION?.SLICE_PLAN?.SLICES.length, 2);
    assert.match(state.CURRENT_MISSION?.NEXT_ACTION ?? "", /self-dev\.mjs plan/);
    assert.deepEqual(new MissionStore(root, "PRJ-BUNTY").history().slice(-2).map((entry) => entry.event), ["MISSION_SLICED", "WORK_ORDER_DRAFT_PREPARED"]);
  });

  it("2. a PLANNED or unapproved mission cannot generate an executable draft", () => {
    const plannedMission = createMission(missionDraft());
    const root = missionRoot(plannedMission);
    const planned = prepareMissionWorkOrder({ root }, plannedMission.MISSION_ID);
    assert.equal(planned.compiled.status, "REFUSED");
    assert.equal(planned.compiled.input, null);
    assert.equal(planned.path, null);
    assert.ok(!existsSync(draftFile(root, plannedMission.MISSION_ID)));
    assert.match(planned.compiled.missing.join(" "), /only for a human-approved mission/);
    const approved = approve(createMission(missionDraft()));
    const { APPROVED_BY: _approvedBy, ...unapproved } = approved;
    assert.equal(compileWorkOrderDraft(missionRoot(unapproved as Mission), approved.MISSION_ID).status, "REFUSED");
    const approvedRoot = missionRoot(approved);
    assert.equal(compileWorkOrderDraft(approvedRoot, "MSN-NOTTHECURRENT1").status, "REFUSED");
    assert.equal(prepareMissionWorkOrder({ root: approvedRoot, projectId: "PRJ-FIXTURECLEAN0" }, approved.MISSION_ID).compiled.status, "REFUSED");
    assert.ok(!existsSync(draftFile(approvedRoot, approved.MISSION_ID)));
  });

  it("3. acceptance IDs are stable and unique", async () => {
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const compiled = compileWorkOrderDraft(root, mission.MISSION_ID, { closure });
    const first = ready(compiled);
    assert.deepEqual(ready(compileWorkOrderDraft(root, mission.MISSION_ID, { closure })), first);
    const ids = first.criteria.flatMap((text) => {
      const identity = requirementIdentity(text);
      return identity.kind === "ID" ? [identity.id] : [];
    });
    assert.deepEqual(ids, SLICE_1_IDS);
    assert.deepEqual(compiled.plan?.ACCEPTANCE_IDS, AC_IDS);
    assert.deepEqual(compiled.slices.flatMap((slice) => slice.acceptanceIds), AC_IDS);
    editSpec(root, (spec) => {
      spec.CRITERIA[1].ID = "AC-01";
      spec.CRITERIA[1].CRITERION = spec.CRITERIA[1].CRITERION.replace("AC-02", "AC-01");
      spec.CRITERIA[1].TEST = spec.CRITERIA[1].TEST.replace("AC-02", "AC-01");
    });
    const duplicate = compileWorkOrderDraft(root, mission.MISSION_ID, { closure });
    assert.equal(duplicate.status, "NEEDS_HUMAN_INPUT");
    assert.match(duplicate.missing.join(" "), /AC-01 is used more than once/);
    const collisionRoot = missionRoot(mission);
    mkdirSync(join(collisionRoot, "tests"));
    writeFileSync(join(collisionRoot, TEST_FILE), 'import { it } from "node:test";\nit("AC-03 an older test already owns this ID", () => {});\n');
    const collision = compileWorkOrderDraft(collisionRoot, mission.MISSION_ID, { closure });
    assert.equal(collision.status, "NEEDS_HUMAN_INPUT");
    assert.match(collision.missing.join(" "), /AC-03 is already used/);
  });

  it("4. criteria and tests stay aligned one-to-one by acceptance ID", async () => {
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const input = ready(compileWorkOrderDraft(root, mission.MISSION_ID, { closure }));
    for (const id of AC_IDS) {
      const expected = SLICE_1_IDS.includes(id) ? 1 : 0;
      assert.equal(input.criteria.filter((text) => text.startsWith(`${id} `)).length, expected, id);
      assert.equal(input.tests.filter((text) => text.startsWith(`${id} `)).length, expected, id);
    }
    const order = createWorkOrder(draftFromInput(input, HUMAN, "2026-10-08T00:00:00.000Z"));
    assert.deepEqual(acceptanceContractIssues(order, (path) => path.startsWith("tests/")), []);
    editSpec(root, (spec) => {
      spec.CRITERIA[3].TEST = "AC-11 resumes from a reloaded checkpoint without losing evidence";
    });
    const misaligned = compileWorkOrderDraft(root, mission.MISSION_ID, { closure });
    assert.equal(misaligned.status, "NEEDS_HUMAN_INPUT");
    assert.match(misaligned.missing.join(" "), /AC-04: TEST must begin with "AC-04 "/);
    const doubleRoot = missionRoot(mission);
    editSpec(doubleRoot, (spec) => {
      spec.CRITERIA[0].TEST = "AC-01 also covers AC-02";
    });
    assert.equal(compileWorkOrderDraft(doubleRoot, mission.MISSION_ID, { closure }).status, "NEEDS_HUMAN_INPUT");
  });

  it("5. the approved scope is preserved", async () => {
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const input = ready(prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure).compiled);
    assert.deepEqual(input.scope, [IMPLEMENTATION, TEST_FILE]);
    assert.ok(input.scope[0]!.startsWith(mission.SCOPE_GRANT!.PATHS[0]!));
    assert.equal(input.scopeHash, mission.SCOPE_HASH);
    const order = createWorkOrder(draftFromInput(input, HUMAN, "2026-10-08T00:00:00.000Z"));
    const grant = resolveScopeGrant(root, order, closure);
    assert.deepEqual(grant?.PATHS, mission.SCOPE_GRANT?.PATHS);
    assert.deepEqual(validateWorkOrder(order, closure, grant).issues, []);
    assert.deepEqual(linkWorkOrder(storedMission(root), order.WORK_ID, order).WORK_IDS, [order.WORK_ID]);
    assert.throws(() => linkWorkOrder(mission, order.WORK_ID, order), /no slice plan/);
  });

  it("6. an out-of-scope need fails closed with NEEDS_HUMAN_SCOPE_DECISION", async () => {
    const mission = approve(createMission(missionDraft()));
    const closure = await committedClosure();
    for (const [field, path] of [
      ["implementation", "services/self-development/src/phase5/mission-contract.ts"],
      ["implementation", "packages/memory/src/mission-lifecycle.ts"],
      ["implementation", `${CAPABILITIES}approval-policy.ts`],
      ["test", "tests/p5a-mission-lifecycle.test.ts"],
      ["test", "services/self-development/src/phase5/capabilities/lifecycle.test.ts"],
    ] as const) {
      const root = missionRoot(mission);
      editSpec(root, (spec) => {
        spec.DELIVERABLES[field] = path;
      });
      const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
      assert.equal(prepared.compiled.status, "NEEDS_HUMAN_SCOPE_DECISION", path);
      assert.equal(prepared.path, null);
      assert.ok(!existsSync(draftFile(root, mission.MISSION_ID)), path);
      assert.ok(!existsSync(sliceDraftFile(root, mission.MISSION_ID, 1)), path);
    }
  });

  it("7. a missing architecture requirement causes NEEDS_HUMAN_INPUT", async () => {
    const mission = approve(createMission(missionDraft()));
    const closure = await committedClosure();
    const docRoot = missionRoot(mission);
    const contract = join(docRoot, "docs/agents/BUNTY_MISSION_CONTRACT.md");
    writeFileSync(contract, readFileSync(contract, "utf8").replace("An incident is mandatory.", ""));
    const removed = prepareMissionWorkOrder({ root: docRoot }, mission.MISSION_ID, closure);
    assert.equal(removed.compiled.status, "NEEDS_HUMAN_INPUT");
    assert.match(removed.compiled.missing.join(" "), /AC-10: architecture requirement missing/);
    assert.equal(removed.path, null);
    const noSpecRoot = missionRoot(mission);
    const specPath = join(noSpecRoot, ACCEPTANCE_SPECS_PATH);
    writeFileSync(specPath, JSON.stringify({ ...JSON.parse(readFileSync(specPath, "utf8")), specs: [] }));
    const noSpec = compileWorkOrderDraft(noSpecRoot, mission.MISSION_ID, { closure });
    assert.equal(noSpec.status, "NEEDS_HUMAN_INPUT");
    assert.match(noSpec.missing.join(" "), /No committed acceptance spec for CAP-MSN-002/);
    const foreignRoot = missionRoot(mission);
    editSpec(foreignRoot, (spec) => {
      spec.CRITERIA[0].SOURCES = [{ doc: "docs/status/BUNTY_CURRENT_STATE.md", quote: "Phase 5" }];
    });
    assert.match(compileWorkOrderDraft(foreignRoot, mission.MISSION_ID, { closure }).missing.join(" "), /AC-01: docs\/status\/BUNTY_CURRENT_STATE\.md is not a design doc/);
    const uncitedRoot = missionRoot(mission);
    editSpec(uncitedRoot, (spec) => {
      spec.CRITERIA[4].SOURCES = [];
    });
    assert.equal(compileWorkOrderDraft(uncitedRoot, mission.MISSION_ID, { closure }).status, "NEEDS_HUMAN_INPUT");
  });

  it("8. mission, capability, backlog and scope-hash provenance is preserved", async () => {
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const input = ready(prepareMissionWorkOrder({ root }, mission.MISSION_ID, await committedClosure()).compiled);
    assert.deepEqual([input.mission, input.capabilityId, input.backlogId, input.scopeHash], [mission.MISSION_ID, "CAP-MSN-002", "P5-008", mission.SCOPE_HASH]);
    assert.equal(input.slice?.parentMission, mission.MISSION_ID);
    assert.equal(createWorkOrder(draftFromInput(input, HUMAN)).MISSION_ID, mission.MISSION_ID);
    assert.deepEqual(draftProvenanceIssues(root, input), []);
    assert.match(draftProvenanceIssues(root, { ...input, capabilityId: "CAP-GAP-001" }).join(" "), /capabilityId CAP-GAP-001 does not match/);
    assert.match(draftProvenanceIssues(root, { ...input, backlogId: "P5-006" }).join(" "), /backlogId P5-006 does not match/);
    assert.match(draftProvenanceIssues(root, { ...input, scopeHash: sha("other") }).join(" "), /scopeHash does not match/);
    const { mission: _mission, slice: _slice, ...orphan } = input;
    assert.match(draftProvenanceIssues(root, orphan).join(" "), /only together with mission/);
    assert.throws(() => parseSelfDevInput(JSON.stringify({ ...input, capabilityId: "cap-msn-002" })), SelfDevInputError);
    assert.throws(() => parseSelfDevInput(JSON.stringify({ ...input, scopeHash: "not-a-hash" })), SelfDevInputError);
  });

  it("9. no model call is required to compile a deterministic draft", async () => {
    const compiler = readFileSync(join(repoRoot, "services/self-development/src/phase5/work-order-compiler.ts"), "utf8");
    for (const forbidden of [/intelligence\/models/, /createCodingModelAdapter/, /loadModelEnv/, /\brunWorkOrder\b/, /\bdecideWorkOrder\b/, /\brunEngineeringMission\b/, /node:child_process/, /\bfetch\(/, /APPROVAL_GRANT/]) assert.doesNotMatch(compiler, forbidden);
    assert.equal(protectedMatch("services/self-development/src/phase5/work-order-compiler.ts")?.ruleId, "SELF-DEV");
    assert.equal(protectedMatch(ACCEPTANCE_SPECS_PATH)?.ruleId, "GATE-P5-ACCEPTANCE-SPECS");
    assert.equal(protectedMatch("tests/p5c-work-order-compiler.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5C");
    assert.equal(protectedMatch(TEST_FILE), undefined);
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const registries = () => Object.values(CANONICAL_REGISTRY_PATHS).map((path) => sha(readFileSync(join(root, path), "utf8")));
    const before = registries();
    const closure = await committedClosure();
    const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
    assert.deepEqual(ready(compileWorkOrderDraft(root, mission.MISSION_ID, { closure })), ready(prepared.compiled));
    assert.deepEqual(registries(), before);
  });

  it("10. the existing self-dev plan path accepts the generated draft and links it to the mission", async () => {
    const mission = approve(createMission(missionDraft()));
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
    ready(prepared.compiled);
    const input = parseSelfDevInput(readFileSync(prepared.path!, "utf8"));
    const order = createWorkOrder(draftFromInput(input, HUMAN));
    const grant = resolveScopeGrant(root, order, closure);
    assert.ok(grant && grant.MISSION_ID === mission.MISSION_ID);
    assert.deepEqual(validateWorkOrder(order, closure, grant).issues, []);
    assert.deepEqual(draftProvenanceIssues(root, input), []);
    assert.equal(readyWorkOrder(order, closure, grant).STATUS, "READY");
    assert.equal(order.REQUIRES_HUMAN_APPROVAL, true);
    const workDir = join(root, "artifacts", "self-dev", order.WORK_ID);
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, "work-order.json"), JSON.stringify(order));
    const linked = linkMissionWork({ root }, mission.MISSION_ID, undefined);
    assert.ok(linked.kind === "RESUMED" && linked.mission.WORK_IDS.includes(order.WORK_ID));
    assert.equal(linked.kind === "RESUMED" && linked.mission.STATUS, "APPROVED");
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, undefined).kind, "REFUSED");
  });

  it("11. the current CAP-GAP-001 acceptance spec compiles into a valid READY work-order draft", async () => {
    const mission = approve(createMission(capGapMissionDraft()));
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
    assert.equal(prepared.compiled.status, "READY", prepared.compiled.missing.join(" | "));
    assert.ok(prepared.compiled.input);
    assert.equal(prepared.path, draftFile(root, mission.MISSION_ID));
    const input = parseSelfDevInput(readFileSync(prepared.path!, "utf8"));
    assert.deepEqual(input.scope, [CAP_GAP_IMPLEMENTATION, CAP_GAP_TEST_FILE]);
    assert.deepEqual(input.criteria.flatMap((text) => /^AC-\d{2,3}(?=\s)/.exec(text)?.[0] ?? []), ["AC-01", "AC-02", "AC-03", "AC-04"]);
    assert.equal(input.criteria.length, 6);
    assert.equal(input.tests.length, 4);
    const order = createWorkOrder(draftFromInput(input, HUMAN, "2026-10-08T00:00:00.000Z"));
    const grant = resolveScopeGrant(root, order, closure);
    assert.deepEqual(validateWorkOrder(order, closure, grant).issues, []);
  });
});
