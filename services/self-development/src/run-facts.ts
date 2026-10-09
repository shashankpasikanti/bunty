import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import { ledgerPath, readLedger } from "./audit-ledger.js";

/**
 * DEC-042: what a work order's runs actually did, read from the ledger. Operator text is built from these facts, never
 * from the disposition alone. Ledgers written before DEC-042 have no candidate events; their facts come from the
 * executor's own evidence record (one focused-test run per applied candidate), and say so.
 */
export interface RunFacts {
  readonly SOURCE: "LEDGER" | "EXECUTOR_EVIDENCE" | "NONE";
  readonly MODEL_CALLS: number;
  readonly MODEL_REPAIR_ATTEMPTED: boolean;
  readonly CANDIDATES_PRODUCED: number;
  readonly CANDIDATES_REVERTED: number;
  readonly SURVIVING_PATCH: boolean;
}

interface Entry {
  readonly event: string;
  readonly data: unknown;
}

/** The subset of a persisted executor result that pre-DEC-042 facts are derived from. */
export interface LegacyExecutorEvidence {
  readonly testsRun?: readonly { readonly testId?: string }[];
  readonly changeBudget?: { readonly repairAttempts?: number };
  readonly budget?: { readonly retries?: number };
  readonly filesChanged?: readonly unknown[];
}

/** Reads `artifacts/executor/evidence/<RUN>.json` (read-only); undefined when it does not exist or is not a result. */
export function readExecutorEvidence(root: string, runId: string): LegacyExecutorEvidence | undefined {
  if (!/^RUN-[A-Z0-9]{10,}$/.test(runId)) return undefined;
  const path = join(root, "artifacts", "executor", "evidence", `${runId}.json`);
  if (!existsSync(path)) return undefined;
  try {
    const record = JSON.parse(readFileSync(path, "utf8")) as { result?: LegacyExecutorEvidence };
    return record.result && typeof record.result === "object" ? record.result : undefined;
  } catch {
    return undefined;
  }
}

export function runFacts(entries: readonly Entry[], executorEvidence: (runId: string) => LegacyExecutorEvidence | undefined = () => undefined): RunFacts {
  const count = (event: string) => entries.filter((entry) => entry.event === event).length;
  const modelCalls = count("MODEL_REQUEST_SENT");
  const surviving = count("PATCH_CREATED") > 0;
  const repairAuthorized = count("REPAIR_AUTHORIZED") > 0;
  const produced = entries.filter((entry) => entry.event === "CANDIDATE_PRODUCED");
  if (produced.length > 0) {
    return {
      SOURCE: "LEDGER",
      MODEL_CALLS: modelCalls,
      MODEL_REPAIR_ATTEMPTED: repairAuthorized || produced.some((entry) => typeof (entry.data as { repairOfCandidate?: number }).repairOfCandidate === "number"),
      CANDIDATES_PRODUCED: produced.length,
      CANDIDATES_REVERTED: count("CANDIDATE_REVERTED"),
      SURVIVING_PATCH: surviving,
    };
  }
  const runIds = entries.filter((entry) => entry.event === "EXECUTOR_RUN").map((entry) => (entry.data as { runId?: string }).runId).filter((runId): runId is string => typeof runId === "string");
  const legacy = runIds.map((runId) => executorEvidence(runId)).filter((item): item is LegacyExecutorEvidence => item !== undefined);
  if (legacy.length === 0) return { SOURCE: "NONE", MODEL_CALLS: modelCalls, MODEL_REPAIR_ATTEMPTED: repairAuthorized, CANDIDATES_PRODUCED: 0, CANDIDATES_REVERTED: 0, SURVIVING_PATCH: surviving };
  let candidates = 0;
  let reverted = 0;
  let repair = repairAuthorized;
  for (const result of legacy) {
    const focused = (result.testsRun ?? []).filter((test) => /TESTFOC\d+$/.test(test.testId ?? "")).length;
    candidates += focused;
    reverted += (result.filesChanged ?? []).length === 0 ? focused : Math.max(0, focused - 1);
    if ((result.changeBudget?.repairAttempts ?? 0) > 0 || (result.budget?.retries ?? 0) > 0) repair = true;
  }
  return { SOURCE: "EXECUTOR_EVIDENCE", MODEL_CALLS: modelCalls, MODEL_REPAIR_ATTEMPTED: repair, CANDIDATES_PRODUCED: candidates, CANDIDATES_REVERTED: reverted, SURVIVING_PATCH: surviving };
}

/** Facts of one work order, from its ledger and (for pre-DEC-042 ledgers) its executor evidence. Read-only. */
export function workOrderRunFacts(root: string, workId: string): RunFacts {
  return runFacts(readLedger(ledgerPath(root, workId as BuntyId<"WORK">)), (runId) => readExecutorEvidence(root, runId));
}

/** One plain sentence of what happened to the candidates; never claims "no candidate" when one was reverted. */
export function candidateSentence(facts: RunFacts): string {
  const repair = facts.MODEL_REPAIR_ATTEMPTED ? "a model repair was attempted" : "no model repair was attempted";
  if (facts.CANDIDATES_PRODUCED === 0) return `No candidate patch was produced (${facts.MODEL_CALLS} model call${facts.MODEL_CALLS === 1 ? "" : "s"}); ${repair}.`;
  const plural = facts.CANDIDATES_PRODUCED === 1 ? "" : "es";
  const survived = facts.SURVIVING_PATCH ? "a patch survived for verification" : "no patch survived";
  return `The executor produced ${facts.CANDIDATES_PRODUCED} candidate patch${plural} and reverted ${facts.CANDIDATES_REVERTED} (${facts.MODEL_CALLS} model call${facts.MODEL_CALLS === 1 ? "" : "s"}); ${survived}, and ${repair}.`;
}
