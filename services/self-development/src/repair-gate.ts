import type { ExecutorResult } from "../../engineering-executor/src/index.js";
import type { ChangePackageResult } from "./change-package.js";
import type { ChangeReview, ReviewCheck } from "./change-review.js";
import type { RootCauseAssessment } from "./root-cause.js";
import type { VerificationResult } from "./verification.js";

/**
 * NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE (DEC-035). After an attempt that did not reach PROPOSED, the next coding-model
 * call is allowed only for IMPLEMENTATION_REPAIR_REQUIRED, and only with concrete, recorded repair evidence. Harness,
 * environment, policy and human stops follow their own recovery; they never buy another model call.
 */
export type AttemptDisposition =
  | "IMPLEMENTATION_REPAIR_REQUIRED"
  | "VERIFICATION_CONTINUE"
  | "HARNESS_RECOVERY"
  | "ENVIRONMENT_RECOVERY"
  | "POLICY_BLOCK"
  | "HUMAN_DECISION";

export type RepairFailureClass = "AC_NOT_MET" | "FOCUSED_TEST_FAILED" | "REGRESSION_INDUCED" | "TYPECHECK_FAILED" | "PATH_REJECTED" | "REVIEW_FINDING";

export interface RepairEvidence {
  readonly REPAIR_REASON: string;
  readonly FAILURE_CLASS: RepairFailureClass;
  readonly FAILED_ACS: readonly string[];
  readonly FAILED_TESTS: readonly string[];
  readonly EVIDENCE: readonly string[];
  readonly WHY_MODEL_CAN_HELP: string;
}

export interface AttemptClassification {
  readonly disposition: AttemptDisposition;
  readonly code: string;
  readonly reason: string;
  /** Present only for IMPLEMENTATION_REPAIR_REQUIRED. */
  readonly evidence?: RepairEvidence;
  /** Present when the run applied candidates (DEC-042). */
  readonly rootCause?: RootCauseAssessment;
}

/** Bumped when the retry gate changes; harness remediations name the version that fixes them. */
export const EXECUTOR_RETRY_GATE_VERSION = 3;

/** Stop codes for an attempt whose verification did not actually execute (DEC-036); never repair evidence. */
export const ENVIRONMENT_INTERRUPTION_CODES = ["HOST_SUSPENDED", "VERIFICATION_INTERRUPTED", "VERIFICATION_NOT_RUN"] as const;

const GATE_CHECKS = ["TYPECHECK", "TEST", "FULL_REGRESSION", "SECURITY", "NAMED_TESTS", "ACCEPTANCE_EVIDENCE"];

/**
 * ENVIRONMENT_INTERRUPTION is not an IMPLEMENTATION_DEFECT. Before any test or security result is read, establish that
 * verification actually executed: a host suspend, an interrupted command or a gate check that never ran stops at
 * ENVIRONMENT_RECOVERY, which re-verifies the same candidate without a model call.
 */
export function classifyVerificationExecution(verification: VerificationResult): AttemptClassification | undefined {
  if (verification.interruption?.CODE === "HOST_SUSPENDED") return stop("ENVIRONMENT_RECOVERY", "HOST_SUSPENDED", `${verification.interruption.detail}; the candidate is neither passed nor blamed.`);
  const interrupted = verification.checks.filter((check) => check.status === "INTERRUPTED");
  if (interrupted.length > 0 || verification.interruption) return stop("ENVIRONMENT_RECOVERY", "VERIFICATION_INTERRUPTED", `Verification was interrupted (${interrupted.map((check) => check.name).join(", ") || verification.interruption?.detail}); the candidate is neither passed nor blamed.`);
  const notRun = verification.checks.filter((check) => check.status === "NOT_RUN" && GATE_CHECKS.includes(check.name));
  if (notRun.length > 0) return stop("ENVIRONMENT_RECOVERY", "VERIFICATION_NOT_RUN", `Required checks never executed: ${notRun.map((check) => `${check.name} (${check.notRunReason ?? "not run"})`).join(", ")}; the candidate is neither passed nor blamed.`);
  return undefined;
}

const executed = (check: { readonly status: string; readonly exitCode?: number | null } | undefined) => check !== undefined && check.status === "FAIL" && typeof check.exitCode === "number";

/** Review checks that name a concrete defect in the candidate that the coding model can change. */
export const REPAIRABLE_REVIEW_CHECKS: readonly ReviewCheck["id"][] = ["DUPLICATE_ARCHITECTURE", "CRITERIA_COVERAGE", "ACCEPTANCE_EVIDENCE", "COMPLEXITY", "MAX_FILES", "SUSPICIOUS_TEST_EDITS"];

