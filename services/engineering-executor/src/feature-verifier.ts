import { acceptanceTestPattern } from "./acceptance.js";
import { countLines, featureScopeViolation } from "./feature-patch.js";
import { failureSignature } from "./error-registry.js";
import type { FeatureScope } from "./project-registry.js";
import { checkTestIntegrity, type TestIntegrityReport } from "./test-integrity.js";
import { buildTestRunRecord, mergeShardRecords, testRunPassed } from "./test-runner.js";
import type { ExecutorToolbox } from "./tools.js";
import { executorArtifactId, type AcceptanceCriterion, type StagedSelection, type StagedValidation, type TestRunRecord, type VerifierReport, type VerifierVerdict } from "./types.js";

export interface FeatureVerifierInput {
  readonly toolbox: ExecutorToolbox;
  readonly baseline: TestRunRecord;
  readonly criteria: readonly AcceptanceCriterion[];
  readonly scope: FeatureScope;
  readonly validation?: StagedValidation;
}

export interface FeatureVerifierOutput {
  readonly report: VerifierReport;
  readonly tests: readonly TestRunRecord[];
  readonly criteria: readonly AcceptanceCriterion[];
  readonly integrity: TestIntegrityReport;
  readonly changedFiles: readonly string[];
  readonly changedLines: number;
  readonly newFailures: readonly string[];
  readonly unverifiedFiles: readonly string[];
}

