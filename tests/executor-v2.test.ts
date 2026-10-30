import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/bunty-core.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import { submitMissionCommand } from "../packages/ui/src/mission-control.js";
import {
  ChangeBudget,
  ErrorRegistry,
  LocalProcessTestSandbox,
  classifyEngineeringMission,
  classifyMissionRelation,
  compareTestMetrics,
  deriveAcceptanceCriteria,
  failureSignature,
  featureScopeViolation,
  loadMissionHistory,
  removeRunWorktree,
  resolveEngineeringProject,
  runEngineeringMission,
  selectFeatureFiles,
  testFileMetrics,
  type ExecutorToolbox,
  type ExecutorEvent,
  type ExecutorInput,
  type PriorMission,
  type TestSandbox,
} from "../services/engineering-executor/src/index.js";

const root = process.cwd();
const cleanProject = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
const buntyProject = "PRJ-PHASE1000" as BuntyId<"PRJ">;
const principal = createDevelopmentPrincipal({ roles: ["DEVELOPER", "REVIEWER"] });
const sandbox = new LocalProcessTestSandbox();
const created: BuntyId<"RUN">[] = [];
const featureGoal = "Add a formatPercent helper to the format module that formats a ratio as a percentage string.";
const formatAnchor = 'export function formatPrice(amount, currency = "USD") {';
const percentHelper = 'export function formatPercent(ratio) {\n  return `${Math.round(ratio * 100)}%`;\n}\n\n';
const percentTest = [
  'import assert from "node:assert/strict";',
  'import { test } from "node:test";',
  'import { formatPercent } from "../src/format.js";',
  "",
  'test("AC-01 formats a ratio as a percentage string", () => {',
  '  assert.equal(formatPercent(0.5), "50%");',
  '  assert.equal(formatPercent(0.125), "13%");',
  "});",
  "",
].join("\n");

interface ProposalOptions {
  readonly edits?: readonly { file: string; search: string; replace: string }[];
  readonly newFiles?: readonly { path: string; content: string }[];
  readonly expectedFiles?: number;
  readonly expectedChangedLines?: number;
  readonly gapKnown?: boolean;
  readonly gap?: string;
}

function proposal(options: ProposalOptions = {}): string {
  const edits = options.edits ?? [{ file: "src/format.js", search: formatAnchor, replace: `${percentHelper}${formatAnchor}` }];
  const newFiles = options.newFiles ?? [{ path: "test/format-percent.test.js", content: percentTest }];
  return JSON.stringify({
    plan: {
      summary: "Add formatPercent next to formatPrice and prove it with a focused test.",
      currentBehavior: "src/format.js only exports formatPrice.",
      gap: options.gap ?? "There is no helper that turns a ratio into a percentage string.",
      gapKnown: options.gapKnown ?? true,
      tasks: [{ title: "Add formatPercent helper", files: ["src/format.js"] }, { title: "Add AC-01 test", files: ["test/format-percent.test.js"] }],
      expectedFiles: options.expectedFiles ?? 2,
      expectedChangedLines: options.expectedChangedLines ?? 14,
      criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }],
    },
    edits: edits.map((edit) => ({ ...edit, reason: "Scripted edit." })),
    newFiles: newFiles.map((file) => ({ ...file, reason: "Scripted file." })),
  });
}

function newRun(goal = featureGoal, projectId: BuntyId<"PRJ"> = cleanProject): ExecutorInput {
  const key = randomBytes(6).toString("hex").toUpperCase();
  const runId = `RUN-VTWO${key}` as BuntyId<"RUN">;
  created.push(runId);
  return {
    principal,
    projectId,
    runId,
    traceId: `TRACE-VTWO${key}` as BuntyId<"TRACE">,
    approval: { id: `APP-VTWO${key}` as BuntyId<"APP">, state: "GRANTED", actionClass: "REVERSIBLE_WRITE", scope: projectId, projectId, runId },
    goal,
    restrictions: ["Smallest safe change", "No secrets, policy or deployment changes"],
    root,
  };
}

