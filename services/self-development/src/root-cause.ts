import type { CandidateRecord, TestFailureDetail } from "../../engineering-executor/src/index.js";

/**
 * DEC-042: a root cause is named only on evidence. A run that ended with no candidate in the worktree is described by
 * what actually happened to its candidates, and HARNESS, IMPLEMENTATION, TEST and CONTRACT defects each need their own
 * evidence; anything else is UNPROVEN and a human decides.
 */
export type CandidateState = "NO_CANDIDATE_PRODUCED" | "CANDIDATE_PRODUCED" | "CANDIDATE_FAILED_TESTS" | "CANDIDATE_REVERTED" | "NO_SURVIVING_PATCH";
export type RootCauseClass = "HARNESS_DEFECT" | "IMPLEMENTATION_DEFECT" | "TEST_DEFECT" | "CONTRACT_DEFECT" | "UNKNOWN";
export type RootCauseStatus = "PROVEN" | "LIKELY" | "UNPROVEN";

export interface RootCauseAssessment {
  readonly CANDIDATE_STATE: CandidateState;
  readonly CANDIDATES_PRODUCED: number;
  readonly CANDIDATES_REVERTED: number;
  readonly ROOT_CAUSE_CLASS: RootCauseClass;
  readonly ROOT_CAUSE_STATUS: RootCauseStatus;
  readonly HUMAN_REQUIRED: boolean;
  readonly EVIDENCE: readonly string[];
}

/** Where a repository file sits relative to the work order: editable by the candidate, protected, or merely out of scope. */
export type FileClass = "IN_SCOPE" | "PROTECTED" | "OUT_OF_SCOPE";

/** Maps the location of a stack frame (source, dist or file:// URL) to a repository path, e.g. `services/x/src/a.ts`. */
export function repoPathOfLocation(location: string | undefined): string | undefined {
  if (!location) return undefined;
  const cleaned = location.replace(/^file:\/\/\/?/, "").replace(/\\/g, "/").replace(/(?::\d+){1,2}\)?$/, "");
  const match = /(?:^|\/)((?:services|packages|apps|tests|scripts)\/[^\s()]+)$/.exec(cleaned);
  if (!match) return undefined;
  const fromDist = /(?:^|\/)dist\/(?:services|packages|apps|tests|scripts)\//.test(cleaned);
  return fromDist ? match[1]!.replace(/\.js$/, ".ts") : match[1];
}

const stackTop = (failure: TestFailureDetail) => repoPathOfLocation(failure.location) ?? repoPathOfLocation(/\((?:file:\/\/\/?)?([^()]+:\d+:\d+)\)/.exec(failure.stack ?? "")?.[1]);

/** Stable key of a failure, independent of the candidate that produced it. */
const failureKey = (failure: TestFailureDetail) => `${failure.kind}|${failure.errorName ?? ""}|${(failure.error ?? "").replace(/\s+/g, " ").slice(0, 200)}|${stackTop(failure) ?? ""}`;

