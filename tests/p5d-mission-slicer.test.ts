import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { maxBehaviourCriteria } from "../services/engineering-executor/src/acceptance.js";
import { runGit } from "../services/engineering-executor/src/index.js";
import { acceptanceContractIssues, collectAcceptanceEvidence } from "../services/self-development/src/acceptance-evidence.js";
import { AuditLedger, ledgerPath } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, parseSelfDevInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { resolveScopeGrant } from "../services/self-development/src/scope-authorization.js";
import { createWorkOrder, sliceIssues, validateWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  ACCEPTANCE_SPECS_PATH,
  IncidentRegistry,
  MissionStore,
  activeWorkIds,
  compileWorkOrderDraft,
  completeMission,
  createMission,
  draftProvenanceIssues,
  emptyMissionState,
  linkMissionWork,
  linkWorkOrder,
  missionCompletionAction,
  nextSliceAction,
  planSlices,
  prepareMissionWorkOrder,
  readWorkOrderEvidence,
  sliceIdFor,
  sliceProgress,
  sliceRunIssues,
  slicePlanIssues,
  supersessionFor,
  syncMission,
  transitionMission,
  validateNextAction,
  validateMission,
  verifyParentMission,
  type Mission,
  type MissionDraft,
  type ParentVerificationProbe,
  type SliceBounds,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5DTESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const AC_IDS = ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05", "AC-06", "AC-07", "AC-08", "AC-09", "AC-10"];
const SLICE_1 = AC_IDS.slice(0, 5);
const SLICE_2 = AC_IDS.slice(5);
const C1 = "1".repeat(40);
const C2 = "2".repeat(40);
const AT = "2026-10-08T00:00:00.000Z";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fileSha = (path: string) => sha(readFileSync(path, "utf8"));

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
    why: "Fixture for the bounded mission slicer.",
    priority: "MEDIUM",
    risk: "MEDIUM",
    dependencies: ["CAP-MSN-001"],
    expectedScope: [CAPABILITIES],
    executionPath: "SELF_DEV_ENGINE",
    registryHash: sha("p5d"),
    createdAt: AT,
    ...overrides,
  };
}

const approved = () => transitionMission(createMission(missionDraft()), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });

function missionRoot(mission: Mission): string {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5d-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  return root;
}

interface SpecCriterion {
  readonly ID: string;
  readonly CRITERION: string;
  readonly TEST: string;
}
const committedSpec = () => (JSON.parse(readFileSync(join(repoRoot, ACCEPTANCE_SPECS_PATH), "utf8")).specs as { CAPABILITY_ID: string; CRITERIA: SpecCriterion[] }[]).find((item) => item.CAPABILITY_ID === "CAP-MSN-002")!;

function editSpec(root: string, edit: (spec: Record<string, any>) => void): void {
  const path = join(root, ACCEPTANCE_SPECS_PATH);
  const json = JSON.parse(readFileSync(path, "utf8"));
  edit(json.specs.find((item: { CAPABILITY_ID: string }) => item.CAPABILITY_ID === "CAP-MSN-002"));
  writeFileSync(path, JSON.stringify(json, null, 2));
}

type LedgerEvent = readonly [string, Record<string, string>, unknown];

/** Writes a self-dev work order and its hash-chained ledger the way the engine does. */
function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}

const acceptedBy = (order: WorkOrder, commit: string, approver: string = HUMAN): LedgerEvent => ["DECISION_APPROVED", { WORK_ID: order.WORK_ID, COMMIT_ID: commit }, { COMMIT_ID: commit, acceptedBranch: `bunty/accepted/${order.WORK_ID}`, approverUserId: approver, outcome: "APPROVED" }];
const testSource = (ids: readonly string[], body = "assert.equal(1, 1);") => `import { it } from "node:test";\nimport assert from "node:assert/strict";\n${ids.map((id) => `it("${id} lifecycle behaviour", () => { ${body} });`).join("\n")}\n`;
const loaded = (root: string) => new MissionStore(root, "PRJ-BUNTY").load();
const current = (root: string) => loaded(root).CURRENT_MISSION!;
const orderOf = (input: SelfDevInput) => createWorkOrder(draftFromInput(input, HUMAN, AT));

/** Prepares and links SLICE-01; returns everything needed to walk the slices. */
async function sliceOneLinked() {
  const mission = approved();
  const root = missionRoot(mission);
  const closure = await committedClosure();
  const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
  assert.equal(prepared.compiled.status, "SLICED", prepared.compiled.missing.join(" | "));
  const input1 = parseSelfDevInput(readFileSync(prepared.path!, "utf8"));
  const order1 = orderOf(input1);
  writeOrder(root, order1, "READY");
  const linked = linkMissionWork({ root }, mission.MISSION_ID, order1.WORK_ID);
  assert.equal(linked.kind, "RESUMED", linked.kind === "REFUSED" ? linked.message : "");
  return { mission, root, closure, prepared, input1, order1 };
}

/** SLICE-01 ACCEPTED with commit C1 and merged (its files exist at HEAD); SLICE-02 prepared and linked. */
async function sliceTwoLinked() {
  const base = await sliceOneLinked();
  const { root, mission, closure, order1 } = base;
  writeOrder(root, order1, "ACCEPTED", [acceptedBy(order1, C1)]);
  mkdirSync(join(root, CAPABILITIES), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(join(root, IMPLEMENTATION), "export const lifecycle = 1;\n");
  writeFileSync(join(root, TEST_FILE), testSource(SLICE_1));
  const merged = { isIntegrated: (commit: string) => commit === C1 };
  const prepared2 = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure, merged);
  assert.equal(prepared2.compiled.slices[1]?.status, "READY", prepared2.compiled.missing.join(" | "));
  const input2 = parseSelfDevInput(readFileSync(prepared2.path!, "utf8"));
  const order2 = orderOf(input2);
  writeOrder(root, order2, "READY");
  const linked = linkMissionWork({ root }, mission.MISSION_ID, order2.WORK_ID, merged);
  assert.equal(linked.kind, "RESUMED", linked.kind === "REFUSED" ? linked.message : "");
  return { ...base, merged, prepared2, input2, order2 };
}