export async function verifyFeatureMission(input: FeatureVerifierInput): Promise<FeatureVerifierOutput> {
  const { toolbox, baseline, scope } = input;
  const runId = toolbox.workspace.runId;
  const source = toolbox.workspace.sourceCommit;
  const checks: { name: string; passed: boolean; detail: string }[] = [];
  const tests: TestRunRecord[] = [];

  const tracked = (await toolbox.git(["diff", "--name-only", source])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const untracked = (await toolbox.git(["ls-files", "--others", "--exclude-standard"])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const changedFiles = [...new Set([...tracked, ...untracked])];
  const numstat = (await toolbox.git(["diff", "--numstat", source])).trim();
  let changedLines = numstat ? numstat.split(/\r?\n/).reduce((sum, line) => {
    const [added, deleted] = line.split("\t");
    return sum + Math.max(Number(added) || 0, Number(deleted) || 0);
  }, 0) : 0;
  for (const file of untracked) changedLines += countLines(toolbox.readFile(file, 512_000));

  checks.push({ name: "Current behaviour captured before the change", passed: baseline.exitCode !== null && !baseline.timedOut && (baseline.tests ?? 0) > 0, detail: `${baseline.command} exited ${baseline.exitCode}; ${baseline.tests ?? "?"} tests, ${baseline.fail ?? "?"} failing` });
  const behaviourCriteria = input.criteria.filter((item) => item.verification === "NAMED_TEST");
  checks.push({ name: "Acceptance criteria defined", passed: behaviourCriteria.length > 0, detail: input.criteria.map((item) => `${item.id}: ${item.description}`).join(" | ") || "none" });

  const sourceChanges = changedFiles.filter((file) => !/(^|\/)(test|tests|__tests__|spec)\//i.test(file) && !/\.(test|spec)\.[cm]?[jt]sx?$/i.test(file));
  checks.push({ name: "Implementation diff present", passed: sourceChanges.length > 0, detail: sourceChanges.length > 0 ? `Changed: ${sourceChanges.join(", ")}` : "No implementation file changed." });
  const violations = changedFiles.map((file) => ({ file, violation: featureScopeViolation(file, scope, toolbox.writePolicy) })).filter((item) => item.violation);
  checks.push({ name: "Diff stays inside the approved feature scope", passed: violations.length === 0, detail: violations.length === 0 ? `All ${changedFiles.length} changed file(s) are inside ${[...scope.sourceDirectories, ...scope.testDirectories].join(", ")} and outside protected paths.` : violations.map((item) => `${item.file}: ${item.violation}`).join("; ") });
  const withinBudget = changedFiles.length <= scope.maxFiles && changedLines <= scope.maxChangedLines;
  checks.push({ name: "Change within the safe change limit", passed: withinBudget, detail: `${changedFiles.length}/${scope.maxFiles} files, ${changedLines}/${scope.maxChangedLines} lines` });

  const integrity = await checkTestIntegrity(toolbox);
  checks.push({ name: "Tests were not removed, weakened or skipped", passed: integrity.passed, detail: integrity.passed ? `Added ${integrity.addedTestFiles.join(", ") || "none"}; modified ${integrity.modifiedTestFiles.join(", ") || "none"}; deleted none.` : integrity.violations.join("; ") });

  const proofFiles = [...integrity.addedTestFiles, ...integrity.modifiedTestFiles];
  let focused: TestRunRecord | undefined;
  if (proofFiles.length > 0) {
    const run = await toolbox.runTests(proofFiles);
    focused = buildTestRunRecord(runId, "VERIFYFOC", "Verifier: acceptance tests re-run", run.command, run.result, toolbox.root, toolbox.profile);
    tests.push(focused);
  }
  checks.push({ name: "Acceptance tests pass", passed: Boolean(focused && testRunPassed(focused)), detail: focused ? `${focused.command} → exit ${focused.exitCode}; ${focused.tests ?? "?"} tests, ${focused.pass ?? "?"} pass, ${focused.fail ?? "?"} fail` : "No new or modified test proves the acceptance criteria." });

  let selection: StagedSelection | undefined;
  let regression: TestRunRecord;
  if (input.validation) {
    selection = input.validation.select(changedFiles, toolbox.root);
    const label = `Verifier: ${selection.mode === "FULL" ? "full sharded" : "targeted"} regression re-run (selection ${selection.selectionSha256.slice(0, 12)})`;
    regression = mergeShardRecords(runId, "VERIFYREG", label, await toolbox.runShards(selection.files), toolbox.root, toolbox.profile);
  } else {
    const regressionRun = await toolbox.runTests([]);
    regression = buildTestRunRecord(runId, "VERIFYREG", "Verifier: full regression re-run", regressionRun.command, regressionRun.result, toolbox.root, toolbox.profile);
  }
  tests.push(regression);
  const baselineSignatures = new Set(baseline.failingTests.map((name) => failureSignature({ name })));
  const newFailures = regression.failingTests.filter((name) => !baselineSignatures.has(failureSignature({ name })));
  const regressionClean = testRunPassed(regression);
  checks.push({ name: "No patch-induced regressions", passed: newFailures.length === 0 && !regression.timedOut && regression.exitCode !== null, detail: newFailures.length === 0 ? `${regression.command} → exit ${regression.exitCode}; ${regression.tests ?? "?"} tests, ${regression.fail ?? "?"} fail${regression.fail ? " (all pre-existing)" : ""}` : `New failures: ${newFailures.join("; ")}` });
  let testsKept: boolean;
  if (selection) {
    const after = new Map((regression.shards ?? []).map((shard) => [shard.file, shard.tests]));
    const compared = (baseline.shards ?? []).filter((shard) => after.has(shard.file));
    const reduced = compared.filter((shard) => shard.tests !== undefined && (after.get(shard.file) ?? 0) < shard.tests);
    testsKept = reduced.length === 0;
    checks.push({ name: "Test count not reduced", passed: testsKept, detail: testsKept ? `per-file counts kept for ${compared.length} shard(s) run before and after` : reduced.map((shard) => `${shard.file}: before ${shard.tests}, after ${after.get(shard.file) ?? "NOT_REPORTED"}`).join("; ") });
  } else {
    testsKept = baseline.tests === undefined || regression.tests === undefined || regression.tests >= baseline.tests;
    checks.push({ name: "Test count not reduced", passed: testsKept, detail: `before ${baseline.tests ?? "NOT_REPORTED"}, after ${regression.tests ?? "NOT_REPORTED"}` });
  }

  const passingNames = [...(focused?.passingTests ?? []), ...(regression.passingTests ?? [])];
  const criteria = input.criteria.map((criterion): AcceptanceCriterion => {
    if (criterion.verification === "FULL_REGRESSION") {
      if (selection?.mode === "TARGETED") return { ...criterion, status: "NOT_MET", evidence: `${regression.testId}: TARGETED regression only (${regression.tests ?? "?"} tests, ${regression.fail ?? "?"} fail); the complete regression is not run by the executor and must be run by the caller before acceptance` };
      const met = regressionClean && newFailures.length === 0;
      return { ...criterion, status: met ? "MET" : "NOT_MET", evidence: `${regression.testId}: ${selection ? "full sharded regression, " : ""}${regression.tests ?? "?"} tests, ${regression.fail ?? "?"} fail` };
    }
    if (criterion.verification === "DIFF_POLICY") return { ...criterion, status: violations.length === 0 && withinBudget ? "MET" : "NOT_MET", evidence: "verifier diff checks" };
    const pattern = acceptanceTestPattern(criterion.id);
    const proving = passingNames.filter((name) => pattern.test(name));
    return { ...criterion, status: proving.length > 0 ? "MET" : "NOT_MET", evidence: proving.length > 0 ? `${focused?.testId ?? regression.testId}: ${proving.slice(0, 3).join("; ")}` : "No passing test names this criterion." };
  });
  const unmet = criteria.filter((item) => item.status !== "MET" && item.verification === "NAMED_TEST");
  checks.push({ name: "Every acceptance criterion is proven by a passing test", passed: unmet.length === 0 && behaviourCriteria.length > 0, detail: criteria.map((item) => `${item.id} ${item.status}`).join(", ") });

  const unverifiedFiles = changedFiles.filter((file) => scope.unverifiedExtensions.some((extension) => file.endsWith(extension)));

  const hardFailures = ["Implementation diff present", "Diff stays inside the approved feature scope", "Change within the safe change limit", "Tests were not removed, weakened or skipped", "Acceptance tests pass", "No patch-induced regressions", "Every acceptance criterion is proven by a passing test", "Acceptance criteria defined"];
  let verdict: VerifierVerdict;
  if (!checks[0]?.passed) verdict = "INCONCLUSIVE";
  else if (checks.some((check) => hardFailures.includes(check.name) && !check.passed)) verdict = "FAILED";
  else if (!regressionClean || !testsKept) verdict = "PARTIAL";
  else verdict = "VERIFIED";
  const failed = checks.filter((check) => !check.passed);
  const report: VerifierReport = {
    verdict,
    claim: "FEATURE_IMPLEMENTED",
    reasons: failed.length === 0 ? checks.map((check) => `${check.name}: PASS`) : failed.map((check) => `${check.name}: ${check.detail}`),
    evidenceId: executorArtifactId("EVD", runId, "VERIFIER"),
    checks,
  };
  return { report, tests, criteria, integrity, changedFiles, changedLines, newFailures, unverifiedFiles };
}
