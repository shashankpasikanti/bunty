import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AuditLedger, verifyLedger, type LedgerEntry } from "../../audit-ledger.js";
import { phase5Dir } from "../incident-registry.js";
import type { ExecutionMode } from "./classes.js";

/**
 * DEC-043 performance intelligence: measured, never estimated after the fact. Durations come from the operation timing
 * decorator and from timestamps already in the ledgers; a figure that cannot be measured is listed in UNMEASURED, never
 * invented. Optimizations are proposals only: no gate is skipped to save time.
 */
export const OP_METRICS: Readonly<Record<string, string>> = {
  attest: "DOCKER_ATTESTATION_MS",
  attestation: "ATTESTATION_CHECK_MS",
  plan: "CONTEXT_BUILD_MS",
  run: "EXECUTOR_RUN_MS",
  reverify: "RECOVERY_MS",
  replay: "RECOVERY_MS",
  probeParent: "PARENT_VERIFICATION_MS",
  resources: "RESOURCE_PREFLIGHT_MS",
  sweep: "JANITOR_MS",
  validateProposal: "PROPOSAL_GATE_MS",
  revision: "GIT_MS",
  closure: "GIT_MS",
  isIntegrated: "GIT_MS",
  commitExists: "GIT_MS",
  branchHead: "GIT_MS",
  inHistory: "GIT_MS",
};

const CHECK_METRICS: Readonly<Record<string, string>> = {
  TYPECHECK: "BUILD_MS",
  BUILD: "BUILD_MS",
  NAMED_TESTS: "FOCUSED_TEST_MS",
  FULL_REGRESSION: "FULL_REGRESSION_MS",
  TEST: "FULL_REGRESSION_MS",
  SECURITY: "SECURITY_MS",
};

export interface OpSample {
  readonly OP: string;
  readonly METRIC: string;
  readonly STARTED_AT: string;
  readonly MS: number;
  readonly OK: boolean;
}

export interface ResourceSample {
  readonly AT: string;
  readonly FREE_RAM_MB: number | null;
  readonly COMMIT_AVAILABLE_MB: number | null;
  readonly DISK_FREE_MB: number | null;
  readonly DOCKER_MEMORY_MB: number | null;
  readonly OK: boolean;
}

/** HUMAN: at a human gate. RESOURCE / PROVIDER: a self-heal wait. QUEUE: another controller or an earlier slice. */
export type WaitKind = "HUMAN" | "RESOURCE" | "PROVIDER" | "QUEUE";

export interface RecoveryMetrics {
  readonly CHECKPOINT_WRITE_MS: number;
  readonly CHECKPOINT_LOAD_MS: number;
  readonly CRASH_RECOVERY_MS: number;
  readonly ROLLBACK_MS: number;
  readonly RESUME_MS: number;
  readonly WORK_REPEATED_AFTER_RECOVERY: number;
  readonly MODEL_CALLS_AVOIDED_BY_RECOVERY: number;
  readonly TESTS_AVOIDED_BY_SAFE_RESUME: number;
}

export interface ModelMetrics {
  readonly CALLS: number;
  readonly INPUT_TOKENS: number;
  readonly OUTPUT_TOKENS: number;
  readonly COST_USD: number;
  readonly LATENCY_MS: number;
  /** First call of each executor run (plan and first patch). */
  readonly PLANNING_MS: number;
  /** Later calls of the same run (model repairs). */
  readonly PATCHING_MS: number;
  readonly OUTCOME_UNKNOWN: number;
  readonly PROVIDERS: readonly string[];
}

export interface LedgerMetrics {
  readonly STAGES: Readonly<Record<string, number>>;
  readonly MODEL: ModelMetrics;
  readonly CHANGE: { readonly FILES_CHANGED: number; readonly LINES_ADDED: number; readonly LINES_REMOVED: number };
  readonly TESTS: { readonly FOCUSED_RUNS: number; readonly FOCUSED_PASSED: number; readonly FAILING_TESTS: number; readonly FAILED_CHECKS: number };
}

