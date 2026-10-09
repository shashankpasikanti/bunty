import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import {
  DevelopmentCheckpointStore,
  FailurePatternStore,
  SELF_HEAL_PATTERNS_PATH,
  STABLE_TAGS,
  SelfHealStore,
  resolvedPatternIdFor,
  runSelfHeal,
  type AutopilotResult,
  type FailurePattern,
  type GatheredEvidence,
  type WorkFacts,
} from "../services/self-development/src/phase5/index.js";
import { HEAD, MSN, PRJ, V1, V2, autopilotResult, scriptedEnv, stoppedWork, tempRoot } from "./self-heal-scripted.js";

/**
 * DEC-043 self-heal replay suite (A-J, plus K for the real WORK-EC5 stop). Every scenario runs the real supervisor, the
 * real stores and the committed seed patterns in a temp root; only the autopilot results and engine actions are scripted.
 * 0 real model calls, no Git, no Docker.
 */
const repoRoot = process.cwd();
const eligible = { missionId: MSN, status: "BLOCKED", replanEligible: true, replanReason: null };
const assertion = { kind: "ASSERTION", title: "AC-02 transition applies", expected: "'RUNNING'", actual: "'PLANNED'" };

function seededRoot(label: string): string {
  const root = tempRoot(label);
  mkdirSync(join(root, "docs", "self-improvement"), { recursive: true });
  copyFileSync(join(repoRoot, SELF_HEAL_PATTERNS_PATH), join(root, SELF_HEAL_PATTERNS_PATH));
  return root;
}

const workOf = (result: AutopilotResult) => result.checkpoint?.CURRENT_WORK_ID ?? "WORK-UNKNOWN";
const blocked = (workId: string, gate: AutopilotResult["gate"] = "FAILURE_REVIEW") => autopilotResult({ outcome: "BLOCKED", gate, workId });
const decision = (workId: string, actions: string[] = [], modelCalls = 0) => autopilotResult({ outcome: "HUMAN_GATE", gate: "WORK_ORDER_DECISION", workId, pending: workId, actions, modelCalls });
const idle = () => autopilotResult({ outcome: "IDLE" });
const count = (calls: readonly string[], prefix: string) => calls.filter((call) => call.startsWith(prefix)).length;

function resolvedPattern(signature: string, paths: string[]): FailurePattern {
  return {
    PATTERN_ID: resolvedPatternIdFor(PRJ, signature),
    PROJECT_ID: PRJ,
    LESSON_ID: "SHC-0123456789ABCDEF",
    INCIDENT_IDS: [],
    CLASSES: ["TEST_DEFECT"],
    LAYERS: ["TEST_SUITE"],
    FAILURE_PATTERN: "A mission test indexed the repository at HEAD inside Docker.",
    REMEDIATION: "Use the working-tree fallback in the mission test.",
    VERIFICATION: "The replacement passed on the host and in Docker.",
    EVIDENCE: [],
    SCOPE: "PROJECT",
    STATUS: "ACTIVE",
    SOURCE: "RESOLVED_INCIDENT",
    FAILURE_SIGNATURE: signature,
    ROOT_CAUSE_CLASS: "TEST_DEFECT",
    ROOT_CAUSE: "The test resolves revision HEAD where no .git exists.",
    APPLICABILITY_RULE: { HALT_CODES: ["TEST_FAILED"], DETAIL_PATTERNS: ["Revision HEAD cannot be resolved"], ENVIRONMENTS: ["DOCKER_SANDBOX"] },
    REPAIR: { ACTION: "AUTO_REPLAN", DESCRIPTION: "Replan the slice; the fresh work order applies the fallback in its own test.", PATHS: paths },
    DO_NOT_RETRY_RULE: { MAX_FAILED_REUSE: 1, DESCRIPTION: "A failed reuse means a different cause." },
  };
}

