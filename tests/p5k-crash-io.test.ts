import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { OpenRouterAdapter, type ModelAdapter, type ModelCompletion, type ModelFetch } from "../intelligence/models/src/model-adapter.js";
import type { ExecutorResult } from "../services/engineering-executor/src/index.js";
import { replaceFileSync, writeFileAtomicSync } from "../services/self-development/src/atomic-file.js";
import { AuditLedger, LedgerCorruptionError, ledgerPath, onTornTailRecovered, readLedger, verifyLedger, type TornTailRecovery } from "../services/self-development/src/audit-ledger.js";
import { LedgerMarkedModelAdapter, pendingModelCalls } from "../services/self-development/src/model-call-ledger.js";
import { protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { classifyNoCandidate, providerFailureCode } from "../services/self-development/src/repair-gate.js";
import { evaluateRootCause } from "../services/self-development/src/root-cause.js";
import { recordInterruptedRun, runInterruption } from "../services/self-development/src/run-state.js";
import { CheckpointError, CheckpointStore, DEFAULT_RETRY_BUDGET, MissionStateError, MissionStore, buildFailureRecord, classifyAutopilotFailure, classifyControllerFailure, classifyExecutorError, codeForError, decideRetry, emptyMissionState, isSupportedHumanAction } from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const AT = "2026-10-09T00:00:00.000Z";
const tempRoot = (name: string) => mkdtempSync(join(tmpdir(), `bunty-p5k-${name}-`));
const WORK = "WORK-P5KCRASHIO00001" as BuntyId<"WORK">;
const RUN = "RUN-P5KCRASHRUN00001";

function ledgerWith(root: string, events: number): AuditLedger {
  const ledger = AuditLedger.forWorkOrder(root, WORK, () => AT);
  for (let index = 0; index < events; index += 1) ledger.append(`EVENT_${index + 1}`, { WORK_ID: WORK }, { index });
  return ledger;
}

describe("P5K torn ledger tails and corruption (DEC-041)", () => {
  it("1. a torn final line is not part of the ledger; reading never repairs; the owner's next append quarantines it", () => {
    const root = tempRoot("torn");
    const ledger = ledgerWith(root, 2);
    const torn = '{"seq":3,"at":"2026-10-09T00:00:00.000Z","event":"HALF';
    appendFileSync(ledger.path, torn);
    const before = readFileSync(ledger.path, "utf8");
    assert.equal(readLedger(ledger.path).length, 2);
    assert.equal(readFileSync(ledger.path, "utf8"), before, "a reader never changes the ledger");
    const seen: TornTailRecovery[] = [];
    const unsubscribe = onTornTailRecovered((recovery) => seen.push(recovery));
    try {
      ledger.append("AFTER_RESTART", { WORK_ID: WORK }, {});
    } finally {
      unsubscribe();
    }
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.quarantinedTo, `${ledger.path}.torn-3`);
    assert.equal(readFileSync(`${ledger.path}.torn-3`, "utf8"), torn, "the torn bytes are kept as evidence");
    const entries = readLedger(ledger.path);
    assert.deepEqual(entries.map((entry) => entry.event), ["EVENT_1", "EVENT_2", "AFTER_RESTART"]);
    assert.equal(verifyLedger(entries).valid, true);
    assert.ok(readFileSync(ledger.path, "utf8").endsWith("\n"));
  });

  it("2. a complete final entry without its newline is committed; the next append terminates it first", () => {
    const root = tempRoot("noeol");
    const ledger = ledgerWith(root, 2);
    writeFileSync(ledger.path, readFileSync(ledger.path, "utf8").replace(/\n$/, ""));
    assert.equal(readLedger(ledger.path).length, 2);
    ledger.append("NEXT", { WORK_ID: WORK }, {});
    assert.equal(verifyLedger(readLedger(ledger.path)).valid, true);
    assert.equal(readdirSync(join(root, "artifacts", "self-dev", WORK)).filter((name) => name.includes(".torn-")).length, 0);
  });

  it("3. a corrupt earlier line or a broken chain is STATE_CORRUPTION (a stop for a human), never a crash or a repair", () => {
    const root = tempRoot("corrupt");
    const ledger = ledgerWith(root, 3);
    const lines = readFileSync(ledger.path, "utf8").split("\n");
    writeFileSync(ledger.path, [lines[0], "{ garbage", lines[2], ""].join("\n"));
    assert.throws(() => readLedger(ledger.path), LedgerCorruptionError);
    assert.throws(() => ledger.append("X", { WORK_ID: WORK }, {}), LedgerCorruptionError);
    let caught: unknown;
    try {
      readLedger(ledger.path);
    } catch (error) {
      caught = error;
    }
    assert.equal(codeForError(caught), "STATE_CORRUPTION");
    assert.deepEqual(classifyAutopilotFailure("STATE_CORRUPTION"), { CLASS: "DATA_QUALITY", LAYER: "STORAGE" });

    const chained = ledgerWith(tempRoot("chain"), 3);
    const tampered = readFileSync(chained.path, "utf8").replace('"index":1', '"index":7');
    writeFileSync(chained.path, tampered);
    assert.throws(() => chained.append("X", { WORK_ID: WORK }, {}), LedgerCorruptionError, "appending onto a broken chain is refused");
    assert.equal(readFileSync(chained.path, "utf8"), tampered);
  });

  it("4. the mission store and the checkpoint store map a corrupt ledger to their own tamper codes", () => {
    const root = tempRoot("stores");
    const missions = new MissionStore(root, "PRJ-BUNTY");
    missions.commit("MISSION_STATE_INITIALIZED", emptyMissionState("PRJ-BUNTY", AT));
    const missionLedger = join(root, "artifacts", "phase5", "PRJ-BUNTY", "missions.jsonl");
    writeFileSync(missionLedger, `{ garbage\n${readFileSync(missionLedger, "utf8")}`);
    assert.throws(() => new MissionStore(root, "PRJ-BUNTY").load(), (error: unknown) => error instanceof MissionStateError && error.code === "LEDGER_TAMPERED");

    const checkpointLedger = join(root, "artifacts", "phase5", "PRJ-BUNTY", "autopilot", "autopilot.jsonl");
    mkdirSync(join(root, "artifacts", "phase5", "PRJ-BUNTY", "autopilot"), { recursive: true });
    writeFileSync(checkpointLedger, '{ garbage\n{"seq":1}\n');
    assert.throws(() => new CheckpointStore(root, "PRJ-BUNTY" as BuntyId<"PRJ">).load(), (error: unknown) => error instanceof CheckpointError && error.code === "CHECKPOINT_TAMPERED");
  });
});

