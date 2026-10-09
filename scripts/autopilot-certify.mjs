#!/usr/bin/env node
/**
 * AUTOPILOT V1 STABILITY CERTIFICATION (DEC-038). Three end-to-end runs, MISSION -> ... -> COMPLETE, each in its own
 * temporary root, driven by the real autopilot, mission controller, slicer, linker, checkpoint, ledgers and incident
 * registry in separate OS processes:
 *
 *   RUN A  happy path.
 *   RUN B  recoverable environment interruption: resources blocked twice, then the process is killed right after the
 *          candidate patch was created; the restart verifies the same patch with no model call.
 *   RUN C  stale HEAD, restart and retry: the process is killed between plan and link, a transient network error hits
 *          planning, HEAD moves before the human decision and the stale-base replay is killed and resumed.
 *   RUN D  kill-point matrix (DEC-041): the process is killed once at every stage boundary — attestation, link, focused
 *          tests, review, regression, security, the approval gate, after the decision, after the merge, between
 *          slices, parent verification and the completion gate — and every restart resumes with no duplicate work.
 *
 * The engine behind AutopilotOps is scripted ($0, no network, deterministic): it writes the same ledger evidence as the
 * certified orchestrator and counts every scripted model call. Kills are real process terminations at stage markers.
 * The scripted human only acts at governed gates (decision, merge, completion); anything else is an unexpected step.
 *
 * Usage: node scripts/autopilot-certify.mjs [--v2] [--keep]      (requires `npm run build`; --v2 adds RUN D)
 * Evidence: artifacts/certification/AUTOPILOT_V1_CERTIFICATION.json (V2: AUTOPILOT_V2_CERTIFICATION.json)
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const load = (path) => import(pathToFileURL(join(repoRoot, "dist", path)).href);
const HUMAN = "USR-CERTHUMAN00001";
const actor = { actor: HUMAN, authMode: "development" };
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
const MODEL_CALLS_PER_RUN = 2;
/** --v2 adds RUN D and writes the V2 report; without it the V1 gate sees exactly RUN A/B/C as before. */
const V2 = process.argv.includes("--v2");
const STABLE_KEY = V2 ? "AUTOPILOT_V2_STABLE" : "AUTOPILOT_V1_STABLE";
const REPORT_FILE = V2 ? "AUTOPILOT_V2_CERTIFICATION.json" : "AUTOPILOT_V1_CERTIFICATION.json";
const KILL_POINTS = ["ATTESTATION", "LINK", "FOCUSED_TESTS", "REVIEW", "REGRESSION", "SECURITY", "APPROVAL", "DECISION", "MERGE", "BETWEEN_SLICES", "PARENT_VERIFICATION", "COMPLETION"];
const sha = (value) => createHash("sha256").update(value).digest("hex");
const certDir = (root) => join(root, "cert");
const enginePath = (root) => join(certDir(root), "engine.json");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const patchIdFor = (workId) => `PATCH-${sha(workId).slice(0, 18).toUpperCase()}`;
const commitFor = (workId) => sha(`accepted:${workId}`).slice(0, 40);

