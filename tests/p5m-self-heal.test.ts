import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import {
  CLOSED_STATES,
  FAILURE_CLASSES,
  FAILURE_LAYERS,
  FailurePatternStore,
  HUMAN_AUTHORITY_TRIGGERS,
  MAX_SELF_HEAL_CYCLES_PER_FAILURE_SIGNATURE,
  SELF_HEAL_AUTHORITY,
  SELF_HEAL_STATES,
  SELF_HEAL_TRANSITIONS,
  SelfHealStateError,
  SelfHealStore,
  authorizeRepair,
  canTransition,
  diagnose,
  gateDecision,
  loadSelfHealPatterns,
  modelCallAllowed,
  runSelfHeal,
  selfHealClassOf,
  type AuthorityFacts,
  type Diagnosis,
  type DiagnosisInput,
  type FailureClass,
} from "../services/self-development/src/phase5/index.js";
import { MSN, PRJ, SLC1, autopilotResult, scriptedEnv, stoppedWork, tempRoot } from "./self-heal-scripted.js";

const repoRoot = process.cwd();
const EC5 = "WORK-EC5ED3C6C365B5B08B";
const W1 = "WORK-AAAAAAAAAAAAAAAAA1";
const W2 = "WORK-AAAAAAAAAAAAAAAAA2";

const assertion = { kind: "ASSERTION", title: "AC-01 transition applies", expected: "'RUNNING'", actual: "'PLANNED'" };

function input(overrides: Partial<DiagnosisInput> = {}): DiagnosisInput {
  return { outcome: "BLOCKED", gate: "FAILURE_REVIEW", head: "c".repeat(40), patterns: [], environment: "DOCKER_SANDBOX", inHead: () => true, protectedPaths: [], ...overrides };
}

const proven = (fields: Partial<Diagnosis> = {}): Diagnosis => ({
  FAILURE_SIGNATURE: "0123456789abcdef",
  EVIDENCE_KEY: "fedcba9876543210",
  FAILURE_CODE: "TEST_FAILED",
  ROOT_CAUSE_CLASS: "CODE_DEFECT",
  ROOT_CAUSE_STATUS: "PROVEN",
  ROOT_CAUSE: "assertion",
  KNOWN_PATTERN: null,
  SAFE_AUTO_FIX: "AUTO_REPLAN",
  MODEL_NEEDED: true,
  REPAIR_SCOPE: [],
  RECERTIFICATION_REQUIRED: false,
  PROPOSED_REPAIR: null,
  EVIDENCE: [],
  ...fields,
});

describe("p5m DEC-043 self-heal state machine", () => {
  it("validates every transition and refuses illegal ones", () => {
    for (const from of SELF_HEAL_STATES) for (const to of SELF_HEAL_STATES) assert.equal(canTransition(from, to), SELF_HEAL_TRANSITIONS[from].includes(to));
    assert.ok(canTransition("ROOT_CAUSE_ASSESSED", "REPAIR_AUTHORIZED"));
    assert.ok(!canTransition("TECHNICAL_BLOCKED", "REPAIRING"), "no repair without diagnosis and authorization");
    assert.ok(!canTransition("DIAGNOSING", "REPAIR_AUTHORIZED"), "no authorization before the root cause is assessed");
    assert.ok(!canTransition("REPAIRING", "RUNNING"), "a repair resumes only through verification or RESUME");
    assert.deepEqual(SELF_HEAL_TRANSITIONS.HUMAN_REQUIRED, [], "HUMAN_REQUIRED is terminal for a cycle");
  });

  it("persists cycles in a hash-chained ledger and rebuilds them from it", () => {
    const root = tempRoot("p5m-state");
    const store = new SelfHealStore(root, PRJ, () => "2026-10-09T00:00:00.000Z");
    const cycle = store.start({ signature: "0123456789abcdef", evidenceKey: "k1", missionId: MSN, sliceId: SLC1, workId: W1, reason: "BLOCKED" });
    assert.equal(cycle.STATE, "TECHNICAL_BLOCKED");
    for (const to of ["DIAGNOSING", "ROOT_CAUSE_ASSESSED", "REPAIR_AUTHORIZED", "REPAIRING", "FOCUSED_VERIFY", "FULL_VERIFY", "SECURITY_VERIFY", "RECERTIFY_IF_REQUIRED", "RESUME", "RUNNING"] as const) store.transition(cycle.CYCLE_ID, to, to);
    assert.throws(() => store.transition(cycle.CYCLE_ID, "REPAIRING", "again"), (error: unknown) => error instanceof SelfHealStateError && error.code === "INVALID_TRANSITION");
    const rebuilt = new SelfHealStore(root, PRJ).cycle(cycle.CYCLE_ID);
    assert.equal(rebuilt.STATE, "RUNNING");
    assert.equal(rebuilt.HISTORY.length, 11);
    assert.ok(verifyLedger(readLedger(store.ledger.path)).valid);
    assert.equal(new SelfHealStore(root, PRJ).openCycle(), undefined);
    assert.ok(CLOSED_STATES.includes("RUNNING"));
  });

  it("records actions so a completed one is never performed again", () => {
    const store = new SelfHealStore(tempRoot("p5m-actions"), PRJ);
    store.actionStarted("MERGE:W");
    assert.deepEqual(store.unfinishedActions(), ["MERGE:W"]);
    assert.equal(store.actionCompleted("MERGE:W"), false);
    store.actionCompletedNow("MERGE:W");
    assert.equal(store.actionCompleted("MERGE:W"), true);
    assert.deepEqual(store.unfinishedActions(), []);
  });
});