describe("P5K atomic writes (DEC-041)", () => {
  it("5. a writer killed mid-write leaves the whole old or the whole new file, never a torn one; its temp names its pid", async () => {
    const root = tempRoot("atomic");
    const target = join(root, "artifacts", "phase5", "PRJ-BUNTY", "mission-state.json");
    writeFileAtomicSync(target, JSON.stringify({ round: 0 }));
    const module = pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "atomic-file.js")).href;
    const writers: number[] = [];
    for (let round = 1; round <= 3; round += 1) {
      const body = `const { writeFileAtomicSync } = await import(${JSON.stringify(module)});
        const big = "x".repeat(400000); let i = 0; console.log("WRITING");
        for (;;) writeFileAtomicSync(${JSON.stringify(target)}, JSON.stringify({ round: ${round}, i: i++, big }));`;
      const proc = spawn(process.execPath, ["--input-type=module", "-e", body], { stdio: ["ignore", "pipe", "inherit"] });
      await new Promise<void>((resolve) => proc.stdout!.once("data", () => resolve()));
      await new Promise((resolve) => setTimeout(resolve, 150 + round * 120));
      proc.kill("SIGKILL");
      await new Promise((resolve) => proc.on("exit", resolve));
      writers.push(proc.pid!);
      const parsed = JSON.parse(readFileSync(target, "utf8")) as { round: number };
      assert.ok(parsed.round === round || parsed.round === round - 1 || parsed.round === 0, `round ${round}: ${parsed.round}`);
      for (const leftover of readdirSync(join(root, "artifacts", "phase5", "PRJ-BUNTY")).filter((name) => name.endsWith(".tmp"))) {
        assert.match(leftover, new RegExp(`^mission-state\\.json\\.(${writers.join("|")})\\.[0-9a-f]{16}\\.tmp$`), "a leftover temp names its dead owner, so the janitor can remove it");
      }
    }
    writeFileAtomicSync(target, "{}");
    assert.equal(readFileSync(target, "utf8"), "{}");
  });

  it("6. EPERM/EBUSY from a briefly held file is retried within a bound; a held file fails without a stray temp; other errors fail at once", async () => {
    const root = tempRoot("eperm");
    const target = join(root, "state.json");
    writeFileSync(target, "old");
    assert.throws(() => replaceFileSync(join(root, "missing.tmp"), target), /ENOENT/, "a non-transient error is raised immediately");
    assert.equal(readFileSync(target, "utf8"), "old");
    if (process.platform !== "win32") return;
    const hold = (ms: number) => {
      const script = `$f = [System.IO.File]::Open('${target.replace(/'/g, "''")}', 'Open', 'Read', 'Read'); Write-Output OPEN; Start-Sleep -Milliseconds ${ms}; $f.Close()`;
      const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
      return new Promise<{ exited: Promise<unknown> }>((resolve) => proc.stdout!.once("data", () => resolve({ exited: new Promise((done) => proc.on("exit", done)) })));
    };
    const brief = await hold(250);
    writeFileAtomicSync(target, "new");
    assert.equal(readFileSync(target, "utf8"), "new", "the rename succeeded after the holder let go");
    await brief.exited;
    const long = await hold(4000);
    const started = Date.now();
    assert.throws(() => writeFileAtomicSync(target, "never"), /EPERM|EBUSY|EACCES/);
    assert.ok(Date.now() - started < 3000, "the retry is bounded");
    assert.deepEqual(readdirSync(root).filter((name) => name.endsWith(".tmp")), [], "the failed write removed its temp");
    await long.exited;
    assert.equal(readFileSync(target, "utf8"), "new");
  });
});

