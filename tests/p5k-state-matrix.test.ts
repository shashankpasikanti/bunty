import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { AuditLedger } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { createWorkOrder, transitionWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  AUTOPILOT_FAILURE_MAP,
  AUTOPILOT_STAGES,
  CONTROLLER_FAILURE_MAP,
  CheckpointStore,
  HUMAN_ACTIONS,
  MISSION_STATUSES,
  MISSION_TRANSITIONS,
  MissionStore,
  REPLAN_DISPOSITIONS,
  SAFE_RECOVERY_POLICY,
  SECURITY_HALT_CODES,
  blockedMissionAction,
  buildFailureRecord,
  classifyAutopilotFailure,
  compileWorkOrderDraft,
  createMission,
  emptyCheckpoint,
  emptyMissionState,
  isSupportedHumanAction,
  linkMissionWork,
  missionCompletionAction,
  recoveryFor,
  replanEligibility,
  runAutopilot,
  supersededWorkIds,
  transitionMission,
  validateNextAction,
  type AttestationFact,
  type AutopilotOps,
  type Mission,
  type MissionStatus,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5KMATRIXHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-09T00:00:00.000Z";
const HEAD = "e".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const patchIdFor = (workId: string) => `PATCH-${sha(workId).slice(0, 18).toUpperCase()}`;
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());
type LedgerEvent = readonly [string, Record<string, string>, unknown];

const TERMINAL_MISSION: readonly MissionStatus[] = ["COMPLETE", "FAILED", "CANCELLED"];
/** Who moves a mission on from each open status, and how (DEC-041). */
const MISSION_EXITS: Readonly<Record<MissionStatus, { readonly actor: "AUTOPILOT" | "HUMAN" | "NONE"; readonly commands: readonly (keyof typeof HUMAN_ACTIONS)[] }>> = {
  DRAFT: { actor: "HUMAN", commands: ["APPROVE", "CANCEL"] },
  PLANNED: { actor: "HUMAN", commands: ["APPROVE", "CANCEL"] },
  APPROVED: { actor: "AUTOPILOT", commands: ["AUTOPILOT", "CANCEL"] },
  RUNNING: { actor: "AUTOPILOT", commands: ["AUTOPILOT", "CANCEL"] },
  CHECKPOINTED: { actor: "AUTOPILOT", commands: ["AUTOPILOT"] },
  PARTIALLY_VERIFIED: { actor: "AUTOPILOT", commands: ["AUTOPILOT", "MERGE", "CANCEL"] },
  VERIFYING: { actor: "AUTOPILOT", commands: ["AUTOPILOT", "CANCEL"] },
  REVIEW: { actor: "AUTOPILOT", commands: ["SYNC", "CANCEL"] },
  HUMAN_APPROVAL: { actor: "HUMAN", commands: ["COMPLETE", "CANCEL"] },
  BLOCKED: { actor: "HUMAN", commands: ["REPLAN", "VERIFY", "CANCEL"] },
  COMPLETE: { actor: "NONE", commands: [] },
  FAILED: { actor: "NONE", commands: [] },
  CANCELLED: { actor: "NONE", commands: [] },
};

const WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = ["DRAFT", "READY", "RUNNING", "PROPOSED", "HUMAN_REVIEW_REQUIRED", "REJECTED", "ACCEPTED"];
const canMove = (from: WorkOrderStatus, to: WorkOrderStatus) => {
  try {
    transitionWorkOrder({ WORK_ID: "WORK-P5KMATRIX000001", STATUS: from } as unknown as WorkOrder, to);
    return true;
  } catch {
    return false;
  }
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("P5K state matrix: mission statuses (DEC-041)", () => {
  it("1. every open status has an exit, a named actor and supported commands; only terminal statuses are dead ends", () => {
    assert.deepEqual([...Object.keys(MISSION_EXITS)].sort(), [...MISSION_STATUSES].sort());
    for (const status of MISSION_STATUSES) {
      const exits = MISSION_TRANSITIONS[status];
      const row = MISSION_EXITS[status];
      if (TERMINAL_MISSION.includes(status)) {
        assert.deepEqual(exits, [], `${status} is terminal`);
        assert.equal(row.actor, "NONE");
        continue;
      }
      assert.ok(exits.length > 0, `${status} has an exit`);
      assert.notEqual(row.actor, "NONE", `${status} names who moves it on`);
      for (const command of row.commands) {
        const action = HUMAN_ACTIONS[command];
        assert.ok(action, `${status}: ${command} is a catalogue action`);
        assert.ok(isSupportedHumanAction(`node scripts/${action.CLI === "bunty" ? "bunty" : "self-dev"}.mjs ${action.COMMAND}`), `${status}: ${command}`);
      }
      if (row.commands.includes("CANCEL")) assert.ok(exits.includes("CANCELLED") || status === "BLOCKED", `${status} can be cancelled`);
    }
  });

  it("2. human commands that change state need USR authority; the autopilot and read-only commands do not", () => {
    for (const id of ["APPROVE", "CANCEL", "REPLAN", "VERIFY", "COMPLETE", "MERGE", "DECIDE"] as const) assert.equal(HUMAN_ACTIONS[id].AUTHORITY, "USR", id);
    for (const id of ["STATUS", "INCIDENTS"] as const) assert.equal(HUMAN_ACTIONS[id].AUTHORITY, "NONE", id);
  });

  it("3. every status but the initial one has a producer; DRAFT, CHECKPOINTED and FAILED have no producer in the engine", () => {
    const entering = new Map<MissionStatus, MissionStatus[]>();
    for (const from of MISSION_STATUSES) for (const to of MISSION_TRANSITIONS[from]) entering.set(to, [...(entering.get(to) ?? []), from]);
    for (const status of MISSION_STATUSES.filter((item) => item !== "DRAFT")) assert.ok((entering.get(status) ?? []).length > 0, `${status} can be entered`);
    const source = sourceFiles(join(repoRoot, "services", "self-development", "src", "phase5"))
      .filter((file) => !file.endsWith("mission-contract.ts"))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    for (const status of ["DRAFT", "CHECKPOINTED", "FAILED"]) {
      assert.doesNotMatch(source, new RegExp(`transitionMission\\([^;]*"${status}"`), `${status} is never a transition target outside the contract`);
      assert.doesNotMatch(source, new RegExp(`STATUS: "${status}"[^=]`), `${status} is never written directly`);
    }
    assert.equal(createMission({ projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "g", why: "w", priority: "MEDIUM", risk: "MEDIUM", dependencies: [], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: "a".repeat(64), createdAt: AT }).STATUS, "PLANNED", "a mission is created PLANNED, never DRAFT");
  });

  it("3b. emitted NEXT_ACTION commands are executable from their emitted state unless a prior human decision is named", () => {
    const workId = "WORK-P5KNEXTACTION1" as BuntyId<"WORK">;
    const mission = transitionMission(createMission({ projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-GAP-001", backlogId: "P5-006", goal: "Capability registry runtime fixture", why: "Fixture for NEXT_ACTION validation.", priority: "MEDIUM", risk: "LOW", dependencies: [], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5k-next-action"), createdAt: AT }), "APPROVED", { actor: HUMAN, nextAction: "x" });
    const running = { ...mission, STATUS: "RUNNING" as const, WORK_IDS: [workId], NEXT_ACTION: "node scripts/bunty.mjs autopilot --as USR-<YOU>" };
    const proposed = { ...running, STATUS: "REVIEW" as const, NEXT_ACTION: `Human work-order decision required: node scripts/self-dev.mjs decide --as USR-<REVIEWER> --roles REVIEWER --work ${workId} --decision APPROVE|REJECT` };
    const blocked = { ...running, STATUS: "BLOCKED" as const, NEXT_ACTION: `Human decision: inspect the evidence (node scripts/bunty.mjs incidents list), then node scripts/bunty.mjs replan --as USR-<YOU> --mission ${mission.MISSION_ID} --reason ...; or node scripts/bunty.mjs cancel --as USR-<YOU> --mission ${mission.MISSION_ID} --reason ....` };
    const humanApproval = { ...running, STATUS: "HUMAN_APPROVAL" as const, NEXT_ACTION: missionCompletionAction(mission.MISSION_ID) };
    assert.equal(validateNextAction({ mission: running, nextAction: running.NEXT_ACTION, workOrderStatuses: { [workId]: "HUMAN_REVIEW_REQUIRED" } }).ok, true, "ENVIRONMENT_RESOURCE_BLOCKED recovery uses autopilot, not completion");
    assert.equal(validateNextAction({ mission: blocked, nextAction: blocked.NEXT_ACTION, workOrderStatuses: { [workId]: "HUMAN_REVIEW_REQUIRED" } }).ok, true, "HUMAN_REVIEW_REQUIRED recovery starts with an inspectable human action");
    assert.equal(validateNextAction({ mission: proposed, nextAction: proposed.NEXT_ACTION, workOrderStatuses: { [workId]: "PROPOSED" } }).ok, true, "PROPOSED/REVIEW emits the work-order decision gate");
    assert.equal(validateNextAction({ mission: proposed, nextAction: proposed.NEXT_ACTION, workOrderStatuses: { [workId]: "PROPOSED" }, proposalGate: { valid: false, kind: "STALE", issues: ["The proposal is based on 266d51bca0fe; HEAD is 8c40baba163a."] } }).ok, false, "stale PROPOSED/REVIEW cannot emit the work-order decision gate");
    assert.equal(validateNextAction({ mission: proposed, nextAction: missionCompletionAction(mission.MISSION_ID), workOrderStatuses: { [workId]: "PROPOSED" } }).ok, false, "REVIEW cannot emit completion");
    assert.equal(validateNextAction({ mission: humanApproval, nextAction: humanApproval.NEXT_ACTION, workOrderStatuses: { [workId]: "ACCEPTED" } }).ok, true, "HUMAN_APPROVAL may emit completion once work is accepted");
  });
});