describe("p5m DEC-043 deterministic diagnosis", () => {
  it("maps provider and environment failures away from CODE_DEFECT for every layer", () => {
    const environmental: FailureClass[] = ["EXTERNAL_PROVIDER", "TIMEOUT", "NETWORK_FAILURE", "AUTH_FAILURE", "RESOURCE_EXHAUSTION", "DEPENDENCY_FAILURE", "CONFIGURATION", "ENVIRONMENT"];
    for (const failureClass of environmental) for (const layer of FAILURE_LAYERS) assert.notEqual(selfHealClassOf(failureClass, layer), "CODE_DEFECT", `${failureClass}/${layer}`);
    assert.equal(selfHealClassOf("EXTERNAL_PROVIDER", "PROVIDER"), "PROVIDER_FAILURE");
    assert.equal(selfHealClassOf("AUTH_FAILURE", "PROVIDER"), "PROVIDER_FAILURE");
    assert.equal(selfHealClassOf("TIMEOUT", "NETWORK"), "PROVIDER_FAILURE");
    assert.equal(selfHealClassOf("TIMEOUT", "SANDBOX"), "ENVIRONMENT");
    assert.equal(selfHealClassOf("RESOURCE_EXHAUSTION", "HOST"), "RESOURCE_BLOCK");
    assert.equal(selfHealClassOf("ENVIRONMENT", "HOST", "STATE_DIVERGENCE"), "STATE_DIVERGENCE");
    for (const failureClass of FAILURE_CLASSES) assert.ok(typeof selfHealClassOf(failureClass, "EXECUTOR") === "string");
  });

  it("proves a CODE_DEFECT only from a failing acceptance assertion of the candidate", () => {
    const withAssertion = diagnose(input({ work: stoppedWork(W1, { focusedFailures: [assertion] }), mission: { missionId: MSN, status: "BLOCKED", replanEligible: true, replanReason: null } }));
    assert.equal(withAssertion.ROOT_CAUSE_CLASS, "CODE_DEFECT");
    assert.equal(withAssertion.ROOT_CAUSE_STATUS, "PROVEN");
    assert.equal(withAssertion.SAFE_AUTO_FIX, "AUTO_REPLAN");
    assert.equal(withAssertion.MODEL_NEEDED, true);
    assert.deepEqual(withAssertion.REPAIR_SCOPE, stoppedWork(W1).scope);
    const without = diagnose(input({ work: stoppedWork(W1) }));
    assert.equal(without.ROOT_CAUSE_STATUS, "LIKELY");
    assert.equal(without.SAFE_AUTO_FIX, "NONE");
  });

  it("keeps the same signature for the same failure on a replacement work order, with new evidence", () => {
    const a = diagnose(input({ work: stoppedWork(W1, { focusedFailures: [assertion] }) }));
    const b = diagnose(input({ work: stoppedWork(W2, { focusedFailures: [assertion] }) }));
    assert.equal(a.FAILURE_SIGNATURE, b.FAILURE_SIGNATURE);
    assert.notEqual(a.EVIDENCE_KEY, b.EVIDENCE_KEY);
  });

  it("classifies security events, state divergence and unknown model outcomes as never auto-repairable", () => {
    const security = diagnose(input({ work: stoppedWork(W1, { haltCode: "REJECTED_SECRET_CONTENT", disposition: "POLICY_BLOCK" }) }));
    assert.equal(security.ROOT_CAUSE_CLASS, "SECURITY_EVENT");
    assert.equal(security.SAFE_AUTO_FIX, "NONE");
    const state = diagnose(input({ incident: { CLASS: "DATA_QUALITY", LAYER: "STORAGE", ROOT_CAUSE_STATUS: "PROVEN", FAILURE_CODE: "LEDGER_TAMPERED", SUMMARY: "ledger" } }));
    assert.equal(state.ROOT_CAUSE_CLASS, "STATE_DIVERGENCE");
    assert.equal(state.SAFE_AUTO_FIX, "NONE");
    const unknown = diagnose(input({ work: stoppedWork(W1, { pendingModelCalls: 1, focusedFailures: [assertion] }) }));
    assert.equal(unknown.FAILURE_CODE, "MODEL_CALL_OUTCOME_UNKNOWN");
    assert.equal(unknown.ROOT_CAUSE_CLASS, "PROVIDER_FAILURE");
    assert.equal(unknown.SAFE_AUTO_FIX, "NONE");
  });

  it("proves the WORK-EC5 harness defect only through the committed DEC-042 remediation in HEAD", () => {
    const patterns = loadSelfHealPatterns(repoRoot, PRJ);
    assert.ok(patterns.length >= 5);
    const ec5 = stoppedWork(EC5, { haltCode: "EMPTY_PATCH", disposition: "HARNESS_RECOVERY", haltReason: "executor reported REQUIRES_REVIEW on attempt 1" });
    const incident = { CLASS: "HARNESS_DEFECT" as const, LAYER: "EXECUTOR" as const, ROOT_CAUSE_STATUS: "SUSPECTED" as const, SUMMARY: `${EC5} stopped at HUMAN_REVIEW_REQUIRED (EMPTY_PATCH).` };
    const withFix = diagnose(input({ work: ec5, incident, patterns }));
    assert.equal(withFix.ROOT_CAUSE_CLASS, "HARNESS_DEFECT");
    assert.equal(withFix.ROOT_CAUSE_STATUS, "PROVEN");
    assert.equal(withFix.SAFE_AUTO_FIX, "AUTO_REPLAN");
    assert.ok(withFix.KNOWN_PATTERN?.startsWith("PAT-"));
    const withoutFix = diagnose(input({ work: ec5, incident, patterns, inHead: () => false }));
    assert.equal(withoutFix.ROOT_CAUSE_STATUS, "LIKELY");
    assert.equal(withoutFix.SAFE_AUTO_FIX, "NONE");
    assert.equal(withoutFix.KNOWN_PATTERN, null);
    const otherWork = diagnose(input({ work: { ...ec5, workId: W1 }, incident, patterns }));
    assert.equal(otherWork.SAFE_AUTO_FIX, "NONE", "a remediation proven for one work order is not assumed for another");
  });
});

