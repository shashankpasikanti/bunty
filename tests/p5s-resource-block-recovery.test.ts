import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { AuditLedger, ledgerPath, readLedger } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { preservedCandidateFor } from "../services/self-development/src/environment-recovery.js";
import { protectedDependencyClosure } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  MissionStore,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  environmentRecoveryEligibility,
  linkMissionWork,
  pendingEnvironmentRecovery,
  runAutopilot,
  transitionMission,
  validateMission,
  type AttestationFact,
  type AutopilotOps,
} from "../services/self-development/src/phase5/index.js";
import { diagnose, type DiagnosisInput, type WorkFacts } from "../services/self-development/src/phase5/self-heal/diagnosis.js";
import { authorizeRepair } from "../services/self-development/src/phase5/self-heal/self-heal-policy.js";

/**
 * DEC-043 R1 regression: the real CAP-MSN-002 stop of WORK-22D6ACFCDD880CCF47. Its first verification of
 * PATCH-8B45BE909E1659DA92 was halted by the STAGE_4 resource preflight (1984 MB free, minimum 2048 MB) with a HALTED entry
 * that carries no code; no incident explains it. Temp roots only, scripted engine, no model, no Docker.
 */
const repoRoot = process.cwd();
const HUMAN = "USR-P5STESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-09T08:46:53.848Z";
const HEAD = "8cc7be8cc81e33ddc69a8e4ba852b89a0480ec87";
const RUN_ID = "RUN-SD016D74C0809150F6";
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const LOW = ["free physical memory 1984 MB is below the 2048 MB minimum"];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const patchIdFor = (workId: string) => `PATCH-${sha(workId).slice(0, 18).toUpperCase()}`;

type LedgerEvent = readonly [string, Record<string, string>, unknown];

/** The persisted WORK-22D6 ledger, entry for entry (seq 1-19), for any work order ID. */
function realStopLedger(workId: string, overrides: { readonly haltIds?: Record<string, string>; readonly halted?: Record<string, unknown>; readonly afterPatch?: readonly LedgerEvent[]; readonly withoutStage4Preflight?: boolean } = {}): LedgerEvent[] {
  const patchId = patchIdFor(workId);
  const w = { WORK_ID: workId };
  const readings = (free: number) => ({ freePhysicalMb: free, totalPhysicalMb: 8035.2, commitAvailableMb: 12363.7, dockerReachable: true, dockerMemoryMb: 3838.4, diskFreeMb: 22127.3 });
  const preflight = (stage: string, free: number, blocked: boolean) => ({ status: blocked ? "ENVIRONMENT_RESOURCE_BLOCKED" : "OK", checkedAt: AT, stage, readings: readings(free), thresholds: { minFreePhysicalMb: 2048, minCommitAvailableMb: 4096, minDockerMemoryMb: 2560, minDiskFreeMb: 5120 }, issues: blocked ? LOW : [] });
  return [
    ["RESOURCE_PREFLIGHT", w, preflight("RUN", 2589.8, false)],
    ["BASELINE", w, { revision: HEAD }],
    ["ATTESTATION_CHECKED", w, { valid: true, revision: HEAD, attestationId: "ATTEST-8CC7BE8CC81E-CB83181F" }],
    ["VALIDATION_PLANNED", w, { attestationId: "ATTEST-8CC7BE8CC81E-CB83181F" }],
    ["CONTEXT_BUILT", w, { CONTEXT_ID: "CTX-858816341F3C03CC8D", REVISION: HEAD }],
    ["EXECUTOR_STARTED", w, { runId: RUN_ID, attempt: 1, maxModelCalls: 6 }],
    ["MODEL_REQUEST_SENT", w, { callId: `${RUN_ID}-C01`, runId: RUN_ID, attempt: 1, provider: "openrouter" }],
    ["MODEL_RESPONSE_RECEIVED", w, { callId: `${RUN_ID}-C01`, runId: RUN_ID, outcome: "COMPLETED", complete: true, costUsd: 0.168184 }],
    ["EXECUTOR_RUN", w, { runId: RUN_ID, attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0 } }],
    ["CANDIDATE_PRODUCED", w, { candidate: 1, runId: RUN_ID, candidateSha256: sha("candidate") }],
    ["FOCUSED_TEST_RUN", w, { candidate: 1, attempt: 1, command: "npm run build && node --test dist/tests/p5-mission-lifecycle.test.js", exitCode: 0, timedOut: false, failures: [] }],
    ["BOUNDARY_CHECKED", w, { decision: "ALLOW", violations: [] }],
    ["APPROVED_PATHS_CHECKED", w, { decision: "ALLOW" }],
    ["PATCH_CREATED", { ...w, PATCH_ID: patchId }, { PATCH_ID: patchId, WORK_ID: workId, BASE_REVISION: HEAD, BRANCH: `bunty/${RUN_ID.toLowerCase()}`, FILES_CHANGED: [{ path: IMPLEMENTATION }, { path: TEST_FILE }], patchSha256: sha(`patch:${workId}`) }],
    ...(overrides.afterPatch ?? []),
    ...(overrides.withoutStage4Preflight ? [] : ([["RESOURCE_PREFLIGHT", w, preflight("STAGE_4", 1983.8, true)]] as LedgerEvent[])),
    ["ENVIRONMENT_RESOURCE_BLOCKED", w, { stage: "STAGE_4", issues: LOW }],
    ["HALTED", overrides.haltIds ?? { ...w, PATCH_ID: patchId }, { reason: "ENVIRONMENT_RESOURCE_BLOCKED before the full regression; the patch is neither passed nor failed", ...(overrides.halted ?? {}) }],
    ["RUN_RESULT", w, { stopReason: `ENVIRONMENT_RESOURCE_BLOCKED: ${LOW[0]}` }],
    ["USAGE_RECORDED", w, { WORK_ID: workId, modelCalls: 1, costUsd: 0.168184, status: "HUMAN_REVIEW_REQUIRED" }],
  ];
}
const entriesOf = (events: readonly LedgerEvent[]) => events.map(([event, ids, data]) => ({ event, ids, data }));
const candidate = (events: readonly LedgerEvent[], status = "HUMAN_REVIEW_REQUIRED") => preservedCandidateFor({ workId: "WORK-P5SREALSTOP00001", status, entries: entriesOf(events), remediations: [], commandTimeoutMs: 1_000 });

