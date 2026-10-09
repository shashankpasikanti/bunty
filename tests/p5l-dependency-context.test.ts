import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/bunty-core.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import {
  LocalProcessTestSandbox,
  parseTestFailures,
  removeRunWorktree,
  resolveEngineeringProject,
  runEngineeringMission,
  runGit,
  testFailureSignature,
  type CandidateRecord,
  type ExecutorInput,
  type ExecutorResult,
} from "../services/engineering-executor/src/index.js";
import { AuditLedger, readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { persistCandidateEvidence } from "../services/self-development/src/candidate-evidence.js";
import { buildContextRecord } from "../services/self-development/src/context-builder.js";
import { CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY, readAuthority, requiredDependencies } from "../services/self-development/src/dependency-context.js";
import { preservedCandidateFor } from "../services/self-development/src/environment-recovery.js";
import { runWorkOrder } from "../services/self-development/src/orchestrator.js";
import { PathEnforcingModelAdapter, checkApprovedChangeSet } from "../services/self-development/src/path-enforcement.js";
import { checkChangeBoundary, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { classifyNoCandidate } from "../services/self-development/src/repair-gate.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { evaluateRootCause, repoPathOfLocation } from "../services/self-development/src/root-cause.js";
import { candidateSentence, runFacts, type LegacyExecutorEvidence } from "../services/self-development/src/run-facts.js";
import { createWorkOrder, inScope, type WorkOrder, type WorkOrderDraft } from "../services/self-development/src/work-order.js";
import { CONTROLLER_FAILURE_MAP, harnessHaltCode, loadHarnessRemediations, operatorMessages, remediationFor } from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const FIXTURE = join(repoRoot, "tests", "fixtures", "work-ec5");
const EC5 = "WORK-EC5ED3C6C365B5B08B";
const CONTRACT = "services/self-development/src/phase5/mission-contract.ts";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

// Point 11: the live mission's files and WORK-EC5's own evidence are fingerprinted before anything in this file runs.
function fingerprint(directory: string): Map<string, string> {
  const prints = new Map<string, string>();
  if (!existsSync(directory)) return prints;
  const walk = (path: string) => {
    for (const name of readdirSync(path)) {
      const child = join(path, name);
      if (statSync(child).isDirectory()) walk(child);
      else prints.set(relative(directory, child), sha(readFileSync(child)));
    }
  };
  walk(directory);
  return prints;
}
const LIVE_DIRECTORIES = [join(repoRoot, "artifacts", "phase5", "PRJ-BUNTY"), join(repoRoot, "artifacts", "self-dev", EC5), FIXTURE];
const liveBefore = LIVE_DIRECTORIES.map(fingerprint);
const remediationsBefore = sha(readFileSync(join(repoRoot, "docs", "self-improvement", "BUNTY_HARNESS_REMEDIATIONS.json")));

const fixtureLedger = () => readLedger(join(FIXTURE, "ledger.jsonl"));
const fixtureEvidence = () => (JSON.parse(readFileSync(join(FIXTURE, "executor-evidence.json"), "utf8")) as { result: LegacyExecutorEvidence & { changeBudget: { repairAttempts: number } } }).result;
const fixtureOrderEc5 = () => JSON.parse(readFileSync(join(FIXTURE, "work-order.json"), "utf8")) as WorkOrder;
const readRepoFile = (path: string) => {
  try {
    return readFileSync(join(repoRoot, path), "utf8");
  } catch {
    return undefined;
  }
};

// Clean fixture project for executor and orchestrator runs (scripted model, real local tests).
const principal = createDevelopmentPrincipal({ roles: ["DEVELOPER", "REVIEWER"] });
const requester: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER", sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId: "ORG-SELFDEVTENANT" as BuntyId<"ORG">, projectIds: ["PRJ-FIXTURECLEAN0"] } };
const cleanProject = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
const sandbox = new LocalProcessTestSandbox();
const createdRuns: BuntyId<"RUN">[] = [];
const tempRoots: string[] = [];
after(async () => {
  const project = resolveEngineeringProject(cleanProject, principal, repoRoot);
  for (const runId of createdRuns) {
    try {
      await removeRunWorktree(project, runId, repoRoot);
    } catch {
      // best effort cleanup
    }
  }
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
});

const featureGoal = "Add a formatPercent helper to the format module that formats a ratio as a percentage string.";
const formatAnchor = 'export function formatPrice(amount, currency = "USD") {';
const percentHelper = "export function formatPercent(ratio) {\n  return `${Math.round(ratio * 100)}%`;\n}\n\n";
const percentTest = (half: string) =>
  ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatPercent } from "../src/format.js";', "", 'test("AC-01 formats a ratio as a percentage string", () => {', '  assert.equal(formatPercent(0.125), "13%");', "});", "", 'test("AC-02 formatPercent of one half returns 50%", () => {', `  assert.equal(formatPercent(0.5), "${half}");`, "});", ""].join("\n");

function proposal(options: { half?: string; edits?: readonly { file: string; search: string; replace: string }[] } = {}): string {
  return JSON.stringify({
    plan: {
      summary: "Add formatPercent next to formatPrice with focused tests.",
      currentBehavior: "src/format.js only exports formatPrice.",
      gap: "No helper turns a ratio into a percentage string.",
      gapKnown: true,
      tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: ["test/format-percent.test.js"] }],
      expectedFiles: 2,
      expectedChangedLines: 16,
      criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }],
    },
    edits: (options.edits ?? [{ file: "src/format.js", search: formatAnchor, replace: `${percentHelper}${formatAnchor}` }]).map((edit) => ({ ...edit, reason: "Scripted edit." })),
    newFiles: [{ path: "test/format-percent.test.js", content: percentTest(options.half ?? "50%"), reason: "Scripted test." }],
  });
}

function newRun(extra: Partial<ExecutorInput> = {}): ExecutorInput {
  const key = randomBytes(6).toString("hex").toUpperCase();
  const runId = `RUN-PFIVEL${key}` as BuntyId<"RUN">;
  createdRuns.push(runId);
  return {
    principal,
    projectId: cleanProject,
    runId,
    traceId: `TRACE-PFIVEL${key}` as BuntyId<"TRACE">,
    approval: { id: `APP-PFIVEL${key}` as BuntyId<"APP">, state: "GRANTED", actionClass: "REVERSIBLE_WRITE", scope: cleanProject, projectId: cleanProject, runId },
    goal: featureGoal,
    restrictions: ["Smallest safe change"],
    root: repoRoot,
    ...extra,
  };
}

const worktreeFile = (runId: string, path: string) => {
  const file = join(repoRoot, "artifacts", "executor", "worktrees", runId, path);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
};

const cleanOrder = (overrides: Partial<WorkOrderDraft> = {}) =>
  createWorkOrder({
    goal: featureGoal,
    requester: "USR-HUMANREQUESTER",
    projectId: cleanProject,
    acceptanceCriteria: ["formatPercent of one half returns 50%"],
    allowedScope: ["src/format.js", "test/format-percent.test.js"],
    maxFiles: 2,
    testRequirements: ["formats a ratio as a percentage string", "returns 50%"],
    createdAt: new Date(Date.parse("2026-10-09T00:00:00.000Z") + Math.floor(Math.random() * 1e9)).toISOString(),
    ...overrides,
  });

const tempRoot = () => {
  const root = mkdtempSync(join(tmpdir(), "bunty-p5l-"));
  tempRoots.push(root);
  return root;
};

describe("DEC-042 A: a protected dependency is readable as context and never writable", () => {
  it("1. WORK-EC5's referenced mission contract is a required read-only dependency and reaches the model prompt", async () => {
    const order = fixtureOrderEc5();
    const index = await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true });
    assert.deepEqual(requiredDependencies(order, index).map((item) => item.path), [CONTRACT]);
    const context = buildContextRecord(index, order, readRepoFile);
    const required = context.REQUIRED_DEPENDENCIES ?? [];
    assert.deepEqual(required.map((item) => [item.PATH, item.STATUS]), [[CONTRACT, "INCLUDED"]]);
    const selected = context.FILES_SELECTED.find((item) => item.path === CONTRACT);
    assert.ok(selected, "the contract is selected, not rejected as protected");
    assert.equal(selected.role, "READ_ONLY_DEPENDENCY");
    assert.equal(selected.REQUIRED, true);
    assert.equal(selected.PROTECTED_FROM_WRITE, "SELF_DEVELOPMENT");
    assert.ok(!inScope(order, CONTRACT), "the dependency stays outside ALLOWED_SCOPE");
    assert.equal(readAuthority(CONTRACT).authority, "READABLE_AS_DEPENDENCY");

    const model = new ScriptedModelAdapter([proposal()]);
    const input = newRun({ readOnlyContext: [{ path: "README.md", reason: "documents the format module conventions" }] });
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "VERIFIED", `${result.error ?? ""}`);
    const dependency = (result.promptContext ?? []).find((file) => file.path === "README.md");
    assert.deepEqual(dependency && [dependency.editable, dependency.required], [false, true], "PROMPT_CONTEXT_FILES records the dependency as read-only and required");
    assert.match(model.requests[0]!.messages.map((item) => item.content).join("\n"), /<<<FILE README\.md \(read-only evidence; required dependency, read-only, never modify/);
  });

  it("2. an edit to the dependency is still rejected at every write layer", async () => {
    const order = fixtureOrderEc5();
    assert.equal(protectedMatch(CONTRACT)?.category, "SELF_DEVELOPMENT");
    const entries = [{ status: "M" as const, path: CONTRACT }];
    assert.equal(checkChangeBoundary(entries, new Map([[CONTRACT, ["export const X = 1;"]]])).decision, "DENY", "protected boundary");
    assert.equal(checkApprovedChangeSet(order, entries).decision, "DENY", "approved change set");
    const editing = JSON.stringify({ plan: { summary: "s", currentBehavior: "c", gap: "g", gapKnown: true, tasks: [], expectedFiles: 1, expectedChangedLines: 1, criteriaCoverage: [] }, edits: [{ file: CONTRACT, search: "a", replace: "b", reason: "r" }], newFiles: [] });
    const guard = new PathEnforcingModelAdapter(new ScriptedModelAdapter([editing]), order);
    await assert.rejects(guard.complete({ messages: [{ role: "user", content: "x" }], maxTokens: 100 } as never), /UNAPPROVED_PATH|Proposal rejected before apply/);
    assert.equal(guard.rejected.length, 1, "model proposal gate");

    const model = new ScriptedModelAdapter([proposal({ edits: [{ file: "README.md", search: "#", replace: "# edited" }] }), proposal()]);
    const input = newRun({ readOnlyContext: [{ path: "README.md", reason: "read-only dependency" }] });
    const original = (await runGit(["show", "HEAD:README.md"], resolveEngineeringProject(cleanProject, principal, repoRoot).repository)).stdout;
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false, budgetLimits: { maxModelCalls: 4, maxRetries: 1, maxRuntimeMs: 300_000 } });
    assert.equal(worktreeFile(input.runId, "README.md")?.replace(/\r\n/g, "\n"), original.replace(/\r\n/g, "\n"), "the executor never applies an edit to a read-only dependency");
    assert.ok(!(result.candidates ?? []).some((candidate) => candidate.files.some((file) => file.path === "README.md")));
  });

  it("3. secret, .env and auth material is never read, even when the goal names it", async () => {
    for (const path of [".env", ".env.local", "secrets/key.pem", "packages/security/src/auth.ts"]) assert.equal(readAuthority(path).authority, "READ_DENIED", path);
    assert.equal(readAuthority("services/x/src/a.ts", `const key = "sk-or-v1-${"0123456789abcdef".repeat(3)}0123";`).authority, "READ_DENIED", "credential-like content");
    const order = { ...fixtureOrderEc5(), GOAL: "Implement services/self-development/src/phase5/capabilities/mission-lifecycle.ts building on packages/security/src/auth.ts and compatible with config/.env.json." };
    const index = await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true });
    const context = buildContextRecord(index, order, readRepoFile);
    const auth = (context.REQUIRED_DEPENDENCIES ?? []).find((item) => item.PATH === "packages/security/src/auth.ts");
    assert.equal(auth?.STATUS, "MISSING");
    assert.match(auth?.REASON ?? "", /read denied/);
    assert.ok(!context.FILES_SELECTED.some((item) => item.path === "packages/security/src/auth.ts" || /\.env/.test(item.path)), "denied material never enters the context");
  });
});

