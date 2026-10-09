import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, verifyLedger, type LedgerEntry } from "../services/self-development/src/audit-ledger.js";
import {
  PerformanceRecorder,
  PerformanceStore,
  baselineConfidence,
  baselines,
  bottlenecks,
  classifyProgress,
  estimate,
  estimationError,
  parseGateLog,
  percentile,
  runSelfHeal,
  stageDurations,
  timedOps,
  workLedgerMetrics,
  type PerformanceRecord,
} from "../services/self-development/src/phase5/index.js";
import { PRJ, autopilotResult, scriptedEnv, tempRoot } from "./self-heal-scripted.js";

const repoRoot = process.cwd();
const fixture = (...parts: string[]) => join(repoRoot, "tests", "fixtures", ...parts);
const ec5Ledger = (): LedgerEntry[] => readFileSync(fixture("work-ec5", "ledger.jsonl"), "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line) as LedgerEntry);

function fakeClock(start = Date.parse("2026-10-09T00:00:00.000Z")) {
  let now = start;
  return { advance: (ms: number) => (now += ms), clock: () => now, iso: () => new Date(now).toISOString() };
}

const entry = (event: string, at: string, data: Record<string, unknown>): LedgerEntry => ({ seq: 0, at, event, refs: {}, data, prevHash: "", hash: "" }) as unknown as LedgerEntry;

describe("p5n DEC-043 measured operations", () => {
  it("times every engine operation through the ops boundary without changing it", async () => {
    const time = fakeClock();
    const recorder = new PerformanceRecorder(time.clock, time.iso);
    const ops = timedOps(
      {
        label: "kept",
        async attest() {
          time.advance(990_000);
          return "ATTESTED";
        },
        async plan() {
          time.advance(4_000);
          return "PLANNED";
        },
        async run() {
          time.advance(120_000);
          throw new Error("executor stopped");
        },
      },
      recorder,
    );
    assert.equal(ops.label, "kept");
    assert.equal(await ops.attest(), "ATTESTED");
    assert.equal(await ops.plan(), "PLANNED");
    await assert.rejects(ops.run(), /executor stopped/);
    assert.deepEqual(
      recorder.operations.map((op) => [op.OP, op.METRIC, op.MS, op.OK]),
      [
        ["attest", "DOCKER_ATTESTATION_MS", 990_000, true],
        ["plan", "CONTEXT_BUILD_MS", 4_000, true],
        ["run", "EXECUTOR_RUN_MS", 120_000, false],
      ],
    );
  });

  it("separates active execution from human, resource, provider and queue waits", () => {
    const time = fakeClock();
    const recorder = new PerformanceRecorder(time.clock, time.iso);
    time.advance(100_000);
    recorder.wait("HUMAN", 30_000);
    recorder.wait("RESOURCE", 20_000);
    recorder.wait("PROVIDER", 10_000);
    recorder.wait("QUEUE", 5_000);
    recorder.wait("QUEUE", 0);
    const record = recorder.finish({ runId: "RUN-X", missionId: null, sliceId: null, workId: null, repairCycle: null });
    assert.equal(record.TOTAL_ELAPSED_MS, 100_000);
    assert.equal(record.ACTIVE_EXECUTION_MS, 35_000);
    assert.deepEqual([record.HUMAN_WAIT_MS, record.RESOURCE_WAIT_MS, record.PROVIDER_WAIT_MS, record.QUEUE_WAIT_MS], [30_000, 20_000, 10_000, 5_000]);
    assert.equal(record.EXECUTION_MODE, "DETERMINISTIC_LOCAL");
    assert.ok(record.UNMEASURED.includes("MODEL_PLANNING_MS"), "a figure that was not measured is listed, never invented");
    assert.ok(record.UNMEASURED.includes("FULL_REGRESSION_MS"));
  });

  it("records resource samples and recovery metrics", () => {
    const time = fakeClock();
    const recorder = new PerformanceRecorder(time.clock, time.iso);
    for (const freeMb of [3000, 1200, 2600]) recorder.sample({ AT: time.iso(), FREE_RAM_MB: freeMb, COMMIT_AVAILABLE_MB: freeMb + 1000, DISK_FREE_MB: 50_000 - freeMb, DOCKER_MEMORY_MB: 3800, OK: freeMb >= 2048 });
    recorder.timeSync("CHECKPOINT_WRITE_MS", () => time.advance(40));
    recorder.timeSync("CHECKPOINT_WRITE_MS", () => time.advance(60));
    recorder.count("MODEL_CALLS_AVOIDED_BY_RECOVERY");
    recorder.count("TESTS_AVOIDED_BY_SAFE_RESUME", 2);
    const record = recorder.finish({ runId: "RUN-X", missionId: null, sliceId: null, workId: null, repairCycle: null });
    assert.deepEqual(record.RESOURCES, { FREE_RAM_START_MB: 3000, FREE_RAM_MIN_MB: 1200, COMMIT_AVAILABLE_MIN_MB: 2200, DISK_FREE_MIN_MB: 47_000, DOCKER_MEMORY_MB: 3800, SAMPLES: 3 });
    assert.equal(record.RECOVERY.CHECKPOINT_WRITE_MS, 100);
    assert.equal(record.RECOVERY.MODEL_CALLS_AVOIDED_BY_RECOVERY, 1);
    assert.equal(record.RECOVERY.TESTS_AVOIDED_BY_SAFE_RESUME, 2);
    assert.equal(record.RECOVERY.WORK_REPEATED_AFTER_RECOVERY, 0);
  });
});

describe("p5n DEC-043 work-ledger metrics (historical WORK-EC5 evidence)", () => {
  it("measures model planning and patching time, tokens and cost from the real ledger", () => {
    const metrics = workLedgerMetrics(ec5Ledger());
    assert.equal(metrics.MODEL.CALLS, 2);
    assert.equal(metrics.MODEL.INPUT_TOKENS, 21_247 + 27_393);
    assert.equal(metrics.MODEL.OUTPUT_TOKENS, 9_567 + 8_085);
    assert.equal(metrics.MODEL.COST_USD, 0.2738);
    assert.equal(metrics.MODEL.PLANNING_MS, Date.parse("2026-10-09T02:36:02.893Z") - Date.parse("2026-10-09T02:35:06.824Z"));
    assert.equal(metrics.MODEL.PATCHING_MS, Date.parse("2026-10-09T02:37:15.024Z") - Date.parse("2026-10-09T02:36:35.860Z"));
    assert.equal(metrics.MODEL.OUTCOME_UNKNOWN, 0);
    assert.deepEqual(metrics.MODEL.PROVIDERS, ["openrouter"]);
    assert.equal(metrics.CHANGE.FILES_CHANGED, 0, "WORK-EC5 produced an empty patch");
  });

  it("counts a request without a recorded response as OUTCOME_UNKNOWN and scopes by time", () => {
    const entries = [
      entry("MODEL_REQUEST_SENT", "2026-10-09T01:00:00.000Z", { callId: "C1", runId: "R1", provider: "openrouter" }),
      entry("MODEL_RESPONSE_RECEIVED", "2026-10-09T01:00:10.000Z", { callId: "C1", runId: "R1", inputTokens: 10, outputTokens: 5, costUsd: 0.01 }),
      entry("MODEL_REQUEST_SENT", "2026-10-09T02:00:00.000Z", { callId: "C2", runId: "R2", provider: "openrouter" }),
      entry("EXECUTOR_RUN", "2026-10-09T02:01:00.000Z", { runId: "R2" }),
      entry("PATCH_CREATED", "2026-10-09T02:01:03.000Z", { FILES_CHANGED: ["a.ts", "b.ts"], LINES_ADDED: 12, LINES_REMOVED: 4 }),
      entry("FOCUSED_TEST_RUN", "2026-10-09T02:02:00.000Z", { passed: false, failures: [{}, {}], durationMs: 9000 }),
      entry("VERIFIED", "2026-10-09T02:03:00.000Z", { checks: [{ name: "TYPECHECK", status: "PASS", durationMs: 20_000 }, { name: "FULL_REGRESSION", status: "FAIL", durationMs: 300_000, failingTests: ["t1"] }, { name: "SECURITY", status: "PASS", durationMs: 3000 }] }),
    ];
    const all = workLedgerMetrics(entries);
    assert.equal(all.MODEL.CALLS, 1);
    assert.equal(all.MODEL.OUTCOME_UNKNOWN, 1);
    assert.deepEqual(all.CHANGE, { FILES_CHANGED: 2, LINES_ADDED: 12, LINES_REMOVED: 4 });
    assert.deepEqual(all.TESTS, { FOCUSED_RUNS: 1, FOCUSED_PASSED: 0, FAILING_TESTS: 3, FAILED_CHECKS: 1 });
    assert.deepEqual(all.STAGES, { PATCH_APPLY_MS: 3000, FOCUSED_TEST_MS: 9000, BUILD_MS: 20_000, FULL_REGRESSION_MS: 300_000, SECURITY_MS: 3000 });
    const later = workLedgerMetrics(entries, "2026-10-09T01:30:00.000Z");
    assert.equal(later.MODEL.CALLS, 0);
    assert.equal(later.MODEL.OUTCOME_UNKNOWN, 1);
  });

  it("derives stage durations from consecutive autopilot ledger entries", () => {
    const durations = stageDurations([
      { at: "2026-10-09T00:00:00.000Z", data: { checkpoint: { CURRENT_STAGE: "SYNC" } } },
      { at: "2026-10-09T00:00:05.000Z", data: { checkpoint: { CURRENT_STAGE: "PLAN" } } },
      { at: "2026-10-09T00:01:05.000Z", data: { CURRENT_STAGE: "RUN" } },
      { at: "2026-10-09T00:03:05.000Z", data: {} },
    ]);
    assert.deepEqual(durations, { SYNC: 5000, PLAN: 60_000, RUN: 120_000 });
  });
});

describe("p5n DEC-043 baselines, estimates and progress", () => {
  it("computes nearest-rank percentiles and baseline confidence", () => {
    assert.equal(percentile([], 50), 0);
    assert.equal(percentile([10, 20, 30, 40], 50), 20);
    assert.equal(percentile([10, 20, 30, 40], 95), 40);
    assert.deepEqual([0, 4, 5, 19, 20].map(baselineConfidence), ["LOW", "LOW", "MEDIUM", "MEDIUM", "HIGH"]);
    const [baseline] = baselines([
      { OPERATION: "FULL_REGRESSION_MS", MS: 300, OK: true },
      { OPERATION: "FULL_REGRESSION_MS", MS: 100, OK: true },
      { OPERATION: "FULL_REGRESSION_MS", MS: 200, OK: true },
      { OPERATION: "FULL_REGRESSION_MS", MS: 9000, OK: false },
    ]);
    assert.deepEqual(baseline, { OPERATION: "FULL_REGRESSION_MS", SAMPLES: 4, P50_MS: 200, P95_MS: 300, AVG_MS: 200, MIN_MS: 100, MAX_MS: 300, FAILURE_RATE: 0.25, SUCCESS_RATE: 0.75, BASELINE_CONFIDENCE: "LOW" });
  });

  it("never guesses an estimate without history and measures the estimation error", () => {
    const none = estimate("DOCKER_ATTESTATION_MS", []);
    assert.equal(none.ESTIMATED_MS, null);
    assert.equal(none.ESTIMATE_CONFIDENCE, "LOW");
    assert.deepEqual(estimationError(none, 1000), { ABSOLUTE_ERROR_MS: null, RELATIVE_ERROR: null });
    const known = baselines(Array.from({ length: 6 }, (_, index) => ({ OPERATION: "DOCKER_ATTESTATION_MS", MS: 900_000 + index * 20_000, OK: true })));
    const guess = estimate("DOCKER_ATTESTATION_MS", known);
    assert.equal(guess.ESTIMATED_MS, 940_000);
    assert.equal(guess.ESTIMATE_CONFIDENCE, "MEDIUM");
    assert.deepEqual(estimationError(guess, 1_034_000), { ABSOLUTE_ERROR_MS: 94_000, RELATIVE_ERROR: 0.1 });
  });

  it("classifies slow, stalled, failed and interrupted progress", () => {
    const base = { elapsedMs: 100, p95Ms: 200, sinceProgressMs: 10, stallAfterMs: 600_000 };
    assert.equal(classifyProgress(base), "NORMAL");
    assert.equal(classifyProgress({ ...base, elapsedMs: 300 }), "SLOW");
    assert.equal(classifyProgress({ ...base, p95Ms: null, elapsedMs: 10_000_000 }), "NORMAL", "no baseline is never SLOW");
    assert.equal(classifyProgress({ ...base, elapsedMs: 300, sinceProgressMs: 700_000 }), "STALLED");
    assert.equal(classifyProgress({ ...base, sinceProgressMs: 700_000, failed: true }), "FAILED");
    assert.equal(classifyProgress({ ...base, failed: true, interrupted: true }), "INTERRUPTED");
  });
});

describe("p5n DEC-043 bottlenecks and history", () => {
  const record = (overrides: Partial<PerformanceRecord>): PerformanceRecord => {
    const time = fakeClock();
    return { ...new PerformanceRecorder(time.clock, time.iso).finish({ runId: "RUN-A", missionId: null, sliceId: null, workId: null, repairCycle: null }), ...overrides };
  };

  it("names the slowest stage, top time and cost, repeated waste and proposals only", () => {
    const op = (OP: string, METRIC: string) => ({ OP, METRIC, STARTED_AT: "2026-10-09T00:00:00.000Z", MS: 1, OK: true });
    const report = bottlenecks([
      record({ RUN_ID: "RUN-A", WORK_ID: "WORK-A", STAGES: { DOCKER_ATTESTATION_MS: 994_000, FULL_REGRESSION_MS: 369_000, BUILD_MS: 13_000, SECURITY_MS: 3000 }, OPERATIONS: [op("attest", "DOCKER_ATTESTATION_MS"), op("attest", "DOCKER_ATTESTATION_MS")], MODEL: { CALLS: 2, INPUT_TOKENS: 0, OUTPUT_TOKENS: 0, COST_USD: 0.27, LATENCY_MS: 0, PLANNING_MS: 0, PATCHING_MS: 0, OUTCOME_UNKNOWN: 0, PROVIDERS: [] }, REPAIR_CYCLES: 1 }),
      record({ RUN_ID: "RUN-B", WORK_ID: "WORK-B", STAGES: { EXECUTOR_RUN_MS: 120_000 }, MODEL: { CALLS: 1, INPUT_TOKENS: 0, OUTPUT_TOKENS: 0, COST_USD: 0.5, LATENCY_MS: 0, PLANNING_MS: 0, PATCHING_MS: 0, OUTCOME_UNKNOWN: 0, PROVIDERS: [] } }),
    ]);
    assert.deepEqual(report.SLOWEST_STAGE, { METRIC: "DOCKER_ATTESTATION_MS", MS: 994_000 });
    assert.deepEqual(report.TOP_3_TIME.map((item) => item.METRIC), ["DOCKER_ATTESTATION_MS", "FULL_REGRESSION_MS", "EXECUTOR_RUN_MS"]);
    assert.deepEqual(report.TOP_3_COST.map((item) => item.REF), ["WORK-B", "WORK-A"]);
    assert.ok(report.REPEATED_WASTE.includes("attest ran 2 times"));
    assert.ok(report.REPEATED_WASTE.includes("1 self-heal repair cycle(s)"));
    assert.ok(report.OPTIMIZATION_CANDIDATES.length >= 1);
    for (const proposal of report.OPTIMIZATION_CANDIDATES) assert.doesNotMatch(proposal, /\bskip(ped)? (the )?(gate|test|attestation)/i, "an optimization never skips a gate");
    assert.ok(report.OPTIMIZATION_CANDIDATES.some((proposal) => /never skipped/.test(proposal)));
  });

  it("reads historical V2 gate timings once and keeps them as evidence, not thresholds", () => {
    const text = readFileSync(fixture("self-heal", "gate-v2-b661fd2.steps.txt"), "utf8");
    const steps = parseGateLog(text);
    assert.deepEqual(
      steps.map((step) => [step.STEP, step.EXIT, step.SECONDS]),
      [
        ["BUILD", 0, 13],
        ["PHASE5", 0, 207],
        ["FULL_REGRESSION", 0, 369],
        ["SECURITY", 0, 3],
        ["E2E", 0, 23],
        ["ATTESTATION", 0, 994],
      ],
    );
    const root = tempRoot("p5n-history");
    const store = new PerformanceStore(root, PRJ);
    assert.deepEqual(store.recordHistoricalGate("artifacts/certification/gate-v2-b661fd2.log", text), { recorded: true });
    assert.deepEqual(store.recordHistoricalGate("artifacts/certification/gate-v2-b661fd2.log", text), { recorded: false });
    const attestation = store.baselines().find((item) => item.OPERATION === "GATE_ATTESTATION");
    assert.equal(attestation?.P50_MS, 994_000);
    assert.equal(attestation?.BASELINE_CONFIDENCE, "LOW");
    assert.ok(verifyLedger(readLedger(store.ledger.path)).valid);
  });

  it("writes one hash-chained performance record per supervisor run", async () => {
    const root = tempRoot("p5n-run");
    const env = scriptedEnv(root, { results: [autopilotResult({ outcome: "WAITING" }), autopilotResult({ outcome: "IDLE" })] });
    const report = await runSelfHeal(env, { waitMs: 30_000 });
    assert.equal(report.status, "IDLE");
    assert.equal(report.performance.QUEUE_WAIT_MS, 30_000);
    assert.equal(report.performance.ACTIVE_EXECUTION_MS, report.performance.TOTAL_ELAPSED_MS - 30_000);
    assert.ok(report.performance.RECOVERY.CHECKPOINT_WRITE_MS >= 0);
    const records = new PerformanceStore(root, PRJ).records();
    assert.equal(records.length, 1);
    assert.equal(records[0]!.RUN_ID, report.performance.RUN_ID);
  });
});