// ---------------------------------------------------------------------------------------------------------------------
// Worker: one autopilot process (`node scripts/bunty.mjs autopilot` with the scripted engine).
// ---------------------------------------------------------------------------------------------------------------------
async function worker(root) {
  const { AuditLedger } = await load("services/self-development/src/audit-ledger.js");
  const { draftFromInput } = await load("services/self-development/src/cli-input.js");
  const { createWorkOrder } = await load("services/self-development/src/work-order.js");
  const { acquireRunLock } = await load("services/self-development/src/run-state.js");
  const { runAutopilot } = await load("services/self-development/src/phase5/index.js");
  const engine = () => readJson(enginePath(root));
  const save = (value) => writeJson(enginePath(root), value);
  const closure = new Map(readJson(join(certDir(root), "closure.json")));
  const marker = (name) => writeFileSync(join(certDir(root), `marker-${name}`), `${process.pid}\n`);
  const hang = () => new Promise(() => setInterval(() => undefined, 1000));
  /** A RUN D kill point fires once: it is consumed before the marker, so the restarted process passes it. */
  const killPoint = async (name, when = true) => {
    const state = engine();
    if (!when || !(state.faults.killPoints ?? []).includes(name)) return;
    state.faults.killPoints = state.faults.killPoints.filter((item) => item !== name);
    save(state);
    marker(name);
    await hang();
  };
  const anyAccepted = () => Object.keys(engine().accepted).length > 0;
  const orderFile = (workId) => join(root, "artifacts", "self-dev", workId, "work-order.json");
  const readOrder = (workId) => readJson(orderFile(workId));
  const writeOrder = (order, status) => {
    mkdirSync(dirname(orderFile(order.WORK_ID)), { recursive: true });
    writeJson(orderFile(order.WORK_ID), { ...order, STATUS: status });
  };
  const append = (workId, events) => {
    const ledger = AuditLedger.forWorkOrder(root, workId);
    for (const [event, ids, data] of events) ledger.append(event, { WORK_ID: workId, ...ids }, data);
  };
  const proposal = (workId) => writeJson(join(root, "artifacts", "self-dev", workId, "proposal.json"), { changePackage: { PATCH_ID: patchIdFor(workId), BASE_REVISION: engine().head } });
  const proposed = (workId, modelCalls) => [
    ["VERIFIED", { PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), checks: [], passed: true }],
    ["REVIEWED", { PATCH_ID: patchIdFor(workId) }, { verdict: "PASS", PATCH_ID: patchIdFor(workId) }],
    ["PROPOSED", { PATCH_ID: patchIdFor(workId) }, {}],
    ["RUN_RESULT", {}, { order: { ...readOrder(workId), STATUS: "PROPOSED" }, stopReason: "PROPOSED" }],
    ["USAGE_RECORDED", {}, { modelCalls, costUsd: 0 }],
  ];
  const record = (op, workId) => {
    const state = engine();
    state.calls.push({ op, workId: workId ?? null, pid: process.pid });
    save(state);
    return state;
  };
  const ops = {
    revision: async () => engine().head,
    closure: async () => closure,
    isIntegrated: async () => {
      const state = engine();
      const checkpoint = join(root, "artifacts", "phase5", "PRJ-BUNTY", "autopilot", "checkpoint.json");
      if (state.faults.killAtLink && existsSync(checkpoint) && readJson(checkpoint).CURRENT_STAGE === "LINK") {
        state.faults.killAtLink = false;
        save(state);
        marker("LINK");
        await hang();
      }
      await killPoint("MERGE", state.integrated.length > 0);
      const integrated = new Set(state.integrated);
      return (commit) => integrated.has(commit);
    },
    resources: async () => {
      const state = engine();
      if (state.faults.resourcesBlocked > 0) {
        state.faults.resourcesBlocked -= 1;
        save(state);
        return { status: "ENVIRONMENT_RESOURCE_BLOCKED", issues: ["free memory 0.4 GB is below 2 GB (injected)"] };
      }
      return { status: "OK", issues: [] };
    },
    attestation: async () => {
      const state = engine();
      if ((state.faults.attestationMissing ?? 0) > 0) {
        state.faults.attestationMissing -= 1;
        save(state);
        return { valid: false, issues: [{ code: "ATTESTATION_MISSING", detail: "no baseline attestation for this revision (injected)" }] };
      }
      return { valid: true, issues: [], attestationId: `ATTEST-CERT-${state.head.slice(0, 8)}` };
    },
    attest: async () => {
      record("attest");
      await killPoint("ATTESTATION");
      return { status: "PASS", attestationId: "ATTEST-CERT-FRESH", failures: [] };
    },
    plan: async (input) => {
      await killPoint("BETWEEN_SLICES", anyAccepted());
      const state = record("plan");
      if (state.faults.planNetworkErrors > 0) {
        state.faults.planNetworkErrors -= 1;
        save(state);
        throw new Error("ECONNRESET: the package registry closed the connection (injected)");
      }
      const order = createWorkOrder(draftFromInput(input, HUMAN, new Date().toISOString()));
      writeOrder(order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      record("run", workId);
      const release = acquireRunLock(root, workId);
      const runId = `RUN-${sha(`run:${workId}:${process.pid}`).slice(0, 18).toUpperCase()}`;
      append(workId, [["BASELINE", {}, { revision: engine().head }], ["EXECUTOR_STARTED", {}, { runId, attempt: 1 }]]);
      const state = engine();
      state.modelCalls += MODEL_CALLS_PER_RUN;
      save(state);
      append(workId, [
        ["EXECUTOR_RUN", {}, { runId, attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0, modelCalls: MODEL_CALLS_PER_RUN } }],
        ["PATCH_CREATED", { PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: engine().head, FILES_CHANGED: [], patchSha256: sha(`patch:${workId}`) }],
      ]);
      if (engine().faults.killAfterPatch) {
        const next = engine();
        next.faults.killAfterPatch = false;
        save(next);
        marker("PATCH_CREATED");
        await hang();
      }
      await killPoint("FOCUSED_TESTS");
      const [verified, ...rest] = proposed(workId, MODEL_CALLS_PER_RUN);
      append(workId, [verified]);
      await killPoint("REVIEW");
      append(workId, rest);
      writeOrder(readOrder(workId), "PROPOSED");
      proposal(workId);
      release();
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: MODEL_CALLS_PER_RUN, environmentBlocked: false };
    },
    reverify: async (workId) => {
      record("reverify", workId);
      append(workId, [["BASELINE", {}, { revision: engine().head }], ["ENVIRONMENT_RECOVERY_STARTED", { PATCH_ID: patchIdFor(workId) }, { code: "PROCESS_INTERRUPTED", modelCalls: 0 }]]);
      await killPoint("REGRESSION");
      append(workId, [["CANDIDATE_PRESERVED", { PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), modelCalls: 0 }]]);
      // Two environment recoveries per work order: the security kill lands on the second slice, not the first.
      await killPoint("SECURITY", anyAccepted());
      append(workId, proposed(workId, 0));
      writeOrder(readOrder(workId), "PROPOSED");
      proposal(workId);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
    },
    replay: async (workId) => {
      record("replay", workId);
      const base = readJson(join(root, "artifacts", "self-dev", workId, "proposal.json")).changePackage.BASE_REVISION;
      append(workId, [["STALE_BASE_DETECTED", { PATCH_ID: patchIdFor(workId) }, { status: "REPLAYABLE", baseRevision: base, head: engine().head, overlap: [], modelCalls: 0 }], ["STALE_BASE_REPLAY_STARTED", { PATCH_ID: patchIdFor(workId) }, { baseRevision: base, head: engine().head, modelCalls: 0 }], ["BASELINE", {}, { revision: engine().head }]]);
      if (engine().faults.killInReplay) {
        const next = engine();
        next.faults.killInReplay = false;
        save(next);
        marker("REPLAY");
        await hang();
      }
      append(workId, [["CANDIDATE_REPLAYED", { PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), fromBaseRevision: base, baseRevision: engine().head, modelCalls: 0 }], ...proposed(workId, 0)]);
      writeOrder(readOrder(workId), "PROPOSED");
      proposal(workId);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
    },
    probeParent: async (mission) => {
      await killPoint("PARENT_VERIFICATION");
      const state = engine();
      const ids = mission.SLICE_PLAN.ACCEPTANCE_IDS;
      return { revision: state.head, isIntegrated: (commit) => state.integrated.includes(commit), attestation: { valid: true, fullRegression: true, security: true, detail: "ATTEST-CERT (scripted)" }, deliverable: { passing: ids.map((id) => `${id} lifecycle behaviour`), failing: [], detail: `${ids.length}/${ids.length} passing (scripted)` } };
    },
    commitExists: async (commit) => {
      await killPoint("DECISION");
      return Object.values(engine().accepted).includes(commit);
    },
  };
  const result = await runAutopilot({ root, projectId: "PRJ-BUNTY" }, ops, { actor, maxSteps: 40 });
  await killPoint("APPROVAL", result.gate === "WORK_ORDER_DECISION");
  await killPoint("COMPLETION", result.gate === "MISSION_COMPLETION");
  writeJson(join(certDir(root), "result.json"), { outcome: result.outcome, gate: result.gate, nextAction: result.nextAction, messages: result.messages, evidence: result.evidence, modelCalls: result.modelCalls, exitCode: result.exitCode, workId: result.checkpoint?.CURRENT_WORK_ID ?? null, incident: result.incident });
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Parent: sets up each run, injects faults, kills at markers and acts as the human at governed gates only.
// ---------------------------------------------------------------------------------------------------------------------
async function setupRoot(name, faults) {
  const phase5 = await load("services/self-development/src/phase5/index.js");
  const { AuditLedger } = await load("services/self-development/src/audit-ledger.js");
  const { draftFromInput } = await load("services/self-development/src/cli-input.js");
  const { createWorkOrder } = await load("services/self-development/src/work-order.js");
  const { protectedDependencyClosure } = await load("services/self-development/src/protected-boundary.js");
  const { buildRepositoryIndex } = await load("services/self-development/src/repo-index.js");
  const at = new Date().toISOString();
  const root = mkdtempSync(join(tmpdir(), `bunty-cert-${name}-`));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  mkdirSync(certDir(root), { recursive: true });
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: `Autopilot V1 certification ${name}.`, priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha(`cert:${name}`), createdAt: at };
  const mission = phase5.transitionMission(phase5.createMission(draft), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  new phase5.MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...phase5.emptyMissionState("PRJ-BUNTY", at), CURRENT_MISSION: mission });
  const closure = protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true }));
  writeJson(join(certDir(root), "closure.json"), [...closure.entries()]);
  // The WORK-DAB291 shape: the first, over-limit work order was refused before it ran; it stays as history.
  const template = phase5.compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input;
  const spec = readJson(join(repoRoot, "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json")).specs.find((item) => item.CAPABILITY_ID === "CAP-MSN-002");
  const { slice: _slice, ...single } = template;
  const refused = createWorkOrder(draftFromInput({ ...single, criteria: [...spec.CRITERIA.map((item) => item.CRITERION), `Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`], tests: spec.CRITERIA.map((item) => item.TEST) }, HUMAN, at));
  const refusedFile = join(root, "artifacts", "self-dev", refused.WORK_ID, "work-order.json");
  mkdirSync(dirname(refusedFile), { recursive: true });
  writeJson(refusedFile, { ...refused, STATUS: "READY" });
  phase5.linkMissionWork({ root }, mission.MISSION_ID, refused.WORK_ID);
  writeJson(refusedFile, { ...refused, STATUS: "HUMAN_REVIEW_REQUIRED" });
  const ledger = AuditLedger.forWorkOrder(root, refused.WORK_ID);
  ledger.append("WORK_PLANNED", { WORK_ID: refused.WORK_ID }, {});
  ledger.append("USAGE_RECORDED", { WORK_ID: refused.WORK_ID }, { modelCalls: 0, costUsd: 0 });
  ledger.append("ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refused.WORK_ID }, { reason: "ACCEPTANCE_CONTRACT_INVALID", issues: ["10 canonical criteria exceed the bounded-mission limit of 6."] });
  writeJson(enginePath(root), { head: sha(`head:${name}:0`).slice(0, 40), integrated: [], accepted: {}, calls: [], modelCalls: 0, faults: { resourcesBlocked: 0, planNetworkErrors: 0, killAtLink: false, killAfterPatch: false, killInReplay: false, killPoints: [], attestationMissing: 0, ...faults.engine } });
  return { root, missionId: mission.MISSION_ID, refusedId: refused.WORK_ID, refusedSha: sha(readFileSync(ledger.path, "utf8")) };
}

