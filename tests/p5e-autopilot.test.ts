import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { runGit } from "../services/engineering-executor/src/index.js";
import { AuditLedger, ledgerPath } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, parseSelfDevInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  CheckpointStore,
  DEFAULT_RETRY_BUDGET,
  IncidentRegistry,
  MissionStore,
  SAFE_RECOVERY_POLICY,
  assessFeasibility,
  autopilotDir,
  candidateFromInput,
  compileWorkOrderDraft,
  createMission,
  decideRetry,
  emptyMissionState,
  engineExecutability,
  failureSignature,
  gatherFeasibilityFacts,
  linkMissionWork,
  loadCanonicalRegistries,
  portabilityIssues,
  prepareMissionWorkOrder,
  readWorkOrderEvidence,
  recoveryFor,
  runAutopilot,
  syncMission,
  transitionMission,
  type AttestationFact,
  type AutopilotOps,
  type AutopilotResult,
  type FeasibilityFacts,
  type Mission,
  type MissionDraft,
  type ParentVerificationProbe,
  type ResourceFact,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5ETESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const AC_IDS = ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05", "AC-06", "AC-07", "AC-08", "AC-09", "AC-10"];
const C1 = "1".repeat(40);
const C2 = "2".repeat(40);
const HEAD = "a".repeat(40);
const AT = "2026-10-08T00:00:00.000Z";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fileSha = (path: string) => sha(readFileSync(path, "utf8"));

let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () =>
  (closurePromise ??= (async () => {
    const index = await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true });
    if ((await runGit(["rev-parse", "--verify", "HEAD^{commit}"], repoRoot)).exitCode === 0) assert.equal(index.source, "GIT");
    return protectedDependencyClosure(index);
  })());

function missionDraft(overrides: Partial<MissionDraft> = {}): MissionDraft {
  return {
    projectId: "PRJ-BUNTY",
    runtimeProjectId: "PRJ-PHASE1000",
    capabilityId: "CAP-MSN-002",
    backlogId: "P5-008",
    goal: "Mission lifecycle and checkpointing for Phase 5",
    why: "Fixture for the autonomous run controller.",
    priority: "MEDIUM",
    risk: "MEDIUM",
    dependencies: ["CAP-MSN-001"],
    expectedScope: [CAPABILITIES],
    executionPath: "SELF_DEV_ENGINE",
    registryHash: sha("p5e"),
    createdAt: AT,
    ...overrides,
  };
}

const approved = (overrides: Partial<MissionDraft> = {}) => transitionMission(createMission(missionDraft(overrides)), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });

function missionRoot(mission: Mission | null): string {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5e-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  if (mission) new MissionStore(root, "PRJ-BUNTY").commit(mission.STATUS === "APPROVED" ? "MISSION_APPROVED" : "MISSION_PLANNED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  return root;
}

type LedgerEvent = readonly [string, Record<string, string>, unknown];

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}

const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const acceptedBy = (order: WorkOrder, commit: string): LedgerEvent => ["DECISION_APPROVED", { WORK_ID: order.WORK_ID, COMMIT_ID: commit }, { COMMIT_ID: commit, acceptedBranch: `bunty/accepted/${order.WORK_ID}`, approverUserId: HUMAN, outcome: "APPROVED" }];
const testSource = (ids: readonly string[]) => `import { it } from "node:test";\nimport assert from "node:assert/strict";\n${ids.map((id) => `it("${id} lifecycle behaviour", () => { assert.equal(1, 1); });`).join("\n")}\n`;
const loaded = (root: string) => new MissionStore(root, "PRJ-BUNTY").load();
const current = (root: string) => loaded(root).CURRENT_MISSION!;
const orderOf = (input: SelfDevInput) => createWorkOrder(draftFromInput(input, HUMAN, AT));