export interface PerformanceRecord {
  readonly RUN_ID: string;
  readonly MISSION_ID: string | null;
  readonly SLICE_ID: string | null;
  readonly WORK_ID: string | null;
  readonly REPAIR_CYCLE: string | null;
  readonly STARTED_AT: string;
  readonly ENDED_AT: string;
  readonly TOTAL_ELAPSED_MS: number;
  /** Total minus every wait: time spent at human gates, on resources or on a provider never counts as execution. */
  readonly ACTIVE_EXECUTION_MS: number;
  readonly HUMAN_WAIT_MS: number;
  readonly RESOURCE_WAIT_MS: number;
  readonly PROVIDER_WAIT_MS: number;
  readonly QUEUE_WAIT_MS: number;
  readonly STAGES: Readonly<Record<string, number>>;
  readonly OPERATIONS: readonly OpSample[];
  readonly MODEL: ModelMetrics;
  readonly CHANGE: LedgerMetrics["CHANGE"];
  readonly TESTS: LedgerMetrics["TESTS"];
  readonly RETRIES: number;
  readonly REPAIR_CYCLES: number;
  readonly RESOURCES: {
    readonly FREE_RAM_START_MB: number | null;
    readonly FREE_RAM_MIN_MB: number | null;
    readonly COMMIT_AVAILABLE_MIN_MB: number | null;
    readonly DISK_FREE_MIN_MB: number | null;
    readonly DOCKER_MEMORY_MB: number | null;
    readonly SAMPLES: number;
  };
  readonly EXECUTION_MODE: ExecutionMode;
  readonly RECOVERY: RecoveryMetrics;
  readonly UNMEASURED: readonly string[];
}

const EMPTY_RECOVERY: RecoveryMetrics = { CHECKPOINT_WRITE_MS: 0, CHECKPOINT_LOAD_MS: 0, CRASH_RECOVERY_MS: 0, ROLLBACK_MS: 0, RESUME_MS: 0, WORK_REPEATED_AFTER_RECOVERY: 0, MODEL_CALLS_AVOIDED_BY_RECOVERY: 0, TESTS_AVOIDED_BY_SAFE_RESUME: 0 };

/** Collects measurements for one supervisor run. The clock is injected so tests are deterministic. */
export class PerformanceRecorder {
  readonly operations: OpSample[] = [];
  readonly resources: ResourceSample[] = [];
  readonly waits: { readonly KIND: WaitKind; readonly MS: number }[] = [];
  readonly recovery: { -readonly [K in keyof RecoveryMetrics]: number } = { ...EMPTY_RECOVERY };
  retries = 0;
  repairCycles = 0;
  readonly startedAt: string;
  private readonly started: number;

  constructor(private readonly clock: () => number = Date.now, private readonly iso: () => string = () => new Date().toISOString()) {
    this.started = clock();
    this.startedAt = iso();
  }

  async time<T>(op: string, fn: () => Promise<T>): Promise<T> {
    const startedAt = this.iso();
    const begin = this.clock();
    try {
      const value = await fn();
      this.operations.push({ OP: op, METRIC: OP_METRICS[op] ?? `${op.toUpperCase()}_MS`, STARTED_AT: startedAt, MS: this.clock() - begin, OK: true });
      return value;
    } catch (error) {
      this.operations.push({ OP: op, METRIC: OP_METRICS[op] ?? `${op.toUpperCase()}_MS`, STARTED_AT: startedAt, MS: this.clock() - begin, OK: false });
      throw error;
    }
  }

  timeSync<T>(metric: keyof RecoveryMetrics, fn: () => T): T {
    const begin = this.clock();
    try {
      return fn();
    } finally {
      this.recovery[metric] += this.clock() - begin;
    }
  }

  count(metric: "WORK_REPEATED_AFTER_RECOVERY" | "MODEL_CALLS_AVOIDED_BY_RECOVERY" | "TESTS_AVOIDED_BY_SAFE_RESUME", by = 1): void {
    this.recovery[metric] += by;
  }

  wait(kind: WaitKind, ms: number): void {
    if (ms > 0) this.waits.push({ KIND: kind, MS: ms });
  }

  sample(sample: ResourceSample): void {
    this.resources.push(sample);
  }

  elapsed(): number {
    return this.clock() - this.started;
  }

