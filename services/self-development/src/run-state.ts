import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pendingModelCalls } from "./model-call-ledger.js";
import { createExclusiveFile, holderState, LEGACY_NONCE, newNonce, ownProcessStart, systemProcessProbe, takeOverStale, type ProcessProbe } from "./process-identity.js";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import { AuditLedger, ledgerPath, readLedger } from "./audit-ledger.js";
import type { ChangePackage } from "./change-package.js";
import { transitionWorkOrder, type WorkOrder } from "./work-order.js";
import { writeFileAtomicSync } from "./atomic-file.js";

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
  | { readonly kind: "MODEL_CALLS_UNKNOWN"; readonly runId: string | null; readonly reason: string }
  | { readonly kind: "MODEL_CALL_OUTCOME_UNKNOWN"; readonly runId: string | null; readonly callId: string; readonly reason: string };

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
  const pending = pendingModelCalls(segment).filter((call) => call.index > patch).at(-1);
  if (pending) return { kind: "MODEL_CALL_OUTCOME_UNKNOWN", runId: pending.runId ?? runIdAt(latestExecutor), callId: pending.callId, reason: `model request ${pending.callId} was sent and the process stopped before its response was recorded; whether the provider answered (and charged) is unknown, so it is never re-sent automatically` };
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

interface RunLockRecord {
  readonly pid: number;
  readonly hostname?: string;
  readonly processStart?: number;
  readonly nonce?: string;
}

type LockHolder = { readonly kind: "NONE" } | { readonly kind: "STALE"; readonly nonce: string | undefined } | { readonly kind: "ACTIVE"; readonly pid: number };

function lockHolder(file: string, probe: ProcessProbe): LockHolder {
  if (!existsSync(file)) return { kind: "NONE" };
  let record: RunLockRecord;
  try {
    record = JSON.parse(readFileSync(file, "utf8")) as RunLockRecord;
  } catch {
    return { kind: "STALE", nonce: undefined };
  }
  const nonce = record.nonce ?? LEGACY_NONCE;
  if (typeof record.pid !== "number") return { kind: "STALE", nonce };
  if (record.pid === process.pid && (record.hostname === undefined || record.hostname === probe.hostname())) return { kind: "STALE", nonce };
  // A lock from another host cannot be verified from here, so it counts as an active run.
  return holderState(record, probe) === "DEAD" ? { kind: "STALE", nonce } : { kind: "ACTIVE", pid: record.pid };
}

/** The live process that holds the run of this work order, if any. A lock left by a provably dead process is not a holder. */
export function activeRunHolder(root: string, workId: string, probe: ProcessProbe = systemProcessProbe): number | null {
  const holder = lockHolder(lockPath(root, workId), probe);
  return holder.kind === "ACTIVE" ? holder.pid : null;
}

/**
 * Holds the run of one work order for this process; a second live run of the same work order is refused. The lock is
 * created exclusively and a stale lock is taken over with one winner, so two processes can never both hold it.
 */