describe("p5p DEC-043 self-heal replay suite", () => {
  it("A. host suspend: ENGINE_RECOVERY re-verifies the same candidate with 0 model calls", async () => {
    const WA = "WORK-A00000000000000001";
    const env = scriptedEnv(seededRoot("p5p-a"), {
      results: [blocked(WA, "HUMAN_DECISION"), decision(WA, ["REVERIFY"]), idle()],
      evidence: (result) => (result.outcome === "BLOCKED" ? { work: stoppedWork(WA, { haltCode: "HOST_SUSPENDED", disposition: "ENVIRONMENT_RECOVERY", haltReason: "the host slept during verification" }), incident: { CLASS: "ENVIRONMENT", LAYER: "HOST", ROOT_CAUSE_STATUS: "SUSPECTED", SUMMARY: `${WA} interrupted: HOST_SUSPENDED` }, mission: eligible } : {}),
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "IDLE");
    assert.equal(report.diagnosis?.ROOT_CAUSE_CLASS, "ENVIRONMENT");
    assert.equal(report.diagnosis?.ROOT_CAUSE_STATUS, "PROVEN");
    assert.equal(report.diagnosis?.SAFE_AUTO_FIX, "ENGINE_RECOVERY");
    assert.ok(report.diagnosis?.KNOWN_PATTERN);
    assert.deepEqual(report.actions, ["ENGINE_RECOVERY", `APPROVE ${WA}`], "the same candidate is approved; no new work order");
    assert.equal(count(env.calls, "replan"), 0);
    assert.equal(report.modelCalls, 0);
    assert.equal(report.performance.RECOVERY.MODEL_CALLS_AVOIDED_BY_RECOVERY, 1);
    assert.equal(new SelfHealStore(env.root, PRJ).cycles()[0]!.STATE, "RUNNING");
  });

  it("B. stale base: a proven conflict goes to a human; a replayed proposal is approved only after the gate", async () => {
    const WB = "WORK-B00000000000000001";
    const conflict = scriptedEnv(seededRoot("p5p-b"), {
      results: [blocked(WB, "HUMAN_DECISION")],
      evidence: () => ({ work: stoppedWork(WB, { haltCode: "STALE_BASE_CONFLICT", disposition: "HUMAN_DECISION", haltReason: "the replay at HEAD conflicts" }), mission: eligible }),
    });
    const report = await runSelfHeal(conflict, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.equal(report.diagnosis?.ROOT_CAUSE_STATUS, "PROVEN");
    assert.ok(report.diagnosis?.KNOWN_PATTERN);
    assert.equal(report.diagnosis?.SAFE_AUTO_FIX, "NONE");
    assert.equal(count(conflict.calls, "approve"), 0, "a conflict is never approved silently");
    assert.equal(count(conflict.calls, "replan"), 0);

    const replay = scriptedEnv(seededRoot("p5p-b2"), { results: [decision(WB, ["REPLAY"]), idle()] });
    const replayed = await runSelfHeal(replay, { waitMs: 1 });
    assert.equal(replayed.status, "IDLE");
    assert.deepEqual(replay.calls.filter((call) => !call.startsWith("autopilot")), [`validate:${WB}`, `approve:${WB}`]);
    assert.equal(replayed.modelCalls, 0);
  });

  it("C. required dependency context: proposed as read-only context, never a write-scope change", async () => {
    const WC = "WORK-C00000000000000001";
    const env = scriptedEnv(seededRoot("p5p-c"), {
      results: [blocked(WC, "HUMAN_DECISION")],
      evidence: () => ({ work: stoppedWork(WC, { haltCode: "CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY", disposition: "CONTRACT_REPAIR", haltReason: "mission-store.ts is required and not in context" }), mission: eligible }),
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.equal(report.diagnosis?.ROOT_CAUSE_CLASS, "CONTEXT_DEFECT");
    assert.equal(report.diagnosis?.SAFE_AUTO_FIX, "PROPOSED_PATCH");
    assert.match(report.diagnosis?.PROPOSED_REPAIR ?? "", /read-only context; never widen write scope/);
    assert.deepEqual(report.diagnosis?.REPAIR_SCOPE, [], "no file is written");
    assert.ok(report.messages.some((line) => line.startsWith("PROPOSED_REPAIR:")));
    assert.equal(count(env.calls, "replan"), 0);
    assert.equal(report.modelCalls, 0);
  });

  it("D. Docker Git fallback: TEST_DEFECT from the known pattern; protected code is proposed, in-scope code is replanned", async () => {
    const attestation = scriptedEnv(seededRoot("p5p-d"), {
      results: [autopilotResult({ outcome: "BLOCKED", gate: "FAILURE_REVIEW" })],
      evidence: () => ({ incident: { CLASS: "ENVIRONMENT", LAYER: "SANDBOX", ROOT_CAUSE_STATUS: "REPRODUCED", FAILURE_CODE: "ATTESTATION_FAILED", SUMMARY: "Docker attestation failed: Revision HEAD cannot be resolved." } }),
    });
    const known = await runSelfHeal(attestation, { waitMs: 1 });
    assert.equal(known.status, "HUMAN_REQUIRED");
    assert.equal(known.diagnosis?.ROOT_CAUSE_CLASS, "TEST_DEFECT");
    assert.equal(known.diagnosis?.ROOT_CAUSE_STATUS, "PROVEN");
    assert.equal(known.diagnosis?.KNOWN_PATTERN, resolvedPatternIdFor(PRJ, "83b3f0cfb8e9ad95"));
    assert.equal(known.diagnosis?.SAFE_AUTO_FIX, "PROPOSED_PATCH");
    assert.match(known.diagnosis?.PROPOSED_REPAIR ?? "", /allowWorkingTreeFallback: true/);

    const WD = "WORK-D00000000000000001";
    const WD2 = "WORK-D00000000000000002";
    const evidence = (result: AutopilotResult): Partial<GatheredEvidence> => (result.outcome === "BLOCKED" ? { work: stoppedWork(WD, { haltCode: "TEST_FAILED", haltReason: "Revision HEAD cannot be resolved." }), mission: eligible } : {});
    const protectedRoot = seededRoot("p5p-d-protected");
    FailurePatternStore.forProject(protectedRoot, PRJ).add(resolvedPattern("0000000000000d01", ["tests/p5l-dependency-context.test.ts"]));
    const guarded = scriptedEnv(protectedRoot, { results: [blocked(WD)], evidence });
    const proposal = await runSelfHeal(guarded, { waitMs: 1 });
    assert.equal(proposal.status, "HUMAN_REQUIRED");
    assert.equal(proposal.diagnosis?.SAFE_AUTO_FIX, "PROPOSED_PATCH");
    assert.equal(proposal.diagnosis?.RECERTIFICATION_REQUIRED, true, "a repair in protected code earns recertification");
    assert.equal(count(guarded.calls, "replan"), 0);

    const scopedRoot = seededRoot("p5p-d-scope");
    const pattern = resolvedPattern("0000000000000d02", ["tests/p5-mission-lifecycle.test.ts"]);
    FailurePatternStore.forProject(scopedRoot, PRJ).add(pattern);
    const scoped = scriptedEnv(scopedRoot, { results: [blocked(WD), decision(WD2, [], 2), idle()], evidence });
    const replanned = await runSelfHeal(scoped, { waitMs: 1 });
    assert.equal(replanned.status, "IDLE");
    assert.deepEqual(replanned.actions, [`REPLAN ${WD}`, `APPROVE ${WD2}`]);
    const reused = FailurePatternStore.forProject(scopedRoot, PRJ).list().find((item) => item.PATTERN_ID === pattern.PATTERN_ID);
    assert.equal(reused?.SUCCESSFUL_REUSE_COUNT, 1, "the replacement verified on host and Docker, so the reuse is recorded as a success");
  });

  it("E. RAM below the minimum: RESOURCE_BLOCK, wait, recover and resume with no model call; a lasting block pauses safely", async () => {
    const root = seededRoot("p5p-e");
    const low = { ok: false, issues: ["free physical memory 900 MB is below 2048 MB"], freeMb: 900 };
    const evidence = () => ({ resources: { ok: false, issues: low.issues } });
    const env = scriptedEnv(root, { results: [autopilotResult({ outcome: "ENVIRONMENT_BLOCKED" }), idle()], evidence, resources: [low, { ok: true, issues: [], freeMb: 3500 }] });
    const report = await runSelfHeal(env, { waitMs: 60_000 });
    assert.equal(report.status, "IDLE");
    assert.equal(report.diagnosis?.ROOT_CAUSE_CLASS, "RESOURCE_BLOCK");
    assert.equal(report.diagnosis?.SAFE_AUTO_FIX, "WAIT_FOR_RESOURCES");
    assert.deepEqual(report.actions, ["WAIT_FOR_RESOURCES"]);
    assert.deepEqual(env.slept, [60_000, 60_000]);
    assert.equal(report.performance.RESOURCE_WAIT_MS, 120_000);
    assert.equal(report.performance.RESOURCES.SAMPLES, 2);
    assert.equal(report.performance.RESOURCES.FREE_RAM_MIN_MB, 900);
    assert.equal(report.modelCalls, 0);
    assert.equal(count(env.calls, "replan"), 0);

    const pausedRoot = seededRoot("p5p-e-paused");
    const stuck = scriptedEnv(pausedRoot, { results: [autopilotResult({ outcome: "ENVIRONMENT_BLOCKED" })], evidence, resources: [low] });
    const paused = await runSelfHeal(stuck, { waitMs: 1, maxWaits: 2 });
    assert.equal(paused.status, "PAUSED");
    assert.equal(paused.exitCode, 3);
    assert.equal(new SelfHealStore(pausedRoot, PRJ).cycles()[0]!.STATE, "PAUSED");
    const resumed = await runSelfHeal(scriptedEnv(pausedRoot, { results: [idle()] }), { waitMs: 1 });
    assert.equal(resumed.status, "IDLE");
    const cycle = new SelfHealStore(pausedRoot, PRJ).cycles()[0]!;
    assert.equal(cycle.STATE, "RUNNING");
    assert.deepEqual(cycle.HISTORY.map((item) => item.TO).slice(-2), ["RESUME", "RUNNING"]);
  });

  it("F. repeated identical failure: at most 2 cycles per signature, never a third repair", async () => {
    const [F1, F2, F3] = ["WORK-F00000000000000001", "WORK-F00000000000000002", "WORK-F00000000000000003"];
    const evidence = (result: AutopilotResult): Partial<GatheredEvidence> => ({ work: stoppedWork(workOf(result), { focusedFailures: [assertion] }), mission: eligible });
    const env = scriptedEnv(seededRoot("p5p-f"), { results: [blocked(F1), blocked(F2), blocked(F3)], evidence });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.equal(count(env.calls, "replan"), 2);
    assert.match(report.reasons.join(" "), /Repeated non-progress/);
    const cycles = new SelfHealStore(env.root, PRJ).cycles();
    assert.equal(new Set(cycles.map((cycle) => cycle.FAILURE_SIGNATURE)).size, 1, "the replacements fail with the same signature");
    assert.deepEqual(cycles.map((cycle) => cycle.STATE), ["UNRESOLVED", "UNRESOLVED", "HUMAN_REQUIRED"]);

    const same = scriptedEnv(seededRoot("p5p-f-same"), { results: [blocked(F1)], evidence });
    const repeated = await runSelfHeal(same, { waitMs: 1 });
    assert.equal(repeated.status, "HUMAN_REQUIRED");
    assert.equal(count(same.calls, "replan"), 1, "the same failure without new evidence is never repaired twice");
    assert.match(repeated.reasons.join(" "), /without new evidence/);
  });

  it("G. provider outage: PROVIDER_FAILURE, never CODE_DEFECT; state preserved and no model call repeated", async () => {
    const WG = "WORK-G00000000000000001";
    const outage = (CLASS: "EXTERNAL_PROVIDER" | "AUTH_FAILURE"): Partial<GatheredEvidence> => ({ work: stoppedWork(WG, { focusedFailures: [assertion] }), mission: eligible, incident: { CLASS, LAYER: "PROVIDER", ROOT_CAUSE_STATUS: "PROVEN", FAILURE_CODE: CLASS === "AUTH_FAILURE" ? "AUTH_REFUSED" : "UPSTREAM_503", SUMMARY: "the model provider returned an error" } });
    const env = scriptedEnv(seededRoot("p5p-g"), { results: [blocked(WG), idle()], evidence: (result) => (result.outcome === "BLOCKED" ? outage("EXTERNAL_PROVIDER") : {}) });
    const report = await runSelfHeal(env, { waitMs: 30_000 });
    assert.equal(report.status, "IDLE");
    assert.equal(report.diagnosis?.ROOT_CAUSE_CLASS, "PROVIDER_FAILURE");
    assert.equal(report.diagnosis?.SAFE_AUTO_FIX, "WAIT_FOR_PROVIDER");
    assert.equal(report.performance.PROVIDER_WAIT_MS, 30_000);
    assert.equal(count(env.calls, "replan"), 0);
    assert.equal(report.modelCalls, 0);
    assert.equal(new DevelopmentCheckpointStore(env.root, PRJ).latest()?.GENERATIONS.CURRENT_CANDIDATE?.WORK_ID, WG, "the candidate stays recorded");

    const credential = scriptedEnv(seededRoot("p5p-g-auth"), { results: [blocked(WG)], evidence: () => outage("AUTH_FAILURE") });
    const refused = await runSelfHeal(credential, { waitMs: 1 });
    assert.equal(refused.status, "HUMAN_REQUIRED");
    assert.equal(refused.diagnosis?.ROOT_CAUSE_CLASS, "PROVIDER_FAILURE");

    const unknown = scriptedEnv(seededRoot("p5p-g-unknown"), { results: [blocked(WG)], evidence: () => ({ work: stoppedWork(WG, { pendingModelCalls: 1, focusedFailures: [assertion] }), mission: eligible }) });
    const pending = await runSelfHeal(unknown, { waitMs: 1 });
    assert.equal(pending.status, "HUMAN_REQUIRED");
    assert.equal(pending.diagnosis?.FAILURE_CODE, "MODEL_CALL_OUTCOME_UNKNOWN");
    assert.equal(count(unknown.calls, "replan"), 0, "a possibly billed request is never sent again");
  });

  it("H. crash after candidate creation: recovered from the checkpoint with no duplicate work or model call", async () => {
    const root = seededRoot("p5p-h");
    const WH = "WORK-H00000000000000001";
    const first = scriptedEnv(root, { results: [decision(WH)], crashOn: "approve" });
    await assert.rejects(runSelfHeal(first, { waitMs: 1 }), /simulated crash during approve/);
    const before = new DevelopmentCheckpointStore(root, PRJ).latest()!;
    assert.equal(before.GENERATIONS.CURRENT_CANDIDATE?.WORK_ID, WH);

    const second = scriptedEnv(root, { results: [decision(WH), idle()], approve: () => ({ ok: true, code: "ALREADY_ACCEPTED", detail: `${WH} was accepted before the crash`, idempotent: true }) });
    const report = await runSelfHeal(second, { waitMs: 1 });
    assert.equal(report.status, "IDLE");
    assert.match(report.recovered ?? "", new RegExp(`^Recovered mission ${MSN}\\. Last verified stage: .+\\. Resuming from: .+\\. No model call repeated\\.$`));
    assert.ok(report.messages.some((line) => line.includes(`interrupted action (APPROVE:${WH})`)));
    assert.equal(count(second.calls, "approve"), 1);
    assert.equal(count([...first.calls, ...second.calls], "replan"), 0, "no new work order was created");
    assert.equal(report.modelCalls, 0);
    const after = new DevelopmentCheckpointStore(root, PRJ).latest()!;
    assert.equal(after.GENERATIONS.CURRENT_CANDIDATE?.CREATED_AT, before.GENERATIONS.CURRENT_CANDIDATE?.CREATED_AT, "the same candidate identity survives the crash");
    const decided = new SelfHealStore(root, PRJ).entries().filter((entry) => entry.event === "AUTO_DECIDE").map((entry) => entry.data as { IDEMPOTENT: boolean });
    assert.deepEqual(decided.map((item) => item.IDEMPOTENT), [true]);
  });

  it("I. crash after an accepted merge: ALREADY_MERGED, never a second merge", async () => {
    const root = seededRoot("p5p-i");
    const WI = "WORK-I00000000000000001";
    const merge = autopilotResult({ outcome: "HUMAN_GATE", gate: "MERGE", workId: WI, pending: WI });
    await assert.rejects(runSelfHeal(scriptedEnv(root, { results: [merge], crashOn: "merge" }), { waitMs: 1 }), /simulated crash during merge/);
    const second = scriptedEnv(root, { results: [merge, idle()], merge: () => ({ ok: true, code: "ALREADY_MERGED", detail: `${WI} is already merged`, idempotent: true }) });
    const report = await runSelfHeal(second, { waitMs: 1 });
    assert.equal(report.status, "IDLE");
    assert.ok(report.messages.includes(`${WI} was already merged; nothing was merged twice.`));
    const third = scriptedEnv(root, { results: [merge, idle()] });
    await runSelfHeal(third, { waitMs: 1 });
    assert.equal(count(third.calls, "merge"), 0, "a completed merge is never attempted again");
  });

  it("J. state divergence fails closed before any autopilot run", async () => {
    const moved = seededRoot("p5p-j-tag");
    await runSelfHeal(scriptedEnv(moved, { results: [idle()] }), { waitMs: 1 });
    const tagMoved = scriptedEnv(moved, { results: [idle()], facts: { tags: { [STABLE_TAGS.V1]: V1, [STABLE_TAGS.V2]: "0".repeat(40), [STABLE_TAGS.V3]: null } } });
    const report = await runSelfHeal(tagMoved, { waitMs: 1 });
    assert.equal(report.status, "STATE_DIVERGENCE");
    assert.equal(report.exitCode, 2);
    assert.deepEqual(tagMoved.calls, [], "nothing ran and nothing was guessed");

    const accepted = seededRoot("p5p-j-accepted");
    await runSelfHeal(scriptedEnv(accepted, { results: [autopilotResult({ outcome: "IDLE", accepted: "a".repeat(40) })] }), { waitMs: 1 });
    const lost = await runSelfHeal(scriptedEnv(accepted, { results: [idle()], facts: { missing: ["a".repeat(40)] } }), { waitMs: 1 });
    assert.equal(lost.status, "STATE_DIVERGENCE");

    const rewritten = seededRoot("p5p-j-rewrite");
    await runSelfHeal(scriptedEnv(rewritten, { results: [idle()], facts: { head: "1".repeat(40) } }), { waitMs: 1 });
    const rewrite = await runSelfHeal(scriptedEnv(rewritten, { results: [idle()], facts: { head: "2".repeat(40) } }), { waitMs: 1 });
    assert.equal(rewrite.status, "STATE_DIVERGENCE");
    assert.match(rewrite.reasons.join(" "), /history was rewritten/);

    const tampered = seededRoot("p5p-j-tamper");
    await runSelfHeal(scriptedEnv(tampered, { results: [idle()] }), { waitMs: 1 });
    const path = new DevelopmentCheckpointStore(tampered, PRJ).ledger.path;
    writeFileSync(path, readFileSync(path, "utf8").replace(HEAD, "3".repeat(40)));
    const failed = await runSelfHeal(scriptedEnv(tampered, { results: [idle()] }), { waitMs: 1 });
    assert.equal(failed.status, "STATE_DIVERGENCE");
    assert.equal(V2, "b661fd2f3e896b5080be6a076cf583fda7ea00e7");
  });

  it("K. the real WORK-EC5 stop: PROVEN HARNESS_DEFECT through DEC-042, then AUTO_REPLAN of the same slice", async () => {
    const incident = JSON.parse(readFileSync(join(repoRoot, "tests", "fixtures", "self-heal", "work-ec5-incident.json"), "utf8")) as { INCIDENT_ID: string; ERROR_ID: string; WORK_ID: string; CLASS: "HARNESS_DEFECT"; LAYER: "EXECUTOR"; ROOT_CAUSE_STATUS: "SUSPECTED"; SUMMARY: string };
    const halted = readFileSync(join(repoRoot, "tests", "fixtures", "work-ec5", "ledger.jsonl"), "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line) as { event: string; data: { code: string; disposition: string; reason: string } }).find((entry) => entry.event === "HALTED")!.data;
    const EC5 = incident.WORK_ID;
    const NEXT = "WORK-K00000000000000001";
    const work: WorkFacts = stoppedWork(EC5, { haltCode: halted.code, disposition: halted.disposition, haltReason: halted.reason });
    let reason = "";
    const env = scriptedEnv(seededRoot("p5p-k"), {
      results: [autopilotResult({ outcome: "BLOCKED", gate: "FAILURE_REVIEW", workId: EC5, incident: { INCIDENT_ID: incident.INCIDENT_ID, ERROR_ID: incident.ERROR_ID, CLASS: incident.CLASS } }), decision(NEXT, [], 2), idle()],
      evidence: (result) => (result.outcome === "BLOCKED" ? { work, mission: eligible, incident: { INCIDENT_ID: incident.INCIDENT_ID, CLASS: incident.CLASS, LAYER: incident.LAYER, ROOT_CAUSE_STATUS: incident.ROOT_CAUSE_STATUS, SUMMARY: incident.SUMMARY } } : {}),
      replan: (_mission, why) => {
        reason = why;
        return { ok: true, code: "RESUMED", detail: "fresh work order planned at HEAD" };
      },
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "IDLE");
    const seeded = resolvedPatternIdFor(PRJ, "5eb8ed368c5f2b33");
    assert.equal(report.diagnosis?.ROOT_CAUSE_CLASS, "HARNESS_DEFECT");
    assert.equal(report.diagnosis?.ROOT_CAUSE_STATUS, "PROVEN");
    assert.equal(report.diagnosis?.KNOWN_PATTERN, seeded);
    assert.deepEqual(report.actions, [`REPLAN ${EC5}`, `APPROVE ${NEXT}`]);
    assert.match(reason, new RegExp(`^AUTO_REPLAN_BY=USR-SHASHANK001_SELF_HEAL_POLICY: HARNESS_DEFECT PROVEN \\(${seeded}\\); cycle SHC-[A-F0-9]{16}; ${EC5} stays history\\.$`));
    assert.equal(FailurePatternStore.forProject(env.root, PRJ).list().find((item) => item.PATTERN_ID === seeded)?.SUCCESSFUL_REUSE_COUNT, 1);
    assert.ok(env.calls.includes(`replan:${MSN}`));
    assert.equal((seeded as BuntyId<"PAT">).startsWith("PAT-"), true);
  });
});