  finish(meta: { readonly runId: string; readonly missionId: string | null; readonly sliceId: string | null; readonly workId: string | null; readonly repairCycle: string | null; readonly ledger?: LedgerMetrics }): PerformanceRecord {
    const total = this.elapsed();
    const waited = (kind: WaitKind) => this.waits.filter((item) => item.KIND === kind).reduce((sum, item) => sum + item.MS, 0);
    const stages: Record<string, number> = {};
    for (const sample of this.operations) stages[sample.METRIC] = (stages[sample.METRIC] ?? 0) + sample.MS;
    for (const [metric, ms] of Object.entries(meta.ledger?.STAGES ?? {})) stages[metric] = (stages[metric] ?? 0) + ms;
    const ram = this.resources.map((item) => item.FREE_RAM_MB).filter((value): value is number => value !== null);
    const min = (values: (number | null)[]) => {
      const present = values.filter((value): value is number => value !== null);
      return present.length > 0 ? Math.min(...present) : null;
    };
    const model = meta.ledger?.MODEL ?? emptyModel();
    const unmeasured = ["MODEL_PLANNING_MS", "MODEL_PATCHING_MS", "BUILD_MS", "FOCUSED_TEST_MS", "FULL_REGRESSION_MS", "SECURITY_MS", "PATCH_APPLY_MS"].filter((metric) => (metric === "MODEL_PLANNING_MS" ? model.CALLS === 0 : metric === "MODEL_PATCHING_MS" ? model.CALLS < 2 : stages[metric] === undefined));
    const humanWait = waited("HUMAN");
    const resourceWait = waited("RESOURCE");
    const providerWait = waited("PROVIDER");
    const queueWait = waited("QUEUE");
    return {
      RUN_ID: meta.runId,
      MISSION_ID: meta.missionId,
      SLICE_ID: meta.sliceId,
      WORK_ID: meta.workId,
      REPAIR_CYCLE: meta.repairCycle,
      STARTED_AT: this.startedAt,
      ENDED_AT: this.iso(),
      TOTAL_ELAPSED_MS: total,
      ACTIVE_EXECUTION_MS: Math.max(0, total - humanWait - resourceWait - providerWait - queueWait),
      HUMAN_WAIT_MS: humanWait,
      RESOURCE_WAIT_MS: resourceWait,
      PROVIDER_WAIT_MS: providerWait,
      QUEUE_WAIT_MS: queueWait,
      STAGES: stages,
      OPERATIONS: [...this.operations],
      MODEL: model,
      CHANGE: meta.ledger?.CHANGE ?? { FILES_CHANGED: 0, LINES_ADDED: 0, LINES_REMOVED: 0 },
      TESTS: meta.ledger?.TESTS ?? { FOCUSED_RUNS: 0, FOCUSED_PASSED: 0, FAILING_TESTS: 0, FAILED_CHECKS: 0 },
      RETRIES: this.retries,
      REPAIR_CYCLES: this.repairCycles,
      RESOURCES: {
        FREE_RAM_START_MB: ram[0] ?? null,
        FREE_RAM_MIN_MB: ram.length > 0 ? Math.min(...ram) : null,
        COMMIT_AVAILABLE_MIN_MB: min(this.resources.map((item) => item.COMMIT_AVAILABLE_MB)),
        DISK_FREE_MIN_MB: min(this.resources.map((item) => item.DISK_FREE_MB)),
        DOCKER_MEMORY_MB: this.resources.at(-1)?.DOCKER_MEMORY_MB ?? null,
        SAMPLES: this.resources.length,
      },
      EXECUTION_MODE: model.CALLS > 0 ? "CLOUD_MODEL" : "DETERMINISTIC_LOCAL",
      RECOVERY: { ...this.recovery },
      UNMEASURED: unmeasured,
    };
  }
}

/** Wraps every engine operation with timing; the operations themselves are unchanged. */
export function timedOps<T extends object>(ops: T, recorder: PerformanceRecorder): T {
  const wrapped: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(ops)) {
    wrapped[name] = typeof value === "function" ? (...args: unknown[]) => recorder.time(name, async () => (value as (...a: unknown[]) => unknown).apply(ops, args)) : value;
  }
  return wrapped as T;
}

function emptyModel(): ModelMetrics {
  return { CALLS: 0, INPUT_TOKENS: 0, OUTPUT_TOKENS: 0, COST_USD: 0, LATENCY_MS: 0, PLANNING_MS: 0, PATCHING_MS: 0, OUTCOME_UNKNOWN: 0, PROVIDERS: [] };
}

