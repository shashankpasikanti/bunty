import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname as osHostname, tmpdir } from "node:os";
import { join } from "node:path";
import type { ProcessProbe } from "../services/self-development/src/process-identity.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { AuditLedger, ledgerPath, readLedger } from "../services/self-development/src/audit-ledger.js";
import { workOrderCounters } from "../services/self-development/src/environment-recovery.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  MissionStore,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  linkMissionWork,
  runAutopilot,
  transitionMission,
  type AttestationFact,
  type AutopilotOps,
  type Mission,
  type ResourceFact,
} from "../services/self-development/src/phase5/index.js";
import type { BuntyId } from "../packages/contracts/src/ids.js";

/**
 * DEC-041 resource matrix (P5K). Low RAM, low disk, Docker down, a host suspend and a killed process each stop the
 * autopilot with the work saved; restoring the resource resumes the same mission and the same work order. No new
 * mission, no new work order, no new model call for a preserved patch.
 */
const repoRoot = process.cwd();
const AT = "2026-10-09T09:00:00.000Z";
const HUMAN = "USR-P5KTESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const HEAD = "e".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const RUN_ID = "RUN-P5KFAKERUN00001";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

type LedgerEvent = readonly [string, Record<string, string>, unknown];
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const appendEvents = (root: string, workId: string, events: readonly LedgerEvent[]) => {
  const ledger = AuditLedger.forWorkOrder(root, workId as BuntyId<"WORK">, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
};
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;
const workOf = (mission: Mission) => mission.SLICE_PLAN!.SLICES[0]!.WORK_ID!;
const workOrders = (root: string) => (existsSync(join(root, "artifacts", "self-dev")) ? readdirSync(join(root, "artifacts", "self-dev")).filter((name) => name.startsWith("WORK-")).sort() : []);
const missionEvents = (root: string) => readFileSync(join(root, "artifacts", "phase5", "PRJ-BUNTY", "missions.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { event: string }).event);
const patchIdFor = (workId: string) => `PATCH-${hash(workId).slice(0, 18).toUpperCase()}`;

/** PRJ-BUNTY with an approved CAP-MSN-002 mission whose first, over-limit work order was refused (the WORK-DAB291 shape). */
async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the resource matrix.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: hash("p5k"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5k-res-"));
  roots.push(root);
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
  return { root, closure, missionId: mission.MISSION_ID };
}

/** The resource conditions of the matrix, as the system probe reports them. */
const CONDITIONS: Readonly<Record<string, ResourceFact>> = {
  OK: { status: "OK", issues: [] },
  LOW_RAM: { status: "ENVIRONMENT_RESOURCE_BLOCKED", issues: ["free memory 0.4 GB is below 2 GB"] },
  LOW_DISK: { status: "ENVIRONMENT_RESOURCE_BLOCKED", issues: ["free disk 1.2 GB is below 5 GB"] },
  DOCKER_DOWN: { status: "ENVIRONMENT_RESOURCE_BLOCKED", issues: ["the Docker daemon is not reachable"] },
};
const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5K-FIXTURE" };
type FirstRun = "PROPOSED" | "PROCESS_KILLED" | "HOST_SUSPENDED";

/** A scripted engine: the environment is a mutable condition the test changes between runs. */
function scriptedOps(root: string, closure: ReadonlyMap<string, string>, firstRun: FirstRun, env: { condition: keyof typeof CONDITIONS }) {
  const calls: string[] = [];
  let plans = 0;
  let runs = 0;
  const started = (workId: string): LedgerEvent[] => [
    ["BASELINE", { WORK_ID: workId }, { revision: HEAD }],
    ["EXECUTOR_STARTED", { WORK_ID: workId }, { runId: RUN_ID, attempt: 1 }],
  ];
  const patched = (workId: string): LedgerEvent[] => [
    ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: RUN_ID, attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0, modelCalls: 2 } }],
    ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: HEAD, FILES_CHANGED: [], patchSha256: hash(`patch:${workId}`) }],
  ];
  const proposed = (workId: string): LedgerEvent[] => [
    ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), checks: [], passed: true }],
    ["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }],
    ["PROPOSED", { WORK_ID: workId }, {}],
  ];
  const propose = (workId: string, modelCalls: number, extra: readonly LedgerEvent[]) => {
    appendEvents(root, workId, [...extra, ...proposed(workId), ["RUN_RESULT", { WORK_ID: workId }, { order: { ...readOrder(root, workId), STATUS: "PROPOSED" } }], ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls, costUsd: modelCalls * 0.05 }]]);
    writeOrder(root, readOrder(root, workId), "PROPOSED");
    writeFileSync(join(root, "artifacts", "self-dev", workId, "proposal.json"), JSON.stringify({ changePackage: { PATCH_ID: patchIdFor(workId), BASE_REVISION: HEAD } }));
  };
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => CONDITIONS[env.condition]!,
    attestation: async () => VALID,
    attest: async () => ({ status: "PASS", attestationId: "ATTEST-P5K-FRESH", failures: [] }),
    plan: async (input) => {
      calls.push("plan");
      plans += 1;
      const order = createWorkOrder(draftFromInput(input, HUMAN, new Date(Date.parse(AT) + plans * 1000).toISOString()));
      writeOrder(root, order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      calls.push("run");
      runs += 1;
      const mode = runs === 1 ? firstRun : "PROPOSED";
      if (mode === "PROCESS_KILLED") {
        appendEvents(root, workId, [...started(workId), ...patched(workId)]);
        return new Promise(() => undefined);
      }
      if (mode === "HOST_SUSPENDED") {
        appendEvents(root, workId, [
          ...started(workId),
          ...patched(workId),
          ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), checks: [{ name: "REGRESSION", status: "INTERRUPTED" }], passed: false }],
          ["HALTED", { WORK_ID: workId }, { disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED", reason: "the host suspended during the regression" }],
          ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1 }],
        ]);
        writeOrder(root, readOrder(root, workId), "HUMAN_REVIEW_REQUIRED");
        env.condition = "LOW_RAM";
        return { status: "HUMAN_REVIEW_REQUIRED", stopReason: "HALTED: HOST_SUSPENDED", modelCalls: 2, environmentBlocked: false, disposition: "ENVIRONMENT_RECOVERY" };
      }
      propose(workId, 2, [...started(workId), ...patched(workId)]);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 2, environmentBlocked: false };
    },
    reverify: async (workId) => {
      calls.push("reverify");
      propose(workId, 0, [["BASELINE", { WORK_ID: workId }, { revision: HEAD }], ["ENVIRONMENT_RECOVERY_STARTED", { WORK_ID: workId }, { code: firstRun, modelCalls: 0 }], ["CANDIDATE_PRESERVED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), modelCalls: 0 }]]);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
    },
    replay: async () => {
      throw new Error("a stale-base replay is not reached in the resource matrix");
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in the resource matrix");
    },
  };
  return { ops, calls };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });
