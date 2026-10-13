import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { stableEvidenceHash } from "../../../packages/evidence/src/index.js";
import {
  compareTestMetrics,
  detectTestSandbox,
  isTestFile,
  parseTapOutput,
  profileCommandViolation,
  runGit,
  runnableTestPath,
  testFileMetrics,
  type EngineeringProject,
  type TestSandbox,
} from "../../engineering-executor/src/index.js";
import type { BaselineAttestation } from "./baseline-attestation.js";
import type { ChangePackage } from "./change-package.js";
import { acceptanceMode, collectAcceptanceEvidence, describeAcceptanceFailures, worktreeReader, type AcceptanceEvidence } from "./acceptance-evidence.js";
import { describeUnmatched, matchTestRequirements, type RequirementMatch, type TestRunNames } from "./test-identity.js";
import { detectProcessInterruption, startHeartbeat, type Heartbeat, type InterruptionEvidence } from "./host-suspend.js";
import { runShardedSuite, type ShardResult, type TestManifest } from "./test-manifest.js";
import type { WorkOrder } from "./work-order.js";

export type CheckName = "TYPECHECK" | "TEST" | "FULL_REGRESSION" | "SECURITY" | "WEB_BUILD" | "LINT" | "NAMED_TESTS" | "ACCEPTANCE_EVIDENCE";
/**
 * FAIL means the command executed and produced failing evidence. NOT_RUN means it never started; INTERRUPTED means the host
 * or environment stopped it (DEC-036). Neither of the last two is a pass, and neither is a test failure.
 */
export type CheckStatus = "PASS" | "FAIL" | "NOT_RUN" | "INTERRUPTED" | "SKIPPED_NOT_APPLICABLE" | "NOT_CONFIGURED";
export type NotRunReason = "RUNTIME_BUDGET_EXHAUSTED" | "PREVIOUS_STAGE_INTERRUPTED" | "HOST_SUSPENDED";

export const UNEXECUTED_STATUSES: readonly CheckStatus[] = ["NOT_RUN", "INTERRUPTED"];

export interface VerificationCheck {
  readonly name: CheckName;
  readonly status: CheckStatus;
  readonly notRunReason?: NotRunReason;
  readonly interruption?: InterruptionEvidence;
  readonly command?: string;
  readonly exitCode?: number | null;
  readonly timedOut?: boolean;
  readonly durationMs?: number;
  readonly tests?: number;
  readonly pass?: number;
  readonly fail?: number;
  readonly failingTests?: readonly string[];
  readonly detail: string;
}

export interface TestIntegrityResult {
  readonly passed: boolean;
  readonly violations: readonly string[];
}

export interface VerificationResult {
  readonly TEST_RUN_ID: BuntyId<"TRUN">;
  readonly WORK_ID: BuntyId<"WORK">;
  readonly PATCH_ID: BuntyId<"PATCH">;
  readonly isolation: TestSandbox["isolation"];
  readonly checks: readonly VerificationCheck[];
  readonly testIntegrity: TestIntegrityResult;
  readonly namedTests: { readonly required: readonly string[]; readonly satisfied: readonly string[]; readonly missing: readonly string[]; readonly matches?: readonly RequirementMatch[]; readonly acceptanceScope?: AcceptanceTestScope };
  /** Stage 4 evidence: the complete sharded regression of this patch, compared against the baseline attestation. */
  readonly fullRegression?: FullRegressionEvidence;
  /** Structured acceptance evidence: each behavioural AC bound to one test, each scope criterion proven by the diff. */
  readonly acceptance?: AcceptanceEvidence;
  /** The first host or environment interruption observed during this verification (DEC-036). */
  readonly interruption?: InterruptionEvidence;
  readonly passed: boolean;
}

/**
 * Which test titles named-test requirements were matched against. A structured work order is matched only against the
 * NAMED_TESTS run over the patch's own test files; full-regression titles never enter its acceptance-ID namespace.
 */
export interface AcceptanceTestScope {
  readonly mode: "PATCH_TEST_FILES" | "ALL_TEST_RUNS";
  readonly files: readonly string[];
}

export interface FullRegressionEvidence {
  readonly PATCH_ID: BuntyId<"PATCH">;
  readonly attestationId: string;
  readonly attestationBodySha256: string;
  readonly revision: string;
  readonly manifestSha256: string;
  readonly newTests: readonly string[];
  readonly shards: readonly Omit<ShardResult, "passingTests">[];
  readonly totals: { readonly tests: number; readonly pass: number; readonly fail: number };
  readonly attestedTests: number;
  readonly issues: readonly string[];
  readonly passed: boolean;
}