class NeverReturns implements ModelAdapter {
  readonly provider = "fixture";
  readonly model = "never";
  complete(): Promise<ModelCompletion> {
    return new Promise(() => undefined);
  }
}

describe("P5K model calls (DEC-041)", () => {
  it("7. a model call that never returned is MODEL_CALL_OUTCOME_UNKNOWN: counted as spent, never re-sent, recorded once", async () => {
    const root = tempRoot("model-unknown");
    const dir = join(root, "artifacts", "self-dev", WORK);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "work-order.json"), JSON.stringify({ WORK_ID: WORK, STATUS: "READY" }));
    const ledger = AuditLedger.forWorkOrder(root, WORK, () => AT);
    ledger.append("BASELINE", { WORK_ID: WORK }, {});
    ledger.append("EXECUTOR_STARTED", { WORK_ID: WORK }, { runId: RUN, attempt: 1 });
    void new LedgerMarkedModelAdapter(new NeverReturns(), ledger, { WORK_ID: WORK }, { runId: RUN, attempt: 1 }).complete({ system: "s", messages: [], maxTokens: 10, responseFormat: "json" });
    const entries = readLedger(ledgerPath(root, WORK));
    assert.deepEqual(entries.map((entry) => entry.event), ["BASELINE", "EXECUTOR_STARTED", "MODEL_REQUEST_SENT"], "the request marker is durable before the call");
    assert.deepEqual(pendingModelCalls(entries).map((call) => call.callId), [`${RUN}-C01`]);
    const found = runInterruption("READY", entries);
    assert.equal(found.kind, "MODEL_CALL_OUTCOME_UNKNOWN");
    assert.equal(found.kind === "MODEL_CALL_OUTCOME_UNKNOWN" && found.callId, `${RUN}-C01`);

    const recorded = recordInterruptedRun(root, WORK, () => AT);
    assert.deepEqual({ kind: recorded.kind, code: recorded.kind === "MODEL_CALLS_UNKNOWN" ? recorded.code : null }, { kind: "MODEL_CALLS_UNKNOWN", code: "MODEL_CALL_OUTCOME_UNKNOWN" });
    const after = readLedger(ledgerPath(root, WORK));
    const interrupted = after.find((entry) => entry.event === "RUN_INTERRUPTED")!.data as { executorModelCalls: number; modelCalls: number };
    assert.equal(interrupted.executorModelCalls, 1, "a sent request counts as spent");
    assert.equal(interrupted.modelCalls, 0);
    const halted = after.find((entry) => entry.event === "HALTED")!.data as { code: string; disposition: string };
    assert.deepEqual({ code: halted.code, disposition: halted.disposition }, { code: "MODEL_CALL_OUTCOME_UNKNOWN", disposition: "HUMAN_DECISION" });
    assert.equal(after.filter((entry) => entry.event === "MODEL_REQUEST_SENT").length, 1, "the request is never re-sent");
    assert.deepEqual(recordInterruptedRun(root, WORK, () => AT), { kind: "NONE" }, "a recorded interruption is a closed run");
    assert.equal(readLedger(ledgerPath(root, WORK)).length, after.length);
    assert.deepEqual(classifyAutopilotFailure("MODEL_CALL_OUTCOME_UNKNOWN"), { CLASS: "ENVIRONMENT", LAYER: "PROVIDER" });
  });

  it("8. a call answered after the request marker is closed: a response after a crash-free call leaves nothing pending", async () => {
    const root = tempRoot("model-ok");
    const ledger = AuditLedger.forWorkOrder(root, WORK, () => AT);
    const ok: ModelAdapter = { provider: "fixture", model: "ok", complete: async () => ({ text: "{}", usage: { inputTokens: 3, outputTokens: 2 }, costUsd: 0.01, latencyMs: 1, provider: "fixture", model: "ok" }) };
    const marked = new LedgerMarkedModelAdapter(ok, ledger, { WORK_ID: WORK }, { runId: RUN, attempt: 1 });
    await marked.complete({ system: "s", messages: [], maxTokens: 10, responseFormat: "json" });
    await marked.complete({ system: "s", messages: [], maxTokens: 10, responseFormat: "json" });
    const entries = readLedger(ledger.path);
    assert.deepEqual(entries.map((entry) => (entry.data as { callId: string }).callId), [`${RUN}-C01`, `${RUN}-C01`, `${RUN}-C02`, `${RUN}-C02`]);
    assert.deepEqual(pendingModelCalls(entries), []);
    assert.equal(JSON.stringify(entries).includes('"system"'), false, "prompts are not written to the ledger");
  });
});

