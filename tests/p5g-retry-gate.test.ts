import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/bunty-core.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import {
  LocalProcessTestSandbox,
  engineeringProjects,
  removeRunWorktree,
  resolveEngineeringProject,
  runEngineeringMission,
  runGit,
  type ExecutorInput,
  type ExecutorResult,
} from "../services/engineering-executor/src/index.js";
import { MAX_FORMAT_RETRIES, featureMaxTokens, isTruncated } from "../services/engineering-executor/src/budget.js";
import { assessNextAttempt, createAttemptLedger, executorBudgetFor, recordAttempt, repairsUsed, type AttemptRecord } from "../services/self-development/src/anti-thrashing.js";
import { AuditLedger, ledgerPath, readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { runWorkOrder } from "../services/self-development/src/orchestrator.js";
import { protectedMatch, protectedDependencyClosure } from "../services/self-development/src/protected-boundary.js";
import { EXECUTOR_RETRY_GATE_VERSION, classifyNoCandidate, classifyReviewedCandidate, repairEvidenceIssues, type AttemptClassification } from "../services/self-development/src/repair-gate.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { evaluateRootCause } from "../services/self-development/src/root-cause.js";
import type { VerificationResult } from "../services/self-development/src/verification.js";
import type { ChangeReview } from "../services/self-development/src/change-review.js";
import { WORK_ORDER_LIMITS, createWorkOrder, type WorkOrder, type WorkOrderDraft, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  CONTROLLER_FAILURE_MAP,
  MissionStore,
  classifyControllerFailure,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  harnessHaltCode,
  linkMissionWork,
  loadHarnessRemediations,
  runAutopilot,
  sliceRetryEligibility,
  transitionMission,
  validateMission,
  type AttestationFact,
  type AutopilotOps,
  type HarnessRetriedWork,
  type Mission,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5GTESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-08T00:00:00.000Z";
const HEAD = "b".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const fileSha = (path: string) => sha(readFileSync(path, "utf8"));
const principal = createDevelopmentPrincipal({ roles: ["DEVELOPER", "REVIEWER"] });
const requester: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER", sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId: "ORG-SELFDEVTENANT" as BuntyId<"ORG">, projectIds: ["PRJ-FIXTURECLEAN0"] } };
const cleanProject = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
const sandbox = new LocalProcessTestSandbox();
const createdRuns: BuntyId<"RUN">[] = [];

after(async () => {
  const project = resolveEngineeringProject(cleanProject, principal, repoRoot);
  for (const runId of createdRuns) {
    try {
      await removeRunWorktree(project, runId, repoRoot);
    } catch {
      // best effort cleanup
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Fixture: the clean project's formatPercent feature (real tests, scripted model).
// ---------------------------------------------------------------------------------------------------------------------
const featureGoal = "Add a formatPercent helper to the format module that formats a ratio as a percentage string.";
const formatAnchor = 'export function formatPrice(amount, currency = "USD") {';
const percentHelper = (name = "formatPercent") => `export function ${name}(ratio) {\n  return \`\${Math.round(ratio * 100)}%\`;\n}\n\n`;
const percentTest = [
  'import assert from "node:assert/strict";',
  'import { test } from "node:test";',
  'import { formatPercent } from "../src/format.js";',
  "",
  'test("AC-01 formats a ratio as a percentage string", () => {',
  '  assert.equal(formatPercent(0.125), "13%");',
  "});",
  "",
  'test("AC-02 formatPercent of one half returns 50%", () => {',
  '  assert.equal(formatPercent(0.5), "50%");',
  "});",
  "",
].join("\n");

function proposal(options: { testPath?: string; edits?: readonly { file: string; search: string; replace: string }[]; newFiles?: readonly { path: string; content: string }[] } = {}): string {
  const testPath = options.testPath ?? "test/format-percent.test.js";
  return JSON.stringify({
    plan: {
      summary: "Add formatPercent next to formatPrice with focused tests.",
      currentBehavior: "src/format.js only exports formatPrice.",
      gap: "No helper turns a ratio into a percentage string.",
      gapKnown: true,
      tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: [testPath] }],
      expectedFiles: 2,
      expectedChangedLines: 16,
      criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }],
    },
    edits: (options.edits ?? [{ file: "src/format.js", search: formatAnchor, replace: `${percentHelper()}${formatAnchor}` }]).map((edit) => ({ ...edit, reason: "Scripted edit." })),
    newFiles: (options.newFiles ?? [{ path: testPath, content: percentTest }]).map((file) => ({ ...file, reason: "Scripted test." })),
  });
}

const fixtureOrder = (overrides: Partial<WorkOrderDraft> = {}) =>
  createWorkOrder({
    goal: featureGoal,
    requester: "USR-HUMANREQUESTER",
    projectId: cleanProject,
    acceptanceCriteria: ["formatPercent of one half returns 50%"],
    allowedScope: ["src/format.js", "test/format-percent.test.js"],
    maxFiles: 2,
    testRequirements: ["formats a ratio as a percentage string", "returns 50%"],
    createdAt: new Date(Date.parse(AT) + Math.floor(Math.random() * 1e9)).toISOString(),
    ...overrides,
  });

async function cleanupRun(result: { order: { WORK_ID: BuntyId<"WORK"> }; runs: readonly { runId: BuntyId<"RUN"> }[] }) {
  const project = engineeringProjects(repoRoot).find((item) => item.id === cleanProject);
  assert.ok(project);
  for (const run of result.runs) await removeRunWorktree(project, run.runId, repoRoot);
  rmSync(join(repoRoot, "artifacts", "self-dev", result.order.WORK_ID), { recursive: true, force: true });
}

function newRun(): ExecutorInput {
  const key = randomBytes(6).toString("hex").toUpperCase();
  const runId = `RUN-PFIVEG${key}` as BuntyId<"RUN">;
  createdRuns.push(runId);
  return {
    principal,
    projectId: cleanProject,
    runId,
    traceId: `TRACE-PFIVEG${key}` as BuntyId<"TRACE">,
    approval: { id: `APP-PFIVEG${key}` as BuntyId<"APP">, state: "GRANTED", actionClass: "REVERSIBLE_WRITE", scope: cleanProject, projectId: cleanProject, runId },
    goal: featureGoal,
    restrictions: ["Smallest safe change"],
    root: repoRoot,
  };
}

const worktreeFile = (runId: string, path: string) => {
  const file = join(repoRoot, "artifacts", "executor", "worktrees", runId, path);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
};

// ---------------------------------------------------------------------------------------------------------------------
// Synthetic verification / review evidence for the gate itself.
// ---------------------------------------------------------------------------------------------------------------------
type Check = VerificationResult["checks"][number];
const passCheck = (name: string): Check => ({ name, status: "PASS", detail: `${name} ok` }) as Check;

function verification(overrides: { checks?: Partial<Record<string, Partial<Check>>>; missing?: readonly string[] } = {}): VerificationResult {
  const names = ["TYPECHECK", "NAMED_TESTS", "ACCEPTANCE_EVIDENCE", "FULL_REGRESSION", "SECURITY"];
  const checks = names.map((name) => ({ ...passCheck(name), ...(overrides.checks?.[name] ?? {}) }) as Check);
  return { TEST_RUN_ID: "TEST-P5GFIXTURE001", passed: checks.every((check) => check.status === "PASS"), checks, namedTests: { missing: [...(overrides.missing ?? [])] } } as unknown as VerificationResult;
}

function review(failing: readonly { id: string; onFail?: "REJECT" | "CHANGES_REQUIRED"; detail?: string }[] = []): ChangeReview {
  const checks = failing.map((item) => ({ id: item.id, passed: false, onFail: item.onFail ?? "CHANGES_REQUIRED", detail: item.detail ?? `${item.id} finding` }));
  return { REVIEW_ID: "REVIEW-P5GFIXTURE01", verdict: failing.length === 0 ? "PASS" : failing.some((item) => item.onFail === "REJECT") ? "REJECT" : "CHANGES_REQUIRED", checks } as unknown as ChangeReview;
}

/** The executor result of WORK-7B attempt 1: VERIFIED, with the informational TARGETED-regression criterion NOT_MET. */
const verifiedWithRegressionMetadata = {
  outcome: "VERIFIED",
  problemFound: "",
  budget: { modelCalls: 2, retries: 0, inputTokens: 1, outputTokens: 1, costUsd: 0, elapsedMs: 1, limits: { maxModelCalls: 6, maxRetries: 2, maxRuntimeMs: 1 } },
  acceptance: { criteria: [{ id: "AC-06", verification: "FULL_REGRESSION", status: "NOT_MET", evidence: "TARGETED regression only; the complete regression must be run by the caller" }] },
} as unknown as ExecutorResult;

const asAttempt = (classification: AttemptClassification, overrides: Partial<AttemptRecord> = {}): Omit<AttemptRecord, "attempt"> => ({
  executorOutcome: "PARTIAL",
  changedLines: `+line ${Math.random()}`,
  failureSignatures: [classification.code],
  rootCause: classification.reason,
  boundaryDenied: false,
  modelCalls: 1,
  executorRetries: 0,
  disposition: classification.disposition,
  dispositionCode: classification.code,
  ...(classification.evidence ? { repairEvidence: classification.evidence } : {}),
  ...overrides,
});

describe("DEC-035 retry gate: classification", () => {
  it("REGRESSION metadata from a targeted executor run never triggers a model repair (exact WORK-7B attempt-1 shape)", () => {
    const gate = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification(), review: review() });
    assert.equal(gate.disposition, "VERIFICATION_CONTINUE");
    assert.equal(gate.evidence, undefined);
    const ledger = recordAttempt(createAttemptLedger(fixtureOrder()), asAttempt(gate));
    const decision = assessNextAttempt(ledger);
    assert.equal(decision.decision, "STOP");
    assert.match(decision.reason, /NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE/);
  });

  it("a real acceptance-criterion failure permits a repair with FAILED_ACS and complete evidence", () => {
    const gate = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification({ checks: { NAMED_TESTS: { status: "FAIL", detail: "missing AC-02", failingTests: ["AC-02 formatPercent of one half returns 50%"] } }, missing: ["AC-02 formatPercent of one half returns 50%"] }), review: review([{ id: "VERIFICATION" }]) });
    assert.equal(gate.disposition, "IMPLEMENTATION_REPAIR_REQUIRED");
    assert.deepEqual(gate.evidence?.FAILED_ACS, ["AC-02"]);
    assert.deepEqual(repairEvidenceIssues(gate.evidence), []);
    for (const field of ["REPAIR_REASON", "FAILURE_CLASS", "FAILED_ACS", "FAILED_TESTS", "EVIDENCE", "WHY_MODEL_CAN_HELP"] as const) assert.ok(gate.evidence && field in gate.evidence, field);
    assert.equal(assessNextAttempt(recordAttempt(createAttemptLedger(fixtureOrder()), asAttempt(gate))).decision, "CONTINUE");
  });

  it("a patch-induced full-regression failure is classified REGRESSION_INDUCED with the failing tests and may be repaired", () => {
    const gate = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification({ checks: { FULL_REGRESSION: { status: "FAIL", exitCode: 1, failingTests: ["formatPrice keeps two decimals"], detail: "1 new failure" } } }), review: review([{ id: "FULL_REGRESSION" }]) });
    assert.equal(gate.disposition, "IMPLEMENTATION_REPAIR_REQUIRED");
    assert.equal(gate.evidence?.FAILURE_CLASS, "REGRESSION_INDUCED");
    assert.deepEqual(gate.evidence?.FAILED_TESTS, ["formatPrice keeps two decimals"]);
  });

  it("harness and environment failures get no blind repair", () => {
    const timedOut = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification({ checks: { FULL_REGRESSION: { status: "FAIL", timedOut: true, failingTests: [] } } }), review: review([{ id: "FULL_REGRESSION" }]) });
    const noNames = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification({ checks: { FULL_REGRESSION: { status: "FAIL", exitCode: 1, failingTests: [] } } }), review: review([{ id: "FULL_REGRESSION" }]) });
    const crashed = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification({ checks: { TYPECHECK: { status: "FAIL", exitCode: null } } }), review: review([{ id: "VERIFICATION" }]) });
    for (const gate of [timedOut, noNames, crashed]) {
      assert.equal(gate.disposition, "HARNESS_RECOVERY", gate.code);
      assert.equal(gate.evidence, undefined);
      assert.equal(assessNextAttempt(recordAttempt(createAttemptLedger(fixtureOrder()), asAttempt(gate))).decision, "STOP");
    }
    const exhausted = classifyNoCandidate({ ...verifiedWithRegressionMetadata, outcome: "BUDGET_EXHAUSTED" } as ExecutorResult, { status: "EMPTY", reason: "no changes", redactions: [] } as never);
    assert.deepEqual([exhausted.disposition, exhausted.code], ["HARNESS_RECOVERY", "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE"]);
    const reverted = evaluateRootCause([{ attempt: 1, candidateSha256: "a".repeat(64), files: [{ path: "src/format.js", created: false, changedLines: 3, content: "x" }], outcome: "FOCUSED_TEST_FAILED", reverted: true }]);
    const withoutSurvivor = classifyNoCandidate({ ...verifiedWithRegressionMetadata, outcome: "BUDGET_EXHAUSTED" } as ExecutorResult, { status: "EMPTY", reason: "no changes", redactions: [] } as never, undefined, reverted);
    assert.deepEqual([withoutSurvivor.disposition, withoutSurvivor.code], ["HUMAN_DECISION", "NO_SURVIVING_PATCH"], "a reverted candidate is never reported as 'without candidate'");
    const environment = classifyNoCandidate({ ...verifiedWithRegressionMetadata, outcome: "INCONCLUSIVE", stop: { class: "ENVIRONMENT", code: "DOCKER_UNAVAILABLE", detail: "no docker" } } as ExecutorResult);
    assert.equal(environment.disposition, "ENVIRONMENT_RECOVERY");
    const secret = classifyNoCandidate(verifiedWithRegressionMetadata, { status: "REJECTED_SECRET_CONTENT", reason: "secret", redactions: ["KEY"] } as never);
    assert.equal(secret.disposition, "POLICY_BLOCK");
  });

  it("a DUPLICATE_ARCHITECTURE review finding is a concrete, repairable finding; unknown findings stop for a human", () => {
    const duplicate = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification(), review: review([{ id: "DUPLICATE_ARCHITECTURE", detail: "transitionMission already exists in mission-contract.ts" }]) });
    assert.equal(duplicate.disposition, "IMPLEMENTATION_REPAIR_REQUIRED");
    assert.equal(duplicate.evidence?.FAILURE_CLASS, "REVIEW_FINDING");
    assert.match(duplicate.evidence!.EVIDENCE[0]!, /transitionMission/);
    const unknown = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification(), review: review([{ id: "PROTECTED_PATHS" }]) });
    assert.equal(unknown.disposition, "HUMAN_DECISION");
    const rejected = classifyReviewedCandidate({ result: verifiedWithRegressionMetadata, verification: verification(), review: review([{ id: "SECURITY", onFail: "REJECT" }]) });
    assert.equal(rejected.disposition, "POLICY_BLOCK");
  });
});