const ms = (from: string, to: string) => Math.max(0, Date.parse(to) - Date.parse(from));

/** Durations, model usage, change size and test counts from a work ledger, limited to entries at or after `since`. */
export function workLedgerMetrics(entries: readonly LedgerEntry[], since: string | null = null): LedgerMetrics {
  const scoped = since === null ? entries : entries.filter((entry) => entry.at >= since);
  const stages: Record<string, number> = {};
  const add = (metric: string, value: number) => {
    stages[metric] = (stages[metric] ?? 0) + value;
  };
  const sent = new Map<string, { at: string; runId: string; provider: string }>();
  const firstCallOfRun = new Set<string>();
  let model = emptyModel();
  const providers = new Set<string>();
  let files = 0;
  let added = 0;
  let removed = 0;
  let focusedRuns = 0;
  let focusedPassed = 0;
  let failingTests = 0;
  let failedChecks = 0;
  let executorAt: string | null = null;
  for (const entry of scoped) {
    const data = entry.data as Record<string, unknown>;
    if (entry.event === "MODEL_REQUEST_SENT") sent.set(String(data.callId), { at: entry.at, runId: String(data.runId), provider: String(data.provider ?? "unknown") });
    if (entry.event === "MODEL_RESPONSE_RECEIVED") {
      const request = sent.get(String(data.callId));
      sent.delete(String(data.callId));
      if (!request) continue;
      const latency = ms(request.at, entry.at);
      const planning = !firstCallOfRun.has(request.runId);
      firstCallOfRun.add(request.runId);
      providers.add(request.provider);
      model = {
        ...model,
        CALLS: model.CALLS + 1,
        INPUT_TOKENS: model.INPUT_TOKENS + Number(data.inputTokens ?? 0),
        OUTPUT_TOKENS: model.OUTPUT_TOKENS + Number(data.outputTokens ?? 0),
        COST_USD: Number((model.COST_USD + Number(data.costUsd ?? 0)).toFixed(6)),
        LATENCY_MS: model.LATENCY_MS + latency,
        PLANNING_MS: model.PLANNING_MS + (planning ? latency : 0),
        PATCHING_MS: model.PATCHING_MS + (planning ? 0 : latency),
      };
    }
    if (entry.event === "EXECUTOR_RUN") executorAt = entry.at;
    if (entry.event === "PATCH_CREATED") {
      const changed = (data.FILES_CHANGED as unknown[] | undefined) ?? [];
      files += changed.length;
      added += Number(data.LINES_ADDED ?? 0);
      removed += Number(data.LINES_REMOVED ?? 0);
      if (executorAt) add("PATCH_APPLY_MS", ms(executorAt, entry.at));
    }
    if (entry.event === "FOCUSED_TEST_RUN") {
      focusedRuns += 1;
      if (data.passed === true) focusedPassed += 1;
      failingTests += ((data.failures as unknown[] | undefined) ?? []).length;
      add("FOCUSED_TEST_MS", Number(data.durationMs ?? 0));
    }
    if (entry.event === "VERIFIED") {
      for (const check of (data.checks as { name?: string; status?: string; durationMs?: number; failingTests?: unknown[] }[] | undefined) ?? []) {
        const metric = CHECK_METRICS[check.name ?? ""];
        if (metric && typeof check.durationMs === "number") add(metric, check.durationMs);
        if (check.status === "FAIL") failedChecks += 1;
        failingTests += (check.failingTests ?? []).length;
      }
    }
  }
  model = { ...model, OUTCOME_UNKNOWN: sent.size, PROVIDERS: [...providers].sort() };
  return { STAGES: stages, MODEL: model, CHANGE: { FILES_CHANGED: files, LINES_ADDED: added, LINES_REMOVED: removed }, TESTS: { FOCUSED_RUNS: focusedRuns, FOCUSED_PASSED: focusedPassed, FAILING_TESTS: failingTests, FAILED_CHECKS: failedChecks } };
}