function worktreeFile(runId: string, path: string): string | undefined {
  const file = join(root, "artifacts", "executor", "worktrees", runId, path);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

after(async () => {
  const project = resolveEngineeringProject(cleanProject, principal, root);
  for (const runId of created) {
    try {
      await removeRunWorktree(project, runId, root);
    } catch {
      // best effort cleanup
    }
  }
});

describe("executor v2: mission classification and acceptance criteria", () => {
  it("supplies a bounded canonical source file completely when it fits the prompt budget", () => {
    const report = {
      fileCount: 3,
      files: ["packages/memory/src/index.ts", "packages/memory/src/project-memory.ts", "tests/project-memory.test.ts"],
      sourceFiles: ["packages/memory/src/index.ts", "packages/memory/src/project-memory.ts"],
      testFiles: ["tests/project-memory.test.ts"],
      scripts: {},
      gitStatus: "",
      gitLog: "",
      instructionFiles: [],
    };
    const toolbox = {
      readFile(file: string, maxBytes = 64_000): string {
        const content = file.endsWith("index.ts") ? "export const projectMemory = true;\n".repeat(900) : "export const memory = true;\n";
        return content.slice(0, maxBytes);
      },
      writeViolation: () => undefined,
    } as unknown as ExecutorToolbox;
    const selected = selectFeatureFiles(toolbox, report, "project-scoped persistent memory", () => true, { maxFiles: 4, maxBytes: 36_000, contentScan: 3 });
    const index = selected.find((file) => file.path === "packages/memory/src/index.ts");
    assert.ok(index);
    assert.equal(index.editable, true);
    assert.equal(index.content.length, 31_500);
    assert.doesNotMatch(index.reason, /truncated, read-only context/);
  });

  it("keeps genuinely oversized selected source context read-only", () => {
    const report = {
      fileCount: 1,
      files: ["packages/memory/src/index.ts"],
      sourceFiles: ["packages/memory/src/index.ts"],
      testFiles: [],
      scripts: {},
      gitStatus: "",
      gitLog: "",
      instructionFiles: [],
    };
    const toolbox = {
      readFile(file: string, maxBytes = 64_000): string {
        const content = file.endsWith("index.ts") ? "export const projectMemory = true;\n".repeat(2_000) : "";
        return content.slice(0, maxBytes);
      },
      writeViolation: () => undefined,
    } as unknown as ExecutorToolbox;
    const selected = selectFeatureFiles(toolbox, report, "project-scoped persistent memory", () => true, { maxFiles: 4, maxBytes: 36_000, contentScan: 1 });
    const index = selected.find((file) => file.path === "packages/memory/src/index.ts");
    assert.ok(index);
    assert.equal(index.editable, false);
    assert.equal(index.content.length, 36_000);
    assert.match(index.reason, /truncated, read-only context/);
  });

  it("prioritizes direct imported contracts over unrelated matching files", () => {
    const report = {
      fileCount: 4,
      files: [
        "packages/memory/src/index.ts",
        "packages/evidence/src/index.ts",
        "apps/web/app/ops/memory/page.tsx",
        "tests/project-memory.test.ts",
      ],
      sourceFiles: ["packages/memory/src/index.ts", "packages/evidence/src/index.ts", "apps/web/app/ops/memory/page.tsx"],
      testFiles: ["tests/project-memory.test.ts"],
      scripts: {},
      gitStatus: "",
      gitLog: "",
      instructionFiles: [],
    };
    const contents: Record<string, string> = {
      "packages/memory/src/index.ts": 'import type { AuthorizationScope } from "../../evidence/src/index.js";\nexport interface MemoryRecord { readonly authorizationScope: AuthorizationScope; }',
      "packages/evidence/src/index.ts": "export interface AuthorizationScope { readonly tenantId: string; readonly projectId: string; }",
      "apps/web/app/ops/memory/page.tsx": "export const unrelatedMemoryPage = true;",
      "tests/project-memory.test.ts": "it('memory test', () => {});",
    };
    const toolbox = {
      readFile(file: string): string {
        return contents[file] ?? "";
      },
      writeViolation: () => undefined,
    } as unknown as ExecutorToolbox;
    const selected = selectFeatureFiles(toolbox, report, "project-scoped persistent memory", () => true, { maxFiles: 4, maxBytes: 64_000, contentScan: 4 });
    const memory = selected.find((file) => file.path === "packages/memory/src/index.ts");
    const evidence = selected.find((file) => file.path === "packages/evidence/src/index.ts");
    assert.ok(memory);
    assert.ok(evidence);
    assert.equal(memory.editable, true);
    assert.equal(evidence.editable, false);
    assert.match(evidence.reason, /imported contract/);
    const pageIndex = selected.findIndex((file) => file.path === "apps/web/app/ops/memory/page.tsx");
    assert.ok(pageIndex === -1 || selected.findIndex((file) => file.path === "packages/evidence/src/index.ts") < pageIndex);
  });

  it("fails closed on the same oversized proposal without spending another model retry", async () => {
    const padded = "export const memory = true;\n".repeat(120);
    const oversized = proposal({
      expectedFiles: 2,
      expectedChangedLines: 100,
      newFiles: [
        { path: "src/project-memory.js", content: padded },
        { path: "test/project-memory.test.js", content: padded },
      ],
    });
    const model = new ScriptedModelAdapter([oversized, oversized, oversized]);
    const result = await runEngineeringMission(newRun(featureGoal), { model, sandbox, budgetLimits: { maxModelCalls: 6, maxRetries: 2, maxRuntimeMs: 120_000 }, writeEvidenceFile: false });
    assert.match(model.requests[0]?.messages[0]?.content ?? "", /Target no more than 108 changed lines/);
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? "", /repeated policy rejection without progress/);
    assert.equal(result.budget?.modelCalls, 2);
    assert.equal(result.budget?.retries, 1);
    assert.equal(result.candidates?.length, 2);
    assert.equal(result.candidates?.[0]?.candidateSha256, result.candidates?.[1]?.candidateSha256);
    assert.deepEqual(result.candidates?.[0]?.files, []);
    const repairRequest = model.requests[1]?.messages.at(-1)?.content ?? "";
    assert.match(repairRequest, /Measured proposal: 3 file\(s\), 245 changed line\(s\)/);
    assert.match(repairRequest, /src\/project-memory\.js: 120 line\(s\)/);
    assert.match(repairRequest, /reduce by at least 137 lines/);
  });

  it("continues when an oversized proposal is repaired below the unchanged hard limit", async () => {
    const padded = "export const memory = true;\n".repeat(120);
    const oversized = proposal({
      expectedFiles: 2,
      expectedChangedLines: 100,
      newFiles: [
        { path: "src/project-memory.js", content: padded },
        { path: "test/project-memory.test.js", content: padded },
      ],
    });
    const model = new ScriptedModelAdapter([oversized, proposal()]);
    const result = await runEngineeringMission(newRun(featureGoal), { model, sandbox, budgetLimits: { maxModelCalls: 6, maxRetries: 2, maxRuntimeMs: 120_000 }, writeEvidenceFile: false });
    assert.equal(result.outcome, "VERIFIED");
    assert.equal(result.budget?.modelCalls, 2);
    assert.equal(result.budget?.retries, 1);
    assert.equal(result.changeBudget?.maxChangedLines, 120);
    assert.equal(result.candidates?.[0]?.outcome, "POLICY_REJECTED");
    assert.equal(result.candidates?.[1]?.outcome, "PASSED");
    assert.notEqual(result.candidates?.[0]?.candidateSha256, result.candidates?.[1]?.candidateSha256);
  });

  it("classifies the spec examples deterministically and keeps constraints separate", () => {
    const cases: [string, string][] = [
      ["Find why this test fails and fix it", "BUG_FIX"],
      ["Add a human-readable summary to Evidence records", "ENHANCEMENT"],
      ["Make the approval page easier to understand", "UX_IMPROVEMENT"],
      ["Reduce retrieval latency without changing behavior", "PERFORMANCE"],
      ["Refactor the pricing module into smaller functions without changing behaviour", "REFACTOR"],
      ["Fix the SQL injection vulnerability in the search endpoint", "SECURITY_FIX"],
      ["Add a CSV export command for the run list", "FEATURE"],
      ["Find and fix one reproducible defect.", "BUG_FIX"],
    ];
    for (const [goal, type] of cases) {
      assert.equal(classifyEngineeringMission(goal).type, type, goal);
      assert.equal(classifyEngineeringMission(goal).type, type, `${goal} (repeat)`);
    }
    const golden = classifyEngineeringMission("Improve one backed record page so it shows a human-readable summary while keeping technical details available. Do not deploy. Do not change security policy.");
    assert.equal(golden.type, "ENHANCEMENT");
    assert.equal(golden.flow, "BOUNDED_CHANGE");
    assert.equal(golden.clarification, undefined);
    assert.ok(golden.constraints.some((item) => /deploy/i.test(item)));
    assert.doesNotMatch(golden.intent, /deploy/i);
    assert.equal(classifyEngineeringMission("Find why this test fails and fix it").flow, "BUG_FIX");
  });

  it("does not classify on keywords alone", () => {
    assert.equal(classifyEngineeringMission("Fix the layout so the approval page is easier to read").type, "UX_IMPROVEMENT");
    assert.equal(classifyEngineeringMission("Add a regression test that reproduces the failing toCents rounding and fix the defect").type, "BUG_FIX");
  });

  it("asks for clarification on vague requests", () => {
    for (const goal of ["Make everything much better.", "Improve it.", "Make the whole app better and faster"]) {
      const result = classifyEngineeringMission(goal);
      assert.ok(result.clarification, goal);
    }
  });

  it("derives numbered acceptance criteria without inventing requirements", () => {
    const goal = "Improve one backed record page so it shows a human-readable summary while keeping technical details available.";
    const derivation = deriveAcceptanceCriteria(goal, classifyEngineeringMission(goal));
    assert.equal(derivation.clarification, undefined);
    assert.deepEqual(derivation.criteria.map((item) => item.id), ["AC-01", "AC-02", "AC-03"]);
    assert.match(derivation.criteria[0]?.description ?? "", /human-readable summary/);
    assert.match(derivation.criteria[1]?.description ?? "", /technical details/);
    assert.equal(derivation.criteria[2]?.verification, "FULL_REGRESSION");
    assert.ok(derivation.criteria.slice(0, 2).every((item) => item.verification === "NAMED_TEST" && item.status === "PENDING"));
    const perf = deriveAcceptanceCriteria("Reduce retrieval latency without changing behavior", classifyEngineeringMission("Reduce retrieval latency without changing behavior"));
    assert.match(perf.criteria.at(-1)?.description ?? "", /preserved/);
  });
});