const PREDECESSOR_DEAD: ProcessProbe = { hostname: osHostname, alive: () => false, startedAt: () => null };
const restarted = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human, leaseProbe: PREDECESSOR_DEAD });
/** A process killed inside ops.run: its autopilot never returns; the test continues as the next process would. */
const killed = async (root: string, ops: AutopilotOps) => {
  void autopilot(root, ops);
  for (let i = 0; i < 200 && !existsSync(join(root, "artifacts", "phase5", "PRJ-BUNTY", "autopilot", "checkpoint.json")); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 200));
};
const SAVED = "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.";

describe("p5k DEC-041 resource matrix: stop with the work saved, resume the same work", () => {
  it("low RAM, low disk and Docker down each stop before planning (exit 3, no incident); restoring resumes the same mission", async () => {
    const { root, closure, missionId } = await liveLikeRoot();
    const env = { condition: "OK" as keyof typeof CONDITIONS };
    const { ops, calls } = scriptedOps(root, closure, "PROPOSED", env);
    const ordersBefore = workOrders(root);
    for (const condition of ["LOW_RAM", "LOW_DISK", "DOCKER_DOWN"] as const) {
      env.condition = condition;
      const blocked = await autopilot(root, ops);
      assert.equal(blocked.outcome, "ENVIRONMENT_BLOCKED", `${condition}: ${blocked.messages.join("\n")}`);
      assert.equal(blocked.exitCode, 3, condition);
      assert.equal(blocked.nextAction, SAVED, condition);
      assert.equal(blocked.incident, null, `${condition} is not recorded as a defect`);
      assert.equal(blocked.modelCalls, 0, condition);
      assert.ok(blocked.evidence.some((line) => line.includes(CONDITIONS[condition]!.issues[0]!)), `${condition}: the probe's reason is in the evidence\n${blocked.evidence.join("\n")}`);
      assert.deepEqual(calls, [], `${condition}: nothing planned or run`);
      assert.deepEqual(workOrders(root), ordersBefore, `${condition}: no new work order`);
      assert.equal(current(root).MISSION_ID, missionId, `${condition}: the same mission`);
    }
    assert.ok(!missionEvents(root).includes("MISSION_CREATED"), "no new mission is created");
    env.condition = "OK";
    const resumed = await autopilot(root, ops);
    assert.equal(resumed.outcome, "HUMAN_GATE", resumed.messages.join("\n"));
    assert.equal(resumed.gate, "WORK_ORDER_DECISION", "the human gate stays mandatory");
    assert.deepEqual(calls, ["plan", "run"]);
    assert.equal(current(root).MISSION_ID, missionId);
    assert.equal(workOrders(root).length, ordersBefore.length + 1, "exactly one new work order for the slice");
  });

  it("a killed process, then low RAM at restart: blocked before re-verifying, patch kept; restoring re-verifies the same patch with no model call", async () => {
    const { root, closure, missionId } = await liveLikeRoot();
    const env = { condition: "OK" as keyof typeof CONDITIONS };
    const { ops, calls } = scriptedOps(root, closure, "PROCESS_KILLED", env);
    await killed(root, ops);
    const workId = workOf(current(root));
    const orders = workOrders(root);
    env.condition = "LOW_RAM";
    const blocked = await restarted(root, ops);
    assert.equal(blocked.outcome, "ENVIRONMENT_BLOCKED", `${blocked.messages.join("\n")}\n${blocked.evidence.join("\n")}`);
    assert.equal(blocked.exitCode, 3);
    assert.deepEqual(calls, ["plan", "run"], "nothing runs while memory is low");
    assert.equal(blocked.modelCalls, 0);
    env.condition = "DOCKER_DOWN";
    const stillBlocked = await autopilot(root, ops);
    assert.equal(stillBlocked.outcome, "ENVIRONMENT_BLOCKED", stillBlocked.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run"]);
    env.condition = "OK";
    const resumed = await autopilot(root, ops);
    assert.equal(resumed.outcome, "HUMAN_GATE", `${resumed.messages.join("\n")}\n${resumed.evidence.join("\n")}`);
    assert.equal(resumed.gate, "WORK_ORDER_DECISION");
    assert.deepEqual(calls, ["plan", "run", "reverify"], "the same patch is verified again; no second run");
    assert.equal(resumed.modelCalls, 0, "no model call for a preserved patch");
    assert.equal(workOf(current(root)), workId, "the same work order and slice");
    assert.equal(current(root).MISSION_ID, missionId);
    assert.deepEqual(workOrders(root), orders, "no new work order");
    const counters = workOrderCounters(readLedger(ledgerPath(root, workId as BuntyId<"WORK">)));
    assert.equal(counters.MODEL_CALLS, 2, "the interrupted run's calls are counted once");
    assert.equal(counters.REPAIR_COUNT, 0, "a resource stop is never a repair");
  });

  it("a host suspend during verification, then low RAM: the same patch waits; restoring re-verifies it with no model call", async () => {
    const { root, closure, missionId } = await liveLikeRoot();
    const env = { condition: "OK" as keyof typeof CONDITIONS };
    const { ops, calls } = scriptedOps(root, closure, "HOST_SUSPENDED", env);
    const first = await autopilot(root, ops);
    assert.equal(first.outcome, "ENVIRONMENT_BLOCKED", `${first.messages.join("\n")}\n${first.evidence.join("\n")}`);
    assert.equal(first.exitCode, 3);
    assert.deepEqual(calls, ["plan", "run"], "the suspended run is not re-run, and nothing re-verifies while memory is low");
    const workId = workOf(current(root));
    const orders = workOrders(root);
    assert.equal(readOrder(root, workId).STATUS, "HUMAN_REVIEW_REQUIRED", "the stopped work order keeps its patch");
    env.condition = "OK";
    const resumed = await autopilot(root, ops);
    assert.equal(resumed.outcome, "HUMAN_GATE", `${resumed.messages.join("\n")}\n${resumed.evidence.join("\n")}`);
    assert.equal(resumed.gate, "WORK_ORDER_DECISION");
    assert.deepEqual(calls, ["plan", "run", "reverify"]);
    assert.equal(resumed.modelCalls, 0);
    assert.ok(first.evidence.some((line) => line.includes(`PRESERVED_PATCH: ${patchIdFor(workId)}`)), first.evidence.join("\n"));
    assert.ok(resumed.evidence.includes(`REVERIFY: ${workId} ${patchIdFor(workId)} -> PROPOSED (0 model calls)`), resumed.evidence.join("\n"));
    assert.equal(workOf(current(root)), workId);
    assert.equal(current(root).MISSION_ID, missionId);
    assert.deepEqual(workOrders(root), orders, "no new work order");
  });

  it("GATE-SECURITY-TESTS-P5K: the resource matrix is itself protected", () => {
    assert.ok(protectedMatch("tests/p5k-resource-matrix.test.ts"), "the P5K rule protects this test file");
  });
});