describe("p5m DEC-043 authorization policy", () => {
  const eligible = { replanEligible: true };

  it("allows automatic repair only for a PROVEN root cause", () => {
    assert.equal(authorizeRepair(proven(), { cycles: 0, evidenceKeys: [] }, eligible).authorized, true);
    for (const status of ["LIKELY", "UNPROVEN"] as const) {
      const denied = authorizeRepair(proven({ ROOT_CAUSE_STATUS: status }), { cycles: 0, evidenceKeys: [] }, eligible);
      assert.equal(denied.authorized, false);
      if (!denied.authorized) assert.equal(denied.stop, "HUMAN_REQUIRED");
    }
  });

  it("stops for a human on every section 5 authority trigger", () => {
    for (const key of Object.keys(HUMAN_AUTHORITY_TRIGGERS) as (keyof AuthorityFacts)[]) {
      const denied = authorizeRepair(proven(), { cycles: 0, evidenceKeys: [] }, { ...eligible, [key]: true });
      assert.equal(denied.authorized, false, key);
      assert.equal(gateDecision("MERGE", { authority: { [key]: true } }).auto, false, key);
    }
  });

  it("limits a failure signature to 2 cycles, the second one needing new evidence", () => {
    assert.equal(MAX_SELF_HEAL_CYCLES_PER_FAILURE_SIGNATURE, 2);
    assert.equal(authorizeRepair(proven(), { cycles: 1, evidenceKeys: ["other"] }, eligible).authorized, true);
    assert.equal(authorizeRepair(proven(), { cycles: 1, evidenceKeys: [proven().EVIDENCE_KEY] }, eligible).authorized, false);
    assert.equal(authorizeRepair(proven(), { cycles: 2, evidenceKeys: [] }, eligible).authorized, false);
    const wait = authorizeRepair(proven({ SAFE_AUTO_FIX: "WAIT_FOR_RESOURCES", MODEL_NEEDED: false, ROOT_CAUSE_CLASS: "RESOURCE_BLOCK" }), { cycles: 2, evidenceKeys: [] }, eligible);
    assert.equal(wait.authorized, false);
    if (!wait.authorized) assert.equal(wait.stop, "PAUSED", "a resource wait that keeps recurring pauses safely");
  });

  it("allows a model call only when PROVEN, authorized and needed", () => {
    const authorized = authorizeRepair(proven(), { cycles: 0, evidenceKeys: [] }, eligible);
    assert.equal(modelCallAllowed(proven(), authorized), true);
    assert.equal(modelCallAllowed(proven({ MODEL_NEEDED: false }), authorized), false);
    const denied = authorizeRepair(proven({ ROOT_CAUSE_STATUS: "LIKELY" }), { cycles: 0, evidenceKeys: [] }, eligible);
    assert.equal(modelCallAllowed(proven(), denied), false);
  });

  it("never applies a proposed patch, a certified-core change or an ineligible replan", () => {
    assert.equal(authorizeRepair(proven({ SAFE_AUTO_FIX: "PROPOSED_PATCH", PROPOSED_REPAIR: "patch" }), { cycles: 0, evidenceKeys: [] }, eligible).authorized, false);
    assert.equal(authorizeRepair(proven({ RECERTIFICATION_REQUIRED: true }), { cycles: 0, evidenceKeys: [] }, eligible).authorized, false);
    assert.equal(authorizeRepair(proven(), { cycles: 0, evidenceKeys: [] }, { replanEligible: false }).authorized, false);
  });

  it("passes only the gates the standing policy covers", () => {
    for (const gate of ["MISSION_APPROVAL", "PROTECTED_SCOPE", "POLICY", "SECURITY_REVIEW", "HUMAN_DECISION", "FAILURE_REVIEW"]) assert.equal(gateDecision(gate).auto, false, gate);
    assert.equal(gateDecision("WORK_ORDER_RUN").auto, true);
    assert.equal(gateDecision("WORK_ORDER_DECISION", { proposalValid: false }).auto, false);
    assert.equal(gateDecision("WORK_ORDER_DECISION", { proposalValid: true, scopeUnchanged: false }).auto, false);
    assert.equal(gateDecision("WORK_ORDER_DECISION", { proposalValid: true, acceptanceUnchanged: true, scopeUnchanged: true }).auto, true);
    assert.equal(gateDecision("MISSION_COMPLETION", { parentVerificationPassed: false }).auto, false);
    assert.equal(gateDecision("MISSION_COMPLETION", { parentVerificationPassed: true }).auto, true);
  });
});