/** Stage durations from consecutive autopilot ledger entries: the time between two stage commits belongs to the earlier stage. */
export function stageDurations(entries: readonly { readonly at: string; readonly data: unknown }[]): Record<string, number> {
  const durations: Record<string, number> = {};
  for (let index = 0; index + 1 < entries.length; index += 1) {
    const stage = (entries[index]!.data as { checkpoint?: { CURRENT_STAGE?: string }; CURRENT_STAGE?: string }).checkpoint?.CURRENT_STAGE ?? (entries[index]!.data as { CURRENT_STAGE?: string }).CURRENT_STAGE;
    if (!stage) continue;
    durations[stage] = (durations[stage] ?? 0) + ms(entries[index]!.at, entries[index + 1]!.at);
  }
  return durations;
}

export type Confidence = "LOW" | "MEDIUM" | "HIGH";

export function baselineConfidence(samples: number): Confidence {
  if (samples < 5) return "LOW";
  if (samples < 20) return "MEDIUM";
  return "HIGH";
}

export interface Baseline {
  readonly OPERATION: string;
  readonly SAMPLES: number;
  readonly P50_MS: number;
  readonly P95_MS: number;
  readonly AVG_MS: number;
  readonly MIN_MS: number;
  readonly MAX_MS: number;
  readonly FAILURE_RATE: number;
  readonly SUCCESS_RATE: number;
  readonly BASELINE_CONFIDENCE: Confidence;
}

/** Nearest-rank percentile of sorted values. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!;
}

export function baselines(samples: readonly { readonly OPERATION: string; readonly MS: number; readonly OK: boolean }[]): Baseline[] {
  const groups = new Map<string, { MS: number; OK: boolean }[]>();
  for (const sample of samples) groups.set(sample.OPERATION, [...(groups.get(sample.OPERATION) ?? []), sample]);
  return [...groups.entries()]
    .map(([operation, items]) => {
      const successful = items.filter((item) => item.OK).map((item) => item.MS).sort((a, b) => a - b);
      const values = successful.length > 0 ? successful : items.map((item) => item.MS).sort((a, b) => a - b);
      const failures = items.filter((item) => !item.OK).length;
      return {
        OPERATION: operation,
        SAMPLES: items.length,
        P50_MS: percentile(values, 50),
        P95_MS: percentile(values, 95),
        AVG_MS: Math.round(values.reduce((sum, value) => sum + value, 0) / values.length),
        MIN_MS: values[0]!,
        MAX_MS: values.at(-1)!,
        FAILURE_RATE: Number((failures / items.length).toFixed(3)),
        SUCCESS_RATE: Number(((items.length - failures) / items.length).toFixed(3)),
        BASELINE_CONFIDENCE: baselineConfidence(items.length),
      };
    })
    .sort((a, b) => a.OPERATION.localeCompare(b.OPERATION));
}

export interface Estimate {
  readonly OPERATION: string;
  readonly ESTIMATED_MS: number | null;
  readonly ESTIMATED_P95_MS: number | null;
  readonly ESTIMATE_CONFIDENCE: Confidence;
  readonly BASIS: string;
}

/** An estimate before the operation runs; without history it is null with LOW confidence, never a guess. */
export function estimate(operation: string, known: readonly Baseline[]): Estimate {
  const baseline = known.find((item) => item.OPERATION === operation);
  if (!baseline) return { OPERATION: operation, ESTIMATED_MS: null, ESTIMATED_P95_MS: null, ESTIMATE_CONFIDENCE: "LOW", BASIS: "no measured samples" };
  return { OPERATION: operation, ESTIMATED_MS: baseline.P50_MS, ESTIMATED_P95_MS: baseline.P95_MS, ESTIMATE_CONFIDENCE: baseline.BASELINE_CONFIDENCE, BASIS: `${baseline.SAMPLES} measured sample(s), P50 ${baseline.P50_MS} ms` };
}

export function estimationError(estimated: Estimate, actualMs: number): { readonly ABSOLUTE_ERROR_MS: number | null; readonly RELATIVE_ERROR: number | null } {
  if (estimated.ESTIMATED_MS === null) return { ABSOLUTE_ERROR_MS: null, RELATIVE_ERROR: null };
  const absolute = Math.abs(actualMs - estimated.ESTIMATED_MS);
  return { ABSOLUTE_ERROR_MS: absolute, RELATIVE_ERROR: estimated.ESTIMATED_MS === 0 ? null : Number((absolute / estimated.ESTIMATED_MS).toFixed(3)) };
}

