import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuntyId, type BuntyId } from "../packages/contracts/src/ids.js";
import { stableEvidenceHash } from "../packages/evidence/src/index.js";
import { AuditLedger, ledgerPath, readLedger } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  MissionStore,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  linkMissionWork,
  refuseProposalAtGate,
  replanEligibility,
  runAutopilot,
  transitionMission,
  validateProposalForDecision,
  type AttestationFact,
  type AutopilotOps,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5KGATEHUMAN01" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-09T00:00:00.000Z";
const HEAD = "d".repeat(40);
const OLD = "a".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
type LedgerEvent = readonly [string, Record<string, string>, unknown];
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());

const dirOf = (root: string, workId: string) => join(root, "artifacts", "self-dev", workId);
function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  mkdirSync(dirOf(root, order.WORK_ID), { recursive: true });
  writeFileSync(join(dirOf(root, order.WORK_ID), "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(dirOf(root, workId), "work-order.json"), "utf8")) as WorkOrder;
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;

interface ProposalShape {
  readonly base?: string;
  readonly files?: readonly string[];
  readonly security?: string;
  readonly verdict?: string;
  readonly dropAcceptance?: boolean;
}

/** What the orchestrator writes for a reviewed candidate: patch, change package, verification, review, ledger, proposal. */
function writeProposedCandidate(root: string, workId: string, shape: ProposalShape = {}): { readonly patchPath: string; readonly proposalPath: string } {
  const order = readOrder(root, workId);
  const files = shape.files ?? [IMPLEMENTATION, TEST_FILE];
  const patch = files.map((path) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+export const x = 1;\n`).join("");
  const patchPath = join(dirOf(root, workId), "candidate.patch");
  writeFileSync(patchPath, patch);
  const patchSha256 = stableEvidenceHash(patch);
  const PATCH_ID = createBuntyId("PATCH", patchSha256);
  const changePackage = { PATCH_ID, WORK_ID: workId, BASE_REVISION: shape.base ?? HEAD, BRANCH: `bunty/run-${workId}`, FILES_CHANGED: files.map((path) => ({ path, status: "A", added: 1, removed: 0 })), LINES_ADDED: files.length, LINES_REMOVED: 0, patchSha256, patchPath };
  const acIds = order.ACCEPTANCE_CRITERIA.flatMap((text) => text.match(/^AC-\d{2,3}(?=\s)/)?.[0] ?? []);
  const TEST_RUN_ID = `TRUN-${sha(`${workId}:trun`).slice(0, 18).toUpperCase()}`;
  const REVIEW_ID = `REV-${sha(`${workId}:rev`).slice(0, 18).toUpperCase()}`;
  const verification = {
    TEST_RUN_ID,
    WORK_ID: workId,
    PATCH_ID,
    isolation: "DOCKER_SANDBOX",
    checks: [
      { name: "TYPECHECK", status: "PASS", detail: "ok" },
      { name: "FULL_REGRESSION", status: "PASS", detail: "ok" },
      { name: "SECURITY", status: shape.security ?? "PASS", detail: "security gate" },
      { name: "NAMED_TESTS", status: "PASS", detail: "ok" },
      { name: "ACCEPTANCE_EVIDENCE", status: "PASS", detail: "ok" },
    ],
    testIntegrity: { passed: true, violations: [] },
    namedTests: { required: [], satisfied: [], missing: [] },
    acceptance: { mode: "STRUCTURED", behavioral: (shape.dropAcceptance ? acIds.slice(1) : acIds).map((id) => ({ id, criterion: id, code: "BOUND", evidenceType: "ASSERTION", detail: "bound" })), scope: [], issues: [], passed: true },
    passed: (shape.security ?? "PASS") === "PASS",
  };
  const review = { REVIEW_ID, WORK_ID: workId, PATCH_ID, TEST_RUN_ID, verdict: shape.verdict ?? "PASS", checks: [] };
  const proposal = { order: { ...order, STATUS: "PROPOSED" }, projectRepository: root, worktree: root, implementer: {}, tenantId: "ORG-DEVELOPMENT", changePackage, review, verification, patchPath };
  const proposalJson = `${JSON.stringify(proposal, null, 2)}\n`;
  const proposalPath = join(dirOf(root, workId), "proposal.json");
  writeFileSync(proposalPath, proposalJson);
  writeOrder(root, order, "PROPOSED", [
    ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5KFAKERUN00001", attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0, modelCalls: 2 } }],
    ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID }, changePackage],
    ["VERIFIED", { WORK_ID: workId, PATCH_ID, TEST_RUN_ID }, verification],
    ["REVIEWED", { WORK_ID: workId, PATCH_ID, TEST_RUN_ID, REVIEW_ID }, review],
    ["PROPOSED", { WORK_ID: workId, PATCH_ID, REVIEW_ID }, { awaiting: "human APPROVE or REJECT", proposal: proposalPath, proposalSha256: sha(proposalJson) }],
    ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1 }],
  ]);
  return { patchPath, proposalPath };
}

async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the pre-human-gate validation.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5k-gate"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5k-gate-"));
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

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5K-GATE" };

function fakeOps(root: string, closure: ReadonlyMap<string, string>, shape: ProposalShape = {}) {
  const calls: string[] = [];
  let plans = 0;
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
      writeProposedCandidate(root, workId, shape);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 2, environmentBlocked: false };
    },
    replay: async () => {
      throw new Error("replay is not reached in these tests");
    },
    reverify: async () => {
      throw new Error("re-verification is not reached in these tests");
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in these tests");
    },
    validateProposal: async (workId, head) => {
      calls.push("validate");
      return validateProposalForDecision(root, workId, head);
    },
  };
  return { ops, calls };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });
const sliceWork = (root: string) => current(root).SLICE_PLAN!.SLICES[0]!.WORK_ID!;

describe("P5K pre-human-gate validation (DEC-041)", () => {
  it("1. a proposal that matches its ledger, HEAD, scope and acceptance reaches the WORK_ORDER_DECISION gate", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure);
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    assert.equal(result.gate, "WORK_ORDER_DECISION");
    assert.deepEqual(calls, ["plan", "run", "validate"]);
    assert.ok(result.evidence.some((line) => line.startsWith("PROPOSAL_GATE: ") && line.includes("valid at")), result.evidence.join("\n"));
  });

  it("2. an invalid proposal never reaches the human: the work order stops HALTED PROPOSAL_INVALID and the mission is replan-eligible", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops } = fakeOps(root, closure, { security: "FAIL" });
    const result = await autopilot(root, ops);
    assert.notEqual(result.gate, "WORK_ORDER_DECISION", result.messages.join("\n"));
    const workId = sliceWork(root);
    assert.equal(readOrder(root, workId).STATUS, "HUMAN_REVIEW_REQUIRED");
    const halted = readLedger(ledgerPath(root, workId as BuntyId<"WORK">)).filter((entry) => entry.event === "HALTED").at(-1)?.data as { code?: string; disposition?: string };
    assert.equal(halted.code, "PROPOSAL_INVALID");
    assert.equal(halted.disposition, "HUMAN_DECISION");
    assert.equal(current(root).STATUS, "BLOCKED");
    const eligible = replanEligibility(root, current(root));
    assert.ok(!("reason" in eligible), "reason" in eligible ? eligible.reason : "");
    assert.equal(result.modelCalls, 2, "the gate made no model call");
  });

  it("3. a stale base, a tampered patch and an edited proposal are classified without asking a human", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops } = fakeOps(root, closure);
    await autopilot(root, ops);
    const workId = sliceWork(root);
    assert.equal(validateProposalForDecision(root, workId, HEAD).valid, true);
    const stale = validateProposalForDecision(root, workId, OLD);
    assert.ok(!stale.valid && stale.kind === "STALE");
    const { patchPath, proposalPath } = { patchPath: join(dirOf(root, workId), "candidate.patch"), proposalPath: join(dirOf(root, workId), "proposal.json") };
    const original = readFileSync(patchPath, "utf8");
    writeFileSync(patchPath, `${original}+tampered\n`);
    const tampered = validateProposalForDecision(root, workId, HEAD);
    assert.ok(!tampered.valid && tampered.kind === "STATE_CORRUPTION" && tampered.issues.join(" ").includes("sha256"), JSON.stringify(tampered));
    writeFileSync(patchPath, original);
    writeFileSync(proposalPath, readFileSync(proposalPath, "utf8").replace('"verdict": "PASS"', '"verdict": "PASS" '));
    const edited = validateProposalForDecision(root, workId, HEAD);
    assert.ok(!edited.valid && edited.kind === "STATE_CORRUPTION" && edited.issues.join(" ").includes("changed after"), JSON.stringify(edited));
  });

  it("4. out-of-scope files, a non-PASS review and missing acceptance evidence are PROPOSAL_INVALID", async () => {
    for (const [shape, pattern] of [
      [{ files: [IMPLEMENTATION, "packages/ui/src/outside.ts"] }, /outside the allowed scope/],
      [{ verdict: "CHANGES_REQUIRED" }, /Review verdict is CHANGES_REQUIRED/],
      [{ dropAcceptance: true }, /No acceptance evidence for AC-01/],
    ] as const) {
      const { root, closure } = await liveLikeRoot();
      const { ops } = fakeOps(root, closure, shape);
      await autopilot(root, ops);
      const workId = sliceWork(root);
      const halted = readLedger(ledgerPath(root, workId as BuntyId<"WORK">)).filter((entry) => entry.event === "PROPOSAL_REFUSED").at(-1)?.data as { issues?: string[] } | undefined;
      assert.match((halted?.issues ?? []).join(" "), pattern);
    }
  });

  it("5. refusing a proposal is idempotent and only ever moves a PROPOSED order", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops } = fakeOps(root, closure);
    await autopilot(root, ops);
    const workId = sliceWork(root);
    refuseProposalAtGate(root, workId, ["fixture"], () => AT);
    const length = readLedger(ledgerPath(root, workId as BuntyId<"WORK">)).length;
    refuseProposalAtGate(root, workId, ["fixture"], () => AT);
    assert.equal(readLedger(ledgerPath(root, workId as BuntyId<"WORK">)).length, length);
    assert.equal(readOrder(root, workId).STATUS, "HUMAN_REVIEW_REQUIRED");
    const notProposed = validateProposalForDecision(root, workId, HEAD);
    assert.ok(!notProposed.valid && notProposed.kind === "PROPOSAL_INVALID");
  });

  it("6. the engine ops wire the gate, bunty decide checks it before APPROVE, and the test file is protected", () => {
    assert.match(readFileSync(join(repoRoot, "services/self-development/src/engine-ops.ts"), "utf8"), /validateProposal: async \(workId, head\) => validateProposalForDecision\(root, workId, head\)/);
    assert.match(readFileSync(join(repoRoot, "scripts/bunty.mjs"), "utf8"), /if \(flags\.decision === "APPROVE"\) \{\s*const gate = await validateProposalAtHead\(root, workId\);/);
    assert.equal(protectedMatch("tests/p5k-proposal-gate.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
  });
});
