import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import { AuditLedger, ledgerPath, readLedger } from "./audit-ledger.js";
import type { ChangePackage } from "./change-package.js";
import { transitionWorkOrder, type WorkOrder } from "./work-order.js";

/**
 * CRASH_RECOVERY (DEC-038). A restart never repeats an irreversible action. The hash-chained work-order ledger is the
 * governed evidence of how far a run got; work-order.json is only written after the run, so after a crash it can lag.
 *
 * - A run that finished records RUN_RESULT (the final order) after USAGE_RECORDED; a lost work-order.json write is
 *   recovered from it instead of running the work order again.
 * - EXECUTOR_STARTED is recorded before the executor may call a model. A run that crashed after it without a candidate
 *   spent an unknown number of model calls: it is never re-run without a human.
 * - A run that crashed after PATCH_CREATED left a preserved candidate: it is verified again with 0 model calls.
 */
interface Entry {
  readonly event: string;
  readonly data: unknown;
}

export type RunInterruption =
  | { readonly kind: "NONE" }
  | { readonly kind: "CANDIDATE_PRESERVED"; readonly changePackage: ChangePackage; readonly runId: BuntyId<"RUN">; readonly reason: string }
  | { readonly kind: "MODEL_CALLS_UNKNOWN"; readonly runId: string | null; readonly reason: string };

const OPEN_STATUSES = ["DRAFT", "READY", "RUNNING"];

/** Entries written since the last finished run (its RUN_RESULT, or USAGE_RECORDED in ledgers that predate it). */
export function unfinishedSegment(entries: readonly Entry[]): readonly Entry[] {
  const events = entries.map((entry) => entry.event);
  return entries.slice(Math.max(events.lastIndexOf("USAGE_RECORDED"), events.lastIndexOf("RUN_RESULT")) + 1);
}

export function runInterruption(status: string, entries: readonly Entry[]): RunInterruption {
  if (!OPEN_STATUSES.includes(status)) return { kind: "NONE" };
  const segment = unfinishedSegment(entries);
  const events = segment.map((entry) => entry.event);
  const started = events.lastIndexOf("EXECUTOR_STARTED");
  const ran = events.lastIndexOf("EXECUTOR_RUN");
  const runIdAt = (index: number) => (index === -1 ? null : ((segment[index]!.data as { runId?: string }).runId ?? null));
  if (started === -1 && ran === -1) {
    if (status === "RUNNING") return { kind: "MODEL_CALLS_UNKNOWN", runId: null, reason: "the work order is recorded as RUNNING without a result" };
    return { kind: "NONE" };
  }
  const patch = events.lastIndexOf("PATCH_CREATED");
  const latestExecutor = Math.max(started, ran);
  const secret = segment.some((entry) => entry.event === "PATCH_REFUSED" && (((entry.data as { status?: string }).status === "REJECTED_SECRET_CONTENT") || ((entry.data as { redactions?: readonly string[] }).redactions ?? []).length > 0));
  if (secret) return { kind: "MODEL_CALLS_UNKNOWN", runId: runIdAt(latestExecutor), reason: "the interrupted run refused secret content; a human decides" };
  if (patch === -1 || started > patch) return { kind: "MODEL_CALLS_UNKNOWN", runId: runIdAt(latestExecutor), reason: "the run reached the executor and recorded no candidate; its model calls are unknown, so it is not re-run" };
  const runIndex = events.slice(0, patch).lastIndexOf("EXECUTOR_RUN");
  const runId = runIdAt(runIndex);
  if (!runId || !/^RUN-[A-Z0-9]{10,}$/.test(runId)) return { kind: "MODEL_CALLS_UNKNOWN", runId: null, reason: "the interrupted candidate has no executor run" };
  const changePackage = segment[patch]!.data as ChangePackage;
  return { kind: "CANDIDATE_PRESERVED", changePackage, runId: runId as BuntyId<"RUN">, reason: `the process stopped after ${changePackage.PATCH_ID} was created and before the run recorded its result` };
}

