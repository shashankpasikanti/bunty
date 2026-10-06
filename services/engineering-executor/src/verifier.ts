import { buildTestRunRecord, testRunPassed } from "./test-runner.js";
import type { ExecutorToolbox } from "./tools.js";
import { executorArtifactId, type TestRunRecord, type VerifierReport, type VerifierVerdict } from "./types.js";

export interface VerifierInput {
  readonly toolbox: ExecutorToolbox;
  readonly claim: "DEFECT_FIXED" | "NO_DEFECT_NO_CHANGE";
  readonly reproduction?: TestRunRecord;
}

export interface VerifierOutput {
  readonly report: VerifierReport;
  readonly tests: readonly TestRunRecord[];
  readonly changedFiles: readonly string[];
}

export async function verifyMission(input: VerifierInput): Promise<VerifierOutput> {
  const { toolbox, claim, reproduction } = input;
  const runId = toolbox.workspace.runId;
  const checks: { name: string; passed: boolean; detail: string }[] = [];
  const tests: TestRunRecord[] = [];

  const tracked = (await toolbox.git(["diff", "--name-only", toolbox.workspace.sourceCommit])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const untracked = (await toolbox.git(["ls-files", "--others", "--exclude-standard"])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const changedFiles = [...new Set([...tracked, ...untracked])];

  const full = await toolbox.runTests([]);
  const regression = buildTestRunRecord(runId, "VERIFYREG", "Verifier: full regression re-run", full.command, full.result, toolbox.root, toolbox.profile);
  tests.push(regression);

  if (claim === "NO_DEFECT_NO_CHANGE") {
    checks.push({ name: "No source changes", passed: changedFiles.length === 0, detail: changedFiles.length === 0 ? "Worktree is identical to the source commit." : `Unexpected changes: ${changedFiles.join(", ")}` });
    checks.push({ name: "Full suite passes on unmodified code", passed: testRunPassed(regression), detail: summarize(regression) });
    const verdict: VerifierVerdict = checks.every((check) => check.passed) ? "VERIFIED" : "INCONCLUSIVE";
    return { report: report(runId, verdict, claim, checks), tests, changedFiles };
  }

  const reproducedBefore = Boolean(reproduction && reproduction.exitCode !== 0 && reproduction.failingTests.length > 0);
  checks.push({ name: "Defect reproduced before patch", passed: reproducedBefore, detail: reproduction ? `${reproduction.command} exited ${reproduction.exitCode} with ${reproduction.failingTests.length} failing test(s): ${reproduction.failingTests.join("; ")}` : "No reproduction evidence recorded." });

  checks.push({ name: "Source diff present", passed: tracked.length > 0, detail: tracked.length > 0 ? `Changed: ${tracked.join(", ")}` : "No tracked file changed." });
  checks.push({ name: "No new untracked files", passed: untracked.length === 0, detail: untracked.length === 0 ? "None." : untracked.join(", ") });
  const violations = changedFiles.map((file) => ({ file, violation: toolbox.writeViolation(file) })).filter((item) => item.violation);
  checks.push({ name: "Diff respects write policy", passed: violations.length === 0, detail: violations.length === 0 ? "No tests, secrets, security policy, deployment or dependency files changed." : violations.map((item) => `${item.file}: ${item.violation}`).join("; ") });

  let focusedPassed = false;
  if (reproduction && reproduction.failingFiles.length > 0) {
    const focused = await toolbox.runTests(reproduction.failingFiles);
    const focusedRecord = buildTestRunRecord(runId, "VERIFYFOC", "Verifier: original reproduction re-run", focused.command, focused.result, toolbox.root, toolbox.profile);
    tests.unshift(focusedRecord);
    const stillFailing = reproduction.failingTests.filter((name) => focusedRecord.failingTests.includes(name));
    focusedPassed = testRunPassed(focusedRecord) && stillFailing.length === 0;
    checks.push({ name: "Original failing tests now pass", passed: focusedPassed, detail: `${summarize(focusedRecord)}${stillFailing.length ? `; still failing: ${stillFailing.join("; ")}` : ""}` });
  } else if (reproduction && reproduction.failingTests.length > 0) {
    const stillFailing = reproduction.failingTests.filter((name) => regression.failingTests.includes(name));
    focusedPassed = testRunPassed(regression) && stillFailing.length === 0;
    checks.push({ name: "Original failures are gone", passed: focusedPassed, detail: `Re-checked through the full suite (the failures were not tied to a test file): ${summarize(regression)}${stillFailing.length ? `; still failing: ${stillFailing.join("; ")}` : ""}` });
  } else {
    checks.push({ name: "Original failing tests now pass", passed: false, detail: "Reproduction did not identify a failing test file to re-run." });
  }

  const regressionPassed = testRunPassed(regression);
  checks.push({ name: "Full regression passes", passed: regressionPassed, detail: summarize(regression) });
  const testsKept = reproduction?.tests === undefined || regression.tests === undefined || regression.tests >= reproduction.tests;
  checks.push({ name: "No tests removed", passed: testsKept, detail: `before ${reproduction?.tests ?? "NOT_REPORTED"}, after ${regression.tests ?? "NOT_REPORTED"}` });

  let verdict: VerifierVerdict;
  if (!reproducedBefore) verdict = "INCONCLUSIVE";
  else if (tracked.length === 0 || untracked.length > 0 || violations.length > 0 || !focusedPassed) verdict = "FAILED";
  else if (!regressionPassed || !testsKept) verdict = "PARTIAL";
  else verdict = "VERIFIED";
  return { report: report(runId, verdict, claim, checks), tests, changedFiles };
}

function report(runId: string, verdict: VerifierVerdict, claim: VerifierReport["claim"], checks: VerifierReport["checks"]): VerifierReport {
  const failed = checks.filter((check) => !check.passed);
  return {
    verdict,
    claim,
    reasons: failed.length === 0 ? checks.map((check) => `${check.name}: PASS`) : failed.map((check) => `${check.name}: ${check.detail}`),
    evidenceId: executorArtifactId("EVD", runId, "VERIFIER"),
    checks,
  };
}

function summarize(record: TestRunRecord): string {
  return `${record.command} → exit ${record.exitCode}${record.timedOut ? " (timed out)" : ""}; ${record.tests ?? "?"} tests, ${record.pass ?? "?"} pass, ${record.fail ?? "?"} fail`;
}