describe("DEC-035 retry accounting and limits", () => {
  it("counts actual repairs only and passes the remaining repair budget to the executor; limits are unchanged", () => {
    const order = fixtureOrder({ maxRepairAttempts: 2 });
    let ledger = createAttemptLedger(order);
    ledger = recordAttempt(ledger, { executorOutcome: "PARTIAL", changedLines: "+a", failureSignatures: ["x"], rootCause: "x", boundaryDenied: false, modelCalls: 2, executorRetries: 1 });
    assert.equal(repairsUsed(ledger), 1, "one in-run repair retry, no re-run yet");
    assert.equal(executorBudgetFor(order, repairsUsed(ledger)).maxRetries, 1);
    ledger = recordAttempt(ledger, { executorOutcome: "PARTIAL", changedLines: "+b", failureSignatures: ["y"], rootCause: "y", boundaryDenied: false, modelCalls: 1, executorRetries: 0 });
    assert.equal(repairsUsed(ledger), 2);
    assert.equal(executorBudgetFor(order, repairsUsed(ledger)).maxRetries, 0);
    assert.match(assessNextAttempt(ledger).reason, /MAX_REPAIR_ATTEMPTS \(2\) reached/);
    assert.equal(executorBudgetFor(order).maxModelCalls, order.MODEL_BUDGET.maxModelCalls, "the model-call budget is not raised");
    assert.equal(WORK_ORDER_LIMITS.maxRepairAttempts, 3);
    assert.equal(MAX_FORMAT_RETRIES, 1);
  });

  it("detects truncation and sizes the output cap to the change limit within fixed bounds", () => {
    assert.equal(isTruncated({ usage: { outputTokens: 10 }, finishReason: "length" }, 8000), true);
    assert.equal(isTruncated({ usage: { outputTokens: 8000 } }, 8000), true, "no finish reason: a reply at the cap is treated as truncated");
    assert.equal(isTruncated({ usage: { outputTokens: 8000 }, finishReason: "stop" }, 8000), false);
    assert.equal(featureMaxTokens(10), 8000);
    assert.equal(featureMaxTokens(150), 12000);
    assert.equal(featureMaxTokens(10_000), 16000);
    assert.equal(EXECUTOR_RETRY_GATE_VERSION, 3);
  });

  it("the remediation registry and the p5g tests are protected paths", () => {
    assert.ok(protectedMatch("docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json"));
    assert.ok(protectedMatch("tests/p5g-retry-gate.test.ts"));
    const registry = loadHarnessRemediations(repoRoot);
    assert.deepEqual(registry.map((item) => [item.REMEDIATION_ID, item.CODE, item.WORK_IDS]), [
      ["REM-HARNESS-001", "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE", ["WORK-7B438BEC206BE7AF0F"]],
      ["REM-HARNESS-002", "HOST_SUSPENDED", ["WORK-43ED9B7229270BE4AA"]],
      ["REM-HARNESS-003", "REGRESSION_HARNESS_FAILURE", ["WORK-F31C7606845F02AD72"]],
    ]);
  });
});