describe("P5K state matrix: work orders, checkpoint stages and halts (DEC-041)", () => {
  it("4. work-order transitions: only REJECTED and ACCEPTED are terminal; HUMAN_REVIEW_REQUIRED and PROPOSED end with a human command", () => {
    for (const from of WORK_ORDER_STATUSES) {
      const exits = WORK_ORDER_STATUSES.filter((to) => canMove(from, to));
      if (from === "REJECTED" || from === "ACCEPTED") assert.deepEqual(exits, [], from);
      else assert.ok(exits.length > 0, `${from} has an exit`);
    }
    assert.ok(canMove("PROPOSED", "ACCEPTED") && canMove("PROPOSED", "REJECTED"), "a human decides a proposal (bunty decide)");
    assert.ok(canMove("HUMAN_REVIEW_REQUIRED", "REJECTED"), "a stopped work order can be closed; the mission is replanned or cancelled");
    assert.equal(canMove("PROPOSED", "READY"), false, "only the governed stale-base replay reopens a proposal");
    assert.equal(canMove("ACCEPTED", "READY"), false);
  });

  it("5. every checkpoint stage is produced by the autopilot and survives a save and a restart", () => {
    const autopilotSource = readFileSync(join(repoRoot, "services", "self-development", "src", "phase5", "autopilot", "autopilot.ts"), "utf8");
    const root = mkdtempSync(join(tmpdir(), "bunty-p5k-stages-"));
    for (const stage of AUTOPILOT_STAGES) {
      if (stage !== "IDLE") assert.match(autopilotSource, new RegExp(`"${stage}"`), `${stage} has a producer`);
      const store = new CheckpointStore(root, "PRJ-BUNTY" as BuntyId<"PRJ">, "ENV-LOCAL", () => AT);
      store.commit(`STAGE_${stage}`, { ...emptyCheckpoint("PRJ-BUNTY" as BuntyId<"PRJ">, "ENV-LOCAL", AT), CURRENT_STAGE: stage });
      assert.equal(new CheckpointStore(root, "PRJ-BUNTY" as BuntyId<"PRJ">, "ENV-LOCAL", () => AT).load().CURRENT_STAGE, stage, `${stage} reloads after a restart`);
    }
  });

  it("6. every halt and failure code is classified and names a supported next action; automatic recovery only for the allow-list", () => {
    const codes = new Set([...Object.keys(CONTROLLER_FAILURE_MAP), ...Object.keys(AUTOPILOT_FAILURE_MAP), ...Object.keys(SAFE_RECOVERY_POLICY)]);
    for (const code of codes) {
      const classification = classifyAutopilotFailure(code);
      if (code === "UNEXPECTED_ERROR") assert.equal(classification.CLASS, "UNKNOWN", "an unrecognised error stays UNKNOWN and goes to a human");
      else assert.notEqual(classification.CLASS, "UNKNOWN", `${code} is classified`);
      const record = buildFailureRecord({ projectId: "PRJ-BUNTY", sourceKey: `P5K-MATRIX:${code}`, code, summary: `fixture ${code}`, evidence: ["fixture"], classification });
      assert.ok(isSupportedHumanAction(record.NEXT_ACTION), `${code}: ${record.NEXT_ACTION}`);
      if (recoveryFor(code) !== "HUMAN") assert.ok(SAFE_RECOVERY_POLICY[code], `${code} recovers automatically only from the allow-list`);
    }
    for (const code of SECURITY_HALT_CODES) assert.equal(recoveryFor(code), "HUMAN", `${code} never recovers automatically`);
    assert.equal(recoveryFor("MODEL_CALL_OUTCOME_UNKNOWN"), "HUMAN", "an unknown model-call outcome is never re-sent");
    assert.equal(recoveryFor("STATE_CORRUPTION"), "HUMAN");
  });

  it("7. every halt disposition has a recovery path: an automatic one, a replan, or a human cancel", () => {
    const AUTOMATIC = ["ENVIRONMENT_RECOVERY", "IMPLEMENTATION_REPAIR_REQUIRED", "VERIFICATION_CONTINUE", "HARNESS_RECOVERY"];
    for (const disposition of ["IMPLEMENTATION_REPAIR_REQUIRED", "VERIFICATION_CONTINUE", "HARNESS_RECOVERY", "ENVIRONMENT_RECOVERY", "POLICY_BLOCK", "HUMAN_DECISION"]) {
      assert.ok(AUTOMATIC.includes(disposition) || (REPLAN_DISPOSITIONS as readonly string[]).includes(disposition), `${disposition} has a path`);
      assert.ok((REPLAN_DISPOSITIONS as readonly string[]).includes(disposition), `${disposition} can always be replanned by a human once it stops (security codes excepted)`);
    }
  });
});

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;