export function evaluateRootCause(candidates: readonly CandidateRecord[], options: { readonly fileClass?: (path: string) => FileClass; readonly worktreeHasCandidate?: boolean } = {}): RootCauseAssessment {
  const produced = candidates.length;
  const reverted = candidates.filter((candidate) => candidate.reverted).length;
  const state: CandidateState =
    produced === 0 ? "NO_CANDIDATE_PRODUCED"
    : options.worktreeHasCandidate ? (candidates.at(-1)?.outcome === "PASSED" ? "CANDIDATE_PRODUCED" : "CANDIDATE_FAILED_TESTS")
    : "NO_SURVIVING_PATCH";
  const base = { CANDIDATE_STATE: state, CANDIDATES_PRODUCED: produced, CANDIDATES_REVERTED: reverted };
  const unproven = (evidence: string[]): RootCauseAssessment => ({ ...base, ROOT_CAUSE_CLASS: "UNKNOWN", ROOT_CAUSE_STATUS: "UNPROVEN", HUMAN_REQUIRED: true, EVIDENCE: evidence });
  if (produced === 0) return unproven(["no candidate was produced; there is no test evidence to attribute"]);

  const tested = candidates.filter((candidate) => candidate.focusedTest && candidate.focusedTest.failures.length > 0);
  if (tested.length === 0) return unproven([`${produced} candidate(s) produced, none with recorded focused-test failure detail`]);
  const fileClass = options.fileClass;

  // HARNESS: the failure is raised while loading a module the candidate did not write and may not edit.
  const harness = tested.flatMap((candidate) => candidate.focusedTest!.failures.filter((failure) => {
    if (failure.kind !== "LOAD_ERROR") return false;
    const path = stackTop(failure);
    if (!path || candidate.files.some((file) => file.path === path)) return false;
    return fileClass !== undefined && fileClass(path) !== "IN_SCOPE";
  }).map((failure) => ({ candidate, failure })));
  if (harness.length > 0) {
    const distinctCandidates = new Set(harness.map((item) => item.candidate.candidateSha256));
    const sameFailure = new Set(harness.map((item) => failureKey(item.failure))).size === 1;
    const status: RootCauseStatus = distinctCandidates.size >= 2 && sameFailure ? "PROVEN" : "LIKELY";
    const first = harness[0]!.failure;
    return { ...base, ROOT_CAUSE_CLASS: "HARNESS_DEFECT", ROOT_CAUSE_STATUS: status, HUMAN_REQUIRED: true, EVIDENCE: [`${first.errorName ?? "Error"}: ${(first.error ?? "").slice(0, 300)} at ${stackTop(first)} (${fileClass!(stackTop(first)!)}; not written by the candidate)`, `seen in ${distinctCandidates.size} distinct candidate(s)${sameFailure ? " with the same failure" : ""}`] };
  }

  // TEST: the candidate's own test file fails to load or errors outside an assertion.
  const testDefects = tested.flatMap((candidate) => candidate.focusedTest!.failures.filter((failure) => (failure.kind === "LOAD_ERROR" || failure.kind === "TEST_ERROR") && /\.test\.ts$/.test(stackTop(failure) ?? "") && candidate.files.some((file) => file.path === stackTop(failure))));
  if (testDefects.length > 0) return { ...base, ROOT_CAUSE_CLASS: "TEST_DEFECT", ROOT_CAUSE_STATUS: "LIKELY", HUMAN_REQUIRED: true, EVIDENCE: testDefects.slice(0, 3).map((failure) => `${failure.errorName ?? failure.kind}: ${(failure.error ?? "").slice(0, 200)} at ${stackTop(failure)}`) };

  // CONTRACT: the candidate imports a name the dependency it was told to build on does not export.
  const contract = tested.flatMap((candidate) => candidate.focusedTest!.failures.filter((failure) => /does not provide an export named|ERR_MODULE_NOT_FOUND|Cannot find module/i.test(`${failure.code ?? ""} ${failure.error ?? ""}`)));
  if (contract.length > 0) return { ...base, ROOT_CAUSE_CLASS: "CONTRACT_DEFECT", ROOT_CAUSE_STATUS: "LIKELY", HUMAN_REQUIRED: true, EVIDENCE: contract.slice(0, 3).map((failure) => `${failure.code ?? failure.errorName ?? failure.kind}: ${(failure.error ?? "").slice(0, 200)}`) };

  // IMPLEMENTATION: assertions ran and failed with recorded expected/actual values.
  const assertions = tested.flatMap((candidate) => candidate.focusedTest!.failures.filter((failure) => failure.kind === "ASSERTION" && (failure.expected !== undefined || failure.actual !== undefined)));
  if (assertions.length > 0) return { ...base, ROOT_CAUSE_CLASS: "IMPLEMENTATION_DEFECT", ROOT_CAUSE_STATUS: "LIKELY", HUMAN_REQUIRED: true, EVIDENCE: assertions.slice(0, 3).map((failure) => `${failure.title}: expected ${String(failure.expected).slice(0, 120)}, actual ${String(failure.actual).slice(0, 120)}`) };

  return unproven(tested.flatMap((candidate) => candidate.focusedTest!.failures).slice(0, 3).map((failure) => `${failure.kind} ${failure.title}: ${(failure.error ?? "no error text").slice(0, 200)}`));
}