const lockPath = (root: string, workId: string) => join(root, "artifacts", "self-dev", workId, "run.lock");

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The live process that holds the run of this work order, if any. A lock left by a dead process is not a holder. */
export function activeRunHolder(root: string, workId: string): number | null {
  const file = lockPath(root, workId);
  if (!existsSync(file)) return null;
  try {
    const pid = (JSON.parse(readFileSync(file, "utf8")) as { pid?: number }).pid;
    return typeof pid === "number" && pid !== process.pid && processAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

/** Holds the run of one work order for this process; a second live run of the same work order is refused. */
export function acquireRunLock(root: string, workId: string, now: () => string = () => new Date().toISOString()): () => void {
  const holder = activeRunHolder(root, workId);
  if (holder !== null) throw new Error(`${workId} is already running in process ${holder}; it is not run twice.`);
  const file = lockPath(root, workId);
  rmSync(file, { force: true });
  try {
    writeFileSync(file, `${JSON.stringify({ pid: process.pid, startedAt: now() })}\n`, { encoding: "utf8", flag: "wx" });
  } catch {
    throw new Error(`${workId} was claimed by another process at the same moment; it is not run twice.`);
  }
  return () => {
    try {
      if ((JSON.parse(readFileSync(file, "utf8")) as { pid?: number }).pid === process.pid) rmSync(file, { force: true });
    } catch {
      // The lock is already gone.
    }
  };
}

export type InterruptedRunRecord =
  | { readonly kind: "NONE" }
  | { readonly kind: "RUN_ACTIVE"; readonly pid: number }
  | { readonly kind: "RECONCILED"; readonly status: string }
  | { readonly kind: "CANDIDATE_PRESERVED"; readonly patchId: string; readonly reason: string }
  | { readonly kind: "MODEL_CALLS_UNKNOWN"; readonly reason: string };

/**
 * Turns a run the process lost into governed evidence, once: a lost work-order.json write is restored from RUN_RESULT;
 * a preserved candidate stops as an environment interruption (PROCESS_INTERRUPTED) so it is verified again with 0 model
 * calls; anything else stops for a human (RUN_INTERRUPTED). Idempotent: a recorded interruption is a closed run.
 */
export function recordInterruptedRun(root: string, workId: string, now?: () => string): InterruptedRunRecord {
  if (!/^WORK-[A-Z0-9]{10,}$/.test(workId)) return { kind: "NONE" };
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  if (!existsSync(file)) return { kind: "NONE" };
  const holder = activeRunHolder(root, workId);
  if (holder !== null) return { kind: "RUN_ACTIVE", pid: holder };
  const recorded = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">));
  const governed = governedWorkOrder(recorded, entries);
  if (governed.source === "RUN_RESULT") {
    writeFileSync(file, `${JSON.stringify(governed.order, null, 2)}\n`, "utf8");
    return { kind: "RECONCILED", status: governed.order.STATUS };
  }
  const found = runInterruption(recorded.STATUS, entries);
  if (found.kind === "NONE") return found;
  const ledger = AuditLedger.forWorkOrder(root, workId as BuntyId<"WORK">, now);
  const spent = unfinishedSegment(entries).filter((entry) => entry.event === "EXECUTOR_RUN").reduce((sum, entry) => sum + ((entry.data as { budget?: { modelCalls?: number } }).budget?.modelCalls ?? 0), 0);
  const running = recorded.STATUS === "RUNNING" ? recorded : transitionWorkOrder(recorded.STATUS === "DRAFT" ? { ...recorded, STATUS: "READY" } : recorded, "RUNNING");
  const order = transitionWorkOrder(running, "HUMAN_REVIEW_REQUIRED");
  const patchId = found.kind === "CANDIDATE_PRESERVED" ? found.changePackage.PATCH_ID : undefined;
  const code = found.kind === "CANDIDATE_PRESERVED" ? "PROCESS_INTERRUPTED" : "RUN_INTERRUPTED";
  const refs = { WORK_ID: workId as BuntyId<"WORK">, ...(patchId ? { PATCH_ID: patchId as BuntyId<"PATCH"> } : {}) };
  ledger.append("RUN_INTERRUPTED", refs, { kind: found.kind, runId: found.runId, reason: found.reason, executorModelCalls: spent, modelCalls: 0 });
  ledger.append("HALTED", refs, { reason: `${code}: ${found.reason}`, disposition: found.kind === "CANDIDATE_PRESERVED" ? "ENVIRONMENT_RECOVERY" : "HUMAN_DECISION", code, modelCalls: 0 });
  ledger.append("RUN_RESULT", refs, { order, stopReason: `${code}: ${found.reason}`, interrupted: true });
  writeFileSync(file, `${JSON.stringify(order, null, 2)}\n`, "utf8");
  return found.kind === "CANDIDATE_PRESERVED" ? { kind: "CANDIDATE_PRESERVED", patchId: patchId!, reason: found.reason } : { kind: "MODEL_CALLS_UNKNOWN", reason: found.reason };
}

/**
 * The work order as the governed evidence records it: the RUN_RESULT of the latest finished run when work-order.json
 * lags behind it, then a human decision recorded in the ledger over a work-order.json left PROPOSED.
 */
export function governedWorkOrder(recorded: WorkOrder, entries: readonly Entry[]): { readonly order: WorkOrder; readonly source: "FILE" | "RUN_RESULT" | "DECISION" } {
  const events = entries.map((entry) => entry.event);
  const resultIndex = events.lastIndexOf("RUN_RESULT");
  let order = recorded;
  let source: "FILE" | "RUN_RESULT" | "DECISION" = "FILE";
  if (resultIndex !== -1 && resultIndex > events.lastIndexOf("BASELINE")) {
    const result = (entries[resultIndex]!.data as { order?: WorkOrder }).order;
    if (result && result.WORK_ID === recorded.WORK_ID && result.STATUS !== recorded.STATUS && OPEN_STATUSES.includes(recorded.STATUS)) {
      order = result;
      source = "RUN_RESULT";
    }
  }
  if (order.STATUS === "PROPOSED") {
    const decided = entries.filter((entry) => entry.event === "DECISION_APPROVED" || entry.event === "DECISION_REJECTED").at(-1);
    if (decided) {
      order = { ...order, STATUS: decided.event === "DECISION_APPROVED" ? "ACCEPTED" : "REJECTED" };
      source = "DECISION";
    }
  }
  return { order, source };
}