function spawnWorker(root, kills) {
  return new Promise((resolveRun) => {
    for (const name of readdirSync(certDir(root)).filter((item) => item.startsWith("marker-") || item === "result.json")) rmSync(join(certDir(root), name), { force: true });
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--worker", root], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, BUNTY_AUTH_MODE: "development" } });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    let killed = null;
    const watch = setInterval(() => {
      for (const name of kills) {
        if (existsSync(join(certDir(root), `marker-${name}`)) && !killed) {
          killed = name;
          child.kill("SIGKILL");
        }
      }
    }, 25);
    child.on("exit", (code) => {
      clearInterval(watch);
      resolveRun({ killed, code, stderr: stderr.slice(-2000) });
    });
  });
}

async function certifyRun(name, faults) {
  const phase5 = await load("services/self-development/src/phase5/index.js");
  const { stateDivergences } = await load("services/self-development/src/phase5/autopilot/state-consistency.js");
  const setup = await setupRoot(name, faults);
  const { root, missionId } = setup;
  const engine = () => readJson(enginePath(root));
  const save = (value) => writeJson(enginePath(root), value);
  const timeline = [];
  const counters = { UNEXPECTED_MANUAL_STEPS: 0, UNEXPECTED_CURSOR_INTERVENTIONS: 0, BLIND_MODEL_RETRIES: 0, DUPLICATE_WORK_ORDERS: 0, LOST_CHECKPOINTS: 0, STATE_DIVERGENCE: 0, CROSS_PROJECT_CONTAMINATION: 0, STALE_APPROVAL_REQUESTS: 0 };
  const kills = [...(faults.kills ?? [])];
  const fired = [];
  let headMoves = faults.moveHeadBeforeDecision ?? 0;
  let completed = false;
  for (let iteration = 0; iteration < 40 && !completed; iteration += 1) {
    const ran = await spawnWorker(root, kills.filter((item) => !fired.includes(item)));
    if (ran.killed) {
      fired.push(ran.killed);
      timeline.push({ iteration, event: `KILLED_AT_${ran.killed}` });
      continue;
    }
    const resultPath = join(certDir(root), "result.json");
    if (!existsSync(resultPath)) {
      counters.UNEXPECTED_MANUAL_STEPS += 1;
      timeline.push({ iteration, event: "WORKER_CRASHED", code: ran.code, stderr: ran.stderr });
      break;
    }
    const result = readJson(resultPath);
    timeline.push({ iteration, event: result.outcome, gate: result.gate, workId: result.workId, modelCalls: result.modelCalls, message: result.messages.at(-1) });
    try {
      new phase5.CheckpointStore(root, "PRJ-BUNTY", "ENV-LOCAL").load();
    } catch (error) {
      counters.LOST_CHECKPOINTS += 1;
      timeline.push({ iteration, event: "CHECKPOINT_UNREADABLE", detail: error.message });
    }
    if (result.evidence.some((line) => /FAILURE_CODE: CHECKPOINT_/.test(line))) counters.LOST_CHECKPOINTS += 1;
    const state = new phase5.MissionStore(root, "PRJ-BUNTY").load();
    const divergences = await stateDivergences({ root, projectId: "PRJ-BUNTY", state, checkpoint: new phase5.CheckpointStore(root, "PRJ-BUNTY", "ENV-LOCAL").load(), commitExists: async (commit) => Object.values(engine().accepted).includes(commit) });
    counters.STATE_DIVERGENCE += divergences.length;
    for (const item of divergences) timeline.push({ iteration, event: "STATE_DIVERGENCE", detail: `${item.CODE} ${item.DETAIL}` });
    if (result.outcome === "ENVIRONMENT_BLOCKED") continue;
    if (result.outcome !== "HUMAN_GATE") {
      counters.UNEXPECTED_MANUAL_STEPS += 1;
      timeline.push({ iteration, event: "UNEXPECTED_STOP", evidence: result.evidence.filter((line) => /FAILURE|STATE_DIVERGENCE|ERROR/.test(line)) });
      break;
    }
    if (result.gate === "WORK_ORDER_DECISION") {
      const workId = result.workId;
      const base = readJson(join(root, "artifacts", "self-dev", workId, "proposal.json")).changePackage.BASE_REVISION;
      if (base !== engine().head) counters.STALE_APPROVAL_REQUESTS += 1;
      if (headMoves > 0) {
        // Another commit lands before the human decides: `decide APPROVE` is denied on the stale base, and the human
        // runs the same autopilot command again (DEC-037).
        headMoves -= 1;
        const next = engine();
        next.head = sha(`head:${name}:${iteration}`).slice(0, 40);
        save(next);
        timeline.push({ iteration, event: "HEAD_MOVED_BEFORE_DECISION", head: next.head });
        continue;
      }
      const commit = commitFor(workId);
      const orderFile = join(root, "artifacts", "self-dev", workId, "work-order.json");
      writeJson(orderFile, { ...readJson(orderFile), STATUS: "ACCEPTED" });
      const { AuditLedger } = await load("services/self-development/src/audit-ledger.js");
      AuditLedger.forWorkOrder(root, workId).append("DECISION_APPROVED", { WORK_ID: workId, COMMIT_ID: commit }, { COMMIT_ID: commit, acceptedBranch: `bunty/accepted/${workId}`, approverUserId: HUMAN, outcome: "APPROVED", PATCH_ID: patchIdFor(workId) });
      const next = engine();
      next.accepted[workId] = commit;
      save(next);
      timeline.push({ iteration, event: "HUMAN_APPROVED", workId, commit });
      continue;
    }
    if (result.gate === "MERGE") {
      const next = engine();
      const unmerged = Object.values(next.accepted).filter((commit) => !next.integrated.includes(commit));
      next.integrated.push(...unmerged);
      next.head = sha(`merge:${unmerged.join(",")}`).slice(0, 40);
      save(next);
      const accepted = state.CURRENT_MISSION.SLICE_PLAN.SLICES.filter((slice) => slice.WORK_ID && next.accepted[slice.WORK_ID]).flatMap((slice) => slice.ACCEPTANCE_IDS);
      mkdirSync(join(root, CAPABILITIES), { recursive: true });
      mkdirSync(join(root, "tests"), { recursive: true });
      writeFileSync(join(root, IMPLEMENTATION), "export const lifecycle = 1;\n");
      writeFileSync(join(root, TEST_FILE), `import { it } from "node:test";\nimport assert from "node:assert/strict";\n${accepted.map((id) => `it("${id} lifecycle behaviour", () => { assert.equal(1, 1); });`).join("\n")}\n`);
      timeline.push({ iteration, event: "HUMAN_MERGED", commits: unmerged });
      continue;
    }
    if (result.gate === "MISSION_COMPLETION") {
      const done = phase5.completeMission({ root, projectId: "PRJ-BUNTY" }, missionId, actor);
      completed = done.kind === "RESUMED" && done.mission.STATUS === "COMPLETE";
      timeline.push({ iteration, event: completed ? "HUMAN_COMPLETED" : "COMPLETION_REFUSED", detail: done.kind === "REFUSED" ? done.message : done.mission.STATUS });
      if (!completed) counters.UNEXPECTED_MANUAL_STEPS += 1;
      continue;
    }
    counters.UNEXPECTED_MANUAL_STEPS += 1;
    timeline.push({ iteration, event: "UNEXPECTED_GATE", gate: result.gate });
    break;
  }

  const final = engine();
  const finalState = new phase5.MissionStore(root, "PRJ-BUNTY").load();
  const mission = finalState.LAST_COMPLETED_MISSION?.MISSION_ID === missionId ? null : finalState.CURRENT_MISSION;
  const missionOrders = readdirSync(join(root, "artifacts", "self-dev")).filter((workId) => existsSync(join(root, "artifacts", "self-dev", workId, "work-order.json")) && readJson(join(root, "artifacts", "self-dev", workId, "work-order.json")).MISSION_ID === missionId);
  const runs = final.calls.filter((call) => call.op === "run");
  const runWorkIds = new Set(runs.map((call) => call.workId));
  counters.BLIND_MODEL_RETRIES = runs.length - runWorkIds.size + (final.modelCalls - runWorkIds.size * MODEL_CALLS_PER_RUN) / MODEL_CALLS_PER_RUN;
  const slices = 2;
  counters.DUPLICATE_WORK_ORDERS = Math.max(0, missionOrders.filter((workId) => workId !== setup.refusedId).length - slices);
  const phase5Projects = readdirSync(join(root, "artifacts", "phase5"));
  counters.CROSS_PROJECT_CONTAMINATION = phase5Projects.filter((item) => item !== "PRJ-BUNTY").length + missionOrders.filter((workId) => readJson(join(root, "artifacts", "self-dev", workId, "work-order.json")).PROJECT_ID !== "PRJ-PHASE1000").length;
  const refusedKept = sha(readFileSync(join(root, "artifacts", "self-dev", setup.refusedId, "ledger.jsonl"), "utf8")) === setup.refusedSha;
  const plannedKills = faults.kills ?? [];
  const allKillsFired = plannedKills.every((item) => fired.includes(item));
  const zero = Object.values(counters).every((value) => value === 0);
  const pass = completed && zero && allKillsFired && refusedKept;
  return {
    RUN: name,
    RESULT: pass ? "PASS" : "FAIL",
    MISSION_ID: missionId,
    COMPLETE: completed,
    MISSION_STILL_OPEN: mission?.MISSION_ID ?? null,
    PLANNED_FAULTS: faults.describe,
    KILLS_PLANNED: plannedKills,
    KILLS_FIRED: fired,
    HISTORY_PRESERVED: refusedKept,
    ENGINE_CALLS: final.calls.map((call) => `${call.op}${call.workId ? ` ${call.workId}` : ""}`),
    SCRIPTED_MODEL_CALLS: final.modelCalls,
    REAL_MODEL_CALLS: 0,
    COST_USD: 0,
    ...counters,
    TIMELINE: timeline,
    ROOT: root,
  };
}