/** The live shape of CAP-MSN-002: approved, with the historical refused 10-AC work order linked before it ran. */
async function liveLikeRoot() {
  const mission = approved();
  const root = missionRoot(mission);
  const closure = await committedClosure();
  const template = compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input!;
  const spec = (JSON.parse(readFileSync(join(repoRoot, "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json"), "utf8")).specs as { CAPABILITY_ID: string; CRITERIA: { CRITERION: string; TEST: string }[] }[]).find((item) => item.CAPABILITY_ID === "CAP-MSN-002")!;
  const { slice: _slice, ...single } = template;
  const refusedOrder = orderOf({ ...single, criteria: [...spec.CRITERIA.map((item) => item.CRITERION), `Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`], tests: spec.CRITERIA.map((item) => item.TEST) });
  writeOrder(root, refusedOrder, "READY");
  assert.equal(linkMissionWork({ root }, mission.MISSION_ID, refusedOrder.WORK_ID).kind, "RESUMED");
  writeOrder(root, refusedOrder, "HUMAN_REVIEW_REQUIRED", [
    ["WORK_PLANNED", { WORK_ID: refusedOrder.WORK_ID }, {}],
    ["USAGE_RECORDED", { WORK_ID: refusedOrder.WORK_ID }, { modelCalls: 0, costUsd: 0 }],
    ["ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refusedOrder.WORK_ID }, { reason: "ACCEPTANCE_CONTRACT_INVALID", issues: ["10 canonical criteria exceed the bounded-mission limit of 6."] }],
  ]);
  return { mission, root, closure, refusedOrder };
}

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5E-FIXTURE" };
const MISSING: AttestationFact = { valid: false, issues: [{ code: "ATTESTATION_MISSING", detail: "no attestation at HEAD" }] };
const OK: ResourceFact = { status: "OK", issues: [] };

interface FakeOptions {
  attestation?: AttestationFact;
  attestResult?: "PASS" | "FAIL" | "STAYS_MISSING";
  resources?: ResourceFact;
  planValid?: boolean;
  planThrows?: readonly Error[];
  runThrows?: Error;
  probe?: ParentVerificationProbe;
}

/** Fake engine boundary: real mission store, slicer, linker and preflight; no Docker, no model, no git writes. */
function fakeOps(root: string, closure: ReadonlyMap<string, string>, options: FakeOptions = {}) {
  const calls: string[] = [];
  const integrated = new Set<string>();
  let attestation = options.attestation ?? VALID;
  const planThrows = [...(options.planThrows ?? [])];
  const ops: AutopilotOps & { merge?: never } = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => (commit: string) => integrated.has(commit),
    resources: async () => options.resources ?? OK,
    attestation: async () => attestation,
    attest: async () => {
      calls.push("attest");
      if (options.attestResult === "FAIL") return { status: "FAIL", failures: ["tests/h2a-self-development.test.ts: 1 failing"] };
      if (options.attestResult !== "STAYS_MISSING") attestation = VALID;
      return { status: "PASS", attestationId: "ATTEST-P5E-FRESH", failures: [] };
    },
    plan: async (input) => {
      calls.push("plan");
      const error = planThrows.shift();
      if (error) throw error;
      const order = orderOf(input);
      if (options.planValid === false) return { workId: order.WORK_ID, valid: false, issues: ["MAX_FILES exceeded (fixture)"] };
      writeOrder(root, order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      calls.push("run");
      if (options.runThrows) throw options.runThrows;
      const order = readOrder(root, workId);
      writeOrder(root, order, "PROPOSED", [
        ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5EFAKERUN0001" }],
        ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1 }],
      ]);
      return { status: "PROPOSED", stopReason: "Proposed for human review.", modelCalls: 2, environmentBlocked: false };
    },
    reverify: async () => {
      throw new Error("re-verification is not reached in these tests");
    },
    replay: async () => {
      throw new Error("stale-base replay is not reached in these tests");
    },
    probeParent: async () => {
      calls.push("probe");
      return options.probe ?? { revision: HEAD, isIntegrated: (commit) => integrated.has(commit), attestation: { valid: true, fullRegression: true, security: true, detail: "ATTEST-P5E" }, deliverable: { passing: AC_IDS.map((id) => `${id} lifecycle behaviour`), failing: [], detail: "10/10 passing" } };
    },
  };
  return { ops, calls, integrated, setAttestation: (fact: AttestationFact) => (attestation = fact) };
}

const autopilot = (root: string, ops: AutopilotOps, actor: { actor: string | undefined; authMode: string | undefined } = human, projectId = "PRJ-BUNTY") => runAutopilot({ root, projectId, now: () => AT }, ops, { actor });

/** A human reviewer accepts the PROPOSED work order (outside the autopilot). */
function humanAccepts(root: string, workId: string, commit: string): void {
  writeOrder(root, readOrder(root, workId), "ACCEPTED", [acceptedBy(readOrder(root, workId), commit)]);
}

/** A human integrates slice 1 into HEAD: the slice's files now exist in the repository. */
function humanIntegratesSliceOne(root: string, integrated: Set<string>): void {
  integrated.add(C1);
  mkdirSync(join(root, CAPABILITIES), { recursive: true });
  mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(join(root, IMPLEMENTATION), "export const lifecycle = 1;\n");
  writeFileSync(join(root, TEST_FILE), testSource(AC_IDS.slice(0, 5)));
}

const evidenceValue = (result: AutopilotResult, key: string) => result.evidence.find((line) => line.startsWith(`${key}: `))?.slice(key.length + 2);