describe("executor v2: bounded feature flow on the clean fixture (scripted model, real tests)", () => {
  it("implements an enhancement, proves AC-01 with a new test and is independently VERIFIED", async () => {
    const input = newRun();
    const model = new ScriptedModelAdapter([proposal()]);
    const events: ExecutorEvent[] = [];
    const result = await runEngineeringMission(input, { model, sandbox, onEvent: (event) => void events.push(event), writeEvidenceFile: false });
    assert.equal(result.outcome, "VERIFIED", `${result.error ?? ""} ${JSON.stringify(result.verifier)}`);
    assert.equal(result.missionOutcomeVerified, true);
    assert.equal(result.verifier?.claim, "FEATURE_IMPLEMENTED");
    assert.equal(result.classification?.flow, "BOUNDED_CHANGE");
    assert.equal(result.classification?.type, "ENHANCEMENT");
    assert.equal(result.history?.relation, "NEW");
    assert.deepEqual(result.acceptanceCriteria?.map((item) => `${item.id}:${item.status}`), ["AC-01:MET", "AC-02:MET"]);
    assert.deepEqual(result.filesChanged.map((file) => file.path).sort(), ["src/format.js", "test/format-percent.test.js"]);
    assert.ok(result.evidence.some((item) => item.type === "BASELINE"));
    assert.ok(result.evidence.some((item) => item.type === "ACCEPTANCE"));
    assert.ok(result.evidence.some((item) => item.type === "TASK_GRAPH"));
    assert.ok(result.reproduction && result.reproduction.exitCode === 0, "baseline captured before the change");
    assert.ok(result.testsRun.some((test) => test.label.startsWith("Focused acceptance") && test.exitCode === 0));
    assert.ok(result.testsRun.some((test) => test.label.startsWith("Full regression") && test.exitCode === 0 && (test.tests ?? 0) > (result.reproduction?.tests ?? 0)));
    const tasks = result.tasks ?? [];
    assert.ok(tasks.length >= 7 && tasks.length <= 12, `bounded task count ${tasks.length}`);
    assert.ok(tasks.every((task) => /^TASK-[A-Z0-9]{10,}$/.test(task.id)));
    assert.ok(tasks.filter((task) => /IMPL\d$/.test(task.id)).every((task) => task.status === "PASSED"));
    assert.equal(tasks.find((task) => task.title === "Independent verification")?.status, "PASSED");
    assert.equal(result.changeBudget?.actualFiles, 2);
    assert.equal(result.changeBudget?.stopReason, undefined);
    assert.equal(model.requests.length, 1);
    assert.match(model.requests[0]?.messages[0]?.content ?? "", /AC-01/);
    assert.deepEqual([...new Set(events.map((event) => event.stage))], ["INSPECTING_REPOSITORY", "REPRODUCING_PROBLEM", "ANALYZING_ROOT_CAUSE", "APPLYING_PATCH", "TESTING", "VERIFYING"]);
    assert.match(worktreeFile(input.runId, "src/format.js") ?? "", /formatPercent/);
  });

  it("does not return NO_DEFECT_FOUND for a valid enhancement even though every existing test passes", async () => {
    const input = newRun();
    const result = await runEngineeringMission(input, { model: new ScriptedModelAdapter([proposal()]), sandbox, writeEvidenceFile: false });
    assert.notEqual(result.outcome, "NO_DEFECT_FOUND");
  });

  it("rejects and reverts a candidate that introduces patch-induced regressions, then accepts a clean one", async () => {
    const input = newRun();
    const breaking = proposal({ edits: [{ file: "src/format.js", search: formatAnchor, replace: `${percentHelper}${formatAnchor}` }, { file: "src/format.js", search: '"en-US"', replace: '"de-DE"' }] });
    const model = new ScriptedModelAdapter([breaking, proposal()]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "VERIFIED", result.error);
    assert.equal(result.changeBudget?.rejectedCandidates, 1);
    const induced = (result.errors ?? []).find((error) => error.introducedByCurrentPatch);
    assert.ok(induced, "a patch-induced ERR record exists");
    assert.match(induced.id, /^ERR-[A-Z0-9]{10,}$/);
    assert.equal(induced.status, "CANDIDATE_REJECTED");
    assert.match(induced.symptom, /formats USD prices/);
    assert.match(worktreeFile(input.runId, "src/format.js") ?? "", /"en-US"/);
    assert.match(model.requests[1]?.messages.at(-1)?.content ?? "", /REJECTED and reverted/);
  });

  it("stops repeated repair without progress and leaves the worktree clean", async () => {
    const input = newRun();
    const wrongTest = percentTest.replace('"50%"', '"0.5"');
    const model = new ScriptedModelAdapter([proposal({ newFiles: [{ path: "test/format-percent.test.js", content: wrongTest }] }), proposal({ newFiles: [{ path: "test/format-percent.test.js", content: wrongTest }] })]);
    const result = await runEngineeringMission(input, { model, sandbox, budgetLimits: { maxModelCalls: 6, maxRetries: 4, maxRuntimeMs: 120_000 }, writeEvidenceFile: false });
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? "", /repeated repair without progress/);
    assert.equal(model.requests.length, 2, "no apology-driven loop after the repeat");
    assert.equal(result.missionOutcomeVerified, false);
    assert.equal(worktreeFile(input.runId, "test/format-percent.test.js"), undefined);
    assert.doesNotMatch(worktreeFile(input.runId, "src/format.js") ?? "", /formatPercent/);
  });

  it("stops for review instead of blaming the patch when the full regression times out", async () => {
    const input = newRun();
    let fullSuiteRuns = 0;
    const slowSandbox: TestSandbox = {
      isolation: "LOCAL_PROCESS",
      run(workspacePath, command, timeoutMs, env) {
        const isFullSuite = !command.some((arg) => arg.endsWith(".test.js"));
        if (isFullSuite && ++fullSuiteRuns > 1) return Promise.resolve({ exitCode: null, timedOut: true, stdout: "", stderr: "", durationMs: timeoutMs, isolation: "LOCAL_PROCESS" });
        return sandbox.run(workspacePath, command, timeoutMs, env);
      },
    };
    const result = await runEngineeringMission(input, { model: new ScriptedModelAdapter([proposal()]), sandbox: slowSandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? "", /did not finish within the test timeout/);
    assert.equal((result.errors ?? []).filter((error) => error.introducedByCurrentPatch).length, 0);
    assert.equal(result.missionOutcomeVerified, false);
  });

  it("survives a failing event callback and still returns a result", async () => {
    const input = newRun();
    const result = await runEngineeringMission(input, {
      model: new ScriptedModelAdapter([proposal()]),
      sandbox,
      writeEvidenceFile: false,
      onEvent: (event) => {
        if (event.stage === "APPLYING_PATCH") throw new Error("Connection terminated due to connection timeout");
      },
    });
    assert.equal(result.outcome, "FAILED");
    assert.match(result.error ?? "", /connection timeout/);
    assert.equal(result.missionOutcomeVerified, false);
  });

  it("refuses to patch when the declared scope exceeds the change budget", async () => {
    const input = newRun();
    const model = new ScriptedModelAdapter([proposal({ expectedFiles: 9, expectedChangedLines: 400 })]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? "", /exceeds the safe change limit/);
    assert.equal(result.filesChanged.length, 0);
  });

  it("stops when the actual change greatly exceeds the declared scope", async () => {
    const input = newRun();
    const padded = `${percentTest}${Array.from({ length: 70 }, (_, index) => `// padding line ${index}`).join("\n")}\n`;
    const model = new ScriptedModelAdapter([proposal({ expectedFiles: 1, expectedChangedLines: 4, newFiles: [{ path: "test/format-percent.test.js", content: padded }] })]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? "", /greatly exceeds the declared scope/);
    assert.equal(result.missionOutcomeVerified, false);
  });

  it("does not patch when the gap between current and requested behaviour is unknown", async () => {
    const input = newRun();
    const model = new ScriptedModelAdapter([proposal({ gapKnown: false, gap: "Cannot tell which module should own the helper.", edits: [], newFiles: [] })]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "REQUIRES_REVIEW");
    assert.match(result.changeBudget?.stopReason ?? "", /unknown gap/);
    assert.equal(result.filesChanged.length, 0);
  });

  it("detects weakened existing tests and fails verification", async () => {
    const input = newRun();
    const weakening = proposal({
      edits: [
        { file: "src/format.js", search: formatAnchor, replace: `${percentHelper}${formatAnchor}` },
        { file: "test/format.test.js", search: 'assert.equal(formatPrice(1234.5), "$1,234.50");', replace: "void formatPrice(1234.5);" },
      ],
      expectedFiles: 3,
    });
    const result = await runEngineeringMission(input, { model: new ScriptedModelAdapter([weakening]), sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "FAILED");
    assert.equal(result.missionOutcomeVerified, false);
    assert.ok(result.verifier?.reasons.some((reason) => /assertions reduced/.test(reason)), JSON.stringify(result.verifier?.reasons));
  });

  it("keeps writes project-local: other-project, traversal and out-of-scope paths are rejected", async () => {
    const input = newRun();
    const escape = proposal({ newFiles: [{ path: "../../repos/defect-project/src/evil.js", content: "export const x = 1;\n" }] });
    const model = new ScriptedModelAdapter([escape, proposal()]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "VERIFIED", result.error);
    assert.equal(existsSync(join(root, "artifacts", "executor", "repos", "defect-project", "src", "evil.js")), false);
    assert.ok(result.filesChanged.every((file) => !file.path.includes("..")));
    const scope = resolveEngineeringProject(cleanProject, principal, root).profile.featureScope;
    assert.ok(featureScopeViolation("package.json", scope, undefined));
    assert.ok(featureScopeViolation("docs/notes.js", scope, undefined));
    assert.ok(featureScopeViolation("test/helper.js", scope, undefined), "non-test files may not be written in test dirs");
    assert.ok(featureScopeViolation("src/format.test.js", scope, undefined), "tests may not be written outside the test dir");
    assert.equal(featureScopeViolation("src/percent.js", scope, undefined), undefined);
    assert.equal(featureScopeViolation("test/percent.test.js", scope, undefined), undefined);
  });

  it("asks for clarification on a vague request with no model call, no tests and no change", async () => {
    const input = newRun("Make everything much better.");
    const model = new ScriptedModelAdapter([proposal()]);
    const result = await runEngineeringMission(input, { model, sandbox, writeEvidenceFile: false });
    assert.equal(result.outcome, "NEEDS_CLARIFICATION");
    assert.equal(model.requests.length, 0);
    assert.equal(result.testsRun.length, 0);
    assert.equal(result.filesChanged.length, 0);
    assert.equal(result.missionOutcomeVerified, false);
  });
});

describe("executor v2: BUNTY self-modification boundary for feature missions", () => {
  const project = resolveEngineeringProject(buntyProject, principal, root);
  const policy = { extraProtected: project.profile.protectedPaths };

  it("allows only the approved record/UI source and test locations", () => {
    const scope = project.profile.featureScope;
    for (const file of [
      "services/engineering-executor/src/executor.ts",
      "services/engineering-executor/src/feature-verifier.ts",
      "packages/ui/src/mission-control.ts",
      "apps/web/app/api/missions/[runId]/actions/route.ts",
      "packages/security/src/auth.ts",
      "intelligence/models/src/model-registry.ts",
      "packages/domain/src/jev-shadow.ts",
      "package.json",
      ".env",
      "tests/record-summary.spec.ts",
      "scripts/security-check.mjs",
    ]) {
      assert.ok(featureScopeViolation(file, scope, policy), file);
    }
    for (const file of ["packages/ui/src/record-summary.ts", "tests/record-summary.test.ts", "apps/web/app/record-view.tsx"]) {
      assert.equal(featureScopeViolation(file, scope, policy), undefined, file);
    }
  });
});

describe("executor v2: test integrity, ERR-ID, change budget and mission history units", () => {
  it("measures assertion, test-case, skip and only changes", () => {
    const before = testFileMetrics('test("a", () => { assert.equal(1, 1); assert.ok(true); });');
    const removed = testFileMetrics('test("a", () => { assert.equal(1, 1); });');
    const skipped = testFileMetrics('test.skip("a", () => { assert.equal(1, 1); assert.ok(true); });');
    const focused = testFileMetrics('test.only("a", () => { assert.equal(1, 1); assert.ok(true); });');
    assert.match(compareTestMetrics("t", before, removed).join(), /assertions reduced/);
    assert.match(compareTestMetrics("t", before, skipped).join(), /skipped/);
    assert.match(compareTestMetrics("t", before, focused).join(), /\.only/);
    assert.deepEqual(compareTestMetrics("t", before, before), []);
  });

  it("gives failures stable ERR-IDs, links repeats across runs and separates existing failures from patch-induced ones", () => {
    const taskId = "TASK-ABCDEFGHIJ" as BuntyId<"TASK">;
    const first = new ErrorRegistry("RUN-AAAAAAAAAAAA" as BuntyId<"RUN">);
    const [existing] = first.observe([{ name: "cart total sums line items exactly" }], taskId, { baseline: true });
    assert.ok(existing);
    assert.equal(existing.introducedByCurrentPatch, false);
    assert.equal(existing.status, "EXISTING");
    assert.equal(first.observe([{ name: "cart total sums line items exactly (12ms)" }], taskId, { baseline: true })[0]?.id, existing.id, "same failure, same ERR-ID");
    const signatures = new Set([existing.signature]);
    const [induced] = first.observe([{ name: "formats USD prices" }], taskId, { baseline: false, baselineSignatures: signatures });
    assert.equal(induced?.introducedByCurrentPatch, true);
    assert.equal(first.observe([{ name: "cart total sums line items exactly" }], taskId, { baseline: false, baselineSignatures: signatures })[0]?.introducedByCurrentPatch, false);
    const second = new ErrorRegistry("RUN-BBBBBBBBBBBB" as BuntyId<"RUN">, first.list());
    const [repeat] = second.observe([{ name: "cart total sums line items exactly" }], taskId, { baseline: true });
    assert.equal(repeat?.duplicateOf, existing.id);
    assert.notEqual(repeat?.id, existing.id);
    assert.equal(failureSignature({ name: "A b" }), failureSignature({ name: "a  B" }));
    assert.equal(second.resolveAbsent(new Set()), 1);
    assert.equal(second.list()[0]?.status, "RESOLVED");
  });

  it("rejects worse candidates and stops repeated failures", () => {
    const budget = new ChangeBudget({ maxFiles: 4, maxChangedLines: 120 });
    assert.equal(budget.declare(2, 20), undefined);
    assert.equal(budget.measure(2, 30), undefined);
    assert.ok(budget.measure(5, 30), "file limit");
    const fresh = new ChangeBudget({ maxFiles: 4, maxChangedLines: 120 });
    fresh.declare(1, 10);
    assert.ok(fresh.measure(1, 80), "greatly exceeds declared lines");
    const thrash = new ChangeBudget({ maxFiles: 4, maxChangedLines: 120 });
    assert.equal(thrash.assessAttempt(["x", "y"], 1, ["x", "y"]).action, "REJECT_CANDIDATE");
    assert.equal(thrash.assessAttempt([], 0, ["z"]).action, "CONTINUE");
    assert.equal(thrash.assessAttempt([], 0, ["z"]).action, "STOP");
    assert.equal(thrash.snapshot().rejectedCandidates, 1);
  });

  it("detects duplicate, continuation, correction, reopen and retry against prior missions", () => {
    const commit = "abc123def456";
    const prior = (overrides: Partial<PriorMission>): PriorMission => ({
      runId: "RUN-PRIOR0000001",
      projectId: cleanProject,
      goal: featureGoal,
      intent: featureGoal,
      type: "ENHANCEMENT",
      outcome: "VERIFIED",
      verified: true,
      sourceCommit: commit,
      errors: [],
      ...overrides,
    });
    const intent = featureGoal;
    assert.equal(classifyMissionRelation(intent, featureGoal, "ENHANCEMENT", commit, [prior({})]).relation, "DUPLICATE");
    assert.equal(classifyMissionRelation(intent, featureGoal, "ENHANCEMENT", "different-commit", [prior({})]).relation, "NEW");
    assert.equal(classifyMissionRelation(intent, featureGoal, "ENHANCEMENT", commit, [prior({ outcome: "FAILED", verified: false })]).relation, "RETRY");
    const laterFailure = prior({ runId: "RUN-PRIOR0000002", outcome: "REQUIRES_REVIEW", verified: false });
    const twin = classifyMissionRelation(intent, featureGoal, "ENHANCEMENT", commit, [laterFailure, prior({})]);
    assert.equal(twin.relation, "DUPLICATE", "a verified twin on the same commit wins over a later failed attempt");
    assert.equal(twin.priorRunId, "RUN-PRIOR0000001");
    assert.equal(classifyMissionRelation(intent, `Continue ${"RUN-PRIOR0000001"}: also add a formatRatio helper`, "ENHANCEMENT", commit, [prior({})]).relation, "CONTINUATION");
    assert.equal(classifyMissionRelation(intent, "The formatPercent helper from RUN-PRIOR0000001 was wrong; correct it to keep one decimal", "BUG_FIX", commit, [prior({})]).relation, "CORRECTION");
    assert.equal(classifyMissionRelation(intent, "The formatPercent helper percentage string format module ratio is broken again", "BUG_FIX", commit, [prior({})]).relation, "REOPEN");
    assert.equal(classifyMissionRelation(intent, "Add a CSV export command for the run list", "FEATURE", commit, [prior({})]).relation, "NEW");
    assert.equal(classifyMissionRelation(intent, featureGoal, "ENHANCEMENT", commit, []).relation, "NEW");
  });

  it("loads mission history from evidence files and short-circuits a verified duplicate without redoing work", async () => {
    const temp = mkdtempSync(join(tmpdir(), "bunty-history-"));
    try {
      const dir = join(temp, "artifacts", "executor", "evidence");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "RUN-PRIOR0000001.json"), JSON.stringify({ runId: "RUN-PRIOR0000001", projectId: cleanProject, goal: featureGoal, result: { outcome: "VERIFIED", missionOutcomeVerified: true, classification: { type: "ENHANCEMENT", intent: featureGoal }, workspace: { sourceCommit: "abc" }, errors: [] } }));
      writeFileSync(join(dir, "RUN-OTHERPROJ001.json"), JSON.stringify({ runId: "RUN-OTHERPROJ001", projectId: buntyProject, goal: featureGoal, result: { outcome: "VERIFIED" } }));
      const history = loadMissionHistory(temp, cleanProject);
      assert.deepEqual(history.map((item) => item.runId), ["RUN-PRIOR0000001"]);
      assert.equal(history[0]?.verified, true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }

    const firstInput = newRun();
    const first = await runEngineeringMission(firstInput, { model: new ScriptedModelAdapter([proposal()]), sandbox, writeEvidenceFile: true });
    const evidenceFile = join(root, "artifacts", "executor", "evidence", `${firstInput.runId}.json`);
    try {
      assert.equal(first.outcome, "VERIFIED", first.error);
      const model = new ScriptedModelAdapter([proposal()]);
      const duplicate = await runEngineeringMission(newRun(), { model, sandbox, writeEvidenceFile: false });
      assert.equal(duplicate.outcome, "DUPLICATE");
      assert.equal(duplicate.history?.priorRunId, firstInput.runId);
      assert.equal(model.requests.length, 0);
      assert.equal(duplicate.testsRun.length, 0);
      assert.equal(duplicate.filesChanged.length, 0);
      const recordOnly = await runEngineeringMission(newRun(), { model: new ScriptedModelAdapter([proposal()]), sandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" });
      assert.equal(recordOnly.history?.relation, "DUPLICATE");
      assert.equal(recordOnly.outcome, "VERIFIED");
    } finally {
      rmSync(evidenceFile, { force: true });
    }
  });
});

describe("executor v2: mission control mapping", () => {
  it("shows the mission type, a readable title and feature stage labels before approval", () => {
    const result = submitMissionCommand({ command: featureGoal, projectId: cleanProject, requestedMode: "EXECUTE" });
    assert.equal(result.understanding.missionType, "ENHANCEMENT");
    assert.equal(result.understanding.missionFlow, "BOUNDED_CHANGE");
    assert.match(result.understanding.title, /^Enhancement: Add a formatPercent helper/);
    assert.ok(result.stages.some((stage) => stage.label === "Capturing current behaviour"));
    const bug = submitMissionCommand({ command: "Find and fix one reproducible defect.", projectId: cleanProject, requestedMode: "EXECUTE" });
    assert.equal(bug.understanding.title, "Find and fix one reproducible defect in Clean project fixture".replace("Clean project fixture", bug.understanding.project.name));
    assert.ok(bug.stages.some((stage) => stage.label === "Reproducing problem"));
    const vague = submitMissionCommand({ command: "Make everything much better.", projectId: cleanProject, requestedMode: "EXECUTE" });
    assert.ok(vague.understanding.clarification);
  });
});
