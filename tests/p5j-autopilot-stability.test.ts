import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname as osHostname, tmpdir } from "node:os";
import type { ProcessProbe } from "../services/self-development/src/process-identity.js";
import { join } from "node:path";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import type { WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  CheckpointStore,
  MissionStore,
  classifyAutopilotFailure,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  linkMissionWork,
  operatorMessages,
  runAutopilot,
  transitionMission,
  type AttestationFact,
  type AutopilotOps,
  type Mission,
} from "../services/self-development/src/phase5/index.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import { LocalProcessTestSandbox, engineeringProjects, removeRunWorktree } from "../services/engineering-executor/src/index.js";
import { AuditLedger, ledgerPath, readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import type { ChangePackage } from "../services/self-development/src/change-package.js";
import { workOrderCounters } from "../services/self-development/src/environment-recovery.js";
import { runWorkOrder } from "../services/self-development/src/orchestrator.js";
import { acquireRunLock, governedWorkOrder, recordInterruptedRun, runInterruption, unfinishedSegment } from "../services/self-development/src/run-state.js";
import { createWorkOrder, type WorkOrder } from "../services/self-development/src/work-order.js";
import { readWorkOrderEvidence } from "../services/self-development/src/phase5/continue-controller.js";
import { classifyControllerFailure, isEnvironmentInterruption } from "../services/self-development/src/phase5/error-intelligence.js";

const e = (event: string, data: unknown = {}) => ({ event, data });
const pkg = { PATCH_ID: "PATCH-AAAAAAAAAAAAAAAAAA", patchSha256: "a".repeat(64), BASE_REVISION: "b".repeat(40) } as unknown as ChangePackage;
const order = (status: string) => ({ WORK_ID: "WORK-AAAAAAAAAAAAAAAAAA", STATUS: status }) as unknown as WorkOrder;

describe("p5j DEC-038 crash recovery: the ledger decides what a restart may repeat", () => {
  it("a crash before the executor started repeats nothing irreversible", () => {
    assert.deepEqual(runInterruption("READY", [e("BASELINE"), e("CONTEXT_BUILT")]), { kind: "NONE" });
  });

  it("a crash during the model call is never re-run: its model calls are unknown", () => {
    const found = runInterruption("READY", [e("BASELINE"), e("EXECUTOR_STARTED", { runId: "RUN-AAAAAAAAAAAAAAAAAA" })]);
    assert.equal(found.kind, "MODEL_CALLS_UNKNOWN");
  });

  it("a crash after the patch was created preserves the candidate for verification with 0 model calls", () => {
    const found = runInterruption("READY", [e("BASELINE"), e("EXECUTOR_STARTED", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("EXECUTOR_RUN", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("PATCH_CREATED", pkg), e("VALIDATION_PLANNED")]);
    assert.equal(found.kind, "CANDIDATE_PRESERVED");
    if (found.kind === "CANDIDATE_PRESERVED") {
      assert.equal(found.runId, "RUN-AAAAAAAAAAAAAAAAAA");
      assert.equal(found.changePackage.PATCH_ID, pkg.PATCH_ID);
    }
  });

  it("a repair executor that started after the last patch makes the model calls unknown again", () => {
    const found = runInterruption("READY", [e("BASELINE"), e("EXECUTOR_RUN", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("PATCH_CREATED", pkg), e("REPAIR_AUTHORIZED"), e("EXECUTOR_STARTED", { runId: "RUN-BBBBBBBBBBBBBBBBBB" })]);
    assert.equal(found.kind, "MODEL_CALLS_UNKNOWN");
  });

  it("a finished run is not an interruption, and closed orders are never re-run", () => {
    const finished = [e("BASELINE"), e("EXECUTOR_STARTED", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("EXECUTOR_RUN", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("RUN_RESULT", { order: order("PROPOSED") }), e("USAGE_RECORDED")];
    assert.deepEqual(unfinishedSegment(finished), []);
    assert.deepEqual(runInterruption("READY", finished), { kind: "NONE" });
    assert.deepEqual(runInterruption("PROPOSED", [e("EXECUTOR_STARTED")]), { kind: "NONE" });
    assert.equal(runInterruption("RUNNING", []).kind, "MODEL_CALLS_UNKNOWN");
  });

  it("a crash after RUN_RESULT but before USAGE_RECORDED still ends the run", () => {
    assert.deepEqual(runInterruption("READY", [e("BASELINE"), e("EXECUTOR_STARTED", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("RUN_RESULT", { order: order("PROPOSED") })]), { kind: "NONE" });
  });

  it("a secret refusal in the interrupted run goes to a human", () => {
    const found = runInterruption("READY", [e("EXECUTOR_RUN", { runId: "RUN-AAAAAAAAAAAAAAAAAA" }), e("PATCH_REFUSED", { status: "REJECTED_SECRET_CONTENT", redactions: ["x"] }), e("PATCH_CREATED", pkg)]);
    assert.equal(found.kind, "MODEL_CALLS_UNKNOWN");
  });

  it("a lost work-order.json write is recovered from RUN_RESULT, and a ledger decision overrides a stale PROPOSED file", () => {
    const run = [e("BASELINE"), e("RUN_RESULT", { order: order("PROPOSED") }), e("USAGE_RECORDED")];
    assert.deepEqual(governedWorkOrder(order("READY"), run), { order: order("PROPOSED"), source: "RUN_RESULT" });
    assert.equal(governedWorkOrder(order("READY"), [...run, e("DECISION_APPROVED")]).order.STATUS, "ACCEPTED");
    assert.equal(governedWorkOrder(order("PROPOSED"), [...run, e("DECISION_DENIED")]).source, "FILE");
    assert.equal(governedWorkOrder(order("READY"), [...run, e("BASELINE")]).source, "FILE", "a newer run supersedes the older result");
    assert.equal(governedWorkOrder(order("ACCEPTED"), run).order.STATUS, "ACCEPTED", "a closed file is never reopened by an older result");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The engine on the clean fixture project (scripted model, $0): the process "dies" right after a chosen ledger entry.
// ---------------------------------------------------------------------------------------------------------------------
const repoRoot = process.cwd();
const AT = "2026-10-08T00:00:00.000Z";
const cleanProject = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
const tenantId = "ORG-SELFDEVTENANT" as BuntyId<"ORG">;
const requester: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER" as BuntyId<"USR">, sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId, projectIds: [cleanProject] } };
const project = engineeringProjects(repoRoot).find((item) => item.id === cleanProject)!;
const sandbox = new LocalProcessTestSandbox();
const cleanups: (() => Promise<void>)[] = [];
const seedHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: project.repository, encoding: "utf8" }).trim();

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
  execFileSync("git", ["reset", "-q", "--hard", seedHead], { cwd: project.repository });
});

const formatAnchor = 'export function formatPrice(amount, currency = "USD") {';
const percentTest = ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatPercent } from "../src/format.js";', "", 'test("AC-01 formats a ratio as a percentage string", () => {', '  assert.equal(formatPercent(0.125), "13%");', "});", "", 'test("AC-02 formatPercent of one half returns 50%", () => {', '  assert.equal(formatPercent(0.5), "50%");', "});", ""].join("\n");
const proposal = () =>
  JSON.stringify({
    plan: { summary: "Add formatPercent next to formatPrice with focused tests.", currentBehavior: "src/format.js only exports formatPrice.", gap: "No helper turns a ratio into a percentage string.", gapKnown: true, tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: ["test/format-percent.test.js"] }], expectedFiles: 2, expectedChangedLines: 16, criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }] },
    edits: [{ file: "src/format.js", search: formatAnchor, replace: `export function formatPercent(ratio) {\n  return \`\${Math.round(ratio * 100)}%\`;\n}\n\n${formatAnchor}`, reason: "Scripted edit." }],
    newFiles: [{ path: "test/format-percent.test.js", content: percentTest, reason: "Scripted test." }],
  });

/** A planned work order on disk, as `self-dev plan` leaves it. */
function plannedOrder(): WorkOrder {
  const order = createWorkOrder({ goal: "Add a formatPercent helper to the format module that formats a ratio as a percentage string.", requester: "USR-HUMANREQUESTER", projectId: cleanProject, acceptanceCriteria: ["formatPercent of one half returns 50%"], allowedScope: ["src/format.js", "test/format-percent.test.js"], maxFiles: 2, testRequirements: ["formats a ratio as a percentage string", "returns 50%"], createdAt: new Date(Date.parse(AT) + Math.floor(Math.random() * 1e9)).toISOString() });
  const directory = join(repoRoot, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "work-order.json"), `${JSON.stringify(order, null, 2)}\n`);
  cleanups.push(async () => {
    const runIds = new Set(readLedger(ledgerPath(repoRoot, order.WORK_ID)).filter((entry) => entry.event === "EXECUTOR_STARTED" || entry.event === "EXECUTOR_RUN").map((entry) => (entry.data as { runId?: string }).runId).filter((id): id is string => typeof id === "string"));
    for (const runId of runIds) await removeRunWorktree(project, runId as BuntyId<"RUN">, repoRoot).catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return order;
}

class ProcessKilled extends Error {}

/** Runs the work order and "kills the process" right after `event` is appended: nothing after it runs or is written. */
async function runUntil(order: WorkOrder, event: string, model: ScriptedModelAdapter): Promise<void> {
  const append = AuditLedger.prototype.append;
  AuditLedger.prototype.append = function patched(this: AuditLedger, name: string, ids: Parameters<AuditLedger["append"]>[1], data?: unknown) {
    const entry = append.call(this, name, ids, data);
    if (name === event) throw new ProcessKilled(`killed after ${event}`);
    return entry;
  };
  try {
    await assert.rejects(runWorkOrder({ root: repoRoot, order, requester, executorDeps: { model, sandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" }, verificationSandbox: sandbox }), ProcessKilled);
  } finally {
    AuditLedger.prototype.append = append;
  }
}

const fileStatus = (workId: string) => (JSON.parse(readFileSync(join(repoRoot, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder).STATUS;
const ledgerOf = (workId: BuntyId<"WORK">) => readLedger(ledgerPath(repoRoot, workId));

describe("p5j DEC-038 crash recovery on the engine: never repeat an irreversible action because the process restarted", () => {
  it("killed during the model call: recorded once as RUN_INTERRUPTED, never re-run, no further model call", async () => {
    const order = plannedOrder();
    const model = new ScriptedModelAdapter([proposal()]);
    await runUntil(order, "EXECUTOR_STARTED", model);
    assert.equal(fileStatus(order.WORK_ID), "DRAFT", "work-order.json lags behind the crash");
    const recorded = recordInterruptedRun(repoRoot, order.WORK_ID, () => AT);
    assert.equal(recorded.kind, "MODEL_CALLS_UNKNOWN");
    assert.equal(fileStatus(order.WORK_ID), "HUMAN_REVIEW_REQUIRED");
    const entries = ledgerOf(order.WORK_ID);
    assert.equal(verifyLedger(entries).valid, true);
    const halted = entries.filter((entry) => entry.event === "HALTED").at(-1)!.data as { code: string; disposition: string };
    assert.deepEqual([halted.code, halted.disposition], ["RUN_INTERRUPTED", "HUMAN_DECISION"]);
    assert.notEqual(classifyControllerFailure("RUN_INTERRUPTED").CLASS, "TEST_DEFECT", "an interrupted run is never a code defect");
    assert.equal((readWorkOrderEvidence(repoRoot, order.WORK_ID) as { haltCode: string | null }).haltCode, "RUN_INTERRUPTED");

    assert.deepEqual(recordInterruptedRun(repoRoot, order.WORK_ID, () => AT), { kind: "NONE" }, "idempotent: a second restart records nothing");
    assert.equal(ledgerOf(order.WORK_ID).length, entries.length);
    const idle = new ScriptedModelAdapter([]);
    await assert.rejects(runWorkOrder({ root: repoRoot, order: { ...order, STATUS: "HUMAN_REVIEW_REQUIRED" }, requester, executorDeps: { model: idle, sandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" }, verificationSandbox: sandbox }), /only READY work orders run/);
    assert.equal(idle.requests.length, 0, "no blind model retry");
  });

  it("killed after the patch was created: the same patch is verified again with 0 model calls (PROCESS_INTERRUPTED)", async () => {
    const order = plannedOrder();
    const model = new ScriptedModelAdapter([proposal()]);
    await runUntil(order, "PATCH_CREATED", model);
    const patch = ledgerOf(order.WORK_ID).filter((entry) => entry.event === "PATCH_CREATED").at(-1)!.data as ChangePackage;
    const recorded = recordInterruptedRun(repoRoot, order.WORK_ID, () => AT);
    assert.deepEqual(recorded.kind === "CANDIDATE_PRESERVED" && recorded.patchId, patch.PATCH_ID);
    assert.equal(isEnvironmentInterruption("PROCESS_INTERRUPTED"), true);
    const before = workOrderCounters(ledgerOf(order.WORK_ID));
    assert.equal(before.MODEL_CALLS, 1, "the interrupted run's model call is still counted");

    const idle = new ScriptedModelAdapter([]);
    const reverified = await runWorkOrder({ root: repoRoot, order: { ...order, STATUS: "HUMAN_REVIEW_REQUIRED" }, requester, executorDeps: { model: idle, sandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" }, verificationSandbox: sandbox, reverify: true });
    assert.equal(reverified.order.STATUS, "PROPOSED", reverified.stopReason);
    assert.equal(idle.requests.length, 0, "no coding-model call");
    assert.equal(reverified.usage.modelCalls, 0);
    assert.equal(reverified.changePackage?.PATCH_ID, patch.PATCH_ID, "the same patch");
    const after = workOrderCounters(ledgerOf(order.WORK_ID));
    assert.equal(after.ENVIRONMENT_RECOVERY_COUNT, 1);
    assert.equal(after.REPAIR_COUNT, before.REPAIR_COUNT, "no fake repair count");
    assert.equal(after.MODEL_CALLS, 1);
  });

  it("killed after RUN_RESULT, before work-order.json was written: the result is recovered, not re-run", async () => {
    const order = plannedOrder();
    await runUntil(order, "RUN_RESULT", new ScriptedModelAdapter([proposal()]));
    assert.equal(fileStatus(order.WORK_ID), "DRAFT");
    assert.equal((readWorkOrderEvidence(repoRoot, order.WORK_ID) as { order: WorkOrder }).order.STATUS, "PROPOSED", "the governed evidence already says PROPOSED");
    assert.deepEqual(recordInterruptedRun(repoRoot, order.WORK_ID, () => AT), { kind: "RECONCILED", status: "PROPOSED" });
    assert.equal(fileStatus(order.WORK_ID), "PROPOSED");
    assert.deepEqual(recordInterruptedRun(repoRoot, order.WORK_ID, () => AT), { kind: "NONE" });
  });

  it("a work order held by a live process is never recorded as interrupted or run twice", async () => {
    const order = plannedOrder();
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    try {
      writeFileSync(join(repoRoot, "artifacts", "self-dev", order.WORK_ID, "run.lock"), JSON.stringify({ pid: child.pid, startedAt: AT }));
      assert.deepEqual(recordInterruptedRun(repoRoot, order.WORK_ID, () => AT), { kind: "RUN_ACTIVE", pid: child.pid });
      assert.throws(() => acquireRunLock(repoRoot, order.WORK_ID), /already running/);
    } finally {
      child.kill();
    }
    await new Promise((resolve) => child.once("exit", resolve));
    const release = acquireRunLock(repoRoot, order.WORK_ID);
    release();
    assert.deepEqual(recordInterruptedRun(repoRoot, order.WORK_ID, () => AT), { kind: "NONE" }, "a dead holder's lock is taken over");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The autopilot (scripted engine, no model): restarts, resources, model transport failures and state divergence.
// ---------------------------------------------------------------------------------------------------------------------
const HUMAN = "USR-P5JTESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const HEAD = "d".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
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
const appendEvents = (root: string, workId: string, events: readonly LedgerEvent[]) => {
  const ledger = AuditLedger.forWorkOrder(root, workId as BuntyId<"WORK">, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
};
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;
const patchIdFor = (workId: string) => `PATCH-${hash(workId).slice(0, 18).toUpperCase()}`;
const workOf = (mission: Mission) => mission.SLICE_PLAN!.SLICES[0]!.WORK_ID!;

/** PRJ-BUNTY with an approved CAP-MSN-002 mission whose first, over-limit work order was refused (the WORK-DAB291 shape). */
async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the stability campaign.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: hash("p5j"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5j-"));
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
  return { root, closure, refusedOrder };
}

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5J-FIXTURE" };
const BLOCKED_RESOURCES = { status: "ENVIRONMENT_RESOURCE_BLOCKED" as const, issues: ["free memory 0.4 GB is below 2 GB"] };
const RUN_ID = "RUN-P5JFAKERUN00001";
/** How the scripted engine's first run ends: a clean proposal, a process that dies at a stage marker, or a transport error. */
type FirstRun = "PROPOSED" | "DIES_AFTER_PATCH" | "DIES_IN_MODEL_CALL" | "NETWORK_AFTER_EXECUTOR";

function fakeOps(root: string, closure: ReadonlyMap<string, string>, options: { readonly firstRun?: FirstRun; readonly resourcesOk?: () => boolean } = {}) {
  const calls: string[] = [];
  let plans = 0;
  let runs = 0;
  const proposed = (workId: string): LedgerEvent[] => [
    ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), checks: [], passed: true }],
    ["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }],
    ["PROPOSED", { WORK_ID: workId }, {}],
  ];
  const writeProposal = (workId: string) => writeFileSync(join(root, "artifacts", "self-dev", workId, "proposal.json"), JSON.stringify({ changePackage: { PATCH_ID: patchIdFor(workId), BASE_REVISION: HEAD } }));
  const started = (workId: string): LedgerEvent[] => [
    ["BASELINE", { WORK_ID: workId }, { revision: HEAD }],
    ["EXECUTOR_STARTED", { WORK_ID: workId }, { runId: RUN_ID, attempt: 1 }],
  ];
  const patched = (workId: string): LedgerEvent[] => [
    ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: RUN_ID, attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0, modelCalls: 2 } }],
    ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: HEAD, FILES_CHANGED: [], patchSha256: hash(`patch:${workId}`) }],
  ];
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => (options.resourcesOk && !options.resourcesOk() ? BLOCKED_RESOURCES : { status: "OK", issues: [] }),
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
      runs += 1;
      const mode = runs === 1 ? (options.firstRun ?? "PROPOSED") : "PROPOSED";
      if (mode === "DIES_AFTER_PATCH") {
        appendEvents(root, workId, [...started(workId), ...patched(workId)]);
        return new Promise(() => undefined);
      }
      if (mode === "DIES_IN_MODEL_CALL") {
        appendEvents(root, workId, started(workId));
        return new Promise(() => undefined);
      }
      if (mode === "NETWORK_AFTER_EXECUTOR") {
        appendEvents(root, workId, started(workId));
        throw new Error("ECONNRESET: the model provider closed the connection");
      }
      appendEvents(root, workId, [...started(workId), ...patched(workId), ...proposed(workId), ["RUN_RESULT", { WORK_ID: workId }, { order: { ...readOrder(root, workId), STATUS: "PROPOSED" } }], ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1 }]]);
      writeOrder(root, readOrder(root, workId), "PROPOSED");
      writeProposal(workId);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 2, environmentBlocked: false };
    },
    reverify: async (workId) => {
      calls.push("reverify");
      appendEvents(root, workId, [["BASELINE", { WORK_ID: workId }, { revision: HEAD }], ["ENVIRONMENT_RECOVERY_STARTED", { WORK_ID: workId }, { code: "PROCESS_INTERRUPTED", modelCalls: 0 }], ["CANDIDATE_PRESERVED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), modelCalls: 0 }], ...proposed(workId), ["RUN_RESULT", { WORK_ID: workId }, { order: { ...readOrder(root, workId), STATUS: "PROPOSED" } }], ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0 }]]);
      writeOrder(root, readOrder(root, workId), "PROPOSED");
      writeProposal(workId);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
    },
    replay: async () => {
      throw new Error("a stale-base replay is not reached in these tests");
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in these tests");
    },
  };
  return { ops, calls };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });
/** The next process after a crash: the dead process's pid is gone, so its controller lease is provably stale. */
const PREDECESSOR_DEAD: ProcessProbe = { hostname: osHostname, alive: () => false, startedAt: () => null };
const restarted = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human, leaseProbe: PREDECESSOR_DEAD });
/** A process that dies inside ops.run: its autopilot never returns; the test moves on as a fresh process would. */
const dies = async (root: string, ops: AutopilotOps) => {
  void autopilot(root, ops);
  for (let i = 0; i < 200 && !existsSync(join(root, "artifacts", "phase5", "PRJ-BUNTY", "autopilot", "checkpoint.json")); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 200));
};

describe("p5j DEC-038 autopilot: restart, resources, model transport and state consistency", () => {
  it("RUN B. the process dies after the patch: the next run verifies the same patch (0 model calls) and stops at the human gate", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { firstRun: "DIES_AFTER_PATCH" });
    await dies(root, ops);
    const workId = workOf(current(root));
    assert.equal(readOrder(root, workId).STATUS, "READY", "the crash left work-order.json behind the ledger");
    const result = await restarted(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", `${result.messages.join("\n")}\n${result.evidence.join("\n")}`);
    assert.ok(result.evidence.some((line) => line.startsWith("LEASE_TAKEOVER:")), "the dead controller's lease is taken over, not ignored");
    assert.equal(result.gate, "WORK_ORDER_DECISION", "the human gate stays mandatory");
    assert.deepEqual(calls, ["plan", "run", "reverify"], "no second run, no new work order");
    assert.equal(result.modelCalls, 0, "no model call after the restart");
    assert.ok(result.messages.includes(operatorMessages.processInterrupted(patchIdFor(workId))), result.messages.join("\n"));
    assert.equal(workOf(current(root)), workId, "the same work order and slice");
    const counters = workOrderCounters(readLedger(ledgerPath(root, workId as BuntyId<"WORK">)));
    assert.equal(counters.ENVIRONMENT_RECOVERY_COUNT, 1);
    assert.equal(counters.REPAIR_COUNT, 0, "no fake repair count");
    assert.equal(counters.MODEL_CALLS, 2, "the interrupted run's calls are counted once");
    assert.ok(!result.evidence.some((line) => /FAILURE_CLASS: (TEST_DEFECT|CODE_DEFECT)/.test(line)), result.evidence.join("\n"));
  });

  it("the process dies inside the model call: the next run stops for a human (RUN_INTERRUPTED), never re-runs it", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { firstRun: "DIES_IN_MODEL_CALL" });
    await dies(root, ops);
    const result = await restarted(root, ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.ok(result.evidence.includes("FAILURE_CODE: RUN_INTERRUPTED"), result.evidence.join("\n"));
    assert.deepEqual(calls, ["plan", "run"], "no blind model retry");
    const again = await autopilot(root, ops);
    assert.notEqual(again.outcome, "HUMAN_GATE");
    assert.deepEqual(calls, ["plan", "run"], "a second restart repeats nothing either");
    assert.equal(classifyAutopilotFailure("RUN_INTERRUPTED").CLASS, "ENVIRONMENT");
  });

  it("a model transport failure after the executor started is never retried into a second model run, and is never a code defect", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { firstRun: "NETWORK_AFTER_EXECUTOR" });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run"], "the transient retry hits the interrupted-run evidence and stops");
    assert.equal(result.modelCalls, 0);
    for (const code of ["NETWORK_FAILURE", "TIMEOUT", "AUTH_FAILURE", "RUN_INTERRUPTED"]) assert.ok(!["TEST_DEFECT", "MODEL_DEFECT"].includes(classifyAutopilotFailure(code).CLASS), code);
  });

  it("resources blocked: checkpoint, ENVIRONMENT_BLOCKED, no plan and no model call; the next run resumes on its own", async () => {
    const { root, closure } = await liveLikeRoot();
    let ok = false;
    const { ops, calls } = fakeOps(root, closure, { resourcesOk: () => ok });
    const blocked = await autopilot(root, ops);
    assert.equal(blocked.outcome, "ENVIRONMENT_BLOCKED", blocked.messages.join("\n"));
    assert.equal(blocked.exitCode, 3);
    assert.deepEqual(calls, []);
    assert.equal(blocked.modelCalls, 0);
    assert.equal(blocked.incident, null, "a resource condition is not recorded as a defect");
    ok = true;
    const resumed = await autopilot(root, ops);
    assert.equal(resumed.outcome, "HUMAN_GATE", resumed.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run"]);
  });

  it("a work order held by a live process: the autopilot waits and runs nothing", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { firstRun: "DIES_IN_MODEL_CALL" });
    await dies(root, ops);
    const workId = workOf(current(root));
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    try {
      writeFileSync(join(root, "artifacts", "self-dev", workId, "run.lock"), JSON.stringify({ pid: child.pid, startedAt: AT }));
      const result = await restarted(root, ops);
      assert.equal(result.outcome, "WAITING", result.messages.join("\n"));
      assert.ok(result.messages.some((message) => message.includes(`running in another process (${child.pid})`)), `the wait is for the live run lock: ${result.messages.join("\n")}`);
      assert.deepEqual(calls, ["plan", "run"]);
      assert.equal(readOrder(root, workId).STATUS, "READY", "nothing is recorded against a live run");
    } finally {
      child.kill();
    }
  });

  it("STATE_DIVERGENCE: records that disagree stop the autopilot before any action; nothing is guessed", async () => {
    const { root, closure, refusedOrder } = await liveLikeRoot();
    writeFileSync(join(root, "artifacts", "self-dev", refusedOrder.WORK_ID, "work-order.json"), JSON.stringify({ ...readOrder(root, refusedOrder.WORK_ID), PROJECT_ID: "PRJ-FIXTURECLEAN0" }));
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.equal(result.gate, "HUMAN_DECISION");
    assert.ok(result.evidence.includes("FAILURE_CODE: STATE_DIVERGENCE"), result.evidence.join("\n"));
    assert.ok(result.evidence.some((line) => line.startsWith("STATE_DIVERGENCE: CROSS_PROJECT_WORK")), result.evidence.join("\n"));
    assert.deepEqual(calls, [], "no plan, no run");
  });

  it("historical WORK-DAB291 shape: the refused over-limit order is kept and the mission is sliced, not re-run", async () => {
    const { root, closure, refusedOrder } = await liveLikeRoot();
    const before = readLedger(ledgerPath(root, refusedOrder.WORK_ID));
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    const mission = current(root);
    assert.ok(mission.WORK_IDS.includes(refusedOrder.WORK_ID), "history is kept");
    assert.ok(mission.SLICE_PLAN, "the mission was sliced");
    assert.deepEqual(readLedger(ledgerPath(root, refusedOrder.WORK_ID)), before, "the refused order's ledger is unchanged");
    assert.deepEqual(calls, ["plan", "run"]);
  });

  it("the protected p5j tests, the crash evidence module and the consistency checker are inside the protected closure", () => {
    assert.ok(protectedMatch("tests/p5j-autopilot-stability.test.ts"));
    assert.ok(protectedMatch("services/self-development/src/run-state.ts"));
    assert.ok(protectedMatch("services/self-development/src/phase5/autopilot/state-consistency.ts"));
  });
});

describe("p5j DEC-038 checkpoints survive a kill inside commit()", () => {
  it("a checkpoint.json one entry behind its verified ledger is rolled forward; two behind or altered stays a mismatch", () => {
    const root = mkdtempSync(join(tmpdir(), "bunty-p5j-chk-"));
    const store = new CheckpointStore(root, "PRJ-BUNTY", "ENV-LOCAL", () => AT);
    const file = join(root, "artifacts", "phase5", "PRJ-BUNTY", "autopilot", "checkpoint.json");
    const first = store.commit("STAGE_SELECT", { ...store.load(), CURRENT_STAGE: "SELECT" });
    const select = readFileSync(file, "utf8");
    store.commit("STAGE_PLAN", { ...first, CURRENT_STAGE: "PLAN" });
    const plan = readFileSync(file, "utf8");
    store.commit("STAGE_LINK", { ...first, CURRENT_STAGE: "LINK" });
    writeFileSync(file, plan);
    assert.equal(store.load().CURRENT_STAGE, "LINK", "killed between the ledger append and the rename: the appended snapshot is restored");
    writeFileSync(file, select);
    assert.throws(() => store.load(), /does not match/, "two entries behind is never guessed");
    writeFileSync(file, plan.replace('"CURRENT_STAGE": "PLAN"', '"CURRENT_STAGE": "RUN"'));
    assert.throws(() => store.load(), /does not match/, "an altered file is not rolled forward");
  });

  it("mission-state.json one entry behind its verified ledger is rolled forward; anything else stays a mismatch", () => {
    const root = mkdtempSync(join(tmpdir(), "bunty-p5j-msn-"));
    const store = new MissionStore(root, "PRJ-BUNTY", () => AT);
    const file = join(root, "artifacts", "phase5", "PRJ-BUNTY", "mission-state.json");
    const empty = emptyMissionState("PRJ-BUNTY", AT);
    store.commit("ONE", { ...empty, BLOCKERS: ["one"] });
    const one = readFileSync(file, "utf8");
    store.commit("TWO", { ...empty, BLOCKERS: ["two"] });
    writeFileSync(file, one);
    assert.deepEqual(store.load().BLOCKERS, ["two"], "the appended snapshot is restored");
    store.commit("THREE", { ...empty, BLOCKERS: ["three"] });
    writeFileSync(file, one);
    assert.throws(() => store.load(), /does not match/, "two entries behind is never guessed");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The recorded history on this machine (read-only): DEC-038 never re-interprets a historical work order.
// ---------------------------------------------------------------------------------------------------------------------
const HISTORICAL: Readonly<Record<string, string>> = { "WORK-DAB291F572E0BAF399": "HUMAN_REVIEW_REQUIRED", "WORK-7B438BEC206BE7AF0F": "HUMAN_REVIEW_REQUIRED", "WORK-43ED9B7229270BE4AA": "HUMAN_REVIEW_REQUIRED" };
const historyPresent = Object.keys(HISTORICAL).every((workId) => existsSync(join(repoRoot, "artifacts", "self-dev", workId, "work-order.json")));

describe("p5j historical work orders", { skip: historyPresent ? false : "the recorded PRJ-BUNTY history is not on this machine" }, () => {
  it("WORK-DAB291, WORK-7B43 and WORK-43ED keep their recorded status; none is an interrupted run, none is re-run", () => {
    for (const [workId, status] of Object.entries(HISTORICAL)) {
      const entries = readLedger(ledgerPath(repoRoot, workId as BuntyId<"WORK">));
      assert.equal(verifyLedger(entries).valid, true, workId);
      const evidence = readWorkOrderEvidence(repoRoot, workId) as { order: WorkOrder; haltCode: string | null };
      assert.equal(evidence.order.STATUS, status, workId);
      assert.deepEqual(runInterruption(evidence.order.STATUS, entries), { kind: "NONE" }, workId);
    }
    const counters = workOrderCounters(readLedger(ledgerPath(repoRoot, "WORK-43ED9B7229270BE4AA" as BuntyId<"WORK">)));
    assert.equal(counters.REPAIR_COUNT, 1, "WORK-43ED: no fake repair count");
    assert.equal(counters.ENVIRONMENT_RECOVERY_COUNT, 1, "WORK-43ED: one host-suspend recovery, 0 model calls");
    assert.equal((readWorkOrderEvidence(repoRoot, "WORK-43ED9B7229270BE4AA") as { haltCode: string | null }).haltCode, "STALE_BASE_REPLAY_FAILED", "WORK-43ED: the DEC-037 replay at the moved HEAD failed; the stop is recorded, never re-run");
    assert.notEqual((readWorkOrderEvidence(repoRoot, "WORK-7B438BEC206BE7AF0F") as { haltCode: string | null }).haltCode, "TEST_FAILED", "WORK-7B43 is a harness stop, never a code defect");
  });
});