/** The real OpenRouter adapter over a scripted fetch, wrapped with the ledger markers as the orchestrator wraps it. */
async function providerError(root: string, fetchImpl: ModelFetch, timeoutMs = 5_000): Promise<string> {
  const ledger = AuditLedger.forWorkOrder(root, WORK, () => AT);
  const adapter = new LedgerMarkedModelAdapter(new OpenRouterAdapter({ apiKey: "sk-test-fixture-not-a-key", model: "fixture/model", timeoutMs, fetchImpl }), ledger, { WORK_ID: WORK }, { runId: RUN, attempt: 1 });
  await assert.rejects(adapter.complete({ system: "s", messages: [], maxTokens: 10, responseFormat: "json" }));
  const response = readLedger(ledger.path).filter((entry) => entry.event === "MODEL_RESPONSE_RECEIVED").at(-1)!.data as { outcome: string; complete: boolean; error: string };
  assert.equal(response.outcome, "ERROR");
  assert.equal(response.complete, false);
  assert.equal(response.error.includes("sk-test-fixture"), false, "the key never reaches the ledger");
  return response.error;
}

const http = (status: number, body: string): ModelFetch => async () => ({ ok: false, status, text: async () => body, json: async () => ({}) }) as never;
const failedResult = (error: string) => ({ outcome: "FAILED", error, problemFound: error, budget: { modelCalls: 1, retries: 0 } }) as unknown as ExecutorResult;