/** Review checks that only mirror the verification result; verification is classified on its own evidence. */
const MIRROR_CHECKS: readonly ReviewCheck["id"][] = ["VERIFICATION", "FULL_REGRESSION"];

const EXECUTOR_STOPS = ["BUDGET_EXHAUSTED", "FAILED", "REQUIRES_REVIEW", "INTERRUPTED", "INCONCLUSIVE", "NEEDS_CLARIFICATION", "DUPLICATE"];

const repair = (code: string, evidence: RepairEvidence): AttemptClassification => ({ disposition: "IMPLEMENTATION_REPAIR_REQUIRED", code, reason: evidence.REPAIR_REASON, evidence });
const stop = (disposition: Exclude<AttemptDisposition, "IMPLEMENTATION_REPAIR_REQUIRED">, code: string, reason: string): AttemptClassification => ({ disposition, code, reason });

/**
 * DEC-041: the model request itself failed at the provider (recorded as MODEL_RESPONSE_RECEIVED with outcome ERROR). It
 * says nothing about the code or the harness, and the request is never re-sent automatically: a human decides.
 */
export function providerFailureCode(error: string): string {
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|api.?key|credential/i.test(error)) return "PROVIDER_AUTH_FAILED";
  if (/\b429\b|rate.?limit|too many requests|quota/i.test(error)) return "PROVIDER_RATE_LIMITED";
  if (/ETIMEDOUT|timed? ?out|timeout|AbortError/i.test(error)) return "PROVIDER_TIMEOUT";
  if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network/i.test(error)) return "PROVIDER_NETWORK_FAILURE";
  if (/\b5\d\d\b|unavailable|bad gateway|overloaded/i.test(error)) return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_ERROR";
}

/**
 * The executor ended without a usable candidate in the worktree (no worktree, or an EMPTY change package). `providerError`
 * is the error of the run's last model request when the provider failed it. `rootCause` describes the candidates the run
 * applied and reverted: when there were any, the run is NO_SURVIVING_PATCH, never "no candidate" (DEC-042), and only a
 * PROVEN harness defect goes to harness recovery; everything else is a human decision.
 */
export function classifyNoCandidate(result: ExecutorResult, packaged?: ChangePackageResult, providerError?: string, rootCause?: RootCauseAssessment): AttemptClassification {
  if (packaged && packaged.status === "REJECTED_SECRET_CONTENT") return stop("POLICY_BLOCK", "REJECTED_SECRET_CONTENT", packaged.reason);
  if (packaged && packaged.status !== "PACKAGED" && packaged.redactions.length > 0) return stop("POLICY_BLOCK", "PATCH_REDACTED", packaged.reason);
  if (result.stop) return stop(result.stop.class === "ENVIRONMENT" ? "ENVIRONMENT_RECOVERY" : result.stop.class === "POLICY" ? "POLICY_BLOCK" : "HARNESS_RECOVERY", result.stop.code, result.stop.detail);
  if (providerError !== undefined && result.outcome === "FAILED") return stop("HUMAN_DECISION", providerFailureCode(providerError), `The model provider failed the request (${providerError.slice(0, 200)}); no candidate exists, nothing is blamed on the code, and the request is not re-sent automatically.`);
  if (rootCause && rootCause.CANDIDATES_PRODUCED > 0) {
    const provenHarness = rootCause.ROOT_CAUSE_CLASS === "HARNESS_DEFECT" && rootCause.ROOT_CAUSE_STATUS === "PROVEN";
    const reason = `${rootCause.CANDIDATES_PRODUCED} candidate(s) produced and ${rootCause.CANDIDATES_REVERTED} reverted; no patch survived. Root cause ${rootCause.ROOT_CAUSE_CLASS} (${rootCause.ROOT_CAUSE_STATUS}): ${rootCause.EVIDENCE.join("; ").slice(0, 600)}`;
    return { disposition: provenHarness ? "HARNESS_RECOVERY" : "HUMAN_DECISION", code: "NO_SURVIVING_PATCH", reason, rootCause };
  }
  if (result.outcome === "BUDGET_EXHAUSTED") return stop("HARNESS_RECOVERY", "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE", `The executor used its budget without producing a candidate (${result.budget.exhausted ?? "limit reached"}); another model call has no new evidence to act on.`);
  if (result.outcome === "INCONCLUSIVE") return stop("HARNESS_RECOVERY", "EXECUTOR_INCONCLUSIVE", result.error ?? result.problemFound);
  if (result.outcome === "NEEDS_CLARIFICATION" || result.outcome === "DUPLICATE") return stop("HUMAN_DECISION", result.outcome, result.problemFound);
  if (packaged && packaged.status === "EMPTY") return stop("HARNESS_RECOVERY", "EMPTY_PATCH", packaged.reason);
  return stop("HUMAN_DECISION", `EXECUTOR_${result.outcome}`, result.error ?? result.problemFound);
}