/** Inputs for the staged full regression; without them BUNTY's own verification cannot pass. */
export interface StagedVerification {
  readonly attestation: BaselineAttestation;
  readonly manifest: TestManifest;
}

/** Exact commands BUNTY may run when it verifies its own repository; nothing else is executed. */
export const BUNTY_VERIFICATION_COMMANDS: Readonly<Record<"TYPECHECK" | "TEST" | "SECURITY" | "WEB_BUILD", readonly string[]>> = {
  TYPECHECK: ["npm", "run", "typecheck"],
  TEST: ["npm", "test"],
  SECURITY: ["npm", "run", "security"],
  WEB_BUILD: ["npm", "run", "web:build"],
};

const sameCommand = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((part, index) => part === b[index]);

export function verificationCommandViolation(project: EngineeringProject, command: readonly string[]): string | undefined {
  if (project.id === "PRJ-PHASE1000" && Object.values(BUNTY_VERIFICATION_COMMANDS).some((allowed) => sameCommand(allowed, command))) return undefined;
  return profileCommandViolation(project.profile, command);
}

async function blobAt(worktree: string, revision: string, path: string): Promise<string | undefined> {
  const result = await runGit(["show", `${revision}:${path}`], worktree);
  return result.exitCode === 0 ? result.stdout : undefined;
}

export async function checkPackageTestIntegrity(worktree: string, changePackage: ChangePackage, project: EngineeringProject): Promise<TestIntegrityResult> {
  const pattern = project.profile.featureScope.testFilePattern;
  const isTest = (path: string) => pattern.test(path) || isTestFile(path);
  const violations: string[] = [];
  for (const file of changePackage.FILES_CHANGED) {
    if (file.status === "R" && file.from && isTest(file.from)) violations.push(`${file.from}: existing test file renamed to ${file.path}`);
    if (!isTest(file.path)) continue;
    if (file.status === "D") {
      violations.push(`${file.path}: existing test file deleted`);
      continue;
    }
    const after = testFileMetrics(readFileSync(join(worktree, file.path), "utf8"));
    const before = file.status === "A" ? undefined : await blobAt(worktree, changePackage.BASE_REVISION, file.from ?? file.path);
    if (before === undefined) {
      if (after.testCases === 0 || after.assertions === 0) violations.push(`${file.path}: new test file has no test cases or no assertions`);
      if (after.skips > 0 || after.focusOnly > 0) violations.push(`${file.path}: new test file skips or focuses tests`);
      continue;
    }
    violations.push(...compareTestMetrics(file.path, testFileMetrics(before), after));
  }
  return { passed: violations.length === 0, violations };
}

export interface VerifyOptions {
  readonly worktree: string;
  readonly project: EngineeringProject;
  readonly order: WorkOrder;
  readonly changePackage: ChangePackage;
  readonly root?: string;
  readonly sandbox?: TestSandbox;
  readonly now?: () => number;
  readonly staged?: StagedVerification;
  /** Process heartbeat for host-suspend detection; defaults to a real timer unless a test clock is injected. */
  readonly heartbeat?: Heartbeat;
}

/**
 * BUNTY re-runs verification itself in the change worktree; the executor's own test claims are not used as proof.
 */
export async function verifyChangePackage(options: VerifyOptions): Promise<VerificationResult> {
  const heartbeat = options.heartbeat ?? (options.now ? { maxGapSince: () => 0, stop: () => undefined } : startHeartbeat());
  try {
    return await verifyWithHeartbeat(options, heartbeat);
  } finally {
    heartbeat.stop();
  }
}