async function main() {
  if (!existsSync(join(repoRoot, "dist", "services", "self-development", "src", "run-state.js"))) throw new Error("Run `npm run build` first.");
  const liveFiles = ["artifacts/phase5/PRJ-BUNTY/autopilot/checkpoint.json", "artifacts/phase5/PRJ-BUNTY/mission-state.json"].map((path) => join(repoRoot, path));
  const liveBefore = liveFiles.map((path) => (existsSync(path) ? sha(readFileSync(path, "utf8")) : null));
  const runs = [];
  runs.push(await certifyRun("RUN_A", { describe: "happy path, no faults", engine: {} }));
  runs.push(await certifyRun("RUN_B", { describe: "resources blocked twice; process killed right after PATCH_CREATED", engine: { resourcesBlocked: 2, killAfterPatch: true }, kills: ["PATCH_CREATED"] }));
  runs.push(await certifyRun("RUN_C", { describe: "process killed between plan and link; transient network error in planning; HEAD moves before the decision; stale-base replay killed and resumed", engine: { killAtLink: true, planNetworkErrors: 1, killInReplay: true }, kills: ["LINK", "REPLAY"], moveHeadBeforeDecision: 1 }));
  if (V2) runs.push(await certifyRun("RUN_D", { describe: "killed once at every stage boundary: attestation, link, focused tests, review, regression, security, approval gate, decision, merge, between slices, parent verification, completion gate", engine: { killAtLink: true, attestationMissing: 1, killPoints: KILL_POINTS.filter((name) => name !== "LINK") }, kills: KILL_POINTS }));
  const liveAfter = liveFiles.map((path) => (existsSync(path) ? sha(readFileSync(path, "utf8")) : null));
  const liveUntouched = liveBefore.every((value, index) => value === liveAfter[index]);
  const sum = (key) => runs.reduce((total, run) => total + run[key], 0);
  const stable = runs.every((run) => run.RESULT === "PASS") && liveUntouched;
  const head = (() => {
    try {
      return readFileSync(join(repoRoot, ".git", "HEAD"), "utf8").trim();
    } catch {
      return "UNKNOWN";
    }
  })();
  const report = {
    CERTIFICATION: V2 ? "AUTOPILOT_V2_STABILITY" : "AUTOPILOT_V1_STABILITY",
    DECISION: V2 ? "DEC-041" : "DEC-038",
    AT: new Date().toISOString(),
    GIT_HEAD_REF: head,
    ENGINE: "scripted at the AutopilotOps boundary ($0, no network); kills are real process terminations",
    [STABLE_KEY]: stable ? "YES" : "NO",
    E2E_RUN_1: runs[0].RESULT,
    E2E_RUN_2: runs[1].RESULT,
    E2E_RUN_3: runs[2].RESULT,
    ...(V2 ? { E2E_RUN_4: runs[3].RESULT, KILL_POINTS_PLANNED: KILL_POINTS, KILL_POINTS_FIRED: runs[3].KILLS_FIRED } : {}),
    UNEXPECTED_CURSOR_INTERVENTIONS: sum("UNEXPECTED_CURSOR_INTERVENTIONS"),
    UNEXPECTED_MANUAL_STEPS: sum("UNEXPECTED_MANUAL_STEPS"),
    BLIND_MODEL_RETRIES: sum("BLIND_MODEL_RETRIES"),
    DUPLICATE_WORK_ORDERS: sum("DUPLICATE_WORK_ORDERS"),
    LOST_CHECKPOINTS: sum("LOST_CHECKPOINTS"),
    STATE_DIVERGENCE: sum("STATE_DIVERGENCE"),
    CROSS_PROJECT_CONTAMINATION: sum("CROSS_PROJECT_CONTAMINATION") + (liveUntouched ? 0 : 1),
    STALE_APPROVAL_REQUESTS: sum("STALE_APPROVAL_REQUESTS"),
    LIVE_PRJ_BUNTY_STATE_UNTOUCHED: liveUntouched,
    SCRIPTED_MODEL_CALLS: sum("SCRIPTED_MODEL_CALLS"),
    REAL_MODEL_CALLS: 0,
    RUNS: runs,
  };
  const out = join(repoRoot, "artifacts", "certification");
  mkdirSync(out, { recursive: true });
  writeJson(join(out, REPORT_FILE), report);
  for (const run of runs) {
    console.log(`${run.RUN}: ${run.RESULT} — ${run.PLANNED_FAULTS}; kills ${run.KILLS_FIRED.join(", ") || "none"}; engine ${run.ENGINE_CALLS.length} calls; scripted model calls ${run.SCRIPTED_MODEL_CALLS}`);
    if (run.RESULT !== "PASS") console.log(JSON.stringify(run.TIMELINE.slice(-6), null, 2));
    if (!process.argv.includes("--keep")) rmSync(run.ROOT, { recursive: true, force: true });
  }
  for (const key of [STABLE_KEY, "UNEXPECTED_CURSOR_INTERVENTIONS", "UNEXPECTED_MANUAL_STEPS", "BLIND_MODEL_RETRIES", "DUPLICATE_WORK_ORDERS", "LOST_CHECKPOINTS", "STATE_DIVERGENCE", "CROSS_PROJECT_CONTAMINATION", "STALE_APPROVAL_REQUESTS", "LIVE_PRJ_BUNTY_STATE_UNTOUCHED"]) console.log(`${key}: ${report[key]}`);
  console.log(`Evidence: ${join(out, REPORT_FILE)}`);
  process.exit(stable ? 0 : 1);
}

if (process.argv[2] === "--worker") await worker(process.argv[3]);
else await main();