/** Unapproved paths are a concrete, repairable defect: the model is told exactly which paths are allowed. */
export function classifyPathRejection(violations: readonly { readonly path: string; readonly code: string }[], allowed: readonly string[], crossesBoundary: boolean): AttemptClassification {
  if (crossesBoundary) return stop("POLICY_BLOCK", "PROTECTED_BOUNDARY", `Proposed change crosses the protected boundary: ${violations.map((item) => item.path).join(", ")}.`);
  return repair("PATH_REJECTED", {
    REPAIR_REASON: `The candidate used unapproved path(s): ${violations.map((item) => `${item.path} (${item.code})`).join(", ")}.`,
    FAILURE_CLASS: "PATH_REJECTED",
    FAILED_ACS: [],
    FAILED_TESTS: [],
    EVIDENCE: violations.map((item) => `${item.code} ${item.path}`),
    WHY_MODEL_CAN_HELP: `The approved paths are known (${allowed.join(", ")}); the model can place the same change there.`,
  });
}

/**
 * A packaged candidate was verified and reviewed but not accepted. Only evidence produced by BUNTY's own verification
 * and review counts; the executor's informational criteria (for example REGRESSION NOT_MET after a targeted run) never do.
 */
export function classifyReviewedCandidate(input: { readonly result?: ExecutorResult; readonly verification: VerificationResult; readonly review: ChangeReview }): AttemptClassification {
  const { result, verification, review } = input;
  const failing = review.checks.filter((check) => !check.passed);
  const rejecting = failing.filter((check) => check.onFail === "REJECT");
  if (review.verdict === "REJECT" || rejecting.length > 0) return stop("POLICY_BLOCK", `REVIEW_REJECT_${(rejecting[0]?.id ?? "VERDICT")}`, rejecting.map((check) => `${check.id}: ${check.detail}`).join("; ") || "review verdict REJECT");
  const environment = classifyVerificationExecution(verification);
  if (environment) return environment;
  if (result && EXECUTOR_STOPS.includes(result.outcome)) return stop("HUMAN_DECISION", `EXECUTOR_${result.outcome}`, `The executor itself stopped at ${result.outcome}; a human reviews the preserved candidate.`);

  const check = (name: string) => verification.checks.find((item) => item.name === name);
  const regressionCheck = check("FULL_REGRESSION");
  const regressionBroken = regressionCheck?.status === "FAIL" && (regressionCheck.timedOut === true || regressionCheck.exitCode === null || (verification.fullRegression?.shards ?? []).some((shard) => shard.timedOut || shard.exitCode === null) || (regressionCheck.failingTests ?? []).length === 0);
  if (regressionBroken) return stop("HARNESS_RECOVERY", "REGRESSION_HARNESS_FAILURE", `The full regression did not produce trustworthy results (${regressionCheck.detail}); the candidate is neither passed nor blamed.`);
  const security = check("SECURITY");
  if (executed(security)) return stop("POLICY_BLOCK", "SECURITY_CHECK_FAILED", security!.detail);
  if (security?.status === "FAIL" && security.detail.startsWith("refused:")) return stop("POLICY_BLOCK", "SECURITY_COMMAND_REFUSED", security.detail);
  if (security?.status === "FAIL") return stop("HARNESS_RECOVERY", "SECURITY_CHECK_NOT_EXECUTED", `The security gate reported FAIL without executing (${security.detail}); this is not a security finding.`);

  const regression = check("FULL_REGRESSION");
  if (regression?.status === "FAIL") {
    const broken = regression.timedOut === true || regression.exitCode === null || (verification.fullRegression?.shards ?? []).some((shard) => shard.timedOut || shard.exitCode === null) || (regression.failingTests ?? []).length === 0;
    if (broken) return stop("HARNESS_RECOVERY", "REGRESSION_HARNESS_FAILURE", `The full regression did not produce trustworthy results (${regression.detail}); the candidate is neither passed nor blamed.`);
    return repair("REGRESSION_INDUCED", {
      REPAIR_REASON: `The full regression failed with patch-induced test failures: ${(regression.failingTests ?? []).slice(0, 5).join("; ")}.`,
      FAILURE_CLASS: "REGRESSION_INDUCED",
      FAILED_ACS: [],
      FAILED_TESTS: [...(regression.failingTests ?? [])],
      EVIDENCE: [`${verification.TEST_RUN_ID} FULL_REGRESSION: ${regression.detail}`],
      WHY_MODEL_CAN_HELP: "Named existing tests fail only with the candidate applied; the model can change the candidate so they pass again.",
    });
  }

  const typecheck = check("TYPECHECK");
  if (typecheck?.status === "FAIL") {
    if (typecheck.timedOut === true || typecheck.exitCode === null) return stop("HARNESS_RECOVERY", "TYPECHECK_HARNESS_FAILURE", typecheck.detail);
    return repair("TYPECHECK_FAILED", {
      REPAIR_REASON: `The candidate does not compile: ${typecheck.detail.slice(0, 300)}`,
      FAILURE_CLASS: "TYPECHECK_FAILED",
      FAILED_ACS: [],
      FAILED_TESTS: [],
      EVIDENCE: [`${verification.TEST_RUN_ID} TYPECHECK: ${typecheck.detail.slice(0, 600)}`],
      WHY_MODEL_CAN_HELP: "Compiler errors name the files and lines to fix.",
    });
  }

  const named = check("NAMED_TESTS");
  const acceptance = check("ACCEPTANCE_EVIDENCE");
  if (named?.status === "FAIL" || acceptance?.status === "FAIL") {
    const failedAcs = [...new Set([...verification.namedTests.missing.map((item) => /^AC-\d+/.exec(item)?.[0] ?? item), ...(verification.acceptance?.behavioral ?? []).filter((item) => item.code !== "BOUND").map((item) => item.id)])];
    const failedTests = [...(named?.failingTests ?? []), ...(acceptance?.failingTests ?? [])];
    return repair("AC_NOT_MET", {
      REPAIR_REASON: `Canonical acceptance criteria are not proven: ${failedAcs.join(", ") || "see evidence"}.`,
      FAILURE_CLASS: failedTests.length > 0 ? "FOCUSED_TEST_FAILED" : "AC_NOT_MET",
      FAILED_ACS: failedAcs,
      FAILED_TESTS: failedTests,
      EVIDENCE: [named, acceptance].filter((item) => item?.status === "FAIL").map((item) => `${verification.TEST_RUN_ID} ${item!.name}: ${item!.detail.slice(0, 400)}`),
      WHY_MODEL_CAN_HELP: "The unmet criteria and failing tests are named; the model can add or correct the proving code and tests.",
    });
  }

  const findings = failing.filter((item) => !MIRROR_CHECKS.includes(item.id));
  const unrepairable = findings.filter((item) => !REPAIRABLE_REVIEW_CHECKS.includes(item.id));
  if (unrepairable.length > 0) return stop("HUMAN_DECISION", `REVIEW_${unrepairable[0]!.id}`, unrepairable.map((item) => `${item.id}: ${item.detail}`).join("; "));
  if (findings.length > 0) {
    return repair("REVIEW_FINDING", {
      REPAIR_REASON: `Independent review found concrete defect(s): ${findings.map((item) => item.id).join(", ")}.`,
      FAILURE_CLASS: "REVIEW_FINDING",
      FAILED_ACS: [],
      FAILED_TESTS: [],
      EVIDENCE: findings.map((item) => `${review.REVIEW_ID} ${item.id}: ${item.detail.slice(0, 400)}`),
      WHY_MODEL_CAN_HELP: "Each finding names the exact symbol, file or limit to change; the acceptance tests already pass, so an incremental edit suffices.",
    });
  }
  if (!verification.passed) return stop("HUMAN_DECISION", "VERIFICATION_FAILED_WITHOUT_EVIDENCE", `Verification did not pass but named no repairable failure: ${verification.checks.filter((item) => item.status === "FAIL").map((item) => item.name).join(", ") || "unknown"}.`);
  return stop("VERIFICATION_CONTINUE", "NO_REPAIRABLE_FINDING", "Verification passed and review named no repairable finding; nothing justifies another model call.");
}

export function repairEvidenceIssues(evidence: RepairEvidence | undefined): string[] {
  if (!evidence) return ["no repair evidence was recorded"];
  const issues: string[] = [];
  if (!evidence.REPAIR_REASON.trim()) issues.push("REPAIR_REASON is empty");
  if (!evidence.WHY_MODEL_CAN_HELP.trim()) issues.push("WHY_MODEL_CAN_HELP is empty");
  if (evidence.EVIDENCE.length === 0) issues.push("EVIDENCE is empty");
  if (evidence.FAILED_ACS.length === 0 && evidence.FAILED_TESTS.length === 0 && evidence.EVIDENCE.every((item) => !item.trim())) issues.push("no failed AC, failed test or concrete finding");
  if (evidence.EVIDENCE.some((item) => /\bnot run: |host suspended|runtime exhausted before this check/i.test(item))) issues.push("evidence comes from a check that never executed; an environment interruption is not an implementation defect");
  return issues;
}