/** WORK-43ED: a verified candidate whose stale-base replay failed at the new HEAD. */
const ledger43ED = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5KMATRIXRUN0001", attempt: 1, executorOutcome: "VERIFIED" }],
  ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: "a".repeat(40), FILES_CHANGED: [], patchSha256: sha(`patch:${workId}`) }],
  ["HALTED", { WORK_ID: workId }, { reason: `STALE_BASE_REPLAY_FAILED: the replayed ${patchIdFor(workId)} did not pass at HEAD (REGRESSION_INDUCED); no model call is made`, disposition: "IMPLEMENTATION_REPAIR_REQUIRED", code: "STALE_BASE_REPLAY_FAILED", modelCalls: 0 }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 3, costUsd: 0.21, status: "HUMAN_REVIEW_REQUIRED" }],
];
/** WORK-7B43: the executor spent its budget on attempt 2; the halt recorded no disposition (before DEC-035). */
const ledger7B43 = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5KMATRIXRUN0002", attempt: 2, executorOutcome: "BUDGET_EXHAUSTED" }],
  ["HALTED", { WORK_ID: workId }, { reason: "executor reported BUDGET_EXHAUSTED on attempt 2", attempts: 2 }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 6, costUsd: 0.4, status: "HUMAN_REVIEW_REQUIRED" }],
];
const securityLedger = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5KMATRIXRUN0003", attempt: 1, executorOutcome: "VERIFIED" }],
  ["HALTED", { WORK_ID: workId }, { reason: "the candidate crossed the protected boundary", disposition: "POLICY_BLOCK", code: "PROTECTED_BOUNDARY" }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1, status: "HUMAN_REVIEW_REQUIRED" }],
];
const unknownCallLedger = (workId: string): LedgerEvent[] => [
  ["EXECUTOR_STARTED", { WORK_ID: workId }, { runId: "RUN-P5KMATRIXRUN0004", attempt: 1 }],
  ["MODEL_REQUEST_SENT", { WORK_ID: workId }, { callId: "RUN-P5KMATRIXRUN0004-C01", runId: "RUN-P5KMATRIXRUN0004" }],
  ["RUN_INTERRUPTED", { WORK_ID: workId }, { kind: "MODEL_CALL_OUTCOME_UNKNOWN", modelCalls: 0 }],
  ["HALTED", { WORK_ID: workId }, { reason: "MODEL_CALL_OUTCOME_UNKNOWN: model request RUN-P5KMATRIXRUN0004-C01 was sent and the process stopped", disposition: "HUMAN_DECISION", code: "MODEL_CALL_OUTCOME_UNKNOWN", modelCalls: 0 }],
];