describe("DEC-042 B: a missing required dependency stops before any model call", () => {
  it("4. the orchestrator halts with CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY, zero model calls and no executor start", async () => {
    const model = new ScriptedModelAdapter([proposal()]);
    const order = cleanOrder({ goal: "Add a formatPercent helper to the format module, building on src/rounding.js, that formats a ratio as a percentage string." });
    const result = await runWorkOrder({ root: repoRoot, order, requester, executorDeps: { model, sandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" }, verificationSandbox: sandbox });
    try {
      assert.equal(result.order.STATUS, "HUMAN_REVIEW_REQUIRED", result.stopReason);
      assert.equal(result.disposition, "HUMAN_DECISION");
      assert.match(result.stopReason, /CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY: src\/rounding\.js/);
      assert.equal(model.requests.length, 0, "no model call");
      assert.equal(result.runs.length, 0, "no executor run");
      const entries = readLedger(result.ledgerPath);
      assert.equal(verifyLedger(entries).valid, true);
      const events = entries.map((entry) => entry.event);
      assert.ok(events.includes(CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY));
      assert.ok(!events.includes("EXECUTOR_STARTED") && !events.includes("MODEL_REQUEST_SENT"), events.join(","));
      const halted = entries.find((entry) => entry.event === "HALTED")?.data as { code?: string; modelCalls?: number };
      assert.deepEqual([halted.code, halted.modelCalls], [CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY, 0]);
      assert.equal(CONTROLLER_FAILURE_MAP[CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY]?.CLASS, "CONTEXT_DEFECT");
    } finally {
      rmSync(join(repoRoot, "artifacts", "self-dev", result.order.WORK_ID), { recursive: true, force: true });
    }

    const executorModel = new ScriptedModelAdapter([proposal()]);
    const stopped = await runEngineeringMission(newRun({ readOnlyContext: [{ path: "src/does-not-exist.js", reason: "named by the work order" }] }), { model: executorModel, sandbox, writeEvidenceFile: false });
    assert.deepEqual([stopped.outcome, stopped.stop?.code], ["INCONCLUSIVE", CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY]);
    assert.equal(executorModel.requests.length, 0, "the executor's own check also stops before the model");
  });
});

describe("DEC-042 E: WORK-EC5 facts come from its evidence, not from its disposition", () => {
  it("5. WORK-EC5 is reported as 2 candidates produced and 2 reverted, never as 'never produced a candidate'", () => {
    const entries = fixtureLedger();
    const evidence = fixtureEvidence();
    const facts = runFacts(entries, (runId) => (runId === "RUN-SDB1BA62781CEAEC7C" ? evidence : undefined));
    assert.deepEqual([facts.SOURCE, facts.CANDIDATES_PRODUCED, facts.CANDIDATES_REVERTED, facts.SURVIVING_PATCH], ["EXECUTOR_EVIDENCE", 2, 2, false]);
    const sentence = candidateSentence(facts);
    assert.match(sentence, /produced 2 candidate patches and reverted 2/);
    const message = operatorMessages.disposition("HARNESS_RECOVERY", facts);
    for (const text of [sentence, message]) {
      assert.doesNotMatch(text, /never produced|No candidate patch was produced|No model repair was attempted/);
    }
    const preserved = preservedCandidateFor({ workId: EC5, status: "HUMAN_REVIEW_REQUIRED", entries, remediations: [], commandTimeoutMs: 600_000 });
    assert.ok("reason" in preserved);
    assert.doesNotMatch(preserved.reason, /never produced/);
    assert.equal(operatorMessages.disposition("HARNESS_RECOVERY"), "The run stopped on a test-harness problem, not on the code. No model repair was attempted.", "without facts the wording is unchanged");
  });

  it("6. the model repair count is truthful: two model calls, one repair", () => {
    const evidence = fixtureEvidence();
    const facts = runFacts(fixtureLedger(), () => evidence);
    assert.equal(facts.MODEL_CALLS, 2);
    assert.equal(evidence.changeBudget.repairAttempts, 1);
    assert.equal(facts.MODEL_REPAIR_ATTEMPTED, true);
    assert.match(candidateSentence(facts), /\(2 model calls\).*a model repair was attempted/);
    const none = runFacts([{ event: "MODEL_REQUEST_SENT", data: {} }]);
    assert.deepEqual([none.CANDIDATES_PRODUCED, none.MODEL_REPAIR_ATTEMPTED], [0, false]);
    assert.match(candidateSentence(none), /^No candidate patch was produced \(1 model call\); no model repair was attempted\.$/);
  });
});

describe("DEC-042 C, D and F: exact candidate evidence, evidence-gated root cause, repeated-failure comparison", () => {
  let repeated: ExecutorResult | undefined;
  const repeatedRun = async () => {
    if (repeated) return repeated;
    const model = new ScriptedModelAdapter([proposal({ half: "51%" }), proposal({ half: "51%" })]);
    repeated = await runEngineeringMission(newRun(), { model, sandbox, writeEvidenceFile: false, budgetLimits: { maxModelCalls: 4, maxRetries: 1, maxRuntimeMs: 300_000 } });
    return repeated;
  };

  it("7. focused-test evidence holds the actual failure: WORK-EC5's load error and a live assertion's expected/actual", async () => {
    const tap = readFileSync(join(FIXTURE, "reproduction.tap.txt"), "utf8");
    const failures = parseTestFailures(tap, "", 1);
    assert.equal(failures.length, 1);
    const [load] = failures;
    assert.equal(load?.kind, "LOAD_ERROR");
    assert.equal(load?.errorName, "ReferenceError");
    assert.match(load?.error ?? "", /Cannot access 'MAX_MISSION_ENVIRONMENT_RECOVERIES' before initialization/);
    assert.equal(repoPathOfLocation(load?.location), "services/self-development/src/environment-recovery.ts");
    const reproduction = JSON.parse(readFileSync(join(FIXTURE, "reproduction.json"), "utf8")) as { MODEL_CALLS: number; ROOT_CAUSE_CLASS: string };
    assert.deepEqual([reproduction.MODEL_CALLS, reproduction.ROOT_CAUSE_CLASS], [0, "HARNESS_DEFECT"]);

    const result = await repeatedRun();
    const candidates = result.candidates ?? [];
    assert.equal(candidates.length, 2, JSON.stringify(candidates.map((item) => item.outcome)));
    for (const candidate of candidates) {
      assert.equal(candidate.outcome, "FOCUSED_TEST_FAILED");
      assert.equal(candidate.reverted, true);
      assert.ok(candidate.files.some((file) => file.path === "src/format.js" && file.content.includes("formatPercent")), "the candidate content is recorded before the revert");
      const assertion = candidate.focusedTest?.failures.find((item) => item.kind === "ASSERTION");
      assert.ok(assertion, JSON.stringify(candidate.focusedTest?.failures));
      assert.match(assertion.title, /AC-02/);
      assert.match(`${assertion.expected}`, /51%/);
      assert.match(`${assertion.actual}`, /50%/);
      assert.match(candidate.focusedTest?.command ?? "", /format-percent\.test\.js/);
      assert.notEqual(candidate.focusedTest?.exitCode, 0);
    }

    const root = tempRoot();
    const ledger = new AuditLedger(join(root, "artifacts", "self-dev", "WORK-PFIVELTEST000001", "ledger.jsonl"));
    persistCandidateEvidence(result, { root, workId: "WORK-PFIVELTEST000001", ledger, runId: "RUN-PFIVELTEST00001", executorAttempt: 1, priorCandidates: 0, requiredContextSha256: sha("[]"), environment: { revision: "test" } });
    const entries = readLedger(ledger.path);
    assert.equal(verifyLedger(entries).valid, true);
    assert.deepEqual(entries.filter((entry) => ["CANDIDATE_PRODUCED", "FOCUSED_TEST_RUN", "CANDIDATE_REVERTED"].includes(entry.event)).map((entry) => entry.event), ["CANDIDATE_PRODUCED", "FOCUSED_TEST_RUN", "CANDIDATE_REVERTED", "CANDIDATE_PRODUCED", "FOCUSED_TEST_RUN", "CANDIDATE_REVERTED"]);
    for (const entry of entries.filter((item) => item.event === "FOCUSED_TEST_RUN")) {
      const data = entry.data as { log: string; logSha256: string; json: string; jsonSha256: string; command: string; exitCode: number; failures: { expected?: string; actual?: string }[] };
      assert.equal(sha(readFileSync(data.log, "utf8")), data.logSha256);
      assert.equal(sha(readFileSync(data.json, "utf8")), data.jsonSha256);
      assert.match(readFileSync(data.log, "utf8"), /## stdout[\s\S]*AC-02/);
      assert.ok(data.failures.some((item) => /51%/.test(`${item.expected}`) && /50%/.test(`${item.actual}`)));
    }
    assert.ok(existsSync(join(root, "artifacts", "self-dev", "WORK-PFIVELTEST000001", "attempt-2-candidate.json")));
  });

  it("8. the root cause stays UNPROVEN without category evidence, and NO_SURVIVING_PATCH is never an automatic harness stop", async () => {
    const unknownCandidate: CandidateRecord = { attempt: 1, candidateSha256: "a".repeat(64), files: [{ path: "src/a.js", created: false, changedLines: 1, content: "x" }], outcome: "FOCUSED_TEST_FAILED", focusedTest: { testId: "EVD-X" as BuntyId<"EVD">, attempt: 1, command: "node --test", exitCode: 1, timedOut: false, durationMs: 1, isolation: "LOCAL_PROCESS", stdout: "", stderr: "", failures: [{ title: "test run", kind: "UNKNOWN", error: "exit 1 with no parseable failure" }], failureSignature: "s" }, reverted: true };
    const unproven = evaluateRootCause([unknownCandidate, { ...unknownCandidate, attempt: 2, candidateSha256: "b".repeat(64) }]);
    assert.deepEqual([unproven.CANDIDATE_STATE, unproven.ROOT_CAUSE_CLASS, unproven.ROOT_CAUSE_STATUS, unproven.HUMAN_REQUIRED], ["NO_SURVIVING_PATCH", "UNKNOWN", "UNPROVEN", true]);
    assert.deepEqual([evaluateRootCause([]).CANDIDATE_STATE, evaluateRootCause([]).ROOT_CAUSE_STATUS], ["NO_CANDIDATE_PRODUCED", "UNPROVEN"]);

    const result = await repeatedRun();
    const assessment = evaluateRootCause(result.candidates ?? [], { fileClass: () => "IN_SCOPE" });
    assert.deepEqual([assessment.ROOT_CAUSE_CLASS, assessment.ROOT_CAUSE_STATUS], ["IMPLEMENTATION_DEFECT", "LIKELY"], "an assertion is evidence, not proof");
    const gate = classifyNoCandidate(result, { status: "EMPTY", reason: "The worktree has no changes relative to the base revision.", redactions: [] } as never, undefined, unproven);
    assert.deepEqual([gate.code, gate.disposition], ["NO_SURVIVING_PATCH", "HUMAN_DECISION"]);
    assert.notEqual(gate.code, "EMPTY_PATCH");

    const tap = readFileSync(join(FIXTURE, "reproduction.tap.txt"), "utf8");
    const loadFailures = parseTestFailures(tap, "", 1);
    const loadCandidate = (hash: string): CandidateRecord => ({ ...unknownCandidate, candidateSha256: hash, files: [{ path: "services/self-development/src/phase5/capabilities/mission-lifecycle.ts", created: true, changedLines: 10, content: "x" }], focusedTest: { ...unknownCandidate.focusedTest!, failures: loadFailures, failureSignature: testFailureSignature(loadFailures) } });
    const fileClass = (path: string) => (protectedMatch(path) ? "PROTECTED" : "IN_SCOPE") as "PROTECTED" | "IN_SCOPE";
    assert.equal(evaluateRootCause([loadCandidate("c".repeat(64))], { fileClass }).ROOT_CAUSE_STATUS, "LIKELY", "one candidate is not proof");
    const proven = evaluateRootCause([loadCandidate("c".repeat(64)), loadCandidate("d".repeat(64))], { fileClass });
    assert.deepEqual([proven.ROOT_CAUSE_CLASS, proven.ROOT_CAUSE_STATUS], ["HARNESS_DEFECT", "PROVEN"], "the same load error inside a protected file across distinct candidates");
    assert.equal(evaluateRootCause([loadCandidate("c".repeat(64)), loadCandidate("d".repeat(64))]).ROOT_CAUSE_STATUS, "UNPROVEN", "without knowing which files are protected, nothing is proven");
  });

  it("9. a repeated identical failure stops the run and writes a comparison record", async () => {
    const result = await repeatedRun();
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? result.error ?? "", /repeated|same failure/i);
    const [first, second] = result.candidates ?? [];
    assert.ok(first?.focusedTest && second?.focusedTest);
    assert.equal(first.focusedTest.failureSignature, second.focusedTest.failureSignature);
    const root = tempRoot();
    const ledger = new AuditLedger(join(root, "ledger.jsonl"));
    persistCandidateEvidence(result, { root, workId: "WORK-PFIVELTEST000002", ledger, runId: "RUN-PFIVELTEST00002", executorAttempt: 1, priorCandidates: 0, requiredContextSha256: sha("ctx"), environment: { revision: "test", image: "none" } });
    const comparison = readLedger(ledger.path).find((entry) => entry.event === "REPEATED_FAILURE_COMPARISON")?.data as Record<string, unknown> | undefined;
    assert.ok(comparison, "comparison record");
    assert.deepEqual(comparison.candidates, [1, 2]);
    assert.equal(comparison.sameTestIdentity, true);
    assert.equal(comparison.sameAssertion, true);
    assert.equal(comparison.sameExpectedActual, true);
    assert.equal(comparison.sameCandidate, true);
    assert.equal(comparison.candidateSimilarity, 1);
    assert.equal(comparison.requiredContextSha256, sha("ctx"));
    assert.equal((comparison.environment as { isolation?: string }).isolation, "LOCAL_PROCESS");
    assert.match(String(comparison.classification), /NOT_INFERRED/);
  });
});

describe("DEC-042 H: history is preserved and nothing replans on its own", () => {
  it("10. nothing replans automatically: no remediation names WORK-EC5 and NO_SURVIVING_PATCH buys no retry", () => {
    const remediations = loadHarnessRemediations(repoRoot);
    assert.ok(!remediations.some((item) => item.WORK_IDS.includes(EC5)), "no harness remediation lets WORK-EC5 retry");
    assert.equal(typeof remediationFor(remediations, EC5, "NO_SURVIVING_PATCH"), "string");
    assert.notEqual(CONTROLLER_FAILURE_MAP.NO_SURVIVING_PATCH?.CLASS, "HARNESS_DEFECT");
    const entries = fixtureLedger();
    assert.equal(verifyLedger(entries).valid, true, "the historical ledger copy still verifies");
    assert.equal(harnessHaltCode(entries), "EMPTY_PATCH", "the historical halt code is read as recorded, never rewritten");
    const legacyShape = [
      { event: "EXECUTOR_RUN", data: { runId: "RUN-X", executorOutcome: "BUDGET_EXHAUSTED" } },
      { event: "PATCH_REFUSED", data: { status: "EMPTY", redactions: [] } },
    ];
    assert.equal(harnessHaltCode(legacyShape), "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE", "zero candidates keep the existing inference");
    assert.equal(harnessHaltCode([legacyShape[0]!, { event: "CANDIDATE_PRODUCED", data: { candidate: 1 } }, legacyShape[1]!]), null, "recorded candidates are never relabelled as 'without candidate'");
  });

  it("module load order: every self-development and executor module loads first in a fresh process (import-cycle regression)", () => {
    const dist = join(dirname(fileURLToPath(import.meta.url)), "..");
    const modules: string[] = [];
    const walk = (path: string) => {
      for (const name of readdirSync(path)) {
        const child = join(path, name);
        if (statSync(child).isDirectory()) walk(child);
        else if (name.endsWith(".js")) modules.push(child);
      }
    };
    for (const service of ["self-development", "engineering-executor"]) walk(join(dist, "services", service, "src"));
    assert.ok(modules.some((path) => path.endsWith(join("phase5", "mission-contract.js"))));
    const failed = modules.flatMap((path) => {
      const run = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(path).href)});`], { encoding: "utf8", timeout: 60_000 });
      return run.status === 0 ? [] : [`${relative(dist, path)}: ${(run.stderr || run.stdout).split(/\r?\n/).find((line) => /Error/.test(line)) ?? `exit ${run.status}`}`];
    });
    assert.deepEqual(failed, [], `${modules.length} modules`);
  });

  it("11. the live PRJ-BUNTY mission files and WORK-EC5's evidence are byte-identical after the suite", () => {
    const liveAfter = LIVE_DIRECTORIES.map(fingerprint);
    for (const [position, directory] of LIVE_DIRECTORIES.entries()) assert.deepEqual([...liveAfter[position]!.entries()].sort(), [...liveBefore[position]!.entries()].sort(), directory);
    assert.equal(sha(readFileSync(join(repoRoot, "docs", "self-improvement", "BUNTY_HARNESS_REMEDIATIONS.json"))), remediationsBefore);
  });
});