async function verifyWithHeartbeat(options: VerifyOptions, heartbeat: Heartbeat): Promise<VerificationResult> {
  const { worktree, project, order, changePackage } = options;
  const now = options.now ?? Date.now;
  const started = now();
  const sandbox = options.sandbox ?? (await detectTestSandbox(options.root ?? process.cwd(), project));
  const profile = project.profile;
  const isBunty = project.id === "PRJ-PHASE1000";
  const deadline = started + order.TOOL_BUDGET.maxRuntimeMs;
  const checks: VerificationCheck[] = [];
  const testRuns: TestRunNames[] = [];
  const acceptanceRuns: TestRunNames[] = [];
  let interruption: InterruptionEvidence | undefined;

  const notRunReason = (): NotRunReason => (interruption?.CODE === "HOST_SUSPENDED" ? "HOST_SUSPENDED" : interruption ? "PREVIOUS_STAGE_INTERRUPTED" : "RUNTIME_BUDGET_EXHAUSTED");
  const notRun = (name: CheckName, command?: string): VerificationCheck => {
    const reason = notRunReason();
    return { name, status: "NOT_RUN", ...(command ? { command } : {}), notRunReason: reason, detail: `not run: ${reason}` };
  };

  const run = async (name: CheckName, command: readonly string[]): Promise<VerificationCheck> => {
    if (interruption) return notRun(name, command.join(" "));
    const violation = verificationCommandViolation(project, command);
    if (violation) return { name, status: "FAIL", command: command.join(" "), detail: `refused: ${violation}` };
    const remaining = deadline - now();
    if (remaining <= 0) return notRun(name, command.join(" "));
    const timeoutMs = Math.min(profile.commandTimeoutMs, remaining);
    const windowStart = now();
    const result = await sandbox.run(worktree, command, timeoutMs, profile.env);
    const output = `${result.stdout}\n${result.stderr}`;
    const suspended = detectProcessInterruption({ command: command.join(" "), timeoutMs, durationMs: result.durationMs, exitCode: result.exitCode, timedOut: result.timedOut, maxHeartbeatGapMs: heartbeat.maxGapSince(windowStart), stdout: result.stdout, stderr: result.stderr });
    if (suspended) {
      interruption ??= suspended;
      return { name, status: "INTERRUPTED", command: command.join(" "), exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs, interruption: suspended, detail: suspended.detail };
    }
    const parsed = parseTapOutput(output, worktree, profile);
    testRuns.push({ passing: parsed.passingTests, failing: parsed.failingTests });
    if (name === "NAMED_TESTS") acceptanceRuns.push({ passing: parsed.passingTests, failing: parsed.failingTests });
    const passed = result.exitCode === 0 && !result.timedOut && (parsed.fail ?? 0) === 0;
    return {
      name,
      status: passed ? "PASS" : "FAIL",
      command: command.join(" "),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      ...(parsed.tests !== undefined ? { tests: parsed.tests } : {}),
      ...(parsed.pass !== undefined ? { pass: parsed.pass } : {}),
      ...(parsed.fail !== undefined ? { fail: parsed.fail } : {}),
      failingTests: parsed.failingTests.slice(0, 20),
      detail: passed ? "passed" : (parsed.failureExcerpt || `${result.stdout}\n${result.stderr}`.trim().slice(-1500)),
    };
  };

  let fullRegression: FullRegressionEvidence | undefined;
  const runFullRegression = async (): Promise<VerificationCheck> => {
    if (interruption) return notRun("FULL_REGRESSION", "full regression");
    const staged = options.staged;
    if (!staged) return { name: "FULL_REGRESSION", status: "FAIL", detail: "no verified baseline attestation was supplied, so the complete regression cannot be run and compared" };
    const { attestation, manifest } = staged;
    const issues: string[] = [];
    if (attestation.revision !== changePackage.BASE_REVISION) issues.push(`attestation revision ${attestation.revision.slice(0, 12)} is not the patch base ${changePackage.BASE_REVISION.slice(0, 12)}`);
    if (attestation.manifestSha256 !== manifest.sha256) issues.push("the attestation was produced for a different test manifest");
    if (attestation.status !== "PASS") issues.push(`attestation status ${attestation.status}`);
    const registered = new Set(manifest.shards.map((shard) => shard.source));
    const newTests = changePackage.FILES_CHANGED.filter((file) => file.status !== "D" && profile.featureScope.testFilePattern.test(file.path) && !registered.has(file.path)).map((file) => file.path).sort();
    const sources = [...manifest.shards.map((shard) => shard.source), ...newTests];
    if (issues.length === 0 && deadline - now() <= 0) return notRun("FULL_REGRESSION", `${sources.length} shard(s)`);
    const result = issues.length > 0 ? undefined : await runShardedSuite({ project, sandbox, worktree, sources, deadline, now, heartbeat });
    if (result?.interruption) interruption ??= result.interruption;
    if (result) {
      if (result.refused) issues.push(result.refused);
      for (const step of result.prepare) if (step.exitCode !== 0 || step.timedOut) issues.push(`${step.command} failed (exit ${step.exitCode}${step.timedOut ? ", timed out" : ""})`);
      if (result.shards.length !== sources.length) issues.push(`${result.shards.length} of ${sources.length} shards ran`);
      const attested = new Map(attestation.shards.map((shard) => [shard.source, shard.tests ?? 0]));
      for (const shard of result.shards) {
        testRuns.push({ passing: shard.passingTests, failing: shard.failingTests });
        if (shard.timedOut) issues.push(`${shard.source} timed out`);
        else if (shard.exitCode !== 0 || (shard.fail ?? 0) > 0) issues.push(`${shard.source} failed (exit ${shard.exitCode}, ${shard.fail ?? "?"} failing)`);
        const before = attested.get(shard.source);
        if (before !== undefined && (shard.tests ?? 0) < before) issues.push(`${shard.source} ran ${shard.tests ?? 0} tests, attested ${before}`);
        if (before === undefined && (shard.tests ?? 0) === 0) issues.push(`new test ${shard.source} ran no tests`);
      }
      if (result.totals.tests < attestation.totals.tests) issues.push(`${result.totals.tests} tests in total, attested ${attestation.totals.tests}`);
    }
    const shards = (result?.shards ?? []).map(({ passingTests: _passing, ...shard }) => shard);
    const totals = result?.totals ?? { tests: 0, pass: 0, fail: 0 };
    fullRegression = { PATCH_ID: changePackage.PATCH_ID, attestationId: attestation.attestationId, attestationBodySha256: attestation.bodySha256, revision: attestation.revision, manifestSha256: manifest.sha256, newTests, shards, totals, attestedTests: attestation.totals.tests, issues, passed: issues.length === 0 };
    const ran = (result?.shards ?? []).filter((shard) => !shard.notRun);
    const realFailures = ran.some((shard) => !shard.timedOut && shard.exitCode !== null && (shard.exitCode !== 0 || (shard.fail ?? 0) > 0));
    const incomplete = (result?.shards ?? []).some((shard) => shard.notRun) || result?.notRun !== undefined;
    let status: CheckStatus = issues.length === 0 ? "PASS" : "FAIL";
    let notRunReasonValue: NotRunReason | undefined;
    if (result?.interruption && !realFailures) status = "INTERRUPTED";
    else if (result?.notRun && ran.length === 0) {
      status = "NOT_RUN";
      notRunReasonValue = notRunReason();
    } else if (issues.length > 0 && incomplete && !realFailures && result?.prepare.every((step) => step.exitCode === 0 && !step.timedOut)) {
      status = "NOT_RUN";
      notRunReasonValue = notRunReason();
    }
    return {
      name: "FULL_REGRESSION",
      status,
      ...(notRunReasonValue ? { notRunReason: notRunReasonValue } : {}),
      ...(status === "INTERRUPTED" && result?.interruption ? { interruption: result.interruption } : {}),
      command: `${profile.prepare.map((step) => step.join(" ")).join(" && ") || "(no prepare)"} then ${sources.length} shard(s): ${[...profile.focusedPrefix, "<test file>"].join(" ")}`,
      exitCode: issues.length === 0 ? 0 : 1,
      timedOut: shards.some((shard) => shard.timedOut),
      durationMs: shards.reduce((sum, shard) => sum + shard.durationMs, 0) + (result?.prepare ?? []).reduce((sum, step) => sum + step.durationMs, 0),
      tests: totals.tests,
      pass: totals.pass,
      fail: totals.fail,
      failingTests: shards.flatMap((shard) => shard.failingTests).slice(0, 20),
      detail: issues.length === 0 ? `${shards.length} shard(s), ${totals.tests} tests (attested ${attestation.totals.tests}${newTests.length ? `, plus new ${newTests.join(", ")}` : ""}) against ${attestation.attestationId}` : issues.slice(0, 10).join("; "),
    };
  };

  const notApplicable = (name: CheckName, detail: string): VerificationCheck => ({ name, status: "SKIPPED_NOT_APPLICABLE", detail });
  checks.push(isBunty ? await run("TYPECHECK", BUNTY_VERIFICATION_COMMANDS.TYPECHECK) : notApplicable("TYPECHECK", "the project has no typecheck step"));
  checks.push(isBunty || options.staged ? await runFullRegression() : await run("TEST", profile.fullSuite));
  checks.push(isBunty ? await run("SECURITY", BUNTY_VERIFICATION_COMMANDS.SECURITY) : notApplicable("SECURITY", "the project has no security gate"));
  const touchesWeb = changePackage.FILES_CHANGED.some((file) => file.path.startsWith("apps/web/"));
  checks.push(isBunty && touchesWeb ? await run("WEB_BUILD", BUNTY_VERIFICATION_COMMANDS.WEB_BUILD) : notApplicable("WEB_BUILD", "no apps/web file changed"));
  checks.push({ name: "LINT", status: "NOT_CONFIGURED", detail: "the repository has no lint script" });

  const changedTests = changePackage.FILES_CHANGED.filter((file) => file.status !== "D" && profile.featureScope.testFilePattern.test(file.path)).map((file) => runnableTestPath(profile, file.path));
  if (changedTests.length > 0) checks.push(await run("NAMED_TESTS", [...profile.focusedPrefix, ...changedTests]));
  const required = order.TEST_REQUIREMENTS;
  const structured = acceptanceMode(order) === "STRUCTURED";
  const acceptanceScope: AcceptanceTestScope = structured ? { mode: "PATCH_TEST_FILES", files: changedTests } : { mode: "ALL_TEST_RUNS", files: [] };
  const matching = matchTestRequirements(required, structured ? acceptanceRuns : testRuns);
  const { satisfied, missing } = matching;
  const scopeNote = structured ? ` (acceptance scope: ${changedTests.length ? changedTests.join(", ") : "no test file in the patch"})` : "";
  if (changedTests.length === 0) checks.push({ name: "NAMED_TESTS", status: missing.length ? "FAIL" : "PASS", detail: missing.length ? `required tests not found as passing${scopeNote}: ${describeUnmatched(matching)}` : "all required tests passed" });
  else if (missing.length) {
    const index = checks.findIndex((check) => check.name === "NAMED_TESTS");
    const existing = checks[index];
    if (existing && !UNEXECUTED_STATUSES.includes(existing.status)) checks[index] = { ...existing, status: "FAIL", detail: `required tests not found as passing${scopeNote}: ${describeUnmatched(matching)}` };
  }
  const namedCheck = checks.find((check) => check.name === "NAMED_TESTS");
  const namedUnexecuted = namedCheck !== undefined && UNEXECUTED_STATUSES.includes(namedCheck.status);

  const isTest = (path: string) => profile.featureScope.testFilePattern.test(path) || isTestFile(path);
  const baseFiles = new Map<string, string>();
  if ((order.SLICE?.INHERITED_ACCEPTANCE_IDS.length ?? 0) > 0) {
    for (const file of changePackage.FILES_CHANGED.filter((item) => item.status === "M" && isTest(item.path))) {
      const before = await blobAt(worktree, changePackage.BASE_REVISION, file.path);
      if (before !== undefined) baseFiles.set(file.path, before);
    }
  }
  const acceptance = collectAcceptanceEvidence({ order, changePackage, matching, isTest, readFile: worktreeReader(worktree), readBaseFile: (path) => baseFiles.get(path) });
  if (acceptance.mode === "STRUCTURED") {
    if (namedUnexecuted && !acceptance.passed) checks.push({ name: "ACCEPTANCE_EVIDENCE", status: "NOT_RUN", notRunReason: namedCheck!.notRunReason ?? notRunReason(), detail: `not run: the named tests did not execute (${namedCheck!.status})` });
    else checks.push({ name: "ACCEPTANCE_EVIDENCE", status: acceptance.passed ? "PASS" : "FAIL", detail: acceptance.passed ? `${acceptance.behavioral.length} behavioural criteria bound to tests, ${acceptance.scope.length} scope criteria proven by the diff` : describeAcceptanceFailures(acceptance) });
  }

  const testIntegrity = await checkPackageTestIntegrity(worktree, changePackage, project);
  const passed = checks.every((check) => check.status !== "FAIL" && !UNEXECUTED_STATUSES.includes(check.status)) && testIntegrity.passed && missing.length === 0 && acceptance.passed;
  return {
    TEST_RUN_ID: createBuntyId("TRUN", stableEvidenceHash(JSON.stringify([order.WORK_ID, changePackage.patchSha256, started]))),
    WORK_ID: order.WORK_ID,
    PATCH_ID: changePackage.PATCH_ID,
    isolation: sandbox.isolation,
    checks,
    testIntegrity,
    namedTests: { required, satisfied, missing, matches: matching.matches, acceptanceScope },
    ...(fullRegression ? { fullRegression } : {}),
    ...(acceptance.mode === "STRUCTURED" ? { acceptance } : {}),
    ...(interruption ? { interruption } : {}),
    passed,
  };
}