export type ProgressStatus = "NORMAL" | "SLOW" | "STALLED" | "FAILED" | "INTERRUPTED";

/**
 * SLOW: running longer than the baseline P95 while progress is still being recorded. STALLED: no progress entry for longer
 * than the stall limit. FAILED and INTERRUPTED come from the recorded outcome and win over timing.
 */
export function classifyProgress(input: { readonly elapsedMs: number; readonly p95Ms: number | null; readonly sinceProgressMs: number; readonly stallAfterMs: number; readonly failed?: boolean; readonly interrupted?: boolean }): ProgressStatus {
  if (input.interrupted) return "INTERRUPTED";
  if (input.failed) return "FAILED";
  if (input.sinceProgressMs > input.stallAfterMs) return "STALLED";
  if (input.p95Ms !== null && input.elapsedMs > input.p95Ms) return "SLOW";
  return "NORMAL";
}

export interface BottleneckReport {
  readonly SLOWEST_STAGE: { readonly METRIC: string; readonly MS: number } | null;
  readonly TOP_3_TIME: readonly { readonly METRIC: string; readonly MS: number; readonly SHARE: number }[];
  readonly TOP_3_COST: readonly { readonly REF: string; readonly COST_USD: number; readonly MODEL_CALLS: number }[];
  readonly REPEATED_WASTE: readonly string[];
  readonly OPTIMIZATION_CANDIDATES: readonly string[];
}

const PROPOSALS: Readonly<Record<string, string>> = {
  DOCKER_ATTESTATION_MS: "The Docker attestation dominates: keep reusing a valid attestation for an unchanged revision and run it while the machine is otherwise idle; it is never skipped.",
  FULL_REGRESSION_MS: "Full regression dominates: order shards by measured duration so the longest start first; every shard still runs.",
  EXECUTOR_RUN_MS: "The executor run dominates: smaller slices (fewer acceptance criteria per work order) shorten each run; scope and gates are unchanged.",
  FOCUSED_TEST_MS: "Focused tests dominate: check that the focused command runs only the named test files.",
  CONTEXT_BUILD_MS: "Context building dominates: reuse the committed repository index for an unchanged revision.",
  PARENT_VERIFICATION_MS: "Parent verification dominates: it reuses the attestation of HEAD when one is valid.",
};

export function bottlenecks(records: readonly PerformanceRecord[]): BottleneckReport {
  const totals: Record<string, number> = {};
  for (const record of records) for (const [metric, value] of Object.entries(record.STAGES)) totals[metric] = (totals[metric] ?? 0) + value;
  const sum = Object.values(totals).reduce((acc, value) => acc + value, 0);
  const ranked = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const cost = new Map<string, { COST_USD: number; MODEL_CALLS: number }>();
  for (const record of records) {
    const ref = record.REPAIR_CYCLE ?? record.WORK_ID ?? record.RUN_ID;
    const prior = cost.get(ref) ?? { COST_USD: 0, MODEL_CALLS: 0 };
    cost.set(ref, { COST_USD: Number((prior.COST_USD + record.MODEL.COST_USD).toFixed(6)), MODEL_CALLS: prior.MODEL_CALLS + record.MODEL.CALLS });
  }
  const waste: string[] = [];
  const opCounts: Record<string, number> = {};
  for (const record of records) for (const op of record.OPERATIONS) if (["attest", "run", "probeParent", "reverify", "replay"].includes(op.OP)) opCounts[op.OP] = (opCounts[op.OP] ?? 0) + 1;
  for (const [op, count] of Object.entries(opCounts)) if (count > 1) waste.push(`${op} ran ${count} times`);
  const repeated = records.reduce((acc, record) => acc + record.RECOVERY.WORK_REPEATED_AFTER_RECOVERY, 0);
  if (repeated > 0) waste.push(`${repeated} unit(s) of work repeated after recovery`);
  const cycles = records.reduce((acc, record) => acc + record.REPAIR_CYCLES, 0);
  if (cycles > 0) waste.push(`${cycles} self-heal repair cycle(s)`);
  const retries = records.reduce((acc, record) => acc + record.RETRIES, 0);
  if (retries > 0) waste.push(`${retries} retry/retries`);
  return {
    SLOWEST_STAGE: ranked[0] ? { METRIC: ranked[0][0], MS: ranked[0][1] } : null,
    TOP_3_TIME: ranked.slice(0, 3).map(([metric, value]) => ({ METRIC: metric, MS: value, SHARE: sum === 0 ? 0 : Number((value / sum).toFixed(3)) })),
    TOP_3_COST: [...cost.entries()].filter(([, value]) => value.COST_USD > 0 || value.MODEL_CALLS > 0).sort((a, b) => b[1].COST_USD - a[1].COST_USD).slice(0, 3).map(([ref, value]) => ({ REF: ref, ...value })),
    REPEATED_WASTE: waste,
    OPTIMIZATION_CANDIDATES: ranked.filter(([, value]) => sum > 0 && value / sum >= 0.25).flatMap(([metric]) => (PROPOSALS[metric] ? [PROPOSALS[metric]!] : [])),
  };
}