describe("p5s DEC-043 R1: the engine-recorded STAGE_4 resource halt is a preserved candidate", () => {
  const workId = "WORK-P5SREALSTOP00001";

  it("the real WORK-22D6 shape is re-verifiable with the same patch and run, no remediation entry and no incident", () => {
    const found = candidate(realStopLedger(workId));
    assert.ok(!("reason" in found), JSON.stringify(found));
    assert.equal(found.code, "VERIFICATION_NOT_RUN");
    assert.equal(found.changePackage.PATCH_ID, patchIdFor(workId));
    assert.equal(found.runId, RUN_ID);
  });

  it("fails closed on conflicting or insufficient durable evidence", () => {
    const conflicts: [string, LedgerEvent[]][] = [
      ["a verification after the patch", realStopLedger(workId, { afterPatch: [["VERIFIED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), checks: [] }]] })],
      ["a review after the patch", realStopLedger(workId, { afterPatch: [["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }]] })],
      ["a halt that names another patch", realStopLedger(workId, { haltIds: { WORK_ID: workId, PATCH_ID: "PATCH-P5SOTHERPATCH0001" } })],
      ["a halt with an unexpected code", realStopLedger(workId, { halted: { code: "SECURITY_CHECK_FAILED" } })],
      ["no measured STAGE_4 preflight", realStopLedger(workId, { withoutStage4Preflight: true })],
    ];
    for (const [label, events] of conflicts) {
      const found = candidate(events);
      assert.ok("reason" in found, `${label} must not be re-verified`);
    }
    const outOfOrder = realStopLedger(workId);
    const preflightAt = outOfOrder.findIndex(([event, , data]) => event === "RESOURCE_PREFLIGHT" && (data as { stage: string }).stage === "STAGE_4");
    const [preflight] = outOfOrder.splice(preflightAt, 1);
    outOfOrder.splice(outOfOrder.findIndex(([event]) => event === "HALTED") + 1, 0, preflight!);
    assert.ok("reason" in candidate(outOfOrder), "a preflight recorded after the halt conflicts");
    assert.ok("reason" in candidate(realStopLedger(workId), "PROPOSED"), "only a stopped work order is re-verified");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The autopilot on a root shaped like the live CAP-MSN-002 mission (scripted engine, no model).
// ---------------------------------------------------------------------------------------------------------------------
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;
const workOrders = (root: string) => readdirSync(join(root, "artifacts", "self-dev")).filter((name) => name.startsWith("WORK-")).sort();
const patchesOf = (root: string, workId: string) => readLedger(ledgerPath(root, workId as BuntyId<"WORK">)).filter((entry) => entry.event === "PATCH_CREATED").map((entry) => (entry.data as { PATCH_ID: string }).PATCH_ID);

async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the resource-halt recovery.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5s"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5s-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  const closure = await committedClosure();
  const template = compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input!;
  const spec = (JSON.parse(readFileSync(join(repoRoot, "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json"), "utf8")).specs as { CAPABILITY_ID: string; CRITERIA: { CRITERION: string; TEST: string }[] }[]).find((item) => item.CAPABILITY_ID === "CAP-MSN-002")!;
  const { slice: _slice, ...single } = template;
  const refusedOrder = createWorkOrder(draftFromInput({ ...single, criteria: [...spec.CRITERIA.map((item) => item.CRITERION), `Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`], tests: spec.CRITERIA.map((item) => item.TEST) } as SelfDevInput, HUMAN, AT));
  writeOrder(root, refusedOrder, "READY");
  assert.equal(linkMissionWork({ root }, mission.MISSION_ID, refusedOrder.WORK_ID).kind, "RESUMED");
  writeOrder(root, refusedOrder, "HUMAN_REVIEW_REQUIRED", [
    ["WORK_PLANNED", { WORK_ID: refusedOrder.WORK_ID }, {}],
    ["USAGE_RECORDED", { WORK_ID: refusedOrder.WORK_ID }, { modelCalls: 0, costUsd: 0 }],
    ["ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refusedOrder.WORK_ID }, { reason: "ACCEPTANCE_CONTRACT_INVALID", issues: ["10 canonical criteria exceed the bounded-mission limit of 6."] }],
  ]);
  return { root, closure };
}

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-8CC7BE8CC81E-CB83181F" };

function fakeOps(root: string, closure: ReadonlyMap<string, string>, options: { readonly runLedger: (workId: string) => LedgerEvent[]; readonly resourcesOk: () => boolean }) {
  const calls: string[] = [];
  const reverified: string[] = [];
  let plans = 0;
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => (!calls.includes("run") || options.resourcesOk() ? { status: "OK", issues: [] } : { status: "ENVIRONMENT_RESOURCE_BLOCKED", issues: LOW }),
    attestation: async () => VALID,
    attest: async () => ({ status: "PASS", attestationId: "ATTEST-P5S-FRESH", failures: [] }),
    plan: async (input) => {
      calls.push("plan");
      plans += 1;
      const order = createWorkOrder(draftFromInput(input, HUMAN, new Date(Date.parse(AT) + plans * 1000).toISOString()));
      writeOrder(root, order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      calls.push("run");
      writeOrder(root, readOrder(root, workId), "HUMAN_REVIEW_REQUIRED", options.runLedger(workId));
      return { status: "HUMAN_REVIEW_REQUIRED", stopReason: `ENVIRONMENT_RESOURCE_BLOCKED: ${LOW[0]}`, modelCalls: 1, environmentBlocked: true, disposition: "ENVIRONMENT_RECOVERY" };
    },
    replay: async () => {
      throw new Error("stale-base replay is not reached in these tests");
    },
    reverify: async (workId) => {
      calls.push("reverify");
      const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">));
      const patch = entries.filter((entry) => entry.event === "PATCH_CREATED").at(-1)!.data as { PATCH_ID: string };
      reverified.push(`${workId}:${patch.PATCH_ID}`);
      writeOrder(root, readOrder(root, workId), "PROPOSED", [
        ["ENVIRONMENT_RECOVERY_STARTED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, { code: "VERIFICATION_NOT_RUN", modelCalls: 0 }],
        ["CANDIDATE_PRESERVED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, { PATCH_ID: patch.PATCH_ID, newPatch: false, modelCalls: 0 }],
        ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patch.PATCH_ID, checks: [], passed: true }],
        ["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }],
        ["PROPOSED", { WORK_ID: workId }, {}],
        ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0 }],
      ]);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in these tests");
    },
  };
  return { ops, calls, reverified };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });

/** The real first run: planned, ran once (1 model call), halted at STAGE_4, autopilot stopped ENVIRONMENT_BLOCKED. */
async function realFirstRun(runLedger: (workId: string) => LedgerEvent[] = (workId) => realStopLedger(workId)) {
  const { root, closure } = await liveLikeRoot();
  let resourcesOk = false;
  const fake = fakeOps(root, closure, { runLedger, resourcesOk: () => resourcesOk });
  const first = await autopilot(root, fake.ops);
  assert.equal(first.outcome, "ENVIRONMENT_BLOCKED", first.messages.join("\n"));
  assert.deepEqual(fake.calls, ["plan", "run"]);
  const workId = current(root).SLICE_PLAN!.SLICES[0]!.WORK_ID!;
  return { root, ...fake, workId, setResources: (ok: boolean) => (resourcesOk = ok), ordersBefore: workOrders(root) };
}

describe("p5s DEC-043 R1: the same work order resumes after a resource halt without an incident", () => {
  it("resources healthy: ENVIRONMENT_RECOVERY of the same work order and patch, 0 model calls, no new work order", async () => {
    const run = await realFirstRun();
    run.setResources(true);
    const second = await autopilot(run.root, run.ops);
    assert.equal(second.outcome, "HUMAN_GATE", second.messages.join("\n"));
    assert.equal(second.gate, "WORK_ORDER_DECISION");
    assert.deepEqual(run.calls, ["plan", "run", "reverify"], "no replan, no second run, no model call");
    assert.deepEqual(run.reverified, [`${run.workId}:${patchIdFor(run.workId)}`], "the same work order and the same patch");
    assert.equal(second.modelCalls, 0);
    assert.deepEqual(workOrders(run.root), run.ordersBefore, "no new work order");
    assert.deepEqual(patchesOf(run.root, run.workId), [patchIdFor(run.workId)], "no duplicate patch");
    assert.equal(readOrder(run.root, run.workId).STATUS, "PROPOSED");
    const mission = current(run.root);
    assert.deepEqual(validateMission(mission), []);
    const recovery = mission.ENVIRONMENT_RECOVERIES?.at(-1);
    assert.deepEqual([recovery?.WORK_ID, recovery?.PATCH_ID, recovery?.CODE, recovery?.DECISION], [run.workId, patchIdFor(run.workId), "VERIFICATION_NOT_RUN", "DEC-036"]);
    assert.equal(mission.APPROVED_BY, HUMAN, "the human approval is kept");
  });

  it("resources still low: stops ENVIRONMENT_BLOCKED with the recovery pending and the work saved, then resumes it once", async () => {
    const run = await realFirstRun();
    const second = await autopilot(run.root, run.ops);
    assert.equal(second.outcome, "ENVIRONMENT_BLOCKED", second.messages.join("\n"));
    assert.equal(second.exitCode, 3);
    assert.deepEqual(run.calls, ["plan", "run"], "nothing is re-verified while resources are low");
    assert.equal(pendingEnvironmentRecovery(run.root, current(run.root))?.WORK_ID, run.workId, "the recovery stays pending");
    assert.deepEqual(workOrders(run.root), run.ordersBefore);
    run.setResources(true);
    const third = await autopilot(run.root, run.ops);
    assert.equal(third.outcome, "HUMAN_GATE", third.messages.join("\n"));
    assert.deepEqual(run.calls, ["plan", "run", "reverify"]);
    assert.equal(current(run.root).ENVIRONMENT_RECOVERIES?.filter((item) => item.WORK_ID === run.workId).length, 1, "recorded once");
    assert.deepEqual(patchesOf(run.root, run.workId), [patchIdFor(run.workId)]);
  });

  it("conflicting durable evidence fails closed: no recovery, no re-verification, a human decides", async () => {
    const run = await realFirstRun((workId) => realStopLedger(workId, { afterPatch: [["VERIFIED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), checks: [] }]] }));
    run.setResources(true);
    const second = await autopilot(run.root, run.ops);
    assert.equal(second.outcome, "BLOCKED", second.messages.join("\n"));
    assert.deepEqual(run.calls, ["plan", "run"]);
    assert.ok("reason" in environmentRecoveryEligibility(run.root, current(run.root)));
    assert.equal((current(run.root).ENVIRONMENT_RECOVERIES ?? []).length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Self-heal diagnosis: durable work failure evidence before UNKNOWN.
// ---------------------------------------------------------------------------------------------------------------------
const stoppedWork = (overrides: Partial<WorkFacts> = {}): WorkFacts => ({
  workId: "WORK-22D6ACFCDD880CCF47",
  sliceId: "SLC-BE86ED82BE4A4F4F53",
  status: "HUMAN_REVIEW_REQUIRED",
  haltCode: "ENVIRONMENT_RESOURCE_BLOCKED",
  disposition: null,
  haltReason: "ENVIRONMENT_RESOURCE_BLOCKED before the full regression; the patch is neither passed nor failed",
  focusedFailures: [],
  scope: [IMPLEMENTATION, TEST_FILE],
  pendingModelCalls: 0,
  resourceBlock: { stage: "STAGE_4", issues: LOW },
  ...overrides,
});
const input = (overrides: Partial<DiagnosisInput> = {}): DiagnosisInput => ({
  outcome: "BLOCKED",
  gate: "FAILURE_REVIEW",
  head: HEAD,
  work: stoppedWork(),
  mission: { missionId: "MSN-BB45E23FF307AD665F", status: "BLOCKED", replanEligible: false, replanReason: "the stopped work has a preserved candidate" },
  patterns: [],
  environment: "DOCKER_SANDBOX",
  inHead: () => true,
  protectedPaths: [],
  ...overrides,
});
const noHistory = { cycles: 0, evidenceKeys: [] };

describe("p5s DEC-043 R1: diagnosis reasons from durable state, not only incidents", () => {
  it("no incident, resources healthy now: RESOURCE_BLOCK PROVEN, engine recovery, no model, no human", () => {
    const d = diagnose(input({ resources: { ok: true, issues: [] } }));
    assert.deepEqual([d.ROOT_CAUSE_CLASS, d.ROOT_CAUSE_STATUS, d.SAFE_AUTO_FIX, d.MODEL_NEEDED], ["RESOURCE_BLOCK", "PROVEN", "ENGINE_RECOVERY", false]);
    assert.ok(d.EVIDENCE.some((line) => line.startsWith("RESOURCE_HALT: STAGE_4")), d.EVIDENCE.join("\n"));
    const authorization = authorizeRepair(d, noHistory, { replanEligible: false });
    assert.equal(authorization.authorized, true);
    assert.equal(authorization.authorized && authorization.modelCallsAllowed, false);
  });

  it("no incident, resources still low: RESOURCE_BLOCK, wait for resources, never HUMAN_REQUIRED for that alone", () => {
    const d = diagnose(input({ resources: { ok: false, issues: LOW } }));
    assert.deepEqual([d.ROOT_CAUSE_CLASS, d.ROOT_CAUSE_STATUS, d.SAFE_AUTO_FIX], ["RESOURCE_BLOCK", "PROVEN", "WAIT_FOR_RESOURCES"]);
    const authorization = authorizeRepair(d, noHistory, { replanEligible: false });
    assert.equal(authorization.authorized && authorization.action, "WAIT_FOR_RESOURCES");
  });

  it("never UNKNOWN for the real stop; a resource incident of the same class keeps the same answer", () => {
    for (const resources of [undefined, { ok: true, issues: [] }, { ok: false, issues: LOW }]) assert.notEqual(diagnose(input(resources ? { resources } : {})).ROOT_CAUSE_CLASS, "UNKNOWN");
    const incident = { CLASS: "RESOURCE_EXHAUSTION" as const, LAYER: "HOST" as const, ROOT_CAUSE_STATUS: "SUSPECTED" as const, SUMMARY: "WORK-22D6ACFCDD880CCF47 stopped at HUMAN_REVIEW_REQUIRED (ENVIRONMENT_RESOURCE_BLOCKED)." };
    assert.equal(diagnose(input({ incident, resources: { ok: true, issues: [] } })).SAFE_AUTO_FIX, "ENGINE_RECOVERY");
  });

  it("insufficient evidence is not resumed: a halt code without a recorded measurement needs a human", () => {
    const d = diagnose(input({ work: stoppedWork({ resourceBlock: null }), resources: { ok: true, issues: [] } }));
    assert.deepEqual([d.ROOT_CAUSE_CLASS, d.ROOT_CAUSE_STATUS, d.SAFE_AUTO_FIX], ["RESOURCE_BLOCK", "LIKELY", "NONE"]);
    assert.equal(authorizeRepair(d, noHistory, { replanEligible: false }).authorized, false);
  });

  it("state divergence, security, an unknown model outcome and a recorded human decision still win", () => {
    const state = diagnose(input({ incident: { CLASS: "DATA_QUALITY", LAYER: "STORAGE", ROOT_CAUSE_STATUS: "PROVEN", FAILURE_CODE: "STATE_DIVERGENCE", SUMMARY: "records disagree" }, resources: { ok: true, issues: [] } }));
    assert.deepEqual([state.ROOT_CAUSE_CLASS, state.SAFE_AUTO_FIX], ["STATE_DIVERGENCE", "NONE"]);
    assert.equal(authorizeRepair(state, noHistory, { replanEligible: false }).authorized, false, "state divergence fails closed");
    assert.equal(diagnose(input({ gate: "SECURITY_REVIEW", resources: { ok: true, issues: [] } })).ROOT_CAUSE_CLASS, "SECURITY_EVENT");
    assert.equal(diagnose(input({ work: stoppedWork({ pendingModelCalls: 1 }), resources: { ok: true, issues: [] } })).FAILURE_CODE, "MODEL_CALL_OUTCOME_UNKNOWN");
    assert.notEqual(diagnose(input({ gate: "HUMAN_DECISION", resources: { ok: true, issues: [] } })).SAFE_AUTO_FIX, "ENGINE_RECOVERY");
  });
});
