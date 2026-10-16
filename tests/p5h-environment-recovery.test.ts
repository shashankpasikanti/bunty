import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import { LocalProcessTestSandbox, engineeringProjects, removeRunWorktree, runnableTestPath, type SandboxRunResult, type TestSandbox } from "../services/engineering-executor/src/index.js";
import { createAttemptLedger, recordAttempt, repairsUsed } from "../services/self-development/src/anti-thrashing.js";
import { AuditLedger, ledgerPath, readLedger, verifyLedger, type LedgerEntry } from "../services/self-development/src/audit-ledger.js";
import type { BaselineAttestation } from "../services/self-development/src/baseline-attestation.js";
import type { ChangePackage } from "../services/self-development/src/change-package.js";
import type { ChangeReview } from "../services/self-development/src/change-review.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { environmentRecoveryCountFor, MAX_ENVIRONMENT_RECOVERIES, preservedCandidateFor, workOrderCounters } from "../services/self-development/src/environment-recovery.js";
import { HEARTBEAT_GAP_LIMIT_MS, detectHistoricalSuspension, detectProcessInterruption, detectSuspension, startHeartbeat, suspendGraceMs } from "../services/self-development/src/host-suspend.js";
import { runWorkOrder } from "../services/self-development/src/orchestrator.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { EXECUTOR_RETRY_GATE_VERSION, classifyReviewedCandidate, classifyVerificationExecution, repairEvidenceIssues } from "../services/self-development/src/repair-gate.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import type { TestManifest } from "../services/self-development/src/test-manifest.js";
import { verifyChangePackage, type VerificationResult } from "../services/self-development/src/verification.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  IncidentRegistry,
  MissionStore,
  buildFailureRecord,
  classifyAutopilotFailure,
  classifyControllerFailure,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  environmentRecoveryEligibility,
  linkMissionWork,
  loadHarnessRemediations,
  operatorMessages,
  pendingEnvironmentRecovery,
  recoveryFor,
  reverifyRemediations,
  remediationEvidenceIssues,
  runAutopilot,
  transitionMission,
  validateMission,
  type AttestationFact,
  type AutopilotOps,
  type HarnessRemediation,
  type Mission,
} from "../services/self-development/src/phase5/index.js";
import { validateVerificationExtension, verificationExtensionFor, verificationExtensionLimit } from "../services/self-development/src/verification-extension.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5HTESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-08T00:00:00.000Z";
const HEAD = "d".repeat(40);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fileSha = (path: string) => sha(readFileSync(path, "utf8"));
const bunty = engineeringProjects(repoRoot).find((item) => item.id === "PRJ-PHASE1000")!;
const TIMEOUT = bunty.profile.commandTimeoutMs;
const HOURS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------------------------------------------------
// Fixture: BUNTY's own verification with a scripted sandbox and a test clock. Nothing is executed.
// ---------------------------------------------------------------------------------------------------------------------
const BASE_SHARD = "tests/p5h-fixture-base.test.ts";
const NEW_TEST = "tests/p5h-fixture-new.test.ts";
const PASS_TAP = "ok 1 - AC-01 fixture behaviour works\n# tests 1\n# pass 1\n# fail 0\n";
const FAIL_TAP = "not ok 1 - existing behaviour regressed\n  ---\n  error: 'expected 1'\n  ...\n# tests 1\n# pass 0\n# fail 1\n";

type Step = Partial<Pick<SandboxRunResult, "exitCode" | "timedOut" | "durationMs" | "stdout" | "stderr">>;
type Kind = "TYPECHECK" | "BUILD" | "BASE_SHARD" | "NEW_SHARD" | "SECURITY" | "NAMED_TESTS";

function kindOf(command: readonly string[]): Kind {
  const text = command.join(" ");
  if (text === "npm run typecheck") return "TYPECHECK";
  if (text === "npm run build") return "BUILD";
  if (text === "npm run security") return "SECURITY";
  if (text.endsWith(runnableTestPath(bunty.profile, BASE_SHARD))) return "BASE_SHARD";
  return "NEW_SHARD";
}

/** A sandbox that advances the test clock by each command's reported wall-clock duration. */
function scriptedSandbox(clock: { t: number }, script: Partial<Record<Kind, (timeoutMs: number) => Step>>) {
  const ran: Kind[] = [];
  const sandbox: TestSandbox = {
    isolation: "LOCAL_PROCESS",
    async run(_workspace, command, timeoutMs) {
      let kind = kindOf(command);
      // The new test file runs once as a regression shard and once as the named tests, with the same command.
      if (kind === "NEW_SHARD" && ran.includes("SECURITY")) kind = "NAMED_TESTS";
      ran.push(kind);
      const step = script[kind]?.(timeoutMs) ?? {};
      const durationMs = step.durationMs ?? 1_000;
      clock.t += durationMs;
      const stdout = step.stdout ?? (kind === "TYPECHECK" || kind === "BUILD" || kind === "SECURITY" ? "ok" : PASS_TAP);
      return { exitCode: step.exitCode === undefined ? 0 : step.exitCode, timedOut: step.timedOut ?? false, stdout, stderr: step.stderr ?? "", durationMs, isolation: "LOCAL_PROCESS" };
    },
  };
  return { sandbox, ran };
}

const suspended = (timeoutMs: number): Step => ({ exitCode: null, timedOut: true, durationMs: timeoutMs + 3 * HOURS });

function verificationFixture(runtimeMs?: number) {
  const worktree = mkdtempSync(join(tmpdir(), "bunty-p5h-wt-"));
  mkdirSync(join(worktree, "tests"), { recursive: true });
  writeFileSync(join(worktree, NEW_TEST), 'import assert from "node:assert/strict";\nimport { it } from "node:test";\n\nit("AC-01 fixture behaviour works", () => {\n  assert.equal(1, 1);\n});\n');
  const base = createWorkOrder({ goal: "Add the p5h fixture behaviour to BUNTY's own repository.", requester: HUMAN, projectId: "PRJ-PHASE1000", acceptanceCriteria: ["fixture behaviour works"], allowedScope: [NEW_TEST], maxFiles: 1, testRequirements: ["fixture behaviour works"], createdAt: AT });
  const order: WorkOrder = runtimeMs ? { ...base, TOOL_BUDGET: { ...base.TOOL_BUDGET, maxRuntimeMs: runtimeMs } } : base;
  const changePackage = { PATCH_ID: "PATCH-P5HFIXTUREPATCH1", WORK_ID: order.WORK_ID, BASE_REVISION: HEAD, BRANCH: "bunty/p5h", FILES_CHANGED: [{ path: NEW_TEST, status: "A" }], LINES_ADDED: 6, LINES_REMOVED: 0, patchSha256: sha("p5h-patch") } as unknown as ChangePackage;
  const attestation = { attestationId: "ATTEST-P5HFIXTURE01", bodySha256: sha("attest"), revision: HEAD, manifestSha256: sha("manifest"), status: "PASS", shards: [{ source: BASE_SHARD, tests: 1 }], totals: { tests: 1, pass: 1, fail: 0, shards: 1 } } as unknown as BaselineAttestation;
  const manifest = { sha256: sha("manifest"), shards: [{ source: BASE_SHARD }] } as unknown as TestManifest;
  return { worktree, order, changePackage, staged: { attestation, manifest } };
}

async function verifyScripted(script: Partial<Record<Kind, (timeoutMs: number) => Step>>, runtimeMs?: number) {
  const fixture = verificationFixture(runtimeMs);
  const clock = { t: 1_000_000 };
  const { sandbox, ran } = scriptedSandbox(clock, script);
  try {
    const verification = await verifyChangePackage({ worktree: fixture.worktree, project: bunty, order: fixture.order, changePackage: fixture.changePackage, sandbox, now: () => clock.t, staged: fixture.staged });
    return { verification, ran };
  } finally {
    rmSync(fixture.worktree, { recursive: true, force: true });
  }
}

const check = (verification: VerificationResult, name: string) => verification.checks.find((item) => item.name === name);
const review = (failing: readonly { id: string; detail: string; onFail?: string }[] = []): ChangeReview =>
  ({ REVIEW_ID: "REVIEW-P5HFIXTURE001", verdict: failing.length ? "CHANGES_REQUIRED" : "PASS", checks: failing.map((item) => ({ ...item, passed: false, onFail: item.onFail ?? "CHANGES_REQUIRED" })) }) as unknown as ChangeReview;
