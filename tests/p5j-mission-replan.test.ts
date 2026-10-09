import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { AuditLedger, ledgerPath, readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  CheckpointStore,
  IncidentRegistry,
  MissionStore,
  cancelMission,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  linkMissionWork,
  replanEligibility,
  replanMission,
  runAutopilot,
  transitionMission,
  validateMission,
  type AttestationFact,
  type AutopilotOps,
  type ImplementationReplannedWork,
  type Mission,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5JREPLANHUMAN" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-09T00:00:00.000Z";
const HEAD = "e".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const REASON = "The replayed candidate regressed at the new HEAD; plan a fresh work order for the same slice.";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fileSha = (path: string) => sha(readFileSync(path, "utf8"));
const patchIdFor = (workId: string) => `PATCH-${sha(workId).slice(0, 18).toUpperCase()}`;
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());
type LedgerEvent = readonly [string, Record<string, string>, unknown];

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const store = (root: string) => new MissionStore(root, "PRJ-BUNTY");
const current = (root: string) => store(root).load().CURRENT_MISSION!;
const checkpoint = (root: string) => new CheckpointStore(root, "PRJ-BUNTY").load();

/** The WORK-43ED shape: a verified candidate whose stale-base replay failed at the new HEAD (DEC-037). */
const replayFailedLedger = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5JFAKERUN00001", attempt: 1, executorOutcome: "VERIFIED" }],
  ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: "a".repeat(40), FILES_CHANGED: [], patchSha256: sha(`patch:${workId}`) }],
  ["REVIEWED", { WORK_ID: workId }, { verdict: "CHANGES_REQUIRED" }],
  ["HALTED", { WORK_ID: workId }, { reason: `STALE_BASE_REPLAY_FAILED: the replayed ${patchIdFor(workId)} did not pass at HEAD (REGRESSION_INDUCED); no model call is made`, disposition: "IMPLEMENTATION_REPAIR_REQUIRED", code: "STALE_BASE_REPLAY_FAILED", modelCalls: 0 }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 3, costUsd: 0.21, status: "HUMAN_REVIEW_REQUIRED" }],
];
/** A security stop (DEC-041): never replanned, whatever else the ledger says. */
const securityLedger = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5JFAKERUN00002", attempt: 1, executorOutcome: "VERIFIED" }],
  ["HALTED", { WORK_ID: workId }, { reason: "the security gate failed", disposition: "POLICY_BLOCK", code: "SECURITY_CHECK_FAILED" }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1, status: "HUMAN_REVIEW_REQUIRED" }],
];
/** A stop with no recorded halt or refusal: there is no evidence that a fresh implementation is required. */
const noEvidenceLedger = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5JFAKERUN00004", attempt: 1, executorOutcome: "VERIFIED" }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 1, costUsd: 0.05, status: "HUMAN_REVIEW_REQUIRED" }],
];
const proposedLedger = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5JFAKERUN00003", attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0 } }],
  ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: HEAD, FILES_CHANGED: [], patchSha256: sha(`patch:${workId}:fresh`) }],
  ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), checks: [], passed: true }],
  ["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }],
  ["PROPOSED", { WORK_ID: workId }, {}],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1 }],
];

async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the governed replan.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5j-replan"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5j-replan-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  store(root).commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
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

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5J-REPLAN" };

function fakeOps(root: string, closure: ReadonlyMap<string, string>, runLedger: { current: (workId: string) => LedgerEvent[] }) {
  const calls: string[] = [];
  let plans = 0;
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => ({ status: "OK", issues: [] }),
    attestation: async () => VALID,
    attest: async () => ({ status: "PASS", attestationId: "ATTEST-P5J-FRESH", failures: [] }),
    plan: async (input) => {
      calls.push("plan");
      plans += 1;
      const order = createWorkOrder(draftFromInput(input, HUMAN, new Date(Date.parse(AT) + plans * 1000).toISOString()));
      writeOrder(root, order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      calls.push("run");
      const events = runLedger.current(workId);
      const proposed = events.some(([event]) => event === "PROPOSED");
      writeOrder(root, readOrder(root, workId), proposed ? "PROPOSED" : "HUMAN_REVIEW_REQUIRED", events);
      if (proposed) {
        writeFileSync(join(root, "artifacts", "self-dev", workId, "proposal.json"), JSON.stringify({ changePackage: { PATCH_ID: patchIdFor(workId), BASE_REVISION: HEAD } }));
        return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 2, environmentBlocked: false };
      }
      return { status: "HUMAN_REVIEW_REQUIRED", stopReason: "fixture stop", modelCalls: 0, environmentBlocked: false };
    },
    reverify: async () => {
      throw new Error("re-verification is not reached in these tests");
    },
    replay: async () => {
      throw new Error("stale-base replay is not reached in these tests");
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in these tests");
    },
  };
  return { ops, calls };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });
const sliceWork = (mission: Mission) => mission.SLICE_PLAN!.SLICES[0]!.WORK_ID;

async function blockedRoot(ledger: (workId: string) => LedgerEvent[] = replayFailedLedger) {
  const { root, closure } = await liveLikeRoot();
  const runLedger = { current: ledger };
  const { ops, calls } = fakeOps(root, closure, runLedger);
  const first = await autopilot(root, ops);
  assert.equal(first.outcome, "BLOCKED", first.messages.join("\n"));
  const blocked = current(root);
  assert.equal(blocked.STATUS, "BLOCKED");
  const workId = sliceWork(blocked)!;
  assert.ok(workId);
  return { root, ops, calls, runLedger, blocked, workId };
}

const stateFile = (root: string) => join(root, "artifacts", "phase5", "PRJ-BUNTY", "mission-state.json");

describe("DEC-040 REPLAN: a blocked slice with IMPLEMENTATION_REPAIR_REQUIRED evidence is replanned by a human", () => {
  it("1, 6, 7, 8, 9. replan keeps mission, slice, criteria, scope and history, and records the current HEAD with 0 model calls", async () => {
    const { root, calls, blocked, workId } = await blockedRoot();
    const workFiles = [join(root, "artifacts", "self-dev", workId, "work-order.json"), ledgerPath(root, workId)];
    const workBefore = workFiles.map(fileSha);
    const callsBefore = [...calls];
    const historyBefore = store(root).history().length;

    const replanned = replanMission({ root, now: () => AT }, blocked.MISSION_ID, human, REASON, { head: HEAD });
    assert.equal(replanned.kind, "RESUMED", replanned.kind === "REFUSED" ? replanned.message : "");
    const mission = current(root);
    assert.deepEqual(validateMission(mission), []);
    assert.equal(mission.STATUS, "APPROVED", "the approval is kept, so the autopilot can plan the slice again");
    for (const key of ["MISSION_ID", "CAPABILITY_ID", "BACKLOG_ID", "APPROVED_BY", "SCOPE_HASH", "PROJECT_ID", "RUNTIME_PROJECT_ID"] as const) assert.equal(mission[key], blocked[key], key);
    assert.deepEqual(mission.SCOPE_GRANT, blocked.SCOPE_GRANT, "7. the scope grant is unchanged");
    assert.deepEqual(mission.EXPECTED_SCOPE, blocked.EXPECTED_SCOPE);
    assert.deepEqual(mission.ACCEPTANCE_CRITERIA, blocked.ACCEPTANCE_CRITERIA, "7. the acceptance criteria are unchanged");
    assert.deepEqual(mission.SLICE_PLAN!.SLICES.map((slice) => [slice.SLICE_ID, slice.ACCEPTANCE_IDS]), blocked.SLICE_PLAN!.SLICES.map((slice) => [slice.SLICE_ID, slice.ACCEPTANCE_IDS]), "7. same slices, same ACs");
    assert.equal(sliceWork(mission), undefined, "slice 1 is back to planned, waiting for a fresh work order");

    assert.ok(mission.WORK_IDS.includes(workId), "6. the old WORK_ID stays linked as history");
    assert.deepEqual(workFiles.map(fileSha), workBefore, "6. the old work order and its ledger are never rewritten");
    const superseded = mission.SLICE_PLAN!.SUPERSEDED_WORK.find((item) => item.WORK_ID === workId) as ImplementationReplannedWork;
    assert.deepEqual([superseded.DECISION, superseded.STATUS, superseded.HALT, superseded.DISPOSITION, superseded.MODEL_CALLS, superseded.COST_USD, superseded.REPLANNED_BY, superseded.REASON, superseded.SLICE_ID], ["DEC-040", "HUMAN_REVIEW_REQUIRED", "STALE_BASE_REPLAY_FAILED", "IMPLEMENTATION_REPAIR_REQUIRED", 3, 0.21, HUMAN, REASON, blocked.SLICE_PLAN!.SLICES[0]!.SLICE_ID]);
    assert.equal(superseded.REPLANNED_AT_HEAD, HEAD, "8. the replacement is planned against the current HEAD");
    for (const incident of blocked.INCIDENT_IDS) assert.ok(mission.INCIDENT_IDS.includes(incident), `6. ${incident} is kept`);
    assert.ok(mission.INCIDENT_IDS.includes(superseded.INCIDENT_ID));
    assert.ok(new IncidentRegistry(root, "PRJ-BUNTY").failures().some((item) => item.INCIDENT_ID === superseded.INCIDENT_ID));

    assert.equal(store(root).history().length, historyBefore + 1);
    const entries = readLedger(join(root, "artifacts", "phase5", "PRJ-BUNTY", "missions.jsonl"));
    assert.equal(verifyLedger(entries).valid, true, "the transition is in the hash-chained ledger");
    const recorded = entries.at(-1)!;
    assert.equal(recorded.event, "MISSION_REPLANNED");
    const detail = (recorded.data as { detail: { decision: string; decidedBy: string; reason: string; head: string; modelCalls: number } }).detail;
    assert.deepEqual([detail.decision, detail.decidedBy, detail.reason, detail.head, detail.modelCalls], ["DEC-040", HUMAN, REASON, HEAD, 0], "9. no model call");
    assert.deepEqual(calls, callsBefore, "9. the replan calls no engine operation");
    const pointer = checkpoint(root);
    assert.equal(pointer.CURRENT_WORK_ID, null, "the blocked execution pointer is cleared");
    assert.equal(pointer.CURRENT_SLICE, blocked.SLICE_PLAN!.SLICES[0]!.SLICE_ID);
  });

  it("10, 11. the next autopilot run plans a fresh work order for the same slice at HEAD and stops at the human decision", async () => {
    const { root, ops, calls, runLedger, blocked, workId } = await blockedRoot();
    assert.equal(replanMission({ root, now: () => AT }, blocked.MISSION_ID, human, REASON, { head: HEAD }).kind, "RESUMED");
    runLedger.current = proposedLedger;
    const before = calls.length;
    const resumed = await autopilot(root, ops);
    assert.equal(resumed.outcome, "HUMAN_GATE", resumed.messages.join("\n"));
    assert.equal(resumed.gate, "WORK_ORDER_DECISION", "11. a human still decides; nothing is approved or merged");
    assert.deepEqual(calls.slice(before), ["plan", "run"], "10. a fresh plan and run, no replay of the old work");
    assert.ok(!resumed.evidence.some((line) => line.startsWith("STATE_DIVERGENCE")), resumed.evidence.join("\n"));
    const mission = current(root);
    const fresh = sliceWork(mission)!;
    assert.ok(fresh && fresh !== workId, "a NEW WORK_ID for slice 1");
    assert.equal(mission.SLICE_PLAN!.SLICES[0]!.SLICE_ID, blocked.SLICE_PLAN!.SLICES[0]!.SLICE_ID);
    assert.equal(readOrder(root, fresh).STATUS, "PROPOSED", "11. proposed, not accepted");
    assert.equal(readOrder(root, fresh).MISSION_ID, blocked.MISSION_ID);
    assert.equal((JSON.parse(readFileSync(join(root, "artifacts", "self-dev", fresh, "proposal.json"), "utf8")) as { changePackage: { BASE_REVISION: string } }).changePackage.BASE_REVISION, HEAD, "8. the fresh work is based on the current HEAD");
    assert.notEqual(mission.STATUS, "COMPLETE");
    assert.ok(!readLedger(ledgerPath(root, fresh)).some((entry) => entry.event === "DECISION_APPROVED"), "11. no automatic approval");
    assert.ok(mission.SLICE_PLAN!.SUPERSEDED_WORK.some((item) => item.WORK_ID === workId && item.DECISION === "DEC-040"));
  });

  it("2. a mission that is not BLOCKED is refused", async () => {
    const { root } = await liveLikeRoot();
    const mission = current(root);
    const before = fileSha(stateFile(root));
    const refused = replanMission({ root, now: () => AT }, mission.MISSION_ID, human, REASON, { head: HEAD });
    assert.equal(refused.kind, "REFUSED");
    assert.match(refused.kind === "REFUSED" ? refused.message : "", /not BLOCKED/);
    assert.equal(fileSha(stateFile(root)), before, "nothing is written");
  });

  it("3. a blocked mission without repair evidence (no recorded halt) or with a security stop is refused", async () => {
    for (const [ledger, pattern] of [[noEvidenceLedger, /recorded no halt or refusal/], [securityLedger, /security event \(SECURITY_CHECK_FAILED\)/]] as const) {
      const { root, blocked } = await blockedRoot(ledger);
      assert.ok("reason" in replanEligibility(root, blocked));
      const before = fileSha(stateFile(root));
      const refused = replanMission({ root, now: () => AT }, blocked.MISSION_ID, human, REASON, { head: HEAD });
      assert.equal(refused.kind, "REFUSED");
      assert.match(refused.kind === "REFUSED" ? refused.message : "", pattern);
      assert.equal(fileSha(stateFile(root)), before);
      assert.equal(current(root).STATUS, "BLOCKED");
    }
  });

  it("4, 5. a human identity, development auth and a reason are required; a missing HEAD is refused", async () => {
    const { root, blocked } = await blockedRoot();
    const before = fileSha(stateFile(root));
    const attempts = [
      { actor: { actor: undefined, authMode: "development" }, reason: REASON, head: HEAD, match: /human USR-<ID>/ },
      { actor: { actor: "SVC-BUNTYAUTOPILOT", authMode: "development" }, reason: REASON, head: HEAD, match: /human USR-<ID>/ },
      { actor: { actor: HUMAN, authMode: undefined }, reason: REASON, head: HEAD, match: /BUNTY_AUTH_MODE=development/ },
      { actor: human, reason: "", head: HEAD, match: /requires --reason/ },
      { actor: human, reason: "   ", head: HEAD, match: /requires --reason/ },
      { actor: human, reason: REASON, head: "", match: /HEAD of the runtime project/ },
    ];
    for (const attempt of attempts) {
      const refused = replanMission({ root, now: () => AT }, blocked.MISSION_ID, attempt.actor, attempt.reason, { head: attempt.head });
      assert.equal(refused.kind, "REFUSED");
      assert.match(refused.kind === "REFUSED" ? refused.message : "", attempt.match);
    }
    assert.equal(fileSha(stateFile(root)), before, "no refused attempt writes the mission state");
    assert.equal(current(root).STATUS, "BLOCKED");
  });

  it("a work order is replanned once; a second replan of the same mission is refused", async () => {
    const { root, blocked } = await blockedRoot();
    assert.equal(replanMission({ root, now: () => AT }, blocked.MISSION_ID, human, REASON, { head: HEAD }).kind, "RESUMED");
    const again = replanMission({ root, now: () => AT }, blocked.MISSION_ID, human, REASON, { head: HEAD });
    assert.equal(again.kind, "REFUSED");
  });

  it("12. cancel stays separate: it closes the mission, and a cancelled mission cannot be replanned", async () => {
    const { root, blocked } = await blockedRoot();
    const cancelled = cancelMission({ root, now: () => AT }, blocked.MISSION_ID, human, "fixture cancellation");
    assert.equal(cancelled.kind, "RESUMED");
    const state = store(root).load();
    assert.equal(state.CURRENT_MISSION, null);
    assert.equal(state.LAST_COMPLETED_MISSION?.STATUS, "CANCELLED");
    assert.ok(state.CLOSED_MISSIONS.includes(blocked.MISSION_ID));
    const refused = replanMission({ root, now: () => AT }, blocked.MISSION_ID, human, REASON, { head: HEAD });
    assert.equal(refused.kind, "REFUSED");

    const replanRoot = await blockedRoot();
    assert.equal(replanMission({ root: replanRoot.root, now: () => AT }, replanRoot.blocked.MISSION_ID, human, REASON, { head: HEAD }).kind, "RESUMED");
    const replannedState = store(replanRoot.root).load();
    assert.deepEqual(replannedState.CLOSED_MISSIONS, [], "a replan never closes the mission");
    assert.equal(replannedState.CURRENT_MISSION?.MISSION_ID, replanRoot.blocked.MISSION_ID, "a replan never creates a new mission");
  });

  it("the replan module, its contract and these tests stay inside the protected boundary", () => {
    assert.ok(protectedMatch("tests/p5j-mission-replan.test.ts"));
    assert.ok(protectedMatch("services/self-development/src/phase5/mission-replan.ts"));
    assert.ok(protectedMatch("services/self-development/src/phase5/mission-contract.ts"));
    assert.ok(existsSync(join(repoRoot, "services/self-development/src/phase5/mission-replan.ts")));
  });
});