describe("P5 autonomous run controller (DEC-034)", () => {
  it("0. REVIEW with a proposed work order stops at the decision gate, not completion", async () => {
    const mission = approved({ capabilityId: "CAP-GAP-001", backlogId: "P5-006", dependencies: [], goal: "Capability registry runtime fixture", why: "Fixture for premature completion prevention." });
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const order = {
      WORK_ID: "WORK-P5EREVIEW0001" as BuntyId<"WORK">,
      GOAL: "Fixture proposed work order",
      REQUESTER: HUMAN,
      PROJECT_ID: mission.RUNTIME_PROJECT_ID,
      ACCEPTANCE_CRITERIA: ["AC-01 fixture criterion"],
      ALLOWED_SCOPE: [IMPLEMENTATION],
      PROHIBITED_SCOPE: [],
      RISK_LEVEL: "LOW",
      MAX_FILES: 1,
      MAX_REPAIR_ATTEMPTS: 1,
      TEST_REQUIREMENTS: ["fixture"],
      MODEL_BUDGET: { maxModelCalls: 1, maxInputTokens: 1000, maxCostUsd: 0.01 },
      TOOL_BUDGET: { maxRuntimeMs: 1000, maxVerificationRuns: 1 },
      REQUIRES_HUMAN_APPROVAL: true,
      STATUS: "PROPOSED",
      CREATED_AT: AT,
      MISSION_ID: mission.MISSION_ID,
    } as WorkOrder;
    writeOrder(root, order, "PROPOSED", [["EXECUTOR_RUN", { WORK_ID: order.WORK_ID }, { runId: "RUN-P5EREVIEW0001" }], ["VERIFIED", { WORK_ID: order.WORK_ID }, {}]]);
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, order.WORK_ID).kind, "RESUMED");
    const review = syncMission({ root });
    assert.ok(review.kind === "RESUMED");
    assert.equal(review.mission.STATUS, "REVIEW");
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.gate, "WORK_ORDER_DECISION", result.messages.join("\n"));
    assert.doesNotMatch(result.nextAction, /bunty\.mjs complete/);
    assert.deepEqual(calls, []);
  });

  it("1/3/12/20. fresh mission: slices, plans, links and runs slice 1, then stops for the human decision", async () => {
    const { mission, root, closure, refusedOrder } = await liveLikeRoot();
    const refusedFiles = [join(root, "artifacts", "self-dev", refusedOrder.WORK_ID, "work-order.json"), ledgerPath(root, refusedOrder.WORK_ID)];
    const before = refusedFiles.map(fileSha);
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    assert.equal(result.gate, "WORK_ORDER_DECISION");
    assert.equal(result.exitCode, 0);
    assert.deepEqual(calls, ["plan", "run"], "one plan and one run; nothing planned twice");
    assert.equal(result.modelCalls, 2);
    const m = current(root);
    assert.ok(m.SLICE_PLAN, "the oversize mission was sliced (DEC-033)");
    assert.equal(m.SLICE_PLAN!.SLICES.length, 2);
    const slice1 = m.SLICE_PLAN!.SLICES[0]!;
    assert.ok(slice1.WORK_ID, "the planned work order was linked automatically");
    assert.equal(m.WORK_IDS.includes(slice1.WORK_ID!), true);
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "WORK_ORDER_DECISION");
    assert.equal(result.checkpoint?.CURRENT_SLICE, slice1.SLICE_ID);
    assert.equal(result.checkpoint?.CURRENT_WORK_ID, slice1.WORK_ID);
    assert.equal(evidenceValue(result, "MISSION_ID"), mission.MISSION_ID);
    assert.ok(result.messages.some((line) => /cut it into 2 ordered slices/.test(line)));
    assert.ok(result.messages.some((line) => /Slice 1 \(AC-01\.\.AC-05\) is ready/.test(line)));
    assert.ok(result.messages.includes("All preflight checks passed."));
    assert.ok(result.messages.includes("Starting governed implementation."));
    assert.ok(result.messages.at(-1)!.includes("bunty.mjs decide"));
    assert.deepEqual(refusedFiles.map(fileSha), before, "historical refused work is never modified");
    const refused = readWorkOrderEvidence(root, refusedOrder.WORK_ID) as { order: WorkOrder; haltCode: string };
    assert.deepEqual([refused.order.STATUS, refused.haltCode], ["HUMAN_REVIEW_REQUIRED", "ACCEPTANCE_CONTRACT_REFUSED"]);
    assert.equal(m.SLICE_PLAN!.SUPERSEDED_WORK[0]?.MODEL_CALLS, 0);
    assert.notEqual(m.STATUS, "COMPLETE");
  });

  it("2/7/19. resumes the same mission: waits for the human to integrate slice 1, never merges, then runs slice 2", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls, integrated } = fakeOps(root, closure);
    await autopilot(root, ops);
    const slice1 = current(root).SLICE_PLAN!.SLICES[0]!;
    humanAccepts(root, slice1.WORK_ID!, C1);

    const waiting = await autopilot(root, ops);
    assert.equal(waiting.gate, "MERGE", waiting.messages.join("\n"));
    assert.ok(waiting.messages.includes("Continuing CAP-MSN-002 (P5-008)."));
    assert.match(waiting.messages.at(-1)!, /BUNTY never merges/);
    assert.equal("merge" in ops, false, "the engine boundary has no merge operation");
    assert.deepEqual(calls, ["plan", "run"], "nothing ran while slice 2 waits for integration");

    humanIntegratesSliceOne(root, integrated);
    const second = await autopilot(root, ops);
    assert.equal(second.gate, "WORK_ORDER_DECISION", second.messages.join("\n"));
    const slice2 = current(root).SLICE_PLAN!.SLICES[1]!;
    assert.ok(slice2.WORK_ID);
    assert.equal(second.checkpoint?.CURRENT_SLICE, slice2.SLICE_ID);
    assert.deepEqual(calls, ["plan", "run", "plan", "run"]);
  });

  it("18/20. after every slice is accepted it runs parent verification and stops for the human completion decision", async () => {
    const { mission, root, closure } = await liveLikeRoot();
    const { ops, calls, integrated } = fakeOps(root, closure);
    await autopilot(root, ops);
    humanAccepts(root, current(root).SLICE_PLAN!.SLICES[0]!.WORK_ID!, C1);
    humanIntegratesSliceOne(root, integrated);
    await autopilot(root, ops);
    humanAccepts(root, current(root).SLICE_PLAN!.SLICES[1]!.WORK_ID!, C2);
    const unmerged = await autopilot(root, ops);
    assert.equal(unmerged.gate, "MERGE", unmerged.messages.join("\n"));
    integrated.add(C2);
    const done = await autopilot(root, ops);
    assert.equal(done.gate, "MISSION_COMPLETION", done.messages.join("\n"));
    assert.ok(calls.includes("probe"));
    assert.ok(done.messages.some((line) => /Parent verification passed/.test(line)));
    const m = current(root);
    assert.equal(m.MISSION_ID, mission.MISSION_ID);
    assert.equal(m.STATUS, "HUMAN_APPROVAL", "the autopilot never completes a mission");
    assert.equal(loaded(root).PENDING_APPROVAL?.GATE, "MISSION_COMPLETION");
    const again = await autopilot(root, ops);
    assert.equal(again.gate, "MISSION_COMPLETION");
    assert.equal(current(root).STATUS, "HUMAN_APPROVAL");
  });

  it("4/9. a missing or stale baseline attestation is refreshed automatically (allow-listed recovery)", async () => {
    for (const [attestation, refreshed] of [
      [MISSING, /Baseline was missing, so I refreshed it/],
      [{ valid: false, issues: [{ code: "REVISION_MISMATCH", detail: "attested at another revision" }] }, /Baseline was stale, so I refreshed it/],
    ] as const) {
      const { root, closure } = await liveLikeRoot();
      const { ops, calls } = fakeOps(root, closure, { attestation });
      const result = await autopilot(root, ops);
      assert.equal(result.gate, "WORK_ORDER_DECISION", result.messages.join("\n"));
      assert.deepEqual(calls, ["attest", "plan", "run"]);
      assert.ok(result.messages.some((line) => refreshed.test(line)));
    }
    assert.equal(recoveryFor("ATTESTATION_MISSING"), "ATTEST");
    assert.equal(recoveryFor("STALE_ATTESTATION"), "ATTEST");
    assert.equal(recoveryFor("MISSION_TOO_LARGE"), "SLICE");
    assert.equal(recoveryFor("ENVIRONMENT_RESOURCE_BLOCKED"), "CHECKPOINT_AND_EXIT");
    for (const unsafe of ["PATCH_SCOPE_VIOLATION", "TEST_FAILED", "SECURITY_EVENT", "PROTECTED_PATH", "UNEXPECTED_ERROR"]) assert.equal(recoveryFor(unsafe), "HUMAN", unsafe);
    assert.ok(Object.values(SAFE_RECOVERY_POLICY).every((rule) => ["ATTEST", "SLICE", "SYNC", "WAIT", "CHECKPOINT_AND_EXIT", "REVERIFY", "REPLAY"].includes(rule.action)));
    assert.deepEqual(Object.entries(SAFE_RECOVERY_POLICY).filter(([, rule]) => rule.action === "REPLAY").map(([code]) => code), ["STALE_BASE"]);
    assert.deepEqual(Object.entries(SAFE_RECOVERY_POLICY).filter(([, rule]) => rule.action === "REVERIFY").map(([code]) => code).sort(), ["HOST_SUSPENDED", "PROCESS_INTERRUPTED", "VERIFICATION_INTERRUPTED", "VERIFICATION_NOT_RUN"]);
  });

  it("5. a failing attestation stops safely for a human, with nothing planned or run", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { attestation: MISSING, attestResult: "FAIL" });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED");
    assert.equal(result.exitCode, 2);
    assert.deepEqual(calls, ["attest"]);
    assert.equal(evidenceValue(result, "FAILURE_CODE"), "ATTESTATION_FAILED");
    assert.equal(evidenceValue(result, "HUMAN_REQUIRED"), "YES");
    assert.ok(result.incident);
    assert.ok(new IncidentRegistry(root, "PRJ-BUNTY").incidents().some((incident) => incident.INCIDENT_ID === result.incident!.INCIDENT_ID && incident.HUMAN_REQUIRED));
    const failed = assessFeasibility(facts({ attestation: { valid: false, issues: [{ code: "BASELINE_FAILED", detail: "the baseline itself fails" }] } }));
    assert.equal(failed.verdict, "HUMAN_DECISION_REQUIRED", "re-attesting a failing baseline would not change it");
  });

  it("6. an oversize unsliced mission is auto-sliced; the preflight says AUTO_SPLIT_REQUIRED", async () => {
    const mission = approved();
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.gate, "WORK_ORDER_DECISION", result.messages.join("\n"));
    assert.equal(current(root).SLICE_PLAN?.SLICES.length, 2);
    assert.deepEqual(calls, ["plan", "run"]);
    assert.equal(assessFeasibility(facts({ acceptanceCount: 10 })).verdict, "AUTO_SPLIT_REQUIRED");
    assert.deepEqual(assessFeasibility(facts({ acceptanceCount: 10 })).recoveries, ["MISSION_TOO_LARGE"]);
    assert.equal(assessFeasibility(facts({ acceptanceCount: 10, files: ["a", "b", "c", "d", "e", "f"] })).verdict, "HUMAN_DECISION_REQUIRED", "oversize plus another bound is not auto-split");
  });

  it("7. an unaccepted dependency waits and an unmerged one waits for the human merge", () => {
    const waiting = assessFeasibility(facts({ dependencyIssues: ["SLICE-01 is not ACCEPTED."] }));
    assert.equal(waiting.verdict, "SAFE_RECOVERY_REQUIRED");
    assert.deepEqual(waiting.recoveries, ["DEPENDENCY_NOT_ACCEPTED"]);
    const merge = assessFeasibility(facts({ dependencyIssues: ["SLICE-01 is not merged into HEAD."], integrationPending: true }));
    assert.deepEqual(merge.recoveries, ["WAITING_FOR_INTEGRATION"]);
    assert.equal(assessFeasibility(facts({ resources: { status: "ENVIRONMENT_RESOURCE_BLOCKED", issues: ["free memory below 2048 MB"] } })).verdict, "ENVIRONMENT_BLOCKED");
    assert.equal(assessFeasibility(facts()).verdict, "READY_TO_EXECUTE");
  });

  it("8. the same failure twice with no new evidence stops with NO_MORE_BLIND_RETRY", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { attestation: MISSING, attestResult: "STAYS_MISSING" });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.deepEqual(calls, ["attest"], "one refresh; the identical failure is not retried blindly");
    assert.match(result.messages.at(-1)!, /same .* failure occurred twice\. I will not retry blindly\. Evidence is saved\. Human review is required\./);
    assert.ok(result.evidence.some((line) => line.startsWith("ANTI_THRASHING: NO_MORE_BLIND_RETRY")));
    assert.match(result.nextAction, /NO_MORE_BLIND_RETRY/);

    const planRoot = (await liveLikeRoot()).root;
    const invalid = fakeOps(planRoot, closure, { planValid: false });
    const first = await autopilot(planRoot, invalid.ops);
    assert.equal(evidenceValue(first, "FAILURE_CODE"), "PLAN_INVALID");
    const second = await autopilot(planRoot, invalid.ops);
    assert.match(second.messages.at(-1)!, /occurred twice\. I will not retry blindly/, "the identical failure across runs is recognised");

    const signature = failureSignature("RECOVERY", "STALE_ATTESTATION", "attested at RUN-ABCDEFGHIJ1 for 0123456789abcdef");
    assert.equal(signature, failureSignature("RECOVERY", "STALE_ATTESTATION", "attested at RUN-ZYXWVUTSRQ9 for fedcba9876543210"), "IDs and hashes are normalised");
    const once = decideRetry({ ATTEMPTS: [], RUN_RECOVERIES: 0 }, { signature, stage: "RECOVERY", code: "STALE_ATTESTATION", evidenceKey: "e1" }, DEFAULT_RETRY_BUDGET, AT);
    assert.equal(once.verdict, "RETRY");
    assert.equal(decideRetry(once.state, { signature, stage: "RECOVERY", code: "STALE_ATTESTATION", evidenceKey: "e1" }, DEFAULT_RETRY_BUDGET, AT).verdict, "NO_MORE_BLIND_RETRY");
    const twice = decideRetry(once.state, { signature, stage: "RECOVERY", code: "STALE_ATTESTATION", evidenceKey: "e2" }, DEFAULT_RETRY_BUDGET, AT);
    assert.equal(twice.verdict, "RETRY", "new evidence permits one more attempt");
    assert.equal(decideRetry(twice.state, { signature, stage: "RECOVERY", code: "STALE_ATTESTATION", evidenceKey: "e3" }, DEFAULT_RETRY_BUDGET, AT).verdict, "RETRY_BUDGET_EXHAUSTED");
  });

  it("10. an unknown failure escalates to a human; a transient timeout is retried within budget", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops } = fakeOps(root, closure, { runThrows: new Error("executor exploded in an unexpected way") });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED");
    assert.equal(result.gate, "FAILURE_REVIEW");
    assert.equal(result.exitCode, 2);
    assert.equal(evidenceValue(result, "FAILURE_CODE"), "UNEXPECTED_ERROR");
    assert.equal(evidenceValue(result, "RETRY_SAFE"), "NO");
    assert.match(result.messages.at(-1)!, /Human review is required/);

    const transient = await liveLikeRoot();
    const flaky = fakeOps(transient.root, closure, { planThrows: [Object.assign(new Error("connect ETIMEDOUT 10.0.0.1:443"), { code: "ETIMEDOUT" })] });
    const recovered = await autopilot(transient.root, flaky.ops);
    assert.equal(recovered.gate, "WORK_ORDER_DECISION", recovered.messages.join("\n"));
    assert.deepEqual(flaky.calls, ["plan", "plan", "run"]);
  });

  it("11/12. a restart resumes the same checkpoint: links the planned work instead of planning twice, refuses interrupted runs and tampering", async () => {
    const { root, closure } = await liveLikeRoot();
    const killed = fakeOps(root, closure, { runThrows: new Error("simulated crash") });
    const stopped = await autopilot(root, killed.ops);
    assert.equal(stopped.outcome, "BLOCKED");
    const m = current(root);
    const slice1 = m.SLICE_PLAN!.SLICES[0]!;
    const store = new CheckpointStore(root, "PRJ-BUNTY" as BuntyId<"PRJ">, "ENV-LOCAL", () => AT);
    const saved = store.load();
    assert.equal(saved.CURRENT_MISSION, m.MISSION_ID);
    assert.equal(saved.CURRENT_SLICE, slice1.SLICE_ID);
    assert.equal(saved.CURRENT_WORK_ID, slice1.WORK_ID);
    assert.deepEqual(portabilityIssues(saved), [], "the checkpoint carries no absolute path, host name or secret");
    assert.equal(readFileSync(store.path, "utf8").includes(root), false);

    writeOrder(root, readOrder(root, slice1.WORK_ID!), "RUNNING");
    store.commit("STAGE_RUN", { ...saved, CURRENT_STAGE: "RUN" });
    const resumed = fakeOps(root, closure);
    const interrupted = await autopilot(root, resumed.ops);
    assert.equal(evidenceValue(interrupted, "FAILURE_CODE"), "RUN_INTERRUPTED", interrupted.messages.join("\n"));
    assert.ok(interrupted.messages[0]!.startsWith("Picking up where I left off"));
    assert.deepEqual(resumed.calls, [], "an interrupted run is never re-run blindly");

    writeFileSync(store.path, readFileSync(store.path, "utf8").replace('"CURRENT_STAGE"', '"CURRENT_STAGE_X"'));
    const tampered = await autopilot(root, resumed.ops);
    assert.equal(tampered.outcome, "BLOCKED");
    assert.ok(tampered.evidence.some((line) => /ERROR_ID: ERR-/.test(line)));
    assert.deepEqual(resumed.calls, []);
  });

  it("11/12. killed between plan and link: the next run links the existing work order (no second plan)", async () => {
    const { root, closure } = await liveLikeRoot();
    const prep = fakeOps(root, closure, { planThrows: [new Error("process killed after planning")] });
    const sliced = await autopilot(root, prep.ops);
    assert.equal(sliced.outcome, "BLOCKED");
    const m = current(root);
    const prepared = prepareMissionWorkOrder({ root }, m.MISSION_ID, closure);
    const order = orderOf(parseSelfDevInput(readFileSync(prepared.path!, "utf8")));
    writeOrder(root, order, "READY");
    assert.equal(m.WORK_IDS.includes(order.WORK_ID), false, "planned but not yet linked");
    const store = new CheckpointStore(root, "PRJ-BUNTY" as BuntyId<"PRJ">, "ENV-LOCAL", () => AT);
    store.commit("WORK_ORDER_PLANNED", { ...store.load(), CURRENT_STAGE: "LINK", CURRENT_WORK_ID: order.WORK_ID });
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.gate, "WORK_ORDER_DECISION", result.messages.join("\n"));
    assert.deepEqual(calls, ["run"], "the existing work order is linked, not planned again");
    assert.ok(result.messages.includes("Found the work order I planned last time and linked it, so nothing was planned twice."));
    assert.equal(current(root).SLICE_PLAN!.SLICES[0]!.WORK_ID, order.WORK_ID);
  });

  it("13. project isolation: the autopilot runs for PRJ-BUNTY only and touches nothing for another project", async () => {
    const root = missionRoot(approved());
    const closure = await committedClosure();
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops, human, "PRJ-CONNECT");
    assert.equal(result.outcome, "BLOCKED");
    assert.equal(result.gate, "POLICY");
    assert.deepEqual(calls, []);
    assert.equal(existsSync(autopilotDir(root, "PRJ-CONNECT")), false);
    assert.equal(existsSync(autopilotDir(root, "PRJ-BUNTY")), false);
    const store = new CheckpointStore(root, "PRJ-BUNTY" as BuntyId<"PRJ">, "ENV-LOCAL", () => AT);
    assert.throws(() => store.commit("X", { ...store.load(), CURRENT_PROJECT: "PRJ-CONNECT" as BuntyId<"PRJ"> }), /refused by the PRJ-BUNTY store/);
    assert.throws(() => store.commit("X", { ...store.load(), NEXT_ACTION: "open C:\\Users\\someone\\repo" }), /not portable/);
    const isolated = assessFeasibility(facts({ candidateProjectId: "PRJ-FIXTURECLEAN0" }));
    assert.equal(isolated.verdict, "POLICY_BLOCKED");
  });

  it("17. protected scope stays blocked: protected paths are POLICY_BLOCKED and a scope-change mission stops at the gate", async () => {
    const mission = approved();
    const root = missionRoot(mission);
    const closure = await committedClosure();
    const template = compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input!;
    const candidate = candidateFromInput({ ...template, scope: [...template.scope, "services/self-development/src/orchestrator.ts"] }, HUMAN, AT);
    const gathered = gatherFeasibilityFacts({ root, projectId: "PRJ-BUNTY", mission: current(root), candidate, closure, isIntegrated: () => false, resources: OK, attestation: VALID });
    assert.ok(gathered.protectedPaths.includes("services/self-development/src/orchestrator.ts"));
    assert.equal(assessFeasibility(gathered).verdict, "POLICY_BLOCKED");
    assert.equal(protectedMatch(".bunty/CURRENT_STATE.json")?.ruleId, "GATE-PROJECT-STATE");

    const policy = loadCanonicalRegistries(repoRoot).policy;
    const executability = engineExecutability(repoRoot, "ERR", policy, "CAP-ERR-005");
    assert.equal(executability.path, "NEEDS_APPROVED_SCOPE_CHANGE");
    const scoped = createMission(missionDraft({ capabilityId: "CAP-ERR-005", backlogId: "P5-003", executionPath: "NEEDS_APPROVED_SCOPE_CHANGE", expectedScope: [...executability.scope] }));
    const scopedRoot = missionRoot(scoped);
    const { ops, calls } = fakeOps(scopedRoot, closure);
    const result = await autopilot(scopedRoot, ops);
    assert.equal(result.outcome, "HUMAN_GATE");
    assert.ok(result.gate === "PROTECTED_SCOPE" || result.gate === "MISSION_APPROVAL", String(result.gate));
    assert.deepEqual(calls, []);
  });

  it("18. human approval is still required: no identity, no autopilot; an unapproved mission is never planned", async () => {
    const root = missionRoot(approved());
    const closure = await committedClosure();
    const { ops, calls } = fakeOps(root, closure);
    for (const actor of [{ actor: undefined, authMode: "development" }, { actor: HUMAN, authMode: undefined }, { actor: "SVC-IMPLEMENTER01", authMode: "development" }]) {
      const result = await autopilot(root, ops, actor);
      assert.equal(result.outcome, "BLOCKED");
      assert.equal(result.gate, "POLICY");
    }
    assert.deepEqual(calls, []);
    const planned = createMission(missionDraft());
    const plannedRoot = missionRoot(planned);
    const fresh = fakeOps(plannedRoot, closure);
    const gate = await autopilot(plannedRoot, fresh.ops);
    assert.equal(gate.outcome, "HUMAN_GATE");
    assert.equal(gate.gate, "MISSION_APPROVAL");
    assert.deepEqual(fresh.calls, []);
    assert.equal(current(plannedRoot).STATUS, "PLANNED");
  });

  it("19/20. source boundaries: no approve, decide, complete, merge or model call in the controller", () => {
    const sources = ["autopilot.ts", "feasibility.ts", "recovery.ts", "checkpoint.ts", "operator-messages.ts", "project-state.ts", "project-import.ts", "portfolio.ts"].map((file) => [file, readFileSync(join(repoRoot, "services/self-development/src/phase5/autopilot", file), "utf8")] as const);
    for (const [file, source] of sources) {
      for (const forbidden of [/\brunWorkOrder\b/, /\bdecideWorkOrder\b/, /\bapproveMission\b/, /\bcompleteMission\b/, /\bcreateCodingModelAdapter\b/, /\bloadModelEnv\b/, /git merge/, /--ff-only/, /["'`]merge["'`]/, /node:child_process/]) assert.doesNotMatch(source, forbidden, `${file} ${forbidden}`);
    }
    for (const file of ["services/self-development/src/engine-ops.ts", "scripts/self-dev.mjs"]) assert.doesNotMatch(readFileSync(join(repoRoot, file), "utf8"), /["'`]merge["'`]|git merge|--ff-only/, file);
    // DEC-041: the only merge is the human-requested one; bunty.mjs hands it to human-merge.ts and runs no git itself.
    const bunty = readFileSync(join(repoRoot, "scripts/bunty.mjs"), "utf8");
    assert.doesNotMatch(bunty, /["'`]merge["'`]|git merge|--ff-only|runGit\(\s*\[\s*["'`]merge/, "scripts/bunty.mjs");
    assert.match(bunty, /async function merge\(\) \{\s*const result = await humanMergeAcceptedWork\(context, flags\.work, actor\(\)\);/);
    const humanMerge = readFileSync(join(repoRoot, "services/self-development/src/phase5/human-merge.ts"), "utf8");
    assert.match(humanMerge, /actor\.authMode !== "development"/);
    assert.doesNotMatch(humanMerge, /\bpush\b["'`]|["'`]reset["'`]|--force\b|createCodingModelAdapter|loadModelEnv/);
    for (const file of readdirSync(join(repoRoot, "services/self-development/src"), { recursive: true }).map(String).filter((name) => name.endsWith(".ts") && !name.replaceAll("\\", "/").endsWith("phase5/human-merge.ts"))) {
      assert.doesNotMatch(readFileSync(join(repoRoot, "services/self-development/src", file), "utf8"), /\[\s*["'`]merge["'`]\s*,\s*["'`]--(ff-only|no-ff)/, file);
    }
    assert.equal(protectedMatch("services/self-development/src/phase5/autopilot/autopilot.ts")?.ruleId, "SELF-DEV");
    assert.equal(protectedMatch("services/self-development/src/engine-ops.ts")?.ruleId, "SELF-DEV");
    assert.equal(protectedMatch("tests/p5e-autopilot.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5E");
  });
});

function facts(overrides: Partial<FeasibilityFacts> = {}): FeasibilityFacts {
  return {
    projectId: "PRJ-BUNTY",
    missionProjectId: "PRJ-BUNTY",
    runtimeProjectId: "PRJ-PHASE1000",
    candidateProjectId: "PRJ-PHASE1000",
    missionApproved: true,
    executionPath: "SELF_DEV_ENGINE",
    risk: "MEDIUM",
    acceptanceCount: 5,
    maxAcceptance: 6,
    files: [IMPLEMENTATION, TEST_FILE],
    maxFiles: 5,
    changedLineCeiling: 200,
    maxChangedLinesAllowed: 200,
    protectedPaths: [],
    scopeGrantIssues: [],
    workOrderIssues: [],
    dependencyIssues: [],
    integrationPending: false,
    missingFiles: [],
    testsDeclared: 5,
    modelCalls: 6,
    maxModelCalls: 6,
    costUsd: 1,
    maxCostUsd: 1,
    resources: OK,
    attestation: VALID,
    ...overrides,
  };
}