const verificationReview = (verification: VerificationResult) => review(verification.passed ? [] : [{ id: "VERIFICATION", detail: "verification did not pass" }]);

describe("DEC-036 host-suspend detection", () => {
  it("1. a host suspend during the build is HOST_SUSPENDED: the regression is INTERRUPTED and later checks are NOT_RUN", async () => {
    const { verification, ran } = await verifyScripted({ BUILD: suspended });
    assert.deepEqual(ran, ["TYPECHECK", "BUILD"], "nothing runs after the suspend consumed the runtime budget");
    assert.equal(verification.interruption?.CODE, "HOST_SUSPENDED");
    assert.equal(verification.interruption?.CLASS, "ENVIRONMENT");
    assert.equal(check(verification, "TYPECHECK")?.status, "PASS");
    assert.equal(check(verification, "FULL_REGRESSION")?.status, "INTERRUPTED");
    assert.equal(check(verification, "SECURITY")?.status, "NOT_RUN");
    assert.equal(check(verification, "SECURITY")?.notRunReason, "HOST_SUSPENDED");
    assert.equal(check(verification, "SECURITY")?.exitCode, undefined, "an unexecuted check has no exit code");
    assert.equal(verification.passed, false, "an interrupted verification is never a pass");
    assert.deepEqual(classifyVerificationExecution(verification), { disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED", reason: classifyVerificationExecution(verification)!.reason });
  });

  it("the detector: an overshot timer or a stalled heartbeat is a suspend; an ordinary timeout and a completed command are not", () => {
    assert.equal(detectSuspension({ timeoutMs: TIMEOUT, durationMs: TIMEOUT + suspendGraceMs(TIMEOUT) + 1, exitCode: null, timedOut: true })?.CODE, "HOST_SUSPENDED");
    assert.equal(detectSuspension({ timeoutMs: TIMEOUT, durationMs: TIMEOUT + 5_000, exitCode: null, timedOut: true }), null, "an ordinary timeout stays an ordinary timeout");
    assert.equal(detectSuspension({ timeoutMs: TIMEOUT, durationMs: 3 * HOURS, exitCode: 0, timedOut: false }), null, "a command that completed is trusted");
    assert.equal(detectSuspension({ timeoutMs: TIMEOUT, durationMs: 1_000, exitCode: null, timedOut: true, maxHeartbeatGapMs: HEARTBEAT_GAP_LIMIT_MS + 1 })?.CODE, "HOST_SUSPENDED");
    assert.equal(detectSuspension({ timeoutMs: TIMEOUT, durationMs: 1_000, exitCode: null, timedOut: false })?.CODE, "VERIFICATION_INTERRUPTED");
    assert.equal(detectProcessInterruption({ command: "npm run typecheck", timeoutMs: TIMEOUT, durationMs: 30_459, exitCode: 1, timedOut: false, stderr: "npm error signal SIGTERM\nnpm error command sh -c tsc --noEmit" })?.CODE, "VERIFICATION_INTERRUPTED");
    assert.equal(detectProcessInterruption({ command: "npm run typecheck", timeoutMs: TIMEOUT, durationMs: TIMEOUT + 5_000, exitCode: null, timedOut: true, stderr: "npm error signal SIGTERM" }), null, "a real timeout keeps its timedOut=true accounting");
    assert.equal(detectProcessInterruption({ command: "npm run typecheck", timeoutMs: TIMEOUT, durationMs: 30_459, exitCode: 1, timedOut: false, stderr: "src/x.ts(1,1): error TS2322: type mismatch\nnpm error signal SIGTERM" }), null, "compiler evidence stays a real failure");
    let t = 0;
    const heartbeat = startHeartbeat(() => t, 1_000_000);
    t = 2 * HOURS;
    assert.ok(heartbeat.maxGapSince(0) > HEARTBEAT_GAP_LIMIT_MS, "time without a heartbeat tick is a gap");
    heartbeat.stop();
  });

  it("a SIGTERMed npm typecheck without compiler evidence is interrupted and stops the later verification stages", async () => {
    const { verification, ran } = await verifyScripted({
      TYPECHECK: () => ({
        exitCode: 1,
        timedOut: false,
        durationMs: 30_459,
        stdout: "> bunty-phase-1@0.1.0 typecheck\n> tsc --noEmit\n",
        stderr: "npm error path /workspace\nnpm error command failed\nnpm error signal SIGTERM\nnpm error command sh -c tsc --noEmit\n",
      }),
    });
    assert.deepEqual(ran, ["TYPECHECK"]);
    assert.equal(verification.interruption?.CODE, "VERIFICATION_INTERRUPTED");
    assert.equal(check(verification, "TYPECHECK")?.status, "INTERRUPTED");
    assert.equal(check(verification, "TYPECHECK")?.timedOut, false);
    for (const name of ["FULL_REGRESSION", "SECURITY", "NAMED_TESTS"] as const) {
      assert.equal(check(verification, name)?.status, "NOT_RUN", name);
      assert.equal(check(verification, name)?.notRunReason, "PREVIOUS_STAGE_INTERRUPTED", name);
    }
    const gate = classifyReviewedCandidate({ verification, review: verificationReview(verification) });
    assert.deepEqual([gate.disposition, gate.code], ["ENVIRONMENT_RECOVERY", "VERIFICATION_INTERRUPTED"]);
  });

  it("a completed long-running typecheck is trusted and does not stop the bounded verification flow", async () => {
    const { verification, ran } = await verifyScripted({ TYPECHECK: () => ({ durationMs: 30_459 }) });
    assert.deepEqual(ran, ["TYPECHECK", "BUILD", "BASE_SHARD", "NEW_SHARD", "SECURITY", "NAMED_TESTS"]);
    assert.equal(verification.interruption, undefined);
    assert.equal(check(verification, "TYPECHECK")?.status, "PASS");
    assert.equal(check(verification, "FULL_REGRESSION")?.status, "PASS");
    assert.equal(check(verification, "SECURITY")?.status, "PASS");
    assert.equal(check(verification, "NAMED_TESTS")?.status, "PASS");
  });

  it("2-4. FULL_REGRESSION, SECURITY and NAMED_TESTS that never started are NOT_RUN, not FAIL", async () => {
    const { verification, ran } = await verifyScripted({ TYPECHECK: (timeoutMs) => ({ exitCode: 0, durationMs: timeoutMs }) }, 300_000);
    assert.deepEqual(ran, ["TYPECHECK"]);
    for (const name of ["FULL_REGRESSION", "SECURITY", "NAMED_TESTS"]) {
      assert.equal(check(verification, name)?.status, "NOT_RUN", name);
      assert.equal(check(verification, name)?.notRunReason, "RUNTIME_BUDGET_EXHAUSTED", name);
      assert.match(check(verification, name)!.detail, /^not run: /, name);
    }
    assert.equal(verification.interruption, undefined, "budget exhaustion without a suspend is not an interruption");
    assert.equal(verification.passed, false);
    assert.equal(classifyVerificationExecution(verification)?.code, "VERIFICATION_NOT_RUN");
  });

  it("5. a NOT_RUN SECURITY check is never POLICY_BLOCK, in the new and in the recorded pre-DEC-036 shape", async () => {
    const { verification } = await verifyScripted({ BUILD: suspended });
    const gate = classifyReviewedCandidate({ verification, review: verificationReview(verification) });
    assert.equal(gate.disposition, "ENVIRONMENT_RECOVERY");
    assert.notEqual(gate.disposition, "POLICY_BLOCK");
    const { interruption: _interruption, ...recorded } = verification;
    const legacy = { ...recorded, checks: verification.checks.map((item) => (item.name === "SECURITY" ? { name: "SECURITY", status: "FAIL", command: "npm run security", detail: "runtime exhausted before this check" } : item.name === "FULL_REGRESSION" ? { ...item, status: "PASS" } : item.name === "NAMED_TESTS" ? { ...item, status: "PASS", detail: "passed" } : item)) } as VerificationResult;
    const legacyGate = classifyReviewedCandidate({ verification: legacy, review: verificationReview(legacy) });
    assert.deepEqual([legacyGate.disposition, legacyGate.code], ["HARNESS_RECOVERY", "SECURITY_CHECK_NOT_EXECUTED"]);
  });

  it("6. an interrupted regression is not TEST_DEFECT: no failing tests, ENVIRONMENT class, no repair evidence", async () => {
    const { verification } = await verifyScripted({ BASE_SHARD: suspended });
    const regression = check(verification, "FULL_REGRESSION")!;
    assert.equal(regression.status, "INTERRUPTED");
    assert.equal(regression.fail ?? 0, 0, "no test reported a failure");
    const gate = classifyReviewedCandidate({ verification, review: verificationReview(verification) });
    assert.deepEqual([gate.disposition, gate.code, gate.evidence], ["ENVIRONMENT_RECOVERY", "HOST_SUSPENDED", undefined]);
    assert.notEqual(classifyControllerFailure(gate.code).CLASS, "TEST_DEFECT");
    assert.ok(repairEvidenceIssues({ REPAIR_REASON: "x", FAILURE_CLASS: "REGRESSION_INDUCED", FAILED_ACS: [], FAILED_TESTS: ["t"], EVIDENCE: ["TRUN-X SECURITY: not run: HOST_SUSPENDED"], WHY_MODEL_CAN_HELP: "y" }).some((issue) => /never executed/.test(issue)));
  });

  it("7. environment interruptions map to ENVIRONMENT: safe to re-verify, no human needed, recovery action REVERIFY", () => {
    for (const code of ["HOST_SUSPENDED", "VERIFICATION_INTERRUPTED", "VERIFICATION_NOT_RUN"]) {
      assert.equal(classifyControllerFailure(code).CLASS, "ENVIRONMENT", code);
      assert.equal(classifyAutopilotFailure(code).CLASS, "ENVIRONMENT", code);
      assert.equal(recoveryFor(code), "REVERIFY", code);
      const record = buildFailureRecord({ projectId: "PRJ-BUNTY" as BuntyId<"PRJ">, sourceKey: `P5H:${code}`, code, summary: "fixture" });
      assert.deepEqual([record.CLASS, record.RETRY_SAFE, record.HUMAN_REQUIRED, record.FAILURE_CODE], ["ENVIRONMENT", true, false, code], code);
      assert.match(record.RECOVERY_ACTION, /no model call/);
    }
    const repeated = buildFailureRecord({ projectId: "PRJ-BUNTY" as BuntyId<"PRJ">, sourceKey: "P5H:REPEAT", code: "HOST_SUSPENDED", summary: "fixture", retryContext: { repeatedSignatures: true } });
    assert.equal(repeated.HUMAN_REQUIRED, true, "repeated interruptions escalate to a human");
    assert.equal(classifyControllerFailure("ENVIRONMENT_RECOVERY_EXHAUSTED").CLASS, "ENVIRONMENT");
    assert.equal(recoveryFor("ENVIRONMENT_RECOVERY_EXHAUSTED"), "HUMAN");
  });

  it("11. a security check that executed and failed stays POLICY_BLOCK / SECURITY_CHECK_FAILED", async () => {
    const { verification } = await verifyScripted({ SECURITY: () => ({ exitCode: 1, stdout: "secret pattern found" }) });
    assert.equal(check(verification, "SECURITY")?.status, "FAIL");
    assert.equal(verification.interruption, undefined);
    const gate = classifyReviewedCandidate({ verification, review: verificationReview(verification) });
    assert.deepEqual([gate.disposition, gate.code], ["POLICY_BLOCK", "SECURITY_CHECK_FAILED"]);
  });

  it("12. a real regression failure stays a repairable test/code classification", async () => {
    const { verification } = await verifyScripted({ BASE_SHARD: () => ({ exitCode: 1, stdout: FAIL_TAP }) });
    assert.equal(check(verification, "FULL_REGRESSION")?.status, "FAIL");
    const gate = classifyReviewedCandidate({ verification, review: verificationReview(verification) });
    assert.deepEqual([gate.disposition, gate.code], ["IMPLEMENTATION_REPAIR_REQUIRED", "REGRESSION_INDUCED"]);
    assert.deepEqual(repairEvidenceIssues(gate.evidence), []);
    assert.equal(classifyControllerFailure("TEST_FAILED").CLASS, "TEST_DEFECT");
    const ordinaryTimeout = await verifyScripted({ BASE_SHARD: (timeoutMs) => ({ exitCode: null, timedOut: true, durationMs: timeoutMs + 1_000 }) });
    assert.equal(check(ordinaryTimeout.verification, "FULL_REGRESSION")?.status, "FAIL", "an ordinary timeout is not a suspend");
    assert.equal(classifyReviewedCandidate({ verification: ordinaryTimeout.verification, review: verificationReview(ordinaryTimeout.verification) }).code, "REGRESSION_HARNESS_FAILURE");
  });

  it("14. DUPLICATE_ARCHITECTURE is repair evidence only after a verification that actually executed", async () => {
    const passing = await verifyScripted({});
    assert.equal(passing.verification.passed, true, JSON.stringify(passing.verification.checks.filter((item) => item.status !== "PASS")));
    const duplicate = review([{ id: "DUPLICATE_ARCHITECTURE", detail: "formatRatio duplicates an existing helper; export formatPercent" }]);
    const gate = classifyReviewedCandidate({ verification: passing.verification, review: duplicate });
    assert.deepEqual([gate.disposition, gate.code], ["IMPLEMENTATION_REPAIR_REQUIRED", "REVIEW_FINDING"]);
    assert.deepEqual(repairEvidenceIssues(gate.evidence), []);
    const interrupted = await verifyScripted({ BUILD: suspended });
    assert.equal(classifyReviewedCandidate({ verification: interrupted.verification, review: duplicate }).disposition, "ENVIRONMENT_RECOVERY", "an interrupted verification is classified before any review finding");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The engine: re-verifying the preserved candidate (real worktree and tests on the clean fixture project, scripted model).
// ---------------------------------------------------------------------------------------------------------------------
const cleanProject = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
const requester: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER", sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId: "ORG-SELFDEVTENANT" as BuntyId<"ORG">, projectIds: [cleanProject] } };
const realSandbox = new LocalProcessTestSandbox();
const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const cleanup of cleanups) await cleanup().catch(() => undefined);
});

const formatAnchor = 'export function formatPrice(amount, currency = "USD") {';
const percentTest = ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatPercent } from "../src/format.js";', "", 'test("AC-01 formats a ratio as a percentage string", () => {', '  assert.equal(formatPercent(0.125), "13%");', "});", "", 'test("AC-02 formatPercent of one half returns 50%", () => {', '  assert.equal(formatPercent(0.5), "50%");', "});", ""].join("\n");
const proposal = () =>
  JSON.stringify({
    plan: { summary: "Add formatPercent next to formatPrice with focused tests.", currentBehavior: "src/format.js only exports formatPrice.", gap: "No helper turns a ratio into a percentage string.", gapKnown: true, tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: ["test/format-percent.test.js"] }], expectedFiles: 2, expectedChangedLines: 16, criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }] },
    edits: [{ file: "src/format.js", search: formatAnchor, replace: `export function formatPercent(ratio) {\n  return \`\${Math.round(ratio * 100)}%\`;\n}\n\n${formatAnchor}`, reason: "Scripted edit." }],
    newFiles: [{ path: "test/format-percent.test.js", content: percentTest, reason: "Scripted test." }],
  });
const fixtureOrder = () =>
  createWorkOrder({ goal: "Add a formatPercent helper to the format module that formats a ratio as a percentage string.", requester: "USR-HUMANREQUESTER", projectId: cleanProject, acceptanceCriteria: ["formatPercent of one half returns 50%"], allowedScope: ["src/format.js", "test/format-percent.test.js"], maxFiles: 2, testRequirements: ["formats a ratio as a percentage string", "returns 50%"], createdAt: new Date(Date.parse(AT) + Math.floor(Math.random() * 1e9)).toISOString() });

/** Wraps the real sandbox; the full suite reports a frozen timer the first `times` calls (a host suspend). */
function suspendingSandbox(times = 1): TestSandbox {
  const fullSuite = engineeringProjects(repoRoot).find((item) => item.id === cleanProject)!.profile.fullSuite.join(" ");
  let left = times;
  return {
    isolation: realSandbox.isolation,
    async run(workspace, command, timeoutMs, env) {
      if (command.join(" ") === fullSuite && left > 0) {
        left -= 1;
        return { exitCode: null, timedOut: true, stdout: "", stderr: "", durationMs: timeoutMs + 2 * HOURS, isolation: realSandbox.isolation };
      }
      return realSandbox.run(workspace, command, timeoutMs, env);
    },
  };
}

const deps = (model: ScriptedModelAdapter) => ({ model, sandbox: realSandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const });
const track = (result: { order: { WORK_ID: BuntyId<"WORK"> }; runs: readonly { runId: BuntyId<"RUN"> }[] }) => {
  const project = engineeringProjects(repoRoot).find((item) => item.id === cleanProject)!;
  cleanups.push(async () => {
    for (const run of result.runs) await removeRunWorktree(project, run.runId, repoRoot);
    rmSync(join(repoRoot, "artifacts", "self-dev", result.order.WORK_ID), { recursive: true, force: true });
  });
};

async function interruptedRun() {
  const model = new ScriptedModelAdapter([proposal()]);
  const first = await runWorkOrder({ root: repoRoot, order: fixtureOrder(), requester, executorDeps: deps(model), verificationSandbox: suspendingSandbox() });
  track(first);
  return { first, model };
}

describe("DEC-036 engine: ENVIRONMENT_RECOVERY re-verifies the preserved candidate", () => {
  it("8, 9, 13. the interrupted candidate is re-verified with 0 model calls, no repair is charged, and it reaches review", async () => {
    const { first, model } = await interruptedRun();
    assert.equal(first.order.STATUS, "HUMAN_REVIEW_REQUIRED", first.stopReason);
    assert.equal(first.disposition, "ENVIRONMENT_RECOVERY");
    assert.equal(model.requests.length, 1, "an interrupted verification never triggers a model repair call");
    const before = readLedger(first.ledgerPath);
    const halted = before.filter((entry) => entry.event === "HALTED").at(-1)!.data as { disposition: string; code: string };
    assert.deepEqual([halted.disposition, halted.code], ["ENVIRONMENT_RECOVERY", "HOST_SUSPENDED"]);
    assert.ok(before.some((entry) => entry.event === "REPAIR_REFUSED"), "no model call without repair evidence");
    const patchBefore = before.find((entry) => entry.event === "PATCH_CREATED")!.data as ChangePackage;
    const countersBefore = workOrderCounters(before);

    const idle = new ScriptedModelAdapter([]);
    const again = await runWorkOrder({ root: repoRoot, order: first.order, requester, executorDeps: deps(idle), verificationSandbox: realSandbox, reverify: true });
    track(again);
    assert.equal(again.order.STATUS, "PROPOSED", `${again.stopReason} ${JSON.stringify(again.review?.checks.filter((item) => !item.passed))}`);
    assert.equal(again.order.WORK_ID, first.order.WORK_ID, "the same work order");
    assert.equal(idle.requests.length, 0, "re-verification makes no model call");
    assert.equal(again.usage.modelCalls, 0);
    assert.equal(again.changePackage?.PATCH_ID, patchBefore.PATCH_ID, "the same preserved patch");
    assert.equal(again.changePackage?.patchSha256, patchBefore.patchSha256);
    assert.equal(again.runs.length, 0, "no executor run, no new patch");
    const entries = readLedger(first.ledgerPath);
    assert.equal(verifyLedger(entries).valid, true);
    const added = entries.slice(before.length).map((entry) => entry.event);
    assert.ok(added.includes("ENVIRONMENT_RECOVERY_STARTED") && added.includes("CANDIDATE_PRESERVED") && added.includes("VERIFIED") && added.includes("PROPOSED"), added.join(","));
    assert.ok(!added.includes("EXECUTOR_RUN") && !added.includes("PATCH_CREATED") && !added.includes("REPAIR_AUTHORIZED"), added.join(","));
    const countersAfter = workOrderCounters(entries);
    assert.equal(countersAfter.REPAIR_COUNT, countersBefore.REPAIR_COUNT, "environment recovery does not consume the repair budget");
    assert.equal(countersAfter.ENVIRONMENT_RECOVERY_COUNT, 1);
    assert.equal(countersAfter.VERIFICATION_RUN_COUNT, countersBefore.VERIFICATION_RUN_COUNT + 1);
    assert.equal(countersAfter.MODEL_CALLS, countersBefore.MODEL_CALLS);
    assert.equal(repairsUsed(again.attempts), countersBefore.REPAIR_COUNT);
    assert.deepEqual(entries.slice(0, before.length), before, "history before the recovery is unchanged");
  });

  it("a candidate changed after the interruption is refused, and a repeated interruption halts again without a model call", async () => {
    const { first } = await interruptedRun();
    const repeat = await runWorkOrder({ root: repoRoot, order: first.order, requester, executorDeps: deps(new ScriptedModelAdapter([])), verificationSandbox: suspendingSandbox(), reverify: true });
    assert.equal(repeat.order.STATUS, "HUMAN_REVIEW_REQUIRED");
    assert.equal(repeat.usage.modelCalls, 0);
    const halted = readLedger(first.ledgerPath).filter((entry) => entry.event === "HALTED").at(-1)!.data as { disposition: string; code: string };
    assert.deepEqual([halted.disposition, halted.code], ["ENVIRONMENT_RECOVERY", "HOST_SUSPENDED"]);
    assert.equal(workOrderCounters(readLedger(first.ledgerPath)).ENVIRONMENT_RECOVERY_COUNT, 1);

    const worktree = first.runs[0]!.worktree!;
    writeFileSync(join(worktree, "src", "format.js"), `${readFileSync(join(worktree, "src", "format.js"), "utf8")}\n// tampered\n`);
    const tampered = await runWorkOrder({ root: repoRoot, order: repeat.order, requester, executorDeps: deps(new ScriptedModelAdapter([])), verificationSandbox: realSandbox, reverify: true });
    assert.equal(tampered.order.STATUS, "HUMAN_REVIEW_REQUIRED");
    assert.equal(tampered.disposition, "POLICY_BLOCK");
    assert.match(tampered.stopReason, /CANDIDATE_CHANGED/);
    assert.equal(tampered.usage.modelCalls, 0);
  });

  it("10. the verification-run and environment-recovery limits are enforced before anything runs", async () => {
    const order = { ...fixtureOrder(), STATUS: "HUMAN_REVIEW_REQUIRED" as WorkOrderStatus };
    const dir = join(repoRoot, "artifacts", "self-dev", order.WORK_ID);
    cleanups.push(async () => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(dir, { recursive: true });
    const ledger = AuditLedger.forWorkOrder(repoRoot, order.WORK_ID, () => AT);
    const patch = { PATCH_ID: "PATCH-P5HLIMITPATCH01", BASE_REVISION: HEAD, BRANCH: "bunty/p5h", FILES_CHANGED: [], patchSha256: sha("limit") };
    ledger.append("EXECUTOR_RUN", { WORK_ID: order.WORK_ID }, { runId: "RUN-P5HLIMITRUN0001", attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0 } });
    ledger.append("PATCH_CREATED", { WORK_ID: order.WORK_ID }, patch);
    for (let index = 0; index < order.TOOL_BUDGET.maxVerificationRuns; index += 1) ledger.append("VERIFIED", { WORK_ID: order.WORK_ID }, { PATCH_ID: patch.PATCH_ID, checks: [] });
    ledger.append("HALTED", { WORK_ID: order.WORK_ID }, { reason: "fixture", disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED" });
    const limited = await runWorkOrder({ root: repoRoot, order, requester, executorDeps: deps(new ScriptedModelAdapter([])), reverify: true });
    assert.match(limited.stopReason, /^VERIFICATION_RUN_LIMIT/);
    assert.equal(limited.usage.modelCalls, 0);
    const events = readLedger(ledger.path).map((entry) => entry.event);
    assert.ok(!events.includes("ENVIRONMENT_RECOVERY_STARTED"), "nothing is started past the limit");
    const halt = readLedger(ledger.path).filter((entry) => entry.event === "HALTED").at(-1)!.data as { code: string };
    assert.equal(halt.code, "VERIFICATION_RUN_LIMIT");
    assert.equal(classifyControllerFailure("VERIFICATION_RUN_LIMIT").CLASS, "ENVIRONMENT");
    assert.equal(MAX_ENVIRONMENT_RECOVERIES, 2);
    const ledgerOf = (pairs: number) => [
      { event: "EXECUTOR_RUN", data: { runId: "RUN-P5HLIMITRUN0001" } },
      { event: "PATCH_CREATED", data: patch },
      ...Array.from({ length: pairs }, () => [{ event: "ENVIRONMENT_RECOVERY_STARTED", data: {} }, { event: "VERIFIED", data: {} }]).flat(),
      { event: "ENVIRONMENT_RECOVERY_STARTED", data: {} },
    ];
    assert.equal(workOrderCounters(ledgerOf(2)).ENVIRONMENT_RECOVERY_COUNT, 2, "a recovery stopped before verifying does not count");
  });
});

describe("DEC-044 governed human verification extension", () => {
  const workId = "WORK-P5HEXTSAMPLE1";
  const patchId = "PATCH-P5HEXTSAMPLE1";
  const head = "a".repeat(40);
  const entry = (seq: number, event: string, ids: Record<string, string>, data: Record<string, unknown>): LedgerEntry => ({
    seq,
    at: AT,
    event,
    ids,
    data,
    prevHash: "0".repeat(64),
    hash: "0".repeat(64),
  });
  const exhausted = (checks: readonly Record<string, unknown>[] = []): LedgerEntry[] => [
    entry(1, "PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchId }, { PATCH_ID: patchId }),
    entry(2, "VERIFIED", { WORK_ID: workId, PATCH_ID: patchId }, { PATCH_ID: patchId, checks }),
    entry(3, "REPAIR_REFUSED", { WORK_ID: workId }, { disposition: "ENVIRONMENT_RECOVERY", code: "VERIFICATION_NOT_RUN" }),
    entry(4, "VERIFIED", { WORK_ID: workId, PATCH_ID: patchId }, { PATCH_ID: patchId, checks }),
    entry(5, "REPAIR_REFUSED", { WORK_ID: workId }, { disposition: "HARNESS_RECOVERY", code: "REGRESSION_HARNESS_FAILURE" }),
    entry(6, "VERIFIED", { WORK_ID: workId, PATCH_ID: patchId }, { PATCH_ID: patchId, checks }),
    entry(7, "REPAIR_REFUSED", { WORK_ID: workId }, { disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED" }),
  ];
  const input = (entries: readonly LedgerEntry[], overrides: Partial<Parameters<typeof validateVerificationExtension>[0]> = {}) => ({
    entries,
    workId,
    patchId,
    status: "HUMAN_REVIEW_REQUIRED",
    actor: HUMAN,
    reason: "authorize one deterministic re-verification after proven environment interruptions",
    head,
    attestationValid: true,
    attestationId: "ATTEST-P5HEXTSAMPLE-1A2B3C4D",
    maxVerificationRuns: 3,
    provenHarnessRecovery: (code: string) => code === "REGRESSION_HARNESS_FAILURE",
    ...overrides,
  });
  const authorized = (entries: readonly LedgerEntry[]): LedgerEntry => entry(entries.length + 1, "VERIFICATION_EXTENSION_AUTHORIZED", { WORK_ID: workId, PATCH_ID: patchId }, {
    HUMAN_ACTOR: HUMAN,
    REASON: "authorize one deterministic re-verification after proven environment interruptions",
    WORK_ID: workId,
    PATCH_ID: patchId,
    PRIOR_RUN_COUNT: 3,
    ALLOWED_ADDITIONAL_RUNS: 1,
    HEAD: head,
    ATTESTATION_ID: "ATTEST-P5HEXTSAMPLE-1A2B3C4D",
    timestamp: AT,
  });

  it("3/3 remains blocked without an extension and a matching authorization permits exactly run 4", () => {
    const base = exhausted();
    assert.equal(verificationExtensionLimit(base, workId, head, 3), 3);
    const checked = validateVerificationExtension(input(base));
    assert.equal(checked.valid, true);
    const withExtension = [...base, authorized(base)];
    assert.equal(verificationExtensionFor(withExtension, workId, head, 3)?.PATCH_ID, patchId);
    assert.equal(verificationExtensionLimit(withExtension, workId, head, 3), 4);
    assert.equal(4 >= verificationExtensionLimit(withExtension, workId, head, 3), true, "run 5 is refused at the exact extended limit");
    assert.deepEqual(base.map((item) => item.event), ["PATCH_CREATED", "VERIFIED", "REPAIR_REFUSED", "VERIFIED", "REPAIR_REFUSED", "VERIFIED", "REPAIR_REFUSED"], "history before authorization remains unchanged");
  });

  it("wrong work or patch, unauthorized actor, stale HEAD and invalid attestation fail closed", () => {
    const base = exhausted();
    assert.equal(validateVerificationExtension(input(base, { workId: "WORK-P5HWRONGWORK1" })).valid, false);
    assert.equal(validateVerificationExtension(input(base, { patchId: "PATCH-P5HWRONGPATCH1" })).valid, false);
    assert.equal(validateVerificationExtension(input(base, { actor: "USR-NOT" })).valid, false);
    assert.equal(verificationExtensionFor([...base, authorized(base)], workId, "b".repeat(40), 3), undefined);
    assert.equal(validateVerificationExtension(input(base, { attestationValid: false })).valid, false);
  });

  it("executed implementation, test or security failure never qualifies as an environment extension", () => {
    const securityFailure = exhausted([{ name: "SECURITY", status: "FAIL", exitCode: 1, timedOut: false }]);
    const testFailure = exhausted([{ name: "FULL_REGRESSION", status: "FAIL", exitCode: 1, timedOut: false, failingTests: ["regression"] }]);
    assert.equal(validateVerificationExtension(input(securityFailure)).valid, false);
    assert.equal(validateVerificationExtension(input(testFailure)).valid, false);
  });

  it("a second authorization is refused and no model call is part of the extension", () => {
    const base = exhausted();
    const first = [...base, authorized(base)];
    const second = [...first, authorized(first)];
    assert.equal(validateVerificationExtension(input(second)).valid, false);
    assert.equal(second.filter((item) => item.event === "VERIFICATION_EXTENSION_AUTHORIZED").length, 2);
    assert.equal(second.some((item) => item.event === "MODEL_REQUEST"), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The mission and the autopilot, on a root shaped like the live CAP-MSN-002 mission (no model, scripted engine).
// ---------------------------------------------------------------------------------------------------------------------
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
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
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;
const patchIdFor = (workId: string) => `PATCH-${sha(workId).slice(0, 18).toUpperCase()}`;

/** The live WORK-43ED shape: verified once, the host slept in the regression, SECURITY never ran, recorded as POLICY_BLOCK. */
const historicalLedger = (workId: string): LedgerEvent[] => {
  const patch = { PATCH_ID: patchIdFor(workId), WORK_ID: workId, BASE_REVISION: HEAD, BRANCH: `bunty/${workId}`, FILES_CHANGED: [], patchSha256: sha(`patch:${workId}`) };
  return [
    ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5HFAKERUN00001", attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0 } }],
    ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, patch],
    ["VERIFIED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, { TEST_RUN_ID: "TRUN-P5HFIXTURE00001", PATCH_ID: patch.PATCH_ID, checks: [
      { name: "TYPECHECK", status: "PASS", exitCode: 0, timedOut: false, durationMs: 40_000, detail: "passed" },
      { name: "FULL_REGRESSION", status: "FAIL", exitCode: 1, timedOut: true, durationMs: TIMEOUT + 4 * HOURS, detail: "tests/h2a-self-development.test.ts timed out" },
      { name: "SECURITY", status: "FAIL", command: "npm run security", detail: "runtime exhausted before this check" },
      { name: "NAMED_TESTS", status: "FAIL", detail: "runtime exhausted before this check" },
    ] }],
    ["REVIEWED", { WORK_ID: workId }, { verdict: "CHANGES_REQUIRED" }],
    ["REPAIR_REFUSED", { WORK_ID: workId }, { rule: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", disposition: "POLICY_BLOCK", code: "SECURITY_CHECK_FAILED", modelCalls: 0 }],
    ["HALTED", { WORK_ID: workId }, { reason: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", disposition: "POLICY_BLOCK", code: "SECURITY_CHECK_FAILED" }],
    ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 1, costUsd: 0.12, status: "HUMAN_REVIEW_REQUIRED" }],
  ];
};

/** The live WORK-F31C shape: preserved patch, then npm SIGTERM in typecheck/build was recorded as a harness failure. */
const sigtermHarnessLedger = (workId: string): LedgerEvent[] => {
  const patch = { PATCH_ID: patchIdFor(workId), WORK_ID: workId, BASE_REVISION: HEAD, BRANCH: `bunty/${workId}`, FILES_CHANGED: [], patchSha256: sha(`patch:${workId}`) };
  return [
    ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5HSIGTERM0001", attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0 } }],
    ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, patch],
    ["CANDIDATE_PRESERVED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, { PATCH_ID: patch.PATCH_ID, patchSha256: patch.patchSha256, runId: "RUN-P5HSIGTERM0001", newPatch: false, modelCalls: 0 }],
    ["VERIFIED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, { TEST_RUN_ID: "TRUN-P5HSIGTERM001", PATCH_ID: patch.PATCH_ID, checks: [
      { name: "TYPECHECK", command: "npm run typecheck", status: "FAIL", exitCode: 1, timedOut: false, durationMs: 30_459, detail: "> bunty-phase-1@0.1.0 typecheck\n> tsc --noEmit\n\nnpm error command failed\nnpm error signal SIGTERM\nnpm error command sh -c tsc --noEmit" },
      { name: "FULL_REGRESSION", command: "npm run build then 53 shard(s)", status: "FAIL", exitCode: 1, timedOut: false, durationMs: 7_786, tests: 0, pass: 0, fail: 0, failingTests: [], detail: "npm run build failed (exit 1); 0 of 53 shards ran; 0 tests in total, attested 662" },
      { name: "SECURITY", status: "PASS", exitCode: 0, timedOut: false, durationMs: 15_164, detail: "passed" },
      { name: "NAMED_TESTS", status: "PASS", exitCode: 0, timedOut: false, durationMs: 2_155, detail: "passed" },
    ] }],
    ["REVIEWED", { WORK_ID: workId }, { verdict: "CHANGES_REQUIRED" }],
    ["REPAIR_REFUSED", { WORK_ID: workId }, { rule: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", disposition: "HARNESS_RECOVERY", code: "REGRESSION_HARNESS_FAILURE", modelCalls: 0 }],
    ["HALTED", { WORK_ID: workId }, { reason: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", disposition: "HARNESS_RECOVERY", code: "REGRESSION_HARNESS_FAILURE" }],
    ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0, status: "HUMAN_REVIEW_REQUIRED" }],
  ];
};

/** A DEC-036 engine stop: the engine itself recorded the interruption. */
const engineInterruptedLedger = (workId: string): LedgerEvent[] => [
  ...historicalLedger(workId).slice(0, 4),
  ["REPAIR_REFUSED", { WORK_ID: workId }, { rule: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED", modelCalls: 0 }],
  ["HALTED", { WORK_ID: workId }, { reason: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED" }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 1, costUsd: 0.12, status: "HUMAN_REVIEW_REQUIRED" }],
];

async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for environment recovery.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5h"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5h-"));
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

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5H-FIXTURE" };
const BLOCKED_RESOURCES = { status: "ENVIRONMENT_RESOURCE_BLOCKED" as const, issues: ["free memory 0.4 GB is below 2 GB"] };

interface FakeOptions {
  readonly runLedger: (workId: string) => LedgerEvent[];
  /** Outcome of each re-verification, in order: PASS reaches PROPOSED; SUSPENDED is interrupted again. */
  readonly reverify?: readonly ("PASS" | "SUSPENDED")[];
  /** Resource readings from the first call after the run onward. */
  readonly resourcesAfterRun?: () => boolean;
}

function fakeOps(root: string, closure: ReadonlyMap<string, string>, options: FakeOptions) {
  const calls: string[] = [];
  const reverified: string[] = [];
  const outcomes = [...(options.reverify ?? ["PASS"])];
  let plans = 0;
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => (calls.includes("run") && options.resourcesAfterRun && !options.resourcesAfterRun() ? BLOCKED_RESOURCES : { status: "OK", issues: [] }),
    attestation: async () => VALID,
    attest: async () => ({ status: "PASS", attestationId: "ATTEST-P5H-FRESH", failures: [] }),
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
      return { status: "HUMAN_REVIEW_REQUIRED", stopReason: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", modelCalls: 1, environmentBlocked: false };
    },
    replay: async () => {
      throw new Error("stale-base replay is not reached in these tests");
    },
    reverify: async (workId) => {
      calls.push("reverify");
      const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">));
      const patch = entries.filter((entry) => entry.event === "PATCH_CREATED").at(-1)!.data as { PATCH_ID: string };
      reverified.push(`${workId}:${patch.PATCH_ID}`);
      const outcome = outcomes.shift() ?? "PASS";
      const started: LedgerEvent = ["ENVIRONMENT_RECOVERY_STARTED", { WORK_ID: workId, PATCH_ID: patch.PATCH_ID }, { code: "HOST_SUSPENDED", modelCalls: 0 }];
      if (outcome === "PASS") {
        writeOrder(root, readOrder(root, workId), "PROPOSED", [started, ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patch.PATCH_ID, checks: [], passed: true }], ["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }], ["PROPOSED", { WORK_ID: workId }, {}], ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0 }]]);
        return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
      }
      writeOrder(root, readOrder(root, workId), "HUMAN_REVIEW_REQUIRED", [started, ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patch.PATCH_ID, checks: [] }], ["HALTED", { WORK_ID: workId }, { reason: "fixture", disposition: "ENVIRONMENT_RECOVERY", code: "HOST_SUSPENDED" }], ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0 }]]);
      return { status: "HUMAN_REVIEW_REQUIRED", stopReason: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", modelCalls: 0, environmentBlocked: false, disposition: "ENVIRONMENT_RECOVERY" };
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in these tests");
    },
  };
  return { ops, calls, reverified };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });
const registerReverify = (root: string, workId: string, patchId: string, extra: Partial<HarnessRemediation> = {}) =>
  writeFileSync(join(root, "docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json"), JSON.stringify({ SCHEMA: "BUNTY_HARNESS_REMEDIATIONS_V1", REMEDIATIONS: [{ REMEDIATION_ID: "REM-HARNESS-902", DECISION: "DEC-036", CODE: "HOST_SUSPENDED", ACTION: "REVERIFY_PRESERVED_CANDIDATE", WORK_IDS: [workId], PATCH_ID: patchId, REQUIRES_HARNESS_VERSION: 3, SUMMARY: "fixture remediation", ...extra }] }));

function remediationEvidenceFixture(remediation: HarnessRemediation) {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5h-remediation-evidence-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=BUNTY p5h", "-c", "user.email=p5h@bunty.local", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", windowsHide: true }).trim();
  git("init", "-q");
  writeFileSync(join(root, "fixture.txt"), "p5h remediation evidence fixture\n");
  git("add", "fixture.txt");
  git("commit", "-q", "-m", "p5h remediation evidence fixture");
  const commit = git("rev-parse", "HEAD");
  const projectId = "PRJ-PHASE1000";
  const attestationId = `ATTEST-${commit.slice(0, 12).toUpperCase()}-${sha("p5h-remediation-attestation").slice(0, 8).toUpperCase()}`;
  const body = { attestationId, projectId, revision: commit, status: "PASS", failures: [], totals: { tests: 1, shards: 1, fail: 0 } };
  const attestation = { ...body, bodySha256: sha(JSON.stringify(body)) };
  const attestations = join(root, "artifacts", "self-dev", "attestations");
  mkdirSync(attestations, { recursive: true });
  writeFileSync(join(attestations, `${projectId}-${commit}.json`), JSON.stringify(attestation));
  writeFileSync(join(attestations, "ledger.jsonl"), `${JSON.stringify({ event: "ATTESTED", data: { attestationId, projectId, revision: commit, bodySha256: attestation.bodySha256 } })}\n`);
  return {
    root,
    remediation: { ...remediation, REMEDIATION_COMMIT: commit, BASELINE_ATTESTATION_ID: attestationId, BASELINE_ATTESTATION_PROJECT: projectId },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

describe("DEC-036 autopilot: environment recovery keeps the work order and the patch", () => {
  it("15. the autopilot resumes the same work order and re-verifies the same patch, then stops at the human review gate", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls, reverified } = fakeOps(root, closure, { runLedger: engineInterruptedLedger });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    assert.equal(result.gate, "WORK_ORDER_DECISION");
    assert.deepEqual(calls, ["plan", "run", "reverify"], "no re-plan, no new work order, no second model run");
    const mission = current(root);
    assert.deepEqual(validateMission(mission), []);
    const workId = mission.SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    assert.deepEqual(reverified, [`${workId}:${patchIdFor(workId)}`], "the same work order and the same patch");
    assert.equal(readOrder(root, workId).STATUS, "PROPOSED");
    assert.equal(result.modelCalls, 1, "only the original run's call; the re-verification made none");
    const recovery = mission.ENVIRONMENT_RECOVERIES?.[0];
    assert.deepEqual([recovery?.WORK_ID, recovery?.PATCH_ID, recovery?.CODE, recovery?.RECOVERED_BY, recovery?.DECISION], [workId, patchIdFor(workId), "HOST_SUSPENDED", HUMAN, "DEC-036"]);
    assert.equal(mission.APPROVED_BY, HUMAN, "the human approval is kept");
    assert.ok(result.messages.includes(operatorMessages.reverifying()), result.messages.join("\n"));
    assert.ok(result.evidence.some((line) => line === `PRESERVED_PATCH: ${patchIdFor(workId)}`), result.evidence.join("\n"));
    assert.ok(new MissionStore(root, "PRJ-BUNTY").history().some((entry) => entry.event === "ENVIRONMENT_RECOVERY_RECORDED"));
  });

  it("16. a restart keeps the recorded recovery: resources blocked before re-verifying, the next run resumes it once", async () => {
    const { root, closure } = await liveLikeRoot();
    let resourcesOk = false;
    const { ops, calls, reverified } = fakeOps(root, closure, { runLedger: engineInterruptedLedger, resourcesAfterRun: () => resourcesOk });
    const first = await autopilot(root, ops);
    assert.equal(first.outcome, "ENVIRONMENT_BLOCKED", first.messages.join("\n"));
    assert.equal(first.exitCode, 3);
    assert.deepEqual(calls, ["plan", "run"]);
    const workId = current(root).SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    assert.equal(first.checkpoint?.CURRENT_WORK_ID, workId, "the checkpoint keeps the work order");
    assert.equal(pendingEnvironmentRecovery(root, current(root))?.WORK_ID, workId, "the recovery stays pending");
    assert.equal(current(root).STATUS, "RUNNING", "a pending recovery is not re-blocked");

    resourcesOk = true;
    const second = await autopilot(root, ops);
    assert.equal(second.outcome, "HUMAN_GATE", second.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run", "reverify"]);
    assert.deepEqual(reverified, [`${workId}:${patchIdFor(workId)}`]);
    assert.equal(current(root).ENVIRONMENT_RECOVERIES?.length, 1, "the recovery is recorded once, not again after the restart");
    assert.equal(new MissionStore(root, "PRJ-BUNTY").history().filter((entry) => entry.event === "ENVIRONMENT_RECOVERY_RECORDED").length, 1);
  });

  it("anti-thrashing: a repeated interruption stops the run with the work saved; the limit then needs a human", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { runLedger: engineInterruptedLedger, reverify: ["SUSPENDED", "SUSPENDED"] });
    const first = await autopilot(root, ops);
    assert.equal(first.outcome, "ENVIRONMENT_BLOCKED", first.messages.join("\n"));
    assert.equal(first.messages.at(-1), operatorMessages.environmentRepeated());
    assert.deepEqual(calls, ["plan", "run", "reverify"]);
    const second = await autopilot(root, ops);
    assert.equal(second.outcome, "BLOCKED", second.messages.join("\n"));
    assert.equal(second.gate, "HUMAN_DECISION");
    assert.ok(second.messages.includes(operatorMessages.environmentRepeated()));
    assert.ok(second.evidence.includes("FAILURE_CODE: ENVIRONMENT_RECOVERY_EXHAUSTED"), second.evidence.join("\n"));
    const third = await autopilot(root, ops);
    assert.equal(third.outcome, "BLOCKED", "the limit stays a human decision");
    assert.deepEqual(calls, ["plan", "run", "reverify", "reverify"], "at most MAX_ENVIRONMENT_RECOVERIES re-verifications, never a model run");
    assert.equal(current(root).ENVIRONMENT_RECOVERIES?.length, MAX_ENVIRONMENT_RECOVERIES);
    assert.deepEqual(validateMission(current(root)), []);
  });

  it("the WORK-43ED shape: recovered only with a registered remediation AND ledger proof; old incident kept, new one linked", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { runLedger: historicalLedger });
    const first = await autopilot(root, ops);
    assert.equal(first.outcome, "BLOCKED", "unregistered: a human decides");
    assert.deepEqual(calls, ["plan", "run"]);
    const blocked = current(root);
    const workId = blocked.SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    const priorIncident = blocked.INCIDENT_IDS.at(-1)!;
    const registry = new IncidentRegistry(root, "PRJ-BUNTY" as BuntyId<"PRJ">);
    const incidentLedger = join(root, "artifacts", "phase5", "PRJ-BUNTY", "incidents.jsonl");
    const priorEntries = registry.failures().filter((item) => item.INCIDENT_ID === priorIncident);
    const incidentsBefore = readFileSync(incidentLedger, "utf8");

    registerReverify(root, workId, "PATCH-P5HOTHERPATCH01");
    assert.ok("reason" in environmentRecoveryEligibility(root, blocked), "a remediation for another patch does not apply");
    registerReverify(root, workId, patchIdFor(workId), { ACTION: "SLICE_RETRY" });
    assert.equal(reverifyRemediations(loadHarnessRemediations(root)).length, 0, "a SLICE_RETRY entry never permits a re-verification");

    registerReverify(root, workId, patchIdFor(workId), { PRIOR_INCIDENT_ID: priorIncident });
    const second = await autopilot(root, ops);
    assert.equal(second.outcome, "HUMAN_GATE", second.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run", "reverify"]);
    const mission = current(root);
    const recovery = mission.ENVIRONMENT_RECOVERIES![0]!;
    assert.deepEqual([recovery.REMEDIATION_ID, recovery.PRIOR_INCIDENT_ID, recovery.PATCH_ID], ["REM-HARNESS-902", priorIncident, patchIdFor(workId)]);
    assert.ok(readFileSync(incidentLedger, "utf8").startsWith(incidentsBefore), "the incident history is append-only");
    assert.deepEqual(new IncidentRegistry(root, "PRJ-BUNTY" as BuntyId<"PRJ">).failures().filter((item) => item.INCIDENT_ID === priorIncident), priorEntries, "the historical incident is unchanged");
    const linked = new IncidentRegistry(root, "PRJ-BUNTY" as BuntyId<"PRJ">).failures().find((item) => item.INCIDENT_ID === recovery.INCIDENT_ID)!;
    assert.deepEqual([linked.CLASS, linked.ROOT_CAUSE_STATUS, linked.REMEDIATION_ID, linked.FAILURE_CODE], ["ENVIRONMENT", "PROVEN", "REM-HARNESS-902", "HOST_SUSPENDED"]);
    assert.deepEqual(linked.RELATED_FAILURES, priorEntries.map((item) => item.ERROR_ID));
    assert.equal(readOrder(root, workId).STATUS, "PROPOSED");
    assert.equal(verifyLedger(readLedger(ledgerPath(root, workId))).valid, true);
  });

  it("the historical proof needs both a stalled check and a check that never ran; secret refusals are never recovered", () => {
    const workId = "WORK-P5HHISTORIC0001";
    const entries = historicalLedger(workId).map(([event, , data]) => ({ event, data }));
    const remediation: HarnessRemediation = { REMEDIATION_ID: "REM-HARNESS-903", DECISION: "DEC-036", CODE: "HOST_SUSPENDED", ACTION: "REVERIFY_PRESERVED_CANDIDATE", WORK_IDS: [workId], PATCH_ID: patchIdFor(workId), REQUIRES_HARNESS_VERSION: EXECUTOR_RETRY_GATE_VERSION, SUMMARY: "fixture" };
    const ok = preservedCandidateFor({ workId, status: "HUMAN_REVIEW_REQUIRED", entries, remediations: [remediation], commandTimeoutMs: TIMEOUT });
    assert.ok(!("reason" in ok), JSON.stringify(ok));
    assert.equal(ok.code, "HOST_SUSPENDED");
    assert.equal(ok.interruption?.CODE, "HOST_SUSPENDED");
    const verified = entries.find((entry) => entry.event === "VERIFIED")!.data as { checks: { name: string; durationMs?: number }[] };
    const shortened = { checks: verified.checks.map((item) => (item.name === "FULL_REGRESSION" ? { ...item, durationMs: TIMEOUT + 1_000 } : item)) };
    assert.equal(detectHistoricalSuspension(shortened, TIMEOUT), null, "an ordinary timeout is no proof of a suspend");
    assert.equal(detectHistoricalSuspension({ checks: verified.checks.filter((item) => item.name !== "SECURITY" && item.name !== "NAMED_TESTS") }, TIMEOUT), null);
    assert.ok("reason" in preservedCandidateFor({ workId, status: "HUMAN_REVIEW_REQUIRED", entries, remediations: [], commandTimeoutMs: TIMEOUT }));
    assert.ok("reason" in preservedCandidateFor({ workId, status: "PROPOSED", entries, remediations: [remediation], commandTimeoutMs: TIMEOUT }));
    const secret = [...entries, { event: "PATCH_REFUSED", data: { status: "REJECTED_SECRET_CONTENT", redactions: ["OPENROUTER_API_KEY"] } }];
    const refused = preservedCandidateFor({ workId, status: "HUMAN_REVIEW_REQUIRED", entries: secret, remediations: [remediation], commandTimeoutMs: TIMEOUT });
    assert.ok("reason" in refused && /security event/.test(refused.reason));
  });

  it("a registered SIGTERM harness remediation reuses the preserved patch with 0 model calls", () => {
    const workId = "WORK-P5HSIGTERM0001";
    const entries = sigtermHarnessLedger(workId).map(([event, , data]) => ({ event, data }));
    const remediation: HarnessRemediation = { REMEDIATION_ID: "REM-HARNESS-904", DECISION: "DEC-036", CODE: "REGRESSION_HARNESS_FAILURE", ACTION: "REVERIFY_PRESERVED_CANDIDATE", WORK_IDS: [workId], PATCH_ID: patchIdFor(workId), REQUIRES_HARNESS_VERSION: EXECUTOR_RETRY_GATE_VERSION, SUMMARY: "fixture" };
    assert.ok("reason" in preservedCandidateFor({ workId, status: "HUMAN_REVIEW_REQUIRED", entries, remediations: [], commandTimeoutMs: TIMEOUT }), "unresolved harness failure stays blocked");
    const ok = preservedCandidateFor({ workId, status: "HUMAN_REVIEW_REQUIRED", entries, remediations: [remediation], commandTimeoutMs: TIMEOUT });
    assert.ok(!("reason" in ok), JSON.stringify(ok));
    assert.deepEqual([ok.changePackage.WORK_ID, ok.changePackage.PATCH_ID, ok.code, ok.remediationId, ok.interruption?.CODE], [workId, patchIdFor(workId), "REGRESSION_HARNESS_FAILURE", "REM-HARNESS-904", "VERIFICATION_INTERRUPTED"]);
    assert.equal(workOrderCounters(entries).MODEL_CALLS, 0);
    const recoveredTwiceForAnotherSignature = [
      ...entries,
      { event: "ENVIRONMENT_RECOVERY_STARTED", data: { code: "VERIFICATION_NOT_RUN" } },
      { event: "VERIFIED", data: { PATCH_ID: patchIdFor(workId) } },
      { event: "ENVIRONMENT_RECOVERY_STARTED", data: { code: "VERIFICATION_NOT_RUN" } },
      { event: "VERIFIED", data: { PATCH_ID: patchIdFor(workId) } },
    ];
    assert.equal(workOrderCounters(recoveredTwiceForAnotherSignature).ENVIRONMENT_RECOVERY_COUNT, 2);
    assert.equal(environmentRecoveryCountFor(recoveredTwiceForAnotherSignature, "REGRESSION_HARNESS_FAILURE", remediation.REMEDIATION_ID), 0, "anti-thrashing is per proven recovery signature");
    const wrong = preservedCandidateFor({ workId, status: "HUMAN_REVIEW_REQUIRED", entries, remediations: [{ ...remediation, PATCH_ID: "PATCH-P5HWRONGPATCH1" }], commandTimeoutMs: TIMEOUT });
    assert.ok("reason" in wrong && /not PATCH/.test(wrong.reason));
  });

  it("the live registry preserves governed remediation shape; registry and p5h paths are protected", () => {
    const live = loadHarnessRemediations(repoRoot).find((item) => item.REMEDIATION_ID === "REM-HARNESS-002")!;
    assert.deepEqual([live.ACTION, live.CODE, live.DECISION], ["REVERIFY_PRESERVED_CANDIDATE", "HOST_SUSPENDED", "DEC-036"]);
    assert.equal(live.WORK_IDS.length, 1);
    assert.match(live.WORK_IDS[0]!, /^WORK-[A-Z0-9]+$/);
    assert.match(live.PATCH_ID!, /^PATCH-[A-Z0-9]+$/);
    assert.match(live.PRIOR_INCIDENT_ID!, /^INC-[A-Z0-9]+$/);
    assert.equal(live.REQUIRES_HARNESS_VERSION, EXECUTOR_RETRY_GATE_VERSION);
    const sigterm = loadHarnessRemediations(repoRoot).find((item) => item.REMEDIATION_ID === "REM-HARNESS-003")!;
    assert.deepEqual([sigterm.ACTION, sigterm.CODE, sigterm.WORK_IDS, sigterm.PATCH_ID, sigterm.PRIOR_INCIDENT_ID, sigterm.REMEDIATION_COMMIT, sigterm.BASELINE_ATTESTATION_ID], ["REVERIFY_PRESERVED_CANDIDATE", "REGRESSION_HARNESS_FAILURE", ["WORK-F31C7606845F02AD72"], "PATCH-538D18F55F17E8CFEB", "INC-FB557B5F1BB9693473", "5221ebf5b00f67e6ceb6fc0f51c9b9aa2f861b6a", "ATTEST-5221EBF5B00F-432B8D24"]);
    const evidence = remediationEvidenceFixture(sigterm);
    try {
      assert.deepEqual(remediationEvidenceIssues(evidence.root, evidence.remediation), []);
      assert.ok(reverifyRemediations([evidence.remediation], evidence.root).some((item) => item.REMEDIATION_ID === "REM-HARNESS-003"));
      assert.equal(reverifyRemediations([{ ...evidence.remediation, BASELINE_ATTESTATION_ID: `${evidence.remediation.BASELINE_ATTESTATION_ID!.slice(0, -8)}DEADBEEF` }], evidence.root).length, 0, "mismatched attestation evidence fails closed");
      assert.equal(reverifyRemediations([{ ...evidence.remediation, REMEDIATION_COMMIT: "0".repeat(40), BASELINE_ATTESTATION_ID: "ATTEST-000000000000-DEADBEEF" }], evidence.root).length, 0, "stale or missing remediation commit fails closed");
    } finally {
      evidence.cleanup();
    }
    assert.equal(protectedMatch("tests/p5h-environment-recovery.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5H");
    assert.equal(protectedMatch("docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json")?.ruleId, "GATE-HARNESS-REMEDIATIONS");
    assert.equal(protectedMatch("services/self-development/src/phase5/harness-remediations.ts")?.ruleId, "SELF-DEV");
    const attempts = recordAttempt(createAttemptLedger(fixtureOrder(), { repairs: 1, modelCalls: 2 }), { executorOutcome: "PARTIAL", changedLines: "", failureSignatures: [], rootCause: "fixture", boundaryDenied: false, modelCalls: 0 });
    assert.equal(repairsUsed(attempts), 1, "a re-verification carries earlier repairs and adds none");
    assert.ok(existsSync(join(repoRoot, "services/self-development/src/environment-recovery.ts")));
  });
});