describe("p5m DEC-043 supervisor with scripted ops", () => {
  it("auto-decides, merges and completes under the standing policy", async () => {
    const root = tempRoot("p5m-happy");
    const env = scriptedEnv(root, {
      results: [
        autopilotResult({ outcome: "HUMAN_GATE", gate: "WORK_ORDER_DECISION", workId: W1, pending: W1 }),
        autopilotResult({ outcome: "HUMAN_GATE", gate: "MERGE", workId: W1, pending: W1 }),
        autopilotResult({ outcome: "HUMAN_GATE", gate: "MISSION_COMPLETION", workId: W1 }),
      ],
      evidence: () => ({ parentVerificationPassed: true }),
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "COMPLETE");
    assert.equal(report.exitCode, 0);
    assert.deepEqual(report.actions, [`APPROVE ${W1}`, `MERGE ${W1}`, "COMPLETE"]);
    assert.deepEqual(env.calls.filter((call) => !call.startsWith("autopilot")), [`validate:${W1}`, `approve:${W1}`, `merge:${W1}`, `complete:${MSN}`]);
    const events = new SelfHealStore(root, PRJ).entries();
    for (const event of ["AUTO_DECIDE", "AUTO_MERGE", "AUTO_COMPLETE"]) assert.equal((events.find((entry) => entry.event === event)?.data as { AUTHORITY?: string }).AUTHORITY, SELF_HEAL_AUTHORITY, event);
    assert.equal(report.modelCalls, 0);
  });

  it("auto-replans a PROVEN code defect, preserves the old work order and verifies the replacement", async () => {
    const root = tempRoot("p5m-replan");
    let reason = "";
    const env = scriptedEnv(root, {
      results: [
        autopilotResult({ outcome: "BLOCKED", gate: "FAILURE_REVIEW", workId: W1, incident: { INCIDENT_ID: "INC-AAAAAAAAAAAAAAAAAA", ERROR_ID: "ERR-AAAAAAAAAAAAAAAAAA", CLASS: "CODE_DEFECT" } }),
        autopilotResult({ outcome: "HUMAN_GATE", gate: "WORK_ORDER_DECISION", workId: W2, pending: W2, modelCalls: 2 }),
        autopilotResult({ outcome: "IDLE" }),
      ],
      evidence: (result) => (result.outcome === "BLOCKED" ? { work: stoppedWork(W1, { focusedFailures: [assertion] }), mission: { missionId: MSN, status: "BLOCKED", replanEligible: true, replanReason: null }, incident: { INCIDENT_ID: "INC-AAAAAAAAAAAAAAAAAA", CLASS: "CODE_DEFECT", LAYER: "PRODUCT_CODE", ROOT_CAUSE_STATUS: "SUSPECTED", SUMMARY: "focused tests failed" } } : {}),
      replan: (_mission, why) => {
        reason = why;
        return { ok: true, code: "RESUMED", detail: "replanned" };
      },
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "IDLE");
    assert.match(reason, /AUTO_REPLAN_BY=USR-SHASHANK001_SELF_HEAL_POLICY/);
    assert.match(reason, new RegExp(`${W1} stays history`));
    assert.deepEqual(report.actions, [`REPLAN ${W1}`, `APPROVE ${W2}`]);
    const store = new SelfHealStore(root, PRJ);
    const cycle = store.cycles()[0]!;
    assert.equal(cycle.STATE, "RUNNING");
    assert.deepEqual(cycle.HISTORY.map((item) => item.TO).slice(-7), ["REPAIRING", "FOCUSED_VERIFY", "FULL_VERIFY", "SECURITY_VERIFY", "RECERTIFY_IF_REQUIRED", "RESUME", "RUNNING"]);
    const replanned = store.entries().find((entry) => entry.event === "AUTO_REPLAN")?.data as { SUPERSEDED_WORK_ID?: string; AUTO_REPLAN_BY?: string };
    assert.equal(replanned.SUPERSEDED_WORK_ID, W1);
    assert.equal(replanned.AUTO_REPLAN_BY, SELF_HEAL_AUTHORITY);
    const memory = FailurePatternStore.forProject(root, PRJ).list().filter((item) => item.SOURCE === "RESOLVED_INCIDENT" && item.FAILURE_SIGNATURE === cycle.FAILURE_SIGNATURE);
    assert.equal(memory.length, 1, "the resolved incident is remembered once");
    assert.equal(memory[0]!.OCCURRENCE_COUNT, 1);
    assert.equal(report.modelCalls, 2);
  });

  it("hands a merge conflict to a human without forcing it", async () => {
    const env = scriptedEnv(tempRoot("p5m-conflict"), {
      results: [autopilotResult({ outcome: "HUMAN_GATE", gate: "MERGE", workId: W1, pending: W1 })],
      merge: () => ({ ok: false, code: "MERGE_CONFLICT", detail: "conflict in mission-lifecycle.ts; merge aborted" }),
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.equal(report.exitCode, 2);
    assert.equal(env.calls.filter((call) => call.startsWith("merge")).length, 1);
    assert.ok(report.messages.some((line) => /never forced/.test(line)));
  });

  it("completes a mission only after parent verification passed", async () => {
    const env = scriptedEnv(tempRoot("p5m-complete"), { results: [autopilotResult({ outcome: "HUMAN_GATE", gate: "MISSION_COMPLETION" })], evidence: () => ({ parentVerificationPassed: false }) });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.ok(!env.calls.some((call) => call.startsWith("complete")));
  });

  it("never approves a proposal that fails the proposal gate", async () => {
    const env = scriptedEnv(tempRoot("p5m-invalid"), { results: [autopilotResult({ outcome: "HUMAN_GATE", gate: "WORK_ORDER_DECISION", workId: W1, pending: W1 })], proposals: { [W1]: { valid: false, kind: "INVALID", issues: ["SECURITY is FAIL."] } } });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.ok(!env.calls.some((call) => call.startsWith("approve")));
  });

  it("stops at every human-only gate without acting", async () => {
    for (const gate of ["MISSION_APPROVAL", "PROTECTED_SCOPE", "POLICY", "SECURITY_REVIEW", "HUMAN_DECISION"] as const) {
      const env = scriptedEnv(tempRoot(`p5m-${gate.toLowerCase()}`), { results: [autopilotResult({ outcome: "HUMAN_GATE", gate, workId: W1, pending: W1 })] });
      const report = await runSelfHeal(env, { waitMs: 1 });
      assert.equal(report.status, "HUMAN_REQUIRED", gate);
      assert.deepEqual(env.calls, [`autopilot:HUMAN_GATE:${gate}`], gate);
    }
  });

  it("stops for a human on an unproven technical failure", async () => {
    const env = scriptedEnv(tempRoot("p5m-unproven"), {
      results: [autopilotResult({ outcome: "BLOCKED", gate: "FAILURE_REVIEW", workId: W1 })],
      evidence: () => ({ work: stoppedWork(W1), mission: { missionId: MSN, status: "BLOCKED", replanEligible: true, replanReason: null } }),
    });
    const report = await runSelfHeal(env, { waitMs: 1 });
    assert.equal(report.status, "HUMAN_REQUIRED");
    assert.equal(report.diagnosis?.ROOT_CAUSE_STATUS, "LIKELY");
    assert.ok(!env.calls.some((call) => call.startsWith("replan")));
  });

  it("leaves the autopilot without --self-heal exactly as it was", () => {
    for (const file of ["services/self-development/src/phase5/autopilot/autopilot.ts", "services/self-development/src/engine-ops.ts", "services/self-development/src/phase5/human-merge.ts", "services/self-development/src/phase5/mission-replan.ts"]) {
      assert.ok(!readFileSync(join(repoRoot, file), "utf8").includes("self-heal"), `${file} must not depend on self-heal`);
    }
    const cli = readFileSync(join(repoRoot, "scripts", "bunty.mjs"), "utf8");
    const body = cli.slice(cli.indexOf("async function autopilot()"));
    assert.match(body, /^async function autopilot\(\) \{\r?\n {2}if \(flags\["self-heal"\] === "true"\) return selfHeal\(\);\r?\n/);
    assert.match(body, /createEngineOps\(\{ root, actor: flags\.as \?\? "", log:/, "the plain autopilot path still uses the certified engine ops directly");
  });
});