describe("P5K provider failure matrix (DEC-041)", () => {
  it("9. timeout, 429, ECONNRESET, 503, malformed reply and 401 are provider failures: never CODE_DEFECT, never re-sent, a supported next action", async () => {
    const root = tempRoot("provider");
    const cases: readonly { name: string; fetch: ModelFetch; timeoutMs?: number; code: string; class: string }[] = [
      { name: "timeout", fetch: (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))), timeoutMs: 30, code: "PROVIDER_TIMEOUT", class: "TIMEOUT" },
      { name: "429", fetch: http(429, "Rate limit exceeded"), code: "PROVIDER_RATE_LIMITED", class: "EXTERNAL_PROVIDER" },
      { name: "ECONNRESET", fetch: async () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) }); }, code: "PROVIDER_NETWORK_FAILURE", class: "NETWORK_FAILURE" },
      { name: "503", fetch: http(503, "Service Unavailable"), code: "PROVIDER_UNAVAILABLE", class: "EXTERNAL_PROVIDER" },
      { name: "malformed", fetch: async () => ({ ok: true, status: 200, text: async () => "", json: async () => ({ choices: [] }) }) as never, code: "PROVIDER_ERROR", class: "EXTERNAL_PROVIDER" },
      { name: "401", fetch: http(401, "No auth credentials found"), code: "PROVIDER_AUTH_FAILED", class: "AUTH_FAILURE" },
    ];
    for (const item of cases) {
      const error = await providerError(root, item.fetch, item.timeoutMs);
      assert.equal(providerFailureCode(error), item.code, `${item.name}: ${error}`);
      const classified = classifyNoCandidate(failedResult(error), { status: "EMPTY", reason: "no change", redactions: [] } as never, error);
      assert.equal(classified.disposition, "HUMAN_DECISION", `${item.name}: no automatic re-send and no repair`);
      assert.equal(classified.code, item.code);
      assert.equal(classified.evidence, undefined, `${item.name}: a provider failure is never repair evidence`);
      const failure = classifyControllerFailure(item.code);
      assert.equal(failure.CLASS, item.class, item.name);
      assert.notEqual(failure.CLASS, "CODE_DEFECT");
      const record = buildFailureRecord({ projectId: "PRJ-BUNTY", sourceKey: `P5K:${item.code}`, code: item.code, summary: error, evidence: ["fixture"] });
      assert.ok(isSupportedHumanAction(record.NEXT_ACTION), `${item.name}: ${record.NEXT_ACTION}`);
      assert.doesNotMatch(record.NEXT_ACTION, /retries this within/, `${item.name}: the request is not re-sent automatically`);
    }
    const ledger = readLedger(ledgerPath(root, WORK));
    assert.equal(ledger.filter((entry) => entry.event === "MODEL_REQUEST_SENT").length, cases.length, "exactly one request per case");
    assert.deepEqual(pendingModelCalls(ledger), [], "every failed request has its response marker");
  });

  it("10. without provider evidence an empty change stays a harness stop; truncated output and budget exhaustion are harness stops", () => {
    const empty = { status: "EMPTY", reason: "no change", redactions: [] } as never;
    assert.equal(classifyNoCandidate(failedResult("tool error"), empty).code, "EMPTY_PATCH");
    const zeroCandidates = evaluateRootCause([]);
    assert.deepEqual([zeroCandidates.CANDIDATE_STATE, zeroCandidates.CANDIDATES_PRODUCED], ["NO_CANDIDATE_PRODUCED", 0]);
    assert.equal(classifyNoCandidate(failedResult("tool error"), empty, undefined, zeroCandidates).code, "EMPTY_PATCH", "an empty change is a harness stop only when zero candidates were produced");
    const truncated = { outcome: "INCONCLUSIVE", stop: { class: "HARNESS", code: "MODEL_OUTPUT_TRUNCATED", detail: "cut off" }, budget: { modelCalls: 1 } } as unknown as ExecutorResult;
    assert.deepEqual([classifyNoCandidate(truncated).disposition, classifyNoCandidate(truncated).code], ["HARNESS_RECOVERY", "MODEL_OUTPUT_TRUNCATED"]);
    const budget = { outcome: "BUDGET_EXHAUSTED", budget: { modelCalls: 4, exhausted: "model calls" } } as unknown as ExecutorResult;
    assert.equal(classifyNoCandidate(budget).code, "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE");
    for (const code of ["MODEL_OUTPUT_TRUNCATED", "MODEL_OUTPUT_INVALID", "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE"]) assert.equal(classifyControllerFailure(code).CLASS, "HARNESS_DEFECT", code);
  });

  it("11. only a test failure introduced by the patch is a CODE_DEFECT; thrown provider errors map to transport classes", () => {
    assert.equal(classifyExecutorError({ introducedByCurrentPatch: true, status: "NEW" } as never).CLASS, "CODE_DEFECT");
    assert.notEqual(classifyExecutorError({ introducedByCurrentPatch: false, status: "EXISTING" } as never).CLASS, "CODE_DEFECT");
    const thrown: Record<string, string> = { "ETIMEDOUT: request timed out": "TIMEOUT", "ECONNRESET: socket closed": "NETWORK_FAILURE", "Model provider returned HTTP 401: unauthorized": "AUTH_FAILURE" };
    for (const [message, code] of Object.entries(thrown)) {
      assert.equal(codeForError(new Error(message)), code, message);
      assert.notEqual(classifyAutopilotFailure(code).CLASS, "CODE_DEFECT");
    }
  });

  it("12. automatic retries stay bounded: the same evidence is never retried blindly and each signature has a budget", () => {
    const empty = { ATTEMPTS: [], RUN_RECOVERIES: 0 };
    const first = decideRetry(empty, { signature: "sig", stage: "RUN", code: "TIMEOUT", evidenceKey: "e1" } as never, DEFAULT_RETRY_BUDGET, AT);
    assert.equal(first.verdict, "RETRY");
    assert.equal(decideRetry(first.state, { signature: "sig", stage: "RUN", code: "TIMEOUT", evidenceKey: "e1" } as never, DEFAULT_RETRY_BUDGET, AT).verdict, "NO_MORE_BLIND_RETRY");
    const second = decideRetry(first.state, { signature: "sig", stage: "RUN", code: "TIMEOUT", evidenceKey: "e2" } as never, DEFAULT_RETRY_BUDGET, AT);
    assert.equal(second.verdict, "RETRY");
    assert.equal(decideRetry(second.state, { signature: "sig", stage: "RUN", code: "TIMEOUT", evidenceKey: "e3" } as never, DEFAULT_RETRY_BUDGET, AT).verdict, "RETRY_BUDGET_EXHAUSTED");
  });

  it("13. the test file is protected under GATE-SECURITY-TESTS-P5K", () => {
    assert.equal(protectedMatch("tests/p5k-crash-io.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
    assert.ok(existsSync(join(repoRoot, "tests", "p5k-crash-io.test.ts")));
  });
});