const passingProbe = (overrides: Partial<ParentVerificationProbe> = {}): ParentVerificationProbe => ({
  revision: "f".repeat(40),
  isIntegrated: (commit) => commit === C1 || commit === C2,
  attestation: { valid: true, fullRegression: true, security: true, detail: "ATTEST-FIXTURE" },
  deliverable: { passing: AC_IDS.map((id) => `${id} lifecycle behaviour`), failing: [], detail: "10/10 passing" },
  ...overrides,
});

const bounds = (overrides: Partial<SliceBounds> = {}): SliceBounds => ({ maxCriteria: maxBehaviourCriteria, maxSlices: 4, maxFiles: 2, maxChangedLines: 200, modelCalls: 6, maxModelCalls: 6, ...overrides });
const request = (count: number) => ({ missionId: "MSN-P5DFIXTURE001" as BuntyId<"MSN">, scopeHash: sha("scope"), specSha256: sha("spec"), acceptanceIds: Array.from({ length: count }, (_, index) => `AC-${String(index + 1).padStart(2, "0")}`), implementation: IMPLEMENTATION, test: TEST_FILE });

describe("P5 bounded mission slicer (DEC-033)", () => {
  it("1. a mission with 6 or fewer acceptance criteria stays one work order", async () => {
    assert.equal(maxBehaviourCriteria, 6, "the frozen bounded-mission limit is unchanged");
    for (const count of [1, 5, 6]) assert.deepEqual(planSlices(request(count), bounds()), { kind: "SINGLE" });
    const mission = approved();
    const root = missionRoot(mission);
    editSpec(root, (spec) => {
      spec.CRITERIA = spec.CRITERIA.slice(0, 6);
    });
    const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, await committedClosure());
    assert.equal(prepared.compiled.status, "READY", prepared.compiled.missing.join(" | "));
    assert.deepEqual(prepared.compiled.slices, []);
    assert.equal(prepared.compiled.input?.slice, undefined);
    assert.equal(prepared.compiled.input?.criteria.length, 8);
    assert.equal(current(root).SLICE_PLAN, undefined);
  });

  it("2. the 10-AC CAP-MSN-002 mission becomes 2 slices of 5, deterministically", async () => {
    const mission = approved();
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const first = compileWorkOrderDraft(root, mission.MISSION_ID, { closure });
    const second = compileWorkOrderDraft(root, mission.MISSION_ID, { closure });
    assert.equal(first.status, "SLICED", first.missing.join(" | "));
    assert.deepEqual(second, first);
    assert.deepEqual(first.slices.map((slice) => [slice.label, slice.acceptanceIds]), [["SLICE-01", SLICE_1], ["SLICE-02", SLICE_2]]);
    assert.deepEqual(first.slices.map((slice) => slice.status), ["READY", "WAITING_FOR_SLICE_1"]);
    for (const slice of first.plan!.SLICES) {
      assert.match(slice.SLICE_ID, /^SLC-[A-Z0-9]{10,}$/);
      assert.equal(slice.SLICE_ID, sliceIdFor(mission.MISSION_ID, mission.SCOPE_HASH!, first.plan!.SPEC_SHA256, slice.INDEX, slice.ACCEPTANCE_IDS));
    }
    const seven = planSlices(request(7), bounds());
    assert.deepEqual(seven.kind === "SLICED" ? seven.plan.SLICES.map((slice) => slice.ACCEPTANCE_IDS.length) : seven.kind, [4, 3]);
    const tooMany = planSlices(request(25), bounds());
    assert.equal(tooMany.kind, "NEEDS_HUMAN_DECOMPOSITION");
    const overBudget = planSlices({ ...request(10), estimatedChangedLines: Object.fromEntries(AC_IDS.map((id) => [id, 50])) }, bounds());
    assert.equal(overBudget.kind, "NEEDS_HUMAN_DECOMPOSITION");
    assert.match(overBudget.kind === "NEEDS_HUMAN_DECOMPOSITION" ? overBudget.reasons.join(" ") : "", /changed lines/);
    assert.equal(planSlices({ ...request(10), estimatedChangedLines: { "AC-01": 10 } }, bounds()).kind, "NEEDS_HUMAN_DECOMPOSITION", "an undeclared estimate is never guessed");
    assert.equal(planSlices(request(10), bounds({ modelCalls: 0 })).kind, "NEEDS_HUMAN_DECOMPOSITION");
    const decompose = missionRoot(mission);
    editSpec(decompose, (spec) => {
      const base = spec.CRITERIA as SpecCriterion[];
      spec.CRITERIA = Array.from({ length: 25 }, (_, index) => {
        const id = `AC-${String(index + 1).padStart(2, "0")}`;
        const item = base[index % base.length]!;
        return { ...item, ID: id, CRITERION: item.CRITERION.replace(/^AC-\d+/, id), TEST: item.TEST.replace(/^AC-\d+/, id) };
      });
    });
    const refused = prepareMissionWorkOrder({ root: decompose }, mission.MISSION_ID, closure);
    assert.equal(refused.compiled.status, "NEEDS_HUMAN_DECOMPOSITION", refused.compiled.missing.join(" | "));
    assert.match(refused.compiled.missing.join(" "), /need 5 slices/);
    assert.equal(refused.path, null);
    assert.equal(current(decompose).SLICE_PLAN, undefined);
  });

  it("3. each acceptance criterion appears in exactly one slice", async () => {
    const { root } = await sliceOneLinked();
    const mission = current(root);
    const plan = mission.SLICE_PLAN!;
    assert.deepEqual(plan.SLICES.flatMap((slice) => slice.ACCEPTANCE_IDS), AC_IDS);
    assert.deepEqual(plan.ACCEPTANCE_IDS, AC_IDS);
    assert.deepEqual(validateMission(mission), []);
    const duplicated = { ...mission, SLICE_PLAN: { ...plan, SLICES: [plan.SLICES[0]!, { ...plan.SLICES[1]!, ACCEPTANCE_IDS: ["AC-05", ...SLICE_2] }] } };
    assert.match(slicePlanIssues(duplicated).join(" "), /exactly once/);
    const dropped = { ...mission, SLICE_PLAN: { ...plan, SLICES: [plan.SLICES[0]!, { ...plan.SLICES[1]!, ACCEPTANCE_IDS: SLICE_2.slice(1) }] } };
    assert.match(slicePlanIssues(dropped).join(" "), /exactly once/);
    const oversized = { ...mission, SLICE_PLAN: { ...plan, SLICES: [{ ...plan.SLICES[0]!, ACCEPTANCE_IDS: AC_IDS.slice(0, 7) }, { ...plan.SLICES[1]!, ACCEPTANCE_IDS: AC_IDS.slice(7) }] } };
    assert.match(slicePlanIssues(oversized).join(" "), /holds 7 acceptance criteria/);
  });

  it("4. criterion and test wording is copied verbatim", async () => {
    const { input1, input2 } = await sliceTwoLinked();
    const spec = committedSpec();
    assert.deepEqual(input1.criteria.slice(0, 5), spec.CRITERIA.slice(0, 5).map((item) => item.CRITERION));
    assert.deepEqual(input1.tests, spec.CRITERIA.slice(0, 5).map((item) => item.TEST));
    assert.deepEqual(input2.criteria.slice(0, 5), spec.CRITERIA.slice(5).map((item) => item.CRITERION));
    assert.deepEqual(input2.tests, spec.CRITERIA.slice(5).map((item) => item.TEST));
    assert.equal(input2.goal, input1.goal);
  });

  it("5. SLICE-02 depends on SLICE-01", async () => {
    const { root } = await sliceOneLinked();
    const [one, two] = current(root).SLICE_PLAN!.SLICES;
    assert.equal(one!.DEPENDS_ON, null);
    assert.equal(two!.DEPENDS_ON, one!.SLICE_ID);
    const broken = { ...current(root), SLICE_PLAN: { ...current(root).SLICE_PLAN!, SLICES: [one!, { ...two!, DEPENDS_ON: null }] } };
    assert.match(slicePlanIssues(broken).join(" "), /must depend on the previous slice/);
  });

  it("6. SLICE-02 is refused at prepare, plan, link and run until SLICE-01 is ACCEPTED and merged", async () => {
    const { root, mission, closure, order1 } = await sliceOneLinked();
    const waiting = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure, { isIntegrated: () => true });
    assert.equal(waiting.path, null);
    assert.equal(waiting.compiled.slices[1]?.status, "WAITING_FOR_SLICE_1");
    assert.match(waiting.nextAction, /SLICE-01 is in progress/);
    writeOrder(root, order1, "ACCEPTED", [acceptedBy(order1, C1)]);
    const unmerged = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
    assert.equal(unmerged.path, null);
    assert.equal(unmerged.compiled.slices[1]?.status, "WAITING_FOR_INTEGRATION");
    assert.match(unmerged.nextAction, new RegExp(`node scripts/bunty\\.mjs merge --as USR-<HUMAN> --work ${order1.WORK_ID}`));
    const missingFiles = compileWorkOrderDraft(root, mission.MISSION_ID, { closure, isIntegrated: () => true });
    assert.equal(missingFiles.status, "NEEDS_HUMAN_INPUT");
    assert.match(missingFiles.missing.join(" "), /does not exist at HEAD/);

    mkdirSync(join(root, CAPABILITIES), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, IMPLEMENTATION), "export const lifecycle = 1;\n");
    writeFileSync(join(root, TEST_FILE), testSource(SLICE_1));
    const merged = { isIntegrated: (commit: string) => commit === C1 };
    const input2 = parseSelfDevInput(readFileSync(prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure, merged).path!, "utf8"));
    assert.match(draftProvenanceIssues(root, input2).join(" "), /merged into HEAD by a human/, "plan refuses while SLICE-01 is unmerged");
    assert.deepEqual(draftProvenanceIssues(root, input2, merged), []);
    const order2 = orderOf(input2);
    writeOrder(root, order2, "READY");
    const unmergedLink = linkMissionWork({ root }, mission.MISSION_ID, order2.WORK_ID);
    assert.equal(unmergedLink.kind, "REFUSED");
    assert.match(unmergedLink.kind === "REFUSED" ? unmergedLink.message : "", /SLICE_DEPENDENCY_UNMET/);
    assert.equal(current(root).SLICE_PLAN!.SLICES[1]!.WORK_ID, undefined);
    const fresh = (await sliceOneLinked()).root;
    writeOrder(fresh, order2, "READY");
    assert.equal(linkMissionWork({ root: fresh }, current(fresh).MISSION_ID, order2.WORK_ID, { isIntegrated: () => true }).kind, "REFUSED", "link refuses while SLICE-01 is not ACCEPTED");
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, order2.WORK_ID, merged).kind, "RESUMED");
    const runIssues = await sliceRunIssues(root, root, order2);
    assert.match(runIssues.join(" "), /merged into HEAD by a human/, "run refuses: a temp root without Git integrates nothing");
    assert.match((await sliceRunIssues(fresh, fresh, order2)).join(" "), /depends on SLICE-01 ACCEPTED/);
    const { SLICE: _slice, ...unsliced } = order2;
    assert.match((await sliceRunIssues(root, root, unsliced)).join(" "), /only a slice work order/);
    assert.deepEqual(await sliceRunIssues(root, root, { WORK_ID: order2.WORK_ID }), []);
    const orchestrator = readFileSync(join(repoRoot, "services/self-development/src/orchestrator.ts"), "utf8");
    const gate = orchestrator.indexOf("sliceRunIssues(root, project.repository, order)");
    assert.ok(gate > 0 && gate < orchestrator.indexOf("readyWorkOrder(order, closure, grant)"), "the run gate refuses before the work order becomes READY, so before any context or model call");
  });

  it("7. slice 1 creates the deliverable files and slice 2 modifies them", async () => {
    const { root, input1, input2 } = await sliceTwoLinked();
    const plan = current(root).SLICE_PLAN!;
    assert.deepEqual(plan.SLICES.map((slice) => slice.FILES.map((file) => `${file.ACTION} ${file.PATH}`)), [
      [`CREATE ${IMPLEMENTATION}`, `CREATE ${TEST_FILE}`],
      [`MODIFY ${IMPLEMENTATION}`, `MODIFY ${TEST_FILE}`],
    ]);
    assert.deepEqual(input1.criteria.slice(5), [`Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`]);
    assert.deepEqual(input2.criteria.slice(5), [`Modify ${IMPLEMENTATION}`, `Modify ${TEST_FILE}`]);
    const recreated = { ...current(root), SLICE_PLAN: { ...plan, SLICES: [plan.SLICES[0]!, { ...plan.SLICES[1]!, FILES: plan.SLICES[1]!.FILES.map((file) => ({ ...file, ACTION: "CREATE" as const })) }] } };
    assert.match(slicePlanIssues(recreated).join(" "), /must be MODIFY/);
    const occupied = missionRoot(approved());
    mkdirSync(join(occupied, CAPABILITIES), { recursive: true });
    writeFileSync(join(occupied, IMPLEMENTATION), "export {};\n");
    const refused = compileWorkOrderDraft(occupied, approved().MISSION_ID, { closure: await committedClosure() });
    assert.equal(refused.status, "NEEDS_HUMAN_INPUT");
    assert.match(refused.missing.join(" "), /already exists/);
  });

  it("8. mission, capability, backlog, scope-hash and slice provenance is preserved", async () => {
    const { root, mission, closure, input1, input2, order1, order2 } = await sliceTwoLinked();
    const plan = current(root).SLICE_PLAN!;
    for (const [input, order, index] of [[input1, order1, 1], [input2, order2, 2]] as const) {
      assert.deepEqual([input.mission, input.capabilityId, input.backlogId, input.scopeHash], [mission.MISSION_ID, "CAP-MSN-002", "P5-008", mission.SCOPE_HASH]);
      assert.deepEqual(order.SLICE, {
        SLICE_ID: plan.SLICES[index - 1]!.SLICE_ID,
        PARENT_MISSION_ID: mission.MISSION_ID,
        INDEX: index,
        COUNT: 2,
        DEPENDS_ON: plan.SLICES[index - 1]!.DEPENDS_ON,
        INHERITED_ACCEPTANCE_IDS: index === 1 ? [] : SLICE_1,
      });
      assert.equal(order.MISSION_ID, mission.MISSION_ID);
      const grant = resolveScopeGrant(root, order, closure);
      assert.equal(grant?.MISSION_ID, mission.MISSION_ID);
      assert.deepEqual(validateWorkOrder(order, closure, grant).issues, []);
    }
    assert.notEqual(order1.WORK_ID, order2.WORK_ID);
    assert.deepEqual(plan.SLICES.map((slice) => slice.WORK_ID), [order1.WORK_ID, order2.WORK_ID]);
    assert.match(sliceIssues({ ...order2, SLICE: { ...order2.SLICE!, PARENT_MISSION_ID: "MSN-SOMEOTHER0001" as BuntyId<"MSN"> } }).join(" "), /PARENT_MISSION_ID/);
    assert.match(sliceIssues({ ...order1, SLICE: { ...order1.SLICE!, INHERITED_ACCEPTANCE_IDS: ["AC-09"] } }).join(" "), /first slice inherits no/);
    assert.match(draftProvenanceIssues(root, { ...input2, slice: { ...input2.slice!, inheritedAcceptanceIds: ["AC-01"] } }, { isIntegrated: () => true }).join(" "), /must inherit exactly/);
  });

  it("9. the parent cannot complete after one slice", async () => {
    const { root, mission, order1 } = await sliceOneLinked();
    writeOrder(root, order1, "ACCEPTED", [acceptedBy(order1, C1)]);
    const synced = syncMission({ root });
    assert.ok(synced.kind === "RESUMED");
    assert.equal(synced.mission.STATUS, "PARTIALLY_VERIFIED");
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "SLICE_INTEGRATION");
    assert.match(synced.mission.NEXT_ACTION, new RegExp(`node scripts/bunty\\.mjs merge --as USR-<HUMAN> --work ${order1.WORK_ID}`));
    const completed = completeMission({ root }, mission.MISSION_ID, human);
    assert.equal(completed.kind, "REFUSED");
    assert.equal(current(root).STATUS, "PARTIALLY_VERIFIED");
    assert.throws(() => transitionMission(current(root), "COMPLETE", { actor: HUMAN, workOrderStatuses: { [order1.WORK_ID]: "ACCEPTED" }, nextAction: "x" }), /cannot move/);
    assert.throws(() => transitionMission({ ...current(root), STATUS: "HUMAN_APPROVAL" }, "COMPLETE", { actor: HUMAN, workOrderStatuses: { [order1.WORK_ID]: "ACCEPTED" }, nextAction: "x" }), /SLICE-02 have no ACCEPTED work order/);
    assert.equal(syncMission({ root }, { isIntegrated: () => true }).kind, "RESUMED");
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "WORK_ORDER_DRAFT");
    assert.match(current(root).NEXT_ACTION, /SLICE-02 \(AC-06\.\.AC-10\) is next/);
  });

  it("10. parent-level verification is required before review and completion", async () => {
    const { root, mission, order1, order2, merged } = await sliceTwoLinked();
    assert.equal(verifyParentMission({ root }, mission.MISSION_ID, passingProbe()).kind, "REFUSED", "not before every slice is ACCEPTED");
    writeOrder(root, order2, "PROPOSED");
    assert.equal((syncMission({ root }, merged) as { mission: Mission }).mission.STATUS, "RUNNING");
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "WORK_ORDER_DECISION");
    writeOrder(root, order2, "ACCEPTED", [acceptedBy(order2, C2)]);
    const synced = syncMission({ root }, merged);
    assert.ok(synced.kind === "RESUMED");
    assert.equal(synced.mission.STATUS, "VERIFYING");
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "PARENT_VERIFICATION");
    assert.match(synced.mission.NEXT_ACTION, /bunty\.mjs verify --mission/);
    assert.throws(() => transitionMission(synced.mission, "REVIEW", { nextAction: "x" }), /parent-level verification must PASS/);
    assert.equal(completeMission({ root }, mission.MISSION_ID, human).kind, "REFUSED");

    const failRoot = (await sliceTwoLinked()).root;
    const failMission = current(failRoot);
    const [f1, f2] = failMission.SLICE_PLAN!.SLICES.map((slice) => readWorkOrderEvidence(failRoot, slice.WORK_ID!) as { order: WorkOrder });
    writeOrder(failRoot, f1!.order, "ACCEPTED", [acceptedBy(f1!.order, C1)]);
    writeOrder(failRoot, f2!.order, "ACCEPTED", [acceptedBy(f2!.order, C2)]);
    syncMission({ root: failRoot }, merged);
    const failed = verifyParentMission({ root: failRoot }, failMission.MISSION_ID, passingProbe({ deliverable: { passing: AC_IDS.filter((id) => id !== "AC-07").map((id) => `${id} lifecycle behaviour`), failing: [], detail: "9/9" } }));
    assert.ok(failed.kind === "RESUMED");
    assert.equal(failed.mission.STATUS, "BLOCKED");
    assert.equal(failed.mission.SLICE_PLAN?.PARENT_VERIFICATION?.STATUS, "FAIL");
    assert.match(failed.mission.SLICE_PLAN!.PARENT_VERIFICATION!.CHECKS.find((check) => check.NAME === "ACCEPTANCE_CONTRACT")!.DETAIL, /AC-07: 0 passing tests/);
    assert.ok(failed.mission.INCIDENT_IDS.length > 0);
    for (const probe of [
      passingProbe({ isIntegrated: (commit) => commit === C1 }),
      passingProbe({ attestation: { valid: false, fullRegression: false, security: false, detail: "ATTESTATION_MISSING" } }),
      passingProbe({ attestation: { valid: true, fullRegression: true, security: false, detail: "no SECURITY command" } }),
    ]) {
      const again = (await sliceTwoLinked()).root;
      const m = current(again);
      for (const [slice, commit] of m.SLICE_PLAN!.SLICES.map((item, index) => [item, index === 0 ? C1 : C2] as const)) {
        const evidence = readWorkOrderEvidence(again, slice.WORK_ID!) as { order: WorkOrder };
        writeOrder(again, evidence.order, "ACCEPTED", [acceptedBy(evidence.order, commit)]);
      }
      syncMission({ root: again }, merged);
      const outcome = verifyParentMission({ root: again }, m.MISSION_ID, probe);
      assert.ok(outcome.kind === "RESUMED" && outcome.mission.STATUS === "BLOCKED");
    }

    const verified = verifyParentMission({ root }, mission.MISSION_ID, passingProbe());
    assert.ok(verified.kind === "RESUMED");
    assert.equal(verified.mission.STATUS, "HUMAN_APPROVAL");
    assert.equal(verified.mission.SLICE_PLAN?.PARENT_VERIFICATION?.STATUS, "PASS");
    assert.deepEqual(verified.mission.SLICE_PLAN?.PARENT_VERIFICATION?.CHECKS.map((check) => [check.NAME, check.PASSED]), [
      ["SLICES_ACCEPTED", true],
      ["SLICES_INTEGRATED", true],
      ["ACCEPTANCE_CONTRACT", true],
      ["FULL_REGRESSION", true],
      ["SECURITY", true],
      ["PROJECT_ISOLATION", true],
      ["HUMAN_APPROVALS", true],
    ]);
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "MISSION_COMPLETION");
    const completed = completeMission({ root }, mission.MISSION_ID, human);
    assert.ok(completed.kind === "RESUMED");
    assert.equal(completed.mission.STATUS, "COMPLETE");
    assert.deepEqual([order1.WORK_ID, order2.WORK_ID].map((id) => (readWorkOrderEvidence(root, id) as { order: WorkOrder }).order.STATUS), ["ACCEPTED", "ACCEPTED"]);
  });

  it("10b. completion next actions are emitted only after HUMAN_APPROVAL", async () => {
    const { root, mission, order1, order2, merged } = await sliceTwoLinked();
    writeOrder(root, order2, "ACCEPTED", [acceptedBy(order2, C2)]);
    const synced = syncMission({ root }, merged);
    assert.ok(synced.kind === "RESUMED");
    assert.equal(synced.mission.STATUS, "VERIFYING");
    assert.equal(validateNextAction({ mission: synced.mission, nextAction: missionCompletionAction(mission.MISSION_ID), workOrderStatuses: { [order1.WORK_ID]: "ACCEPTED", [order2.WORK_ID]: "ACCEPTED" } }).ok, false);
    assert.throws(() => transitionMission(synced.mission, "COMPLETE", { actor: HUMAN, workOrderStatuses: { [order1.WORK_ID]: "ACCEPTED", [order2.WORK_ID]: "ACCEPTED" }, nextAction: "x" }), /cannot move from VERIFYING to COMPLETE/);

    const verified = verifyParentMission({ root }, mission.MISSION_ID, passingProbe());
    assert.ok(verified.kind === "RESUMED");
    const reviewFixture = { ...verified.mission, STATUS: "REVIEW" as const };
    const progress = sliceProgress(reviewFixture.SLICE_PLAN!, () => ({ status: "ACCEPTED", commit: C1 }), () => true);
    assert.doesNotMatch(nextSliceAction(reviewFixture, progress, true), /bunty\.mjs complete/);
    assert.equal(validateNextAction({ mission: reviewFixture, nextAction: missionCompletionAction(mission.MISSION_ID), workOrderStatuses: { [order1.WORK_ID]: "ACCEPTED", [order2.WORK_ID]: "ACCEPTED" } }).ok, false);

    new MissionStore(root, "PRJ-BUNTY").commit("LEGACY_REVIEW_FIXTURE", { ...loaded(root), CURRENT_MISSION: reviewFixture, PENDING_APPROVAL: null });
    const repaired = syncMission({ root }, { isIntegrated: () => true });
    assert.ok(repaired.kind === "RESUMED");
    assert.equal(repaired.mission.STATUS, "HUMAN_APPROVAL");
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "MISSION_COMPLETION");
    assert.match(repaired.mission.NEXT_ACTION, /bunty\.mjs complete --as USR-<YOU> --mission/);
  });

  it("11. the refused 10-AC work order stays a historical HUMAN_REVIEW_REQUIRED failure", async () => {
    const mission = approved();
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const template = compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input!;
    const spec = committedSpec();
    const { slice: _slice, ...single } = template;
    const tenCriteria: SelfDevInput = { ...single, criteria: [...spec.CRITERIA.map((item) => item.CRITERION), `Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`], tests: spec.CRITERIA.map((item) => item.TEST) };
    const refusedOrder = orderOf(tenCriteria);
    const refusal = { reason: "ACCEPTANCE_CONTRACT_INVALID", issues: ["10 canonical criteria exceed the bounded-mission limit of 6."] };
    writeOrder(root, refusedOrder, "HUMAN_REVIEW_REQUIRED", [
      ["WORK_PLANNED", { WORK_ID: refusedOrder.WORK_ID }, {}],
      ["USAGE_RECORDED", { WORK_ID: refusedOrder.WORK_ID }, { modelCalls: 0, costUsd: 0 }],
      ["ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refusedOrder.WORK_ID }, refusal],
    ]);
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, refusedOrder.WORK_ID).kind, "RESUMED");
    const files = [join(root, "artifacts", "self-dev", refusedOrder.WORK_ID, "work-order.json"), ledgerPath(root, refusedOrder.WORK_ID)];
    const before = files.map(fileSha);

    const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
    assert.equal(prepared.compiled.status, "SLICED", prepared.compiled.missing.join(" | "));
    const sliced = current(root);
    assert.deepEqual(sliced.WORK_IDS, [refusedOrder.WORK_ID], "the historical work order stays linked");
    assert.deepEqual(activeWorkIds(sliced), []);
    const superseded = sliced.SLICE_PLAN!.SUPERSEDED_WORK;
    assert.equal(superseded.length, 1);
    assert.deepEqual([superseded[0]!.WORK_ID, superseded[0]!.STATUS, superseded[0]!.HALT, superseded[0]!.MODEL_CALLS, superseded[0]!.DECISION], [refusedOrder.WORK_ID, "HUMAN_REVIEW_REQUIRED", "ACCEPTANCE_CONTRACT_REFUSED", 0, "DEC-033"]);
    assert.match(superseded[0]!.REASON, /10 canonical criteria exceed the bounded-mission limit of 6/);
    const incident = new IncidentRegistry(root, "PRJ-BUNTY").incidents().find((item) => item.INCIDENT_ID === superseded[0]!.INCIDENT_ID);
    assert.ok(incident, "the lesson incident is recorded");
    assert.ok(sliced.INCIDENT_IDS.includes(superseded[0]!.INCIDENT_ID!));
    assert.deepEqual(files.map(fileSha), before, "the work order and its ledger are never modified");
    const evidence = readWorkOrderEvidence(root, refusedOrder.WORK_ID) as { order: WorkOrder; haltCode: string };
    assert.equal(evidence.order.STATUS, "HUMAN_REVIEW_REQUIRED");
    assert.equal(evidence.haltCode, "ACCEPTANCE_CONTRACT_REFUSED");
    assert.equal(syncMission({ root }).kind, "NONE", "superseded work is ignored by sync, never retried");
    assert.deepEqual(files.map(fileSha), before);

    const entries = [{ event: "ACCEPTANCE_CONTRACT_REFUSED", data: refusal }];
    assert.equal(typeof supersessionFor({ ...refusedOrder, STATUS: "HUMAN_REVIEW_REQUIRED" }, entries), "object");
    assert.match(supersessionFor({ ...refusedOrder, STATUS: "ACCEPTED" }, entries) as string, /not a work order stopped before execution/);
    assert.match(supersessionFor({ ...refusedOrder, STATUS: "HUMAN_REVIEW_REQUIRED" }, [...entries, { event: "EXECUTOR_RUN", data: {} }]) as string, /reached the executor/);
    assert.match(supersessionFor({ ...refusedOrder, STATUS: "HUMAN_REVIEW_REQUIRED" }, [...entries, { event: "USAGE_RECORDED", data: { modelCalls: 2 } }]) as string, /recorded model calls/);
    assert.match(supersessionFor({ ...refusedOrder, STATUS: "HUMAN_REVIEW_REQUIRED" }, [{ event: "TEST_FAILED", data: {} }]) as string, /did not stop with ACCEPTANCE_CONTRACT_REFUSED/);

    const otherRoot = missionRoot(mission);
    writeOrder(otherRoot, refusedOrder, "HUMAN_REVIEW_REQUIRED", [["EXECUTOR_RUN", { WORK_ID: refusedOrder.WORK_ID }, { runId: "RUN-P5DFIXTURE0001" }], ["ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refusedOrder.WORK_ID }, refusal]]);
    linkMissionWork({ root: otherRoot }, mission.MISSION_ID, refusedOrder.WORK_ID);
    const stateBefore = fileSha(join(otherRoot, "artifacts", "phase5", "PRJ-BUNTY", "mission-state.json"));
    const blocked = prepareMissionWorkOrder({ root: otherRoot }, mission.MISSION_ID, closure);
    assert.equal(blocked.compiled.status, "REFUSED");
    assert.equal(blocked.path, null);
    assert.equal(fileSha(join(otherRoot, "artifacts", "phase5", "PRJ-BUNTY", "mission-state.json")), stateBefore);
  });

  it("12. slicing needs no model call", async () => {
    const forbidden = [/intelligence\/models/, /createCodingModelAdapter/, /loadModelEnv/, /\brunWorkOrder\b/, /\bdecideWorkOrder\b/, /\brunEngineeringMission\b/, /node:child_process/, /\bfetch\(/, /APPROVAL_GRANT/];
    for (const file of ["mission-slicer.ts", "work-order-compiler.ts", "parent-verification.ts"]) {
      const source = readFileSync(join(repoRoot, "services/self-development/src/phase5", file), "utf8");
      for (const pattern of forbidden) assert.doesNotMatch(source, pattern, `${file}: ${pattern}`);
      assert.equal(protectedMatch(`services/self-development/src/phase5/${file}`)?.ruleId, "SELF-DEV");
    }
    assert.equal(protectedMatch("tests/p5d-mission-slicer.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5D");
    const { root } = await sliceOneLinked();
    const ledger = readFileSync(join(root, "artifacts", "phase5", "PRJ-BUNTY", "missions.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as { event: string });
    const slicedEntry = ledger.find((entry) => entry.event === "MISSION_SLICED");
    assert.ok(slicedEntry);
    assert.match(JSON.stringify(slicedEntry), /"modelCalls":0/);
    assert.match(JSON.stringify(slicedEntry), /"decision":"DEC-033"/);
  });

  it("13. human gates remain at every step", async () => {
    const { root, mission, order1, order2, merged, input1 } = await sliceTwoLinked();
    assert.equal(order1.REQUIRES_HUMAN_APPROVAL, true);
    assert.equal(order2.REQUIRES_HUMAN_APPROVAL, true);
    assert.equal(input1.mission, mission.MISSION_ID);
    assert.deepEqual(current(root).APPROVAL_GATES, mission.APPROVAL_GATES);
    for (const id of [order1.WORK_ID, order2.WORK_ID]) assert.ok(!existsSync(join(root, "artifacts", "self-dev", id, "proposal.json")), "prepare and link never run or decide a work order");
    writeOrder(root, order1, "ACCEPTED", [acceptedBy(order1, C1)]);
    writeOrder(root, order2, "ACCEPTED", [acceptedBy(order2, C2)]);
    syncMission({ root }, merged);
    const verified = verifyParentMission({ root }, mission.MISSION_ID, passingProbe());
    assert.ok(verified.kind === "RESUMED" && verified.mission.STATUS === "HUMAN_APPROVAL", "a PASS stops for the human; nothing completes itself");
    assert.equal(completeMission({ root }, mission.MISSION_ID, { actor: "SVC-BUNTY-PRIME", authMode: "development" }).kind, "REFUSED");
    assert.equal(completeMission({ root }, mission.MISSION_ID, { actor: HUMAN, authMode: undefined }).kind, "REFUSED");
    assert.equal(current(root).STATUS, "HUMAN_APPROVAL");

    const unapproved = (await sliceTwoLinked()).root;
    const m = current(unapproved);
    for (const [slice, commit, approver] of m.SLICE_PLAN!.SLICES.map((item, index) => [item, index === 0 ? C1 : C2, index === 0 ? HUMAN : "SVC-BUNTY-PRIME"] as const)) {
      const evidence = readWorkOrderEvidence(unapproved, slice.WORK_ID!) as { order: WorkOrder };
      writeOrder(unapproved, evidence.order, "ACCEPTED", [acceptedBy(evidence.order, commit, approver)]);
    }
    syncMission({ root: unapproved }, merged);
    const refused = verifyParentMission({ root: unapproved }, m.MISSION_ID, passingProbe());
    assert.ok(refused.kind === "RESUMED" && refused.mission.STATUS === "BLOCKED");
    assert.equal(refused.mission.SLICE_PLAN!.PARENT_VERIFICATION!.CHECKS.find((check) => check.NAME === "HUMAN_APPROVALS")!.PASSED, false);
  });

  it("14. slicing cannot widen the approved scope", async () => {
    const { root, input1, order1, closure } = await sliceOneLinked();
    assert.deepEqual(input1.scope, [IMPLEMENTATION, TEST_FILE]);
    const mission = current(root);
    assert.match(draftProvenanceIssues(root, { ...input1, scope: [...input1.scope, `${CAPABILITIES}extra.ts`] }).join(" "), /never widens scope/);
    assert.match(draftProvenanceIssues(root, { ...input1, criteria: [...input1.criteria.slice(0, 5), committedSpec().CRITERIA[5]!.CRITERION, ...input1.criteria.slice(5)] }).join(" "), /must carry exactly AC-01, AC-02, AC-03, AC-04, AC-05/);
    assert.throws(() => linkWorkOrder(mission, order1.WORK_ID, { ...order1, ALLOWED_SCOPE: [...order1.ALLOWED_SCOPE, "services/self-development/src/phase5/mission-contract.ts"] }), /beyond the mission scope grant/);
    const plan = mission.SLICE_PLAN!;
    const widened = { ...mission, SLICE_PLAN: { ...plan, SLICES: plan.SLICES.map((slice) => ({ ...slice, FILES: [...slice.FILES, { PATH: "services/self-development/src/phase5/mission-contract.ts", ACTION: slice.INDEX === 1 ? ("CREATE" as const) : ("MODIFY" as const) }] })) } };
    assert.match(slicePlanIssues(widened).join(" "), /outside the approved scope/);
    assert.equal(planSlices({ ...request(10), implementation: `${CAPABILITIES}a.ts` }, bounds({ maxFiles: 1 })).kind, "NEEDS_HUMAN_DECOMPOSITION");
    const outside = missionRoot(approved());
    editSpec(outside, (spec) => {
      spec.DELIVERABLES.implementation = "services/self-development/src/phase5/mission-contract.ts";
    });
    const refused = prepareMissionWorkOrder({ root: outside }, approved().MISSION_ID, closure);
    assert.equal(refused.compiled.status, "NEEDS_HUMAN_SCOPE_DECISION");
    assert.equal(current(outside).SLICE_PLAN, undefined, "no slice plan is recorded for an out-of-scope deliverable");

    const isolation = (await sliceTwoLinked()).root;
    const m = current(isolation);
    for (const [slice, commit] of m.SLICE_PLAN!.SLICES.map((item, index) => [item, index === 0 ? C1 : C2] as const)) {
      const evidence = readWorkOrderEvidence(isolation, slice.WORK_ID!) as { order: WorkOrder };
      const order = slice.INDEX === 2 ? { ...evidence.order, ALLOWED_SCOPE: [...evidence.order.ALLOWED_SCOPE, `${CAPABILITIES}extra.ts`] } : evidence.order;
      writeOrder(isolation, order, "ACCEPTED", [acceptedBy(evidence.order, commit)]);
    }
    syncMission({ root: isolation }, { isIntegrated: () => true });
    const verified = verifyParentMission({ root: isolation }, m.MISSION_ID, passingProbe());
    assert.ok(verified.kind === "RESUMED" && verified.mission.STATUS === "BLOCKED");
    assert.match(verified.mission.SLICE_PLAN!.PARENT_VERIFICATION!.CHECKS.find((check) => check.NAME === "PROJECT_ISOLATION")!.DETAIL, /scope widened/);
  });

  it("inherited acceptance evidence: unchanged earlier-slice tests are accepted, changed or missing ones are refused", async () => {
    const { order1, order2 } = await sliceTwoLinked();
    const base = testSource(SLICE_1);
    const head = `${base}${SLICE_2.map((id) => `it("${id} lifecycle behaviour", () => { assert.equal(2, 2); });`).join("\n")}\n`;
    const evidence = (order: WorkOrder, source: string, baseSource: string | undefined) =>
      collectAcceptanceEvidence({
        order,
        changePackage: { FILES_CHANGED: [{ path: TEST_FILE, status: "M", added: 5, removed: 0 }] },
        matching: { satisfied: [], missing: [], matches: [] },
        isTest: (path) => path.startsWith("tests/"),
        readFile: () => source,
        readBaseFile: () => baseSource,
      }).issues;
    assert.deepEqual(evidence(order2, head, base), []);
    const tampered = head.replace('it("AC-03 lifecycle behaviour", () => { assert.equal(1, 1); });', 'it("AC-03 lifecycle behaviour", () => { assert.ok(true); });');
    assert.notEqual(tampered, head);
    assert.match(evidence(order2, tampered, base).join(" "), /inherited test "AC-03 lifecycle behaviour" was changed/);
    assert.match(evidence(order2, head, undefined).join(" "), /not exactly one unchanged test of the base revision/);
    assert.match(evidence(order1, testSource([...SLICE_1, "AC-06"]), undefined).join(" "), /carries AC-06, which is not a behavioural criterion/);
    const respecified = { ...order2, ACCEPTANCE_CRITERIA: [committedSpec().CRITERIA[2]!.CRITERION, ...order2.ACCEPTANCE_CRITERIA] };
    assert.match(acceptanceContractIssues(respecified, (path) => path.startsWith("tests/")).join(" "), /AC-03 is inherited from an earlier accepted slice/);
  });
});