describe("DEC-035 executor: truncation, format retries and incremental repair (scripted model, real tests)", () => {
  it("a truncated reply is MODEL_OUTPUT_TRUNCATED: no blind re-ask, no repair counted", async () => {
    const model = new ScriptedModelAdapter([{ text: proposal().slice(0, 120), finishReason: "length", outputTokens: 8000 }, proposal()]);
    const result = await runEngineeringMission(newRun(), { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "INCONCLUSIVE");
    assert.deepEqual([result.stop?.class, result.stop?.code], ["HARNESS", "MODEL_OUTPUT_TRUNCATED"]);
    assert.equal(model.requests.length, 1, "the same prompt is never re-sent after truncation");
    assert.equal(result.budget.retries, 0);
    assert.ok((model.requests[0]?.maxTokens ?? 0) >= 8000);
  });

  it("an unparseable reply costs one format retry, never a repair; a second one stops as a harness failure", async () => {
    const recovered = await runEngineeringMission(newRun(), { model: new ScriptedModelAdapter(["this is not json", proposal()]), sandbox, writeEvidenceFile: false });
    assert.equal(recovered.outcome, "VERIFIED", `${recovered.error ?? ""}`);
    assert.equal(recovered.budget.retries, 0);
    assert.equal(recovered.budget.formatRetries, 1);
    const model = new ScriptedModelAdapter(["not json", "still not json", proposal()]);
    const stopped = await runEngineeringMission(newRun(), { model, sandbox, writeEvidenceFile: false });
    assert.deepEqual([stopped.outcome, stopped.stop?.code], ["INCONCLUSIVE", "MODEL_OUTPUT_INVALID"]);
    assert.equal(model.requests.length, 2);
    assert.equal(stopped.budget.retries, 0);
  });

  it("an incremental repair restores the earlier candidate and applies edits only", async () => {
    const project = resolveEngineeringProject(cleanProject, principal, repoRoot);
    const original = (await runGit(["show", "HEAD:src/format.js"], project.repository)).stdout;
    const seeded = original.replace(formatAnchor, `${percentHelper("formatRatio")}${formatAnchor}`);
    const input: ExecutorInput = { ...newRun(), repairOf: { files: [{ path: "src/format.js", content: seeded }, { path: "test/format-percent.test.js", content: percentTest }], evidence: ["REVIEW-X DUPLICATE_ARCHITECTURE: formatRatio duplicates an existing helper; export formatPercent"] } };
    const model = new ScriptedModelAdapter([proposal({ edits: [{ file: "src/format.js", search: "export function formatRatio(ratio) {", replace: "export function formatPercent(ratio) {" }], newFiles: [] })]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "VERIFIED", `${result.error ?? ""} ${JSON.stringify(result.verifier)}`);
    assert.equal(model.requests.length, 1);
    assert.match(model.requests[0]!.messages.map((item) => item.content).join("\n"), /INCREMENTAL REPAIR/);
    assert.match(worktreeFile(input.runId, "src/format.js") ?? "", /export function formatPercent/);
    assert.equal(worktreeFile(input.runId, "test/format-percent.test.js"), percentTest, "the restored test file proves the criteria");

    const refused = { ...newRun(), repairOf: input.repairOf! };
    const again = await runEngineeringMission(refused, { model: new ScriptedModelAdapter([proposal({ testPath: "test/format-percent.test.js", newFiles: [{ path: "test/extra.test.js", content: percentTest }] })]), sandbox, budgetLimits: { maxModelCalls: 6, maxRetries: 0, maxRuntimeMs: 120_000 }, writeEvidenceFile: false });
    assert.notEqual(again.outcome, "VERIFIED");
    assert.equal(worktreeFile(refused.runId, "test/extra.test.js"), undefined, "an incremental repair never creates new files");
  });
});

describe("DEC-035 orchestrator: the gate before every repair call (scripted model, real verification)", () => {
  const deps = (model: ScriptedModelAdapter) => ({ model, sandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const });

  it("exact pattern: a candidate that passes BUNTY's verification and review reaches PROPOSED with one model call", async () => {
    const model = new ScriptedModelAdapter([proposal()]);
    const result = await runWorkOrder({ root: repoRoot, order: fixtureOrder(), requester, executorDeps: deps(model), verificationSandbox: sandbox });
    try {
      assert.equal(result.order.STATUS, "PROPOSED", `${result.stopReason} ${JSON.stringify(result.review?.checks.filter((check) => !check.passed))}`);
      assert.equal(model.requests.length, 1, "no second model call");
      assert.equal(result.usage.modelCalls, 1);
      const events = readLedger(result.ledgerPath).map((entry) => entry.event);
      assert.ok(!events.includes("REPAIR_AUTHORIZED") && !events.includes("REPAIR_REFUSED"));
      assert.equal(result.attempts.attempts[0]?.executorRetries, 0);
    } finally {
      await cleanupRun(result);
    }
  });

  it("a concrete failure (unapproved path) records REPAIR_AUTHORIZED with its evidence before the repair call", async () => {
    const model = new ScriptedModelAdapter([proposal({ testPath: "test/percent-format.test.js" }), proposal()]);
    const result = await runWorkOrder({ root: repoRoot, order: fixtureOrder(), requester, executorDeps: deps(model), verificationSandbox: sandbox });
    try {
      assert.equal(result.order.STATUS, "PROPOSED", result.stopReason);
      const entries = readLedger(result.ledgerPath);
      assert.equal(verifyLedger(entries).valid, true);
      const events = entries.map((entry) => entry.event);
      const authorized = entries.find((entry) => entry.event === "REPAIR_AUTHORIZED");
      assert.ok(authorized, events.join(","));
      assert.ok(events.indexOf("REPAIR_AUTHORIZED") < events.lastIndexOf("EXECUTOR_RUN"), "authorized before the repair run");
      const data = authorized!.data as Record<string, unknown>;
      assert.equal(data.FAILURE_CLASS, "PATH_REJECTED");
      for (const field of ["REPAIR_REASON", "FAILED_ACS", "FAILED_TESTS", "EVIDENCE", "WHY_MODEL_CAN_HELP"]) assert.ok(field in data, field);
      assert.equal(result.attempts.attempts[0]?.disposition, "IMPLEMENTATION_REPAIR_REQUIRED");
      assert.ok(repairsUsed(result.attempts) <= result.order.MAX_REPAIR_ATTEMPTS, "the re-run and in-run repairs share one MAX_REPAIR_ATTEMPTS budget");
      const repairRun = entries.filter((entry) => entry.event === "EXECUTOR_RUN").at(-1)!.data as { budget: { limits: { maxRetries: number } } };
      assert.equal(repairRun.budget.limits.maxRetries, result.order.MAX_REPAIR_ATTEMPTS - 1, "the repair re-run is charged before the executor gets its remaining retries");
    } finally {
      await cleanupRun(result);
    }
  });

  it("a truncated reply stops at HARNESS_RECOVERY with no second model call and no repair", async () => {
    const model = new ScriptedModelAdapter([{ text: proposal().slice(0, 80), finishReason: "length", outputTokens: 8000 }, proposal()]);
    const result = await runWorkOrder({ root: repoRoot, order: fixtureOrder(), requester, executorDeps: deps(model), verificationSandbox: sandbox });
    try {
      assert.equal(result.order.STATUS, "HUMAN_REVIEW_REQUIRED");
      assert.equal(result.disposition, "HARNESS_RECOVERY");
      assert.equal(model.requests.length, 1);
      assert.equal(result.runs.length, 1);
      const entries = readLedger(result.ledgerPath);
      assert.ok(!entries.some((entry) => entry.event === "REPAIR_AUTHORIZED"));
      assert.equal(harnessHaltCode(entries), "MODEL_OUTPUT_TRUNCATED");
      assert.equal(classifyControllerFailure("MODEL_OUTPUT_TRUNCATED").CLASS, "HARNESS_DEFECT");
    } finally {
      await cleanupRun(result);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// SLICE_RETRY through the autopilot, on a root shaped like the live CAP-MSN-002 mission.
// ---------------------------------------------------------------------------------------------------------------------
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

/** WORK-7B's ledger shape: attempt 1 VERIFIED but CHANGES_REQUIRED, attempt 2 BUDGET_EXHAUSTED, EMPTY patch, 5 calls, $0.6227. */
const harnessFailureLedger = (workId: string, redactions: readonly string[] = []): LedgerEvent[] => [
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5GFAKERUN0001", attempt: 1, executorOutcome: "VERIFIED" }],
  ["REVIEWED", { WORK_ID: workId }, { verdict: "CHANGES_REQUIRED" }],
  ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5GFAKERUN0002", attempt: 2, executorOutcome: "BUDGET_EXHAUSTED" }],
  ["PATCH_REFUSED", { WORK_ID: workId }, { status: "EMPTY", reason: "The worktree has no changes relative to the base revision.", redactions }],
  ["HALTED", { WORK_ID: workId }, { reason: "executor reported BUDGET_EXHAUSTED on attempt 2" }],
  ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 5, costUsd: 0.6227, status: "HUMAN_REVIEW_REQUIRED" }],
];

async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the retry gate.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5g"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5g-"));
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

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5G-FIXTURE" };

function fakeOps(root: string, closure: ReadonlyMap<string, string>, runLedger: (workId: string) => LedgerEvent[]) {
  const calls: string[] = [];
  let plans = 0;
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => ({ status: "OK", issues: [] }),
    attestation: async () => VALID,
    attest: async () => ({ status: "PASS", attestationId: "ATTEST-P5G-FRESH", failures: [] }),
    plan: async (input) => {
      calls.push("plan");
      plans += 1;
      const order = createWorkOrder(draftFromInput(input, HUMAN, new Date(Date.parse(AT) + plans * 1000).toISOString()));
      writeOrder(root, order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      calls.push("run");
      writeOrder(root, readOrder(root, workId), "HUMAN_REVIEW_REQUIRED", runLedger(workId));
      return { status: "HUMAN_REVIEW_REQUIRED", stopReason: "executor reported BUDGET_EXHAUSTED on attempt 2", modelCalls: 5, environmentBlocked: false };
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

const registerRemediation = (root: string, workId: string, code = "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE", version = 2) =>
  writeFileSync(join(root, "docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json"), JSON.stringify({ SCHEMA: "BUNTY_HARNESS_REMEDIATIONS_V1", REMEDIATIONS: [{ REMEDIATION_ID: "REM-HARNESS-901", DECISION: "DEC-035", CODE: code, WORK_IDS: [workId], REQUIRES_HARNESS_VERSION: version, SUMMARY: "fixture remediation" }] }));

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });

describe("DEC-035 SLICE_RETRY: autopilot replaces a harness-blocked slice once and stops before running it", () => {
  it("unregistered harness block stops for a human; once registered, the slice is re-planned into a NEW work order that is not run", async () => {
    const { root, closure, refusedOrder } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, (workId) => harnessFailureLedger(workId));
    const refusedFiles = [join(root, "artifacts", "self-dev", refusedOrder.WORK_ID, "work-order.json"), ledgerPath(root, refusedOrder.WORK_ID)];
    const refusedBefore = refusedFiles.map(fileSha);

    const first = await autopilot(root, ops);
    assert.equal(first.outcome, "BLOCKED", first.messages.join("\n"));
    assert.equal(first.gate, "FAILURE_REVIEW");
    assert.deepEqual(calls, ["plan", "run"]);
    const blocked = current(root);
    assert.equal(blocked.STATUS, "BLOCKED");
    const blockedWork = blocked.SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    assert.ok(first.evidence.some((line) => line.startsWith("SLICE_RETRY: not eligible: No registered harness remediation")), first.evidence.join("\n"));
    const blockedFiles = [join(root, "artifacts", "self-dev", blockedWork, "work-order.json"), ledgerPath(root, blockedWork)];
    const blockedBefore = blockedFiles.map(fileSha);

    registerRemediation(root, blockedWork);
    const second = await autopilot(root, ops);
    assert.equal(second.outcome, "HUMAN_GATE", second.messages.join("\n"));
    assert.equal(second.gate, "WORK_ORDER_RUN");
    assert.equal(second.modelCalls, 0, "the retry makes no model call");
    assert.deepEqual(calls, ["plan", "run", "plan"], "the replacement is planned, never run in the same autopilot run");
    const resumed = current(root);
    assert.deepEqual(validateMission(resumed), []);
    assert.equal(resumed.STATUS, "APPROVED");
    assert.equal(resumed.APPROVED_BY, blocked.APPROVED_BY, "the human approval is kept");
    assert.equal(resumed.SCOPE_HASH, blocked.SCOPE_HASH, "the scope is unchanged");
    assert.deepEqual(resumed.ACCEPTANCE_CRITERIA, blocked.ACCEPTANCE_CRITERIA);
    assert.deepEqual(resumed.SLICE_PLAN!.SLICES.map((slice) => slice.ACCEPTANCE_IDS), blocked.SLICE_PLAN!.SLICES.map((slice) => slice.ACCEPTANCE_IDS));
    const replacement = resumed.SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    assert.ok(replacement && replacement !== blockedWork, "a NEW WORK_ID for slice 1");
    assert.equal(readOrder(root, replacement).STATUS, "READY", "planned, not executed");
    const retried = resumed.SLICE_PLAN!.SUPERSEDED_WORK.find((item) => item.WORK_ID === blockedWork) as HarnessRetriedWork;
    assert.deepEqual([retried.DECISION, retried.STATUS, retried.HALT, retried.MODEL_CALLS, retried.COST_USD, retried.RETRIED_BY], ["DEC-035", "HUMAN_REVIEW_REQUIRED", "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE", 5, 0.6227, HUMAN]);
    assert.ok(resumed.SLICE_PLAN!.SUPERSEDED_WORK.some((item) => item.WORK_ID === refusedOrder.WORK_ID && item.DECISION === "DEC-033"));
    assert.deepEqual(blockedFiles.map(fileSha), blockedBefore, "the blocked work order and its ledger stay historical and unchanged");
    assert.deepEqual(refusedFiles.map(fileSha), refusedBefore, "the earlier refused work order stays unchanged");
    const history = new MissionStore(root, "PRJ-BUNTY").history().map((entry) => entry.event);
    assert.ok(history.includes("SLICE_RETRY_RECORDED"));
    assert.ok(second.messages.some((line) => /known test-harness defect/.test(line)));
    assert.match(second.messages.at(-1)!, /stopped before running it/);

    const third = await autopilot(root, ops);
    assert.deepEqual(calls, ["plan", "run", "plan", "run"], "the next autopilot run executes the replacement");
    assert.equal(third.outcome, "BLOCKED", "a second harness failure is not retried again (not registered)");
    assert.equal(current(root).SLICE_PLAN!.SUPERSEDED_WORK.filter((item) => item.DECISION === "DEC-035").length, 1);
  });

  it("a refused patch with redactions stays a security event and is never retried, even when registered", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, (workId) => harnessFailureLedger(workId, ["OPENROUTER_API_KEY"]));
    await autopilot(root, ops);
    const blockedWork = current(root).SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    registerRemediation(root, blockedWork);
    const again = await autopilot(root, ops);
    assert.equal(again.outcome, "BLOCKED");
    assert.deepEqual(calls, ["plan", "run"]);
    const eligibility = sliceRetryEligibility(root, current(root));
    assert.ok("reason" in eligibility && /security event/.test(eligibility.reason));
    assert.equal(classifyControllerFailure("PATCH_REFUSED").CLASS, "SECURITY_EVENT");
  });

  it("a remediation for a later harness version, or for a different code, does not permit a retry", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops } = fakeOps(root, closure, (workId) => harnessFailureLedger(workId));
    await autopilot(root, ops);
    const mission: Mission = current(root);
    const blockedWork = mission.SLICE_PLAN!.SLICES[0]!.WORK_ID!;
    registerRemediation(root, blockedWork, "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE", EXECUTOR_RETRY_GATE_VERSION + 1);
    const later = sliceRetryEligibility(root, mission);
    assert.ok("reason" in later && /needs executor retry-gate version/.test(later.reason));
    registerRemediation(root, blockedWork, "EMPTY_PATCH");
    assert.ok("reason" in sliceRetryEligibility(root, mission));
    assert.equal(CONTROLLER_FAILURE_MAP.MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE?.CLASS, "HARNESS_DEFECT");
    assert.equal(harnessHaltCode(readLedger(ledgerPath(root, blockedWork))), "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE");
  });
});