/** WORK-DAB291: the unsliced CAP-MSN-002 work order refused for exceeding the bounded-mission limit before any model call. */
async function dab291Root() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the state matrix.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5k-matrix"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5k-matrix-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  const closure = await committedClosure();
  const template = compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input!;
  const spec = (JSON.parse(readFileSync(join(repoRoot, "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json"), "utf8")).specs as { CAPABILITY_ID: string; CRITERIA: { CRITERION: string; TEST: string }[] }[]).find((item) => item.CAPABILITY_ID === "CAP-MSN-002")!;
  const { slice: _slice, ...single } = template;
  const refused = createWorkOrder(draftFromInput({ ...single, criteria: [...spec.CRITERIA.map((item) => item.CRITERION), `Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`], tests: spec.CRITERIA.map((item) => item.TEST) } as SelfDevInput, HUMAN, AT));
  writeOrder(root, refused, "READY");
  assert.equal(linkMissionWork({ root }, mission.MISSION_ID, refused.WORK_ID).kind, "RESUMED");
  writeOrder(root, refused, "HUMAN_REVIEW_REQUIRED", [
    ["USAGE_RECORDED", { WORK_ID: refused.WORK_ID }, { modelCalls: 0, costUsd: 0 }],
    ["ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refused.WORK_ID }, { reason: "ACCEPTANCE_CONTRACT_INVALID", issues: ["10 canonical criteria exceed the bounded-mission limit of 6."] }],
  ]);
  return { root, closure, refusedWorkId: refused.WORK_ID };
}

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5K-MATRIX" };

function fakeOps(root: string, closure: ReadonlyMap<string, string>, ledger: (workId: string) => LedgerEvent[]) {
  const calls: string[] = [];
  let plans = 0;
  const unreachable = async (): Promise<never> => {
    throw new Error("not reached in the state matrix");
  };
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => ({ status: "OK", issues: [] }),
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
      writeOrder(root, readOrder(root, workId), "HUMAN_REVIEW_REQUIRED", ledger(workId));
      return { status: "HUMAN_REVIEW_REQUIRED", stopReason: "fixture stop", modelCalls: 0, environmentBlocked: false };
    },
    reverify: unreachable,
    replay: unreachable,
    probeParent: unreachable,
  };
  return { ops, calls };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });

describe("P5K state matrix: historical stops (WORK-DAB291, WORK-7B43, WORK-43ED) (DEC-041)", () => {
  const cases: readonly { name: string; ledger: (workId: string) => LedgerEvent[]; replan: boolean; code?: string }[] = [
    { name: "WORK-43ED stale-base replay failed", ledger: ledger43ED, replan: true, code: "STALE_BASE_REPLAY_FAILED" },
    { name: "WORK-7B43 budget exhausted (no disposition recorded)", ledger: ledger7B43, replan: true, code: "HALTED" },
    { name: "model call outcome unknown", ledger: unknownCallLedger, replan: true, code: "MODEL_CALL_OUTCOME_UNKNOWN" },
    { name: "protected-boundary security stop", ledger: securityLedger, replan: false },
  ];
  for (const [index, item] of cases.entries()) {
    it(`${8 + index}. ${item.name}: BLOCKED names supported commands, a restart changes nothing, ${item.replan ? "replan is offered" : "only cancel is offered"}`, async () => {
      const { root, closure, refusedWorkId } = await dab291Root();
      const { ops, calls } = fakeOps(root, closure, item.ledger);
      const first = await autopilot(root, ops);
      assert.equal(first.outcome, "BLOCKED", first.messages.join("\n"));
      const blocked = current(root);
      assert.equal(blocked.STATUS, "BLOCKED");
      assert.ok(supersededWorkIds(blocked).includes(refusedWorkId as BuntyId<"WORK">) || blocked.SLICE_PLAN !== undefined, "WORK-DAB291 is superseded by the slice plan, never retried");
      const action = blockedMissionAction(root, blocked);
      assert.ok(isSupportedHumanAction(action), action);
      assert.equal(first.nextAction, action);
      assert.match(action, /node scripts\/bunty\.mjs cancel --as USR-<YOU> --mission MSN-/);
      const eligible = replanEligibility(root, blocked);
      if (item.replan) {
        assert.ok(!("reason" in eligible), "reason" in eligible ? eligible.reason : "");
        assert.equal(!("reason" in eligible) && eligible.haltCode, item.code);
        assert.match(action, /node scripts\/bunty\.mjs replan --as USR-<YOU> --mission MSN-/);
      } else {
        assert.ok("reason" in eligible && /security event/.test(eligible.reason));
        assert.doesNotMatch(action, /bunty\.mjs replan/);
      }
      const callsBefore = [...calls];
      const again = await autopilot(root, ops);
      assert.equal(again.outcome, "BLOCKED");
      assert.equal(again.nextAction, action, "a restart reaches the same decision");
      assert.deepEqual(calls, callsBefore, "a restart plans and runs nothing");
    });
  }

  it("12. the test file is protected under GATE-SECURITY-TESTS-P5K", () => {
    assert.equal(protectedMatch("tests/p5k-state-matrix.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
  });
});
