import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { CandidateRecord, ExecutorResult, TestFailureDetail } from "../../engineering-executor/src/index.js";
import type { AuditLedger } from "./audit-ledger.js";
import { writeFileAtomicSync } from "./atomic-file.js";

/**
 * DEC-042: every candidate an executor run applied is durable evidence, written before anything is classified. For each
 * candidate the work order directory gets attempt-<n>-candidate.json and, when focused tests ran, attempt-<n>-focused-test.log
 * (exact command, exit code, stdout, stderr) and attempt-<n>-focused-test.json (parsed failures with expected/actual). The
 * ledger records CANDIDATE_PRODUCED, FOCUSED_TEST_RUN and CANDIDATE_REVERTED with the artifact paths and their sha256.
 */

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Failure fields kept in the ledger itself; the full record stays in the artifact. */
function ledgerFailure(item: TestFailureDetail) {
  const cap = (value: string | undefined, length: number) => (value === undefined ? undefined : value.slice(0, length));
  return Object.fromEntries(Object.entries({ title: item.title, kind: item.kind, errorName: item.errorName, code: item.code, error: cap(item.error, 600), expected: cap(item.expected, 400), actual: cap(item.actual, 400), operator: item.operator, location: item.location }).filter(([, value]) => value !== undefined));
}

/** Lines shared by two candidates over all lines of both: 1 means identical content. */
export function candidateSimilarity(a: CandidateRecord, b: CandidateRecord): number {
  const lines = (candidate: CandidateRecord) => new Set(candidate.files.flatMap((file) => file.content.split(/\r?\n/).map((line) => `${file.path}:${line.trim()}`)));
  const left = lines(a);
  const right = lines(b);
  const union = new Set([...left, ...right]);
  if (union.size === 0) return 1;
  return [...left].filter((line) => right.has(line)).length / union.size;
}

export interface CandidateEvidenceContext {
  readonly root: string;
  readonly workId: string;
  readonly ledger: AuditLedger;
  readonly runId: string;
  readonly executorAttempt: number;
  /** Candidates this work order already recorded in earlier executor runs; numbering continues after them. */
  readonly priorCandidates: number;
  /** sha256 over the required read-only dependency context the model received. */
  readonly requiredContextSha256: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
}

export interface PersistedCandidate {
  readonly number: number;
  readonly record: CandidateRecord;
}

export function persistCandidateEvidence(result: Pick<ExecutorResult, "candidates">, context: CandidateEvidenceContext): PersistedCandidate[] {
  const directory = join(context.root, "artifacts", "self-dev", context.workId);
  mkdirSync(directory, { recursive: true });
  const persisted: PersistedCandidate[] = [];
  const ids = { WORK_ID: context.workId };
  for (const record of result.candidates ?? []) {
    const number = context.priorCandidates + persisted.length + 1;
    const candidatePath = join(directory, `attempt-${number}-candidate.json`);
    const candidateJson = `${JSON.stringify({ WORK_ID: context.workId, candidate: number, runId: context.runId, executorAttempt: context.executorAttempt, runAttempt: record.attempt, candidateSha256: record.candidateSha256, outcome: record.outcome, files: record.files }, null, 2)}\n`;
    writeFileAtomicSync(candidatePath, candidateJson);
    const previous = persisted.at(-1);
    context.ledger.append("CANDIDATE_PRODUCED", ids, {
      candidate: number,
      runId: context.runId,
      executorAttempt: context.executorAttempt,
      runAttempt: record.attempt,
      candidateSha256: record.candidateSha256,
      files: record.files.map((file) => ({ path: file.path, created: file.created, changedLines: file.changedLines })),
      outcome: record.outcome,
      ...(previous ? { repairOfCandidate: previous.number } : {}),
      artifact: candidatePath,
      artifactSha256: sha256(candidateJson),
    });
    const test = record.focusedTest;
    if (test) {
      const logPath = join(directory, `attempt-${number}-focused-test.log`);
      const jsonPath = join(directory, `attempt-${number}-focused-test.json`);
      const log = [`# WORK_ID ${context.workId} candidate ${number} (run ${context.runId}, executor attempt ${context.executorAttempt}, run attempt ${record.attempt})`, `# candidate sha256 ${record.candidateSha256}`, `# command: ${test.command}`, `# isolation: ${test.isolation}`, `# exit code: ${test.exitCode ?? "none"}${test.timedOut ? " (timed out)" : ""}; ${test.durationMs} ms`, "", "## stdout", test.stdout, "", "## stderr", test.stderr, ""].join("\n");
      const json = `${JSON.stringify({ WORK_ID: context.workId, candidate: number, runId: context.runId, executorAttempt: context.executorAttempt, candidateSha256: record.candidateSha256, ...test, stdout: undefined, stderr: undefined, log: logPath }, null, 2)}\n`;
      writeFileAtomicSync(logPath, log);
      writeFileAtomicSync(jsonPath, json);
      context.ledger.append("FOCUSED_TEST_RUN", { ...ids, TEST_RUN_ID: test.testId }, {
        candidate: number,
        attempt: test.attempt,
        candidateSha256: record.candidateSha256,
        command: test.command,
        exitCode: test.exitCode,
        timedOut: test.timedOut,
        durationMs: test.durationMs,
        isolation: test.isolation,
        passed: test.failures.length === 0 && test.exitCode === 0 && !test.timedOut,
        failures: test.failures.slice(0, 20).map(ledgerFailure),
        failureSignature: test.failureSignature,
        log: logPath,
        logSha256: sha256(log),
        json: jsonPath,
        jsonSha256: sha256(json),
      });
    }
    if (record.reverted) context.ledger.append("CANDIDATE_REVERTED", ids, { candidate: number, candidateSha256: record.candidateSha256, outcome: record.outcome, reason: record.revertReason ?? record.outcome });
    if (previous && test && previous.record.focusedTest && test.failureSignature !== "" && test.failureSignature === previous.record.focusedTest.failureSignature) {
      const prior = previous.record.focusedTest;
      context.ledger.append("REPEATED_FAILURE_COMPARISON", ids, {
        candidates: [previous.number, number],
        sameTestIdentity: JSON.stringify(prior.failures.map((item) => item.title).sort()) === JSON.stringify(test.failures.map((item) => item.title).sort()),
        sameAssertion: JSON.stringify(prior.failures.map((item) => [item.errorName, item.error])) === JSON.stringify(test.failures.map((item) => [item.errorName, item.error])),
        sameExpectedActual: JSON.stringify(prior.failures.map((item) => [item.expected, item.actual])) === JSON.stringify(test.failures.map((item) => [item.expected, item.actual])),
        failure: test.failures.slice(0, 5).map(ledgerFailure),
        sameCandidate: previous.record.candidateSha256 === record.candidateSha256,
        candidateSimilarity: Number(candidateSimilarity(previous.record, record).toFixed(3)),
        requiredContextSha256: context.requiredContextSha256,
        environment: { ...context.environment, isolation: test.isolation },
        classification: "NOT_INFERRED: a repeated failure stops the run; it is not by itself evidence of a harness, test or implementation defect",
      });
    }
    persisted.push({ number, record });
  }
  return persisted;
}