export function acquireRunLock(root: string, workId: string, now: () => string = () => new Date().toISOString(), probe: ProcessProbe = systemProcessProbe): () => void {
  const file = lockPath(root, workId);
  mkdirSync(join(root, "artifacts", "self-dev", workId), { recursive: true });
  const nonce = newNonce();
  const content = `${JSON.stringify({ pid: process.pid, hostname: probe.hostname(), processStart: ownProcessStart(), nonce, startedAt: now() })}\n`;
  let acquired = createExclusiveFile(file, content);
  if (!acquired) {
    const holder = lockHolder(file, probe);
    if (holder.kind === "ACTIVE") throw new Error(`${workId} is already running in process ${holder.pid}; it is not run twice.`);
    acquired = holder.kind === "NONE" ? createExclusiveFile(file, content) : takeOverStale(file, holder.nonce ?? "unreadable", () => lockHolder(file, probe).kind === "STALE", content, holder.nonce === undefined);
  }
  if (!acquired) throw new Error(`${workId} was claimed by another process at the same moment; it is not run twice.`);
  return () => {
    try {
      if ((JSON.parse(readFileSync(file, "utf8")) as RunLockRecord).nonce === nonce) rmSync(file, { force: true });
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
  | { readonly kind: "MODEL_CALLS_UNKNOWN"; readonly code: "RUN_INTERRUPTED" | "MODEL_CALL_OUTCOME_UNKNOWN"; readonly reason: string };

/**
 * Turns a run the process lost into governed evidence, once: a lost work-order.json write is restored from RUN_RESULT;
 * a preserved candidate stops as an environment interruption (PROCESS_INTERRUPTED) so it is verified again with 0 model
 * calls; anything else stops for a human (RUN_INTERRUPTED). Idempotent: a recorded interruption is a closed run.
 */
export function recordInterruptedRun(root: string, workId: string, now?: () => string, options: { readonly lockHeld?: boolean } = {}): InterruptedRunRecord {
  if (!/^WORK-[A-Z0-9]{10,}$/.test(workId)) return { kind: "NONE" };
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  if (!existsSync(file)) return { kind: "NONE" };
  if (options.lockHeld) return recordInterruptedRunLocked(root, workId, file, now);
  let release: () => void;
  try {
    release = acquireRunLock(root, workId, now);
  } catch {
    return { kind: "RUN_ACTIVE", pid: activeRunHolder(root, workId) ?? 0 };
  }
  try {
    return recordInterruptedRunLocked(root, workId, file, now);
  } finally {
    release();
  }
}

/** The interrupted-run reconciliation, run only while this process holds the run lock of the work order. */
function recordInterruptedRunLocked(root: string, workId: string, file: string, now?: () => string): InterruptedRunRecord {
  const recorded = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">));
  const governed = governedWorkOrder(recorded, entries);
  if (governed.source === "RUN_RESULT") {
    writeFileAtomicSync(file, `${JSON.stringify(governed.order, null, 2)}\n`);
    return { kind: "RECONCILED", status: governed.order.STATUS };
  }
  const found = runInterruption(recorded.STATUS, entries);
  if (found.kind === "NONE") return found;
  const ledger = AuditLedger.forWorkOrder(root, workId as BuntyId<"WORK">, now);
  const segment = unfinishedSegment(entries);
  const lastRun = segment.map((entry) => entry.event).lastIndexOf("EXECUTOR_RUN");
  // Requests sent after the last finished executor run are not in its budget yet; they count as spent.
  const spent = segment.filter((entry) => entry.event === "EXECUTOR_RUN").reduce((sum, entry) => sum + ((entry.data as { budget?: { modelCalls?: number } }).budget?.modelCalls ?? 0), 0) + segment.slice(lastRun + 1).filter((entry) => entry.event === "MODEL_REQUEST_SENT").length;
  const running = recorded.STATUS === "RUNNING" ? recorded : transitionWorkOrder(recorded.STATUS === "DRAFT" ? { ...recorded, STATUS: "READY" } : recorded, "RUNNING");
  const order = transitionWorkOrder(running, "HUMAN_REVIEW_REQUIRED");
  const patchId = found.kind === "CANDIDATE_PRESERVED" ? found.changePackage.PATCH_ID : undefined;
  const code = found.kind === "CANDIDATE_PRESERVED" ? "PROCESS_INTERRUPTED" : found.kind === "MODEL_CALL_OUTCOME_UNKNOWN" ? "MODEL_CALL_OUTCOME_UNKNOWN" : "RUN_INTERRUPTED";
  const refs = { WORK_ID: workId as BuntyId<"WORK">, ...(patchId ? { PATCH_ID: patchId as BuntyId<"PATCH"> } : {}) };
  ledger.append("RUN_INTERRUPTED", refs, { kind: found.kind, runId: found.runId, reason: found.reason, executorModelCalls: spent, modelCalls: 0 });
  ledger.append("HALTED", refs, { reason: `${code}: ${found.reason}`, disposition: found.kind === "CANDIDATE_PRESERVED" ? "ENVIRONMENT_RECOVERY" : "HUMAN_DECISION", code, modelCalls: 0 });
  ledger.append("RUN_RESULT", refs, { order, stopReason: `${code}: ${found.reason}`, interrupted: true });
  writeFileAtomicSync(file, `${JSON.stringify(order, null, 2)}\n`);
  return found.kind === "CANDIDATE_PRESERVED" ? { kind: "CANDIDATE_PRESERVED", patchId: patchId!, reason: found.reason } : { kind: "MODEL_CALLS_UNKNOWN", code: found.kind === "MODEL_CALL_OUTCOME_UNKNOWN" ? "MODEL_CALL_OUTCOME_UNKNOWN" : "RUN_INTERRUPTED", reason: found.reason };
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