/** Step timings from a certification gate log (`== NAME: exit N (Xs)`); historical evidence only, never a threshold. */
export function parseGateLog(text: string): { readonly STEP: string; readonly EXIT: number | null; readonly SECONDS: number }[] {
  const steps: { STEP: string; EXIT: number | null; SECONDS: number }[] = [];
  for (const match of text.matchAll(/^== ([A-Z0-9_]+): exit (-?\d+|null) \((\d+)s\)/gm)) steps.push({ STEP: match[1]!, EXIT: match[2] === "null" ? null : Number(match[2]), SECONDS: Number(match[3]) });
  return steps;
}

export const performancePath = (root: string, projectId: string) => join(phase5Dir(root, projectId), "performance.jsonl");

/** Hash-chained performance history of one project. */
export class PerformanceStore {
  readonly ledger: AuditLedger;

  constructor(readonly root: string, readonly projectId: string, now?: () => string) {
    mkdirSync(phase5Dir(root, projectId), { recursive: true });
    this.ledger = new AuditLedger(performancePath(root, projectId), now);
  }

  private entries(): LedgerEntry[] {
    const entries = this.ledger.entries();
    const verification = verifyLedger(entries);
    if (!verification.valid) throw new Error(`The performance ledger failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    return entries;
  }

  record(record: PerformanceRecord): void {
    this.ledger.append("PERFORMANCE_RECORDED", { ...(record.MISSION_ID ? { MISSION_ID: record.MISSION_ID } : {}), ...(record.WORK_ID ? { WORK_ID: record.WORK_ID } : {}) }, record);
  }

  records(): PerformanceRecord[] {
    return this.entries().filter((entry) => entry.event === "PERFORMANCE_RECORDED").map((entry) => entry.data as PerformanceRecord);
  }

  /** Records a gate log's step timings once per log (by sha256) as historical evidence. */
  recordHistoricalGate(source: string, text: string): { readonly recorded: boolean } {
    const sha256 = createHash("sha256").update(text).digest("hex");
    if (this.entries().some((entry) => entry.event === "HISTORICAL_GATE_TIMING" && (entry.data as { sha256?: string }).sha256 === sha256)) return { recorded: false };
    this.ledger.append("HISTORICAL_GATE_TIMING", {}, { source, sha256, steps: parseGateLog(text), note: "historical evidence only; never a threshold" });
    return { recorded: true };
  }

  historicalGates(): { readonly source: string; readonly steps: ReturnType<typeof parseGateLog> }[] {
    return this.entries().filter((entry) => entry.event === "HISTORICAL_GATE_TIMING").map((entry) => entry.data as { source: string; steps: ReturnType<typeof parseGateLog> });
  }

  /** Samples per operation type across every recorded run and historical gate step. */
  samples(): { readonly OPERATION: string; readonly MS: number; readonly OK: boolean }[] {
    const fromRuns = this.records().flatMap((record) => record.OPERATIONS.map((op) => ({ OPERATION: op.METRIC, MS: op.MS, OK: op.OK })));
    const fromGates = this.historicalGates().flatMap((gate) => gate.steps.map((step) => ({ OPERATION: `GATE_${step.STEP}`, MS: step.SECONDS * 1000, OK: step.EXIT === 0 })));
    return [...fromRuns, ...fromGates];
  }

  baselines(): Baseline[] {
    return baselines(this.samples());
  }
}
