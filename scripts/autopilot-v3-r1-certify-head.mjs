#!/usr/bin/env node
/**
 * AUTOPILOT V3-R1 EXACT-HEAD CERTIFICATION GATE (DEC-043 R1, V3 real-proof remediation). The only way to claim
 * AUTOPILOT_V3_R1_STABLE. It runs the V3 sequence against one resolved commit S with the V3-R1 baseline; the V1, V2 and V3
 * gates, tags and manifests are untouched.
 *
 *   0. tags: v1, v2 and v3 stable tags at their recorded commits; bunty-autopilot-v3-r1-stable absent or already at S
 *   1. S = HEAD, tracked tree clean (runtime churn files excepted)
 *   2. npm run build
 *   3. frozen core blobs at S equal AUTOPILOT_V3_R1_BASELINE.json; every V3 and V2 frozen blob is unchanged except the
 *      APPROVED_FROZEN_CORE_DEVIATIONS, each of which must move exactly from its recorded old blob to its new blob
 *   4. P5S remediation tests (p5s)                  9. npm run security
 *   5. environment-recovery tests (p5h)            10. node scripts/autopilot-certify.mjs --v2 (RUN A/B/C/D)
 *   6. focused DEC-043 tests (p5m..p5r)            11. self-heal replay suite A-K (p5p)
 *   7. every Phase 5 shard (p5a..p5s)              12. attestation of S, FRESH first (V3 ATTESTATION_EXECUTION_POLICY)
 *   8. npm run check                               13. HEAD still S and tree still clean, else STALE; manifest + tag
 *
 * Usage: node scripts/autopilot-v3-r1-certify-head.mjs --as USR-...   (PowerShell, at least 2 GB free for Docker)
 * Evidence: artifacts/certification/AUTOPILOT_V3_R1_CERTIFIED-<S>.json, gate-v3-r1-<S>.log, AUTOPILOT_V3_R1_E2E-<S>.json
 * Exit 0 only when S is certified and tagged.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TAG = "bunty-autopilot-v3-r1-stable";
const PINNED_TAGS = {
  "bunty-autopilot-v1-stable": "3a35ded96c0a5041c8308e8431b8b9057a51d6ff",
  "bunty-autopilot-v2-stable": "b661fd2f3e896b5080be6a076cf583fda7ea00e7",
  "bunty-autopilot-v3-stable": "8cc7be8cc81e33ddc69a8e4ba852b89a0480ec87",
};
const BASELINE_PATH = "docs/self-improvement/AUTOPILOT_V3_R1_BASELINE.json";
const PROJECT_ID = "PRJ-PHASE1000";
const RUNTIME_CHURN = new Set([".bunty/CURRENT_STATE.json", ".bunty/RUN_HISTORY.json", "apps/web/next-env.d.ts"]);
const P5S_SHARDS = ["p5s-resource-block-recovery"];
const RECOVERY_SHARDS = ["p5h-environment-recovery"];
const FOCUSED_SHARDS = ["p5m-self-heal", "p5n-performance-intelligence", "p5o-checkpoint-rollback", "p5q-attestation-reuse", "p5r-run-owned-processes"];
const REPLAY_SHARDS = ["p5p-self-heal-replay"];
const PHASE5_SHARDS = [
  "p5a-mission-foundation",
  "p5b-scope-authorization",
  "p5c-work-order-compiler",
  "p5d-mission-slicer",
  "p5e-autopilot",
  "p5f-project-runtime",
  "p5g-retry-gate",
  ...RECOVERY_SHARDS,
  "p5i-stale-base-recovery",
  "p5j-autopilot-stability",
  "p5j-mission-replan",
  "p5k-human-actions",
  "p5k-human-merge",
  "p5k-proposal-gate",
  "p5k-concurrency-cleanup",
  "p5k-crash-io",
  "p5k-state-matrix",
  "p5k-git-matrix",
  "p5k-resource-matrix",
  "p5l-dependency-context",
  ...FOCUSED_SHARDS,
  ...REPLAY_SHARDS,
  ...P5S_SHARDS,
];
const CERT_COUNTERS = ["UNEXPECTED_CURSOR_INTERVENTIONS", "UNEXPECTED_MANUAL_STEPS", "BLIND_MODEL_RETRIES", "DUPLICATE_WORK_ORDERS", "LOST_CHECKPOINTS", "STATE_DIVERGENCE", "CROSS_PROJECT_CONTAMINATION", "STALE_APPROVAL_REQUESTS"];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const outDir = join(repoRoot, "artifacts", "certification");

const asIndex = process.argv.indexOf("--as");
const operator = asIndex > 0 ? process.argv[asIndex + 1] : undefined;
if (!/^USR-[A-Z0-9]{10,}$/.test(operator ?? "")) {
  console.error("autopilot-v3-r1-certify-head: --as USR-<ID> is required to name the human operator.");
  process.exit(2);
}

const git = (...args) => {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
};
const head = () => git("rev-parse", "--verify", "HEAD^{commit}");
const tagCommit = (tag) => {
  const resolved = spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], { cwd: repoRoot, encoding: "utf8" });
  return resolved.status === 0 ? resolved.stdout.trim() : null;
};
const pinnedTags = () => Object.fromEntries(Object.keys(PINNED_TAGS).map((tag) => [tag, tagCommit(tag)]));
const dirtyTracked = () => {
  const status = spawnSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=no"], { cwd: repoRoot, encoding: "utf8" });
  if (status.status !== 0) throw new Error(`git status failed: ${status.stderr.trim()}`);
  return status.stdout
    .split("\0")
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3))
    .filter((path) => !RUNTIME_CHURN.has(path));
};

mkdirSync(outDir, { recursive: true });
const S = head();
const logPath = join(outDir, `gate-v3-r1-${S}.log`);
writeFileSync(logPath, "");
const log = (line) => {
  console.log(line);
  appendFileSync(logPath, `${line}\n`);
};

function run(name, command, args, env = {}) {
  return new Promise((resolveRun) => {
    log(`\n== ${name}: ${command} ${args.join(" ")}`);
    const startedAt = Date.now();
    const child = spawn(command, args, { cwd: repoRoot, shell: process.platform === "win32" && command === "npm", env: { ...process.env, ...env } });
    let output = "";
    const collect = (chunk) => {
      output += chunk;
      appendFileSync(logPath, chunk);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("close", (code) => {
      const counts = { tests: 0, pass: 0, fail: 0 };
      for (const match of output.matchAll(/^(?:#|ℹ) (tests|pass|fail) (\d+)\r?$/gmu)) counts[match[1]] += Number(match[2]);
      log(`== ${name}: exit ${code} (${Math.round((Date.now() - startedAt) / 1000)}s)${counts.tests ? ` tests ${counts.tests} pass ${counts.pass} fail ${counts.fail}` : ""}`);
      resolveRun({ name, exitCode: code, ...counts });
    });
  });
}

const tests = (name, shards) => run(name, process.execPath, ["--test", "--test-concurrency=1", "--test-reporter=tap", ...shards.map((shard) => `dist/tests/${shard}.test.js`)]);

const steps = {};
const failures = [];
const record = (key, passed, detail) => {
  steps[key] = { result: passed ? "PASS" : "FAIL", ...detail };
  if (!passed) failures.push(`${key}: ${detail.reason ?? "failed"}`);
  return passed;
};
const testsPassed = (result) => result.exitCode === 0 && result.fail === 0 && result.tests > 0;

/**
 * A frozen blob of an earlier baseline may differ at S only when it is an approved deviation that moves exactly from the
 * blob that baseline recorded to the blob the R1 baseline records; anything else is unapproved frozen-core drift.
 */
function unapprovedDrift(drift, deviations) {
  return drift.filter((item) => {
    const deviation = deviations[item.path];
    return !(deviation && deviation.OLD_BLOB === item.expected && deviation.NEW_BLOB === item.actual);
  });
}

/**
 * The E2E harness is frozen and always writes AUTOPILOT_V2_CERTIFICATION.json. The V2 report is historical evidence of the
 * V2 certification, so it is kept byte-identical: this run is copied to AUTOPILOT_V3_R1_E2E-<S>.json and the V2 report is
 * restored afterwards.
 */
async function e2e() {
  const reportPath = join(outDir, "AUTOPILOT_V2_CERTIFICATION.json");
  const r1Path = join(outDir, `AUTOPILOT_V3_R1_E2E-${S}.json`);
  const original = existsSync(reportPath) ? readFileSync(reportPath) : null;
  if (original) {
    const archive = join(outDir, `AUTOPILOT_V2_CERTIFICATION-${sha256(original).slice(0, 16)}.json`);
    if (!existsSync(archive)) writeFileSync(archive, original);
  }
  const certify = await run("E2E", process.execPath, ["scripts/autopilot-certify.mjs", "--v2"]);
  const produced = existsSync(reportPath) && (original === null || sha256(readFileSync(reportPath)) !== sha256(original));
  if (produced) copyFileSync(reportPath, r1Path);
  if (original) writeFileSync(reportPath, original);
  const restored = original === null || sha256(readFileSync(reportPath)) === sha256(original);
  return { certify, cert: produced ? JSON.parse(readFileSync(r1Path, "utf8")) : undefined, r1Path, restored };
}

async function gate() {
  const startedAt = new Date().toISOString();
  log(`AUTOPILOT V3-R1 exact-HEAD certification of ${S} by ${operator} at ${startedAt}`);
  const baselineFile = join(repoRoot, BASELINE_PATH);
  if (!record("BASELINE", existsSync(baselineFile), { path: BASELINE_PATH, reason: `${BASELINE_PATH} is missing` })) return { startedAt };
  const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  const v3File = join(repoRoot, baseline.PREVIOUS_BASELINE ?? "");
  if (!record("PREVIOUS_BASELINE", existsSync(v3File), { path: baseline.PREVIOUS_BASELINE ?? null, reason: "the V3 baseline is missing" })) return { startedAt };
  const v3Baseline = JSON.parse(readFileSync(v3File, "utf8"));
  const v2File = join(repoRoot, v3Baseline.PREVIOUS_BASELINE ?? "");
  if (!record("V2_BASELINE", existsSync(v2File), { path: v3Baseline.PREVIOUS_BASELINE ?? null, reason: "the V2 baseline is missing" })) return { startedAt };
  const v2Baseline = JSON.parse(readFileSync(v2File, "utf8"));

  const tagsAt = pinnedTags();
  const r1At = tagCommit(TAG);
  const recorded = baseline.V1_CERTIFICATION?.CERTIFIED_COMMIT === PINNED_TAGS["bunty-autopilot-v1-stable"] && baseline.V2_CERTIFICATION?.CERTIFIED_COMMIT === PINNED_TAGS["bunty-autopilot-v2-stable"] && baseline.V3_CERTIFICATION?.CERTIFIED_COMMIT === PINNED_TAGS["bunty-autopilot-v3-stable"];
  const pinned = Object.entries(PINNED_TAGS).every(([tag, commit]) => tagsAt[tag] === commit);
  const tagsOk = recorded && pinned && (r1At === null || r1At === S);
  if (!record("TAGS", tagsOk, { ...tagsAt, [TAG]: r1At, expected: PINNED_TAGS, baselineRecordsPins: recorded, reason: `${Object.entries(PINNED_TAGS).map(([tag, commit]) => `${tag} -> ${tagsAt[tag] ?? "absent"} (expected ${commit})`).join("; ")}; ${TAG} -> ${r1At ?? "absent"}; a tag is never moved, a new certification needs a new decision` })) return { startedAt };
  const dirty = dirtyTracked();
  if (!record("CLEAN_TREE", dirty.length === 0, { dirty, reason: `tracked changes outside runtime churn: ${dirty.join(", ")}` })) return { startedAt };

  const build = await run("BUILD", "npm", ["run", "build"]);
  if (!record("BUILD", build.exitCode === 0, { reason: `exit ${build.exitCode}` })) return { startedAt };
  const certification = await import(pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "certification.js")).href);
  const deviations = baseline.APPROVED_FROZEN_CORE_DEVIATIONS ?? {};
  const drift = await certification.frozenCoreDrift(repoRoot, S, baseline.FROZEN_CORE_BLOBS);
  record("FROZEN_CORE", drift.length === 0, { files: Object.keys(baseline.FROZEN_CORE_BLOBS).length, drift, reason: `frozen core differs from the V3-R1 baseline at ${S}: ${drift.map((item) => item.path).join(", ")}` });
  const v3Drift = await certification.frozenCoreDrift(repoRoot, S, v3Baseline.FROZEN_CORE_BLOBS);
  const v3Unapproved = unapprovedDrift(v3Drift, deviations);
  record("FROZEN_V3_CORE", v3Unapproved.length === 0, { files: Object.keys(v3Baseline.FROZEN_CORE_BLOBS).length, approvedDeviations: v3Drift.filter((item) => !v3Unapproved.includes(item)).map((item) => item.path), drift: v3Unapproved, reason: `an unapproved V3 frozen core change at ${S}: ${v3Unapproved.map((item) => item.path).join(", ")}` });
  const v2Drift = await certification.frozenCoreDrift(repoRoot, S, v2Baseline.FROZEN_CORE_BLOBS);
  const v2Unapproved = unapprovedDrift(v2Drift, deviations);
  record("FROZEN_V2_CORE", v2Unapproved.length === 0, { files: Object.keys(v2Baseline.FROZEN_CORE_BLOBS).length, approvedDeviations: v2Drift.filter((item) => !v2Unapproved.includes(item)).map((item) => item.path), drift: v2Unapproved, reason: `an unapproved V2 frozen core change at ${S}: ${v2Unapproved.map((item) => item.path).join(", ")}` });

  const p5s = await tests("P5S", P5S_SHARDS);
  record("P5S", testsPassed(p5s), { shards: P5S_SHARDS, tests: p5s.tests, pass: p5s.pass, fail: p5s.fail, reason: `exit ${p5s.exitCode}, ${p5s.fail} failing` });
  const recovery = await tests("ENVIRONMENT_RECOVERY", RECOVERY_SHARDS);
  record("ENVIRONMENT_RECOVERY", testsPassed(recovery), { shards: RECOVERY_SHARDS, tests: recovery.tests, pass: recovery.pass, fail: recovery.fail, reason: `exit ${recovery.exitCode}, ${recovery.fail} failing` });
  const focused = await tests("FOCUSED_DEC043", FOCUSED_SHARDS);
  record("FOCUSED_DEC043", testsPassed(focused), { shards: FOCUSED_SHARDS, tests: focused.tests, pass: focused.pass, fail: focused.fail, reason: `exit ${focused.exitCode}, ${focused.fail} failing` });
  // The Phase 5 files share fixture repositories, so they run one at a time as in npm test and the attestation.
  const phase5 = await tests("PHASE5", PHASE5_SHARDS);
  record("PHASE5_TESTS", testsPassed(phase5), { shards: PHASE5_SHARDS.length, tests: phase5.tests, pass: phase5.pass, fail: phase5.fail, reason: `exit ${phase5.exitCode}, ${phase5.fail} failing` });
  const check = await run("FULL_REGRESSION", "npm", ["run", "check"]);
  record("FULL_REGRESSION", testsPassed(check), { command: "npm run check", tests: check.tests, pass: check.pass, fail: check.fail, reason: `exit ${check.exitCode}, ${check.fail} failing` });
  const security = await run("SECURITY", "npm", ["run", "security"]);
  record("SECURITY", security.exitCode === 0, { command: "npm run security", reason: `exit ${security.exitCode}` });

  const { certify, cert, r1Path, restored } = await e2e();
  const runs = cert?.RUNS?.map((item) => ({ RUN: item.RUN, RESULT: item.RESULT, KILLS_FIRED: item.KILLS_FIRED, SCRIPTED_MODEL_CALLS: item.SCRIPTED_MODEL_CALLS })) ?? [];
  const countersZero = cert !== undefined && CERT_COUNTERS.every((key) => cert[key] === 0);
  const killsComplete = cert !== undefined && Array.isArray(cert.KILL_POINTS_PLANNED) && cert.KILL_POINTS_PLANNED.length > 0 && cert.KILL_POINTS_PLANNED.every((name) => cert.KILL_POINTS_FIRED.includes(name));
  const e2ePassed = certify.exitCode === 0 && runs.length === 4 && runs.every((item) => item.RESULT === "PASS") && countersZero && killsComplete && cert.LIVE_PRJ_BUNTY_STATE_UNTOUCHED === true && cert.REAL_MODEL_CALLS === 0 && restored;
  record("E2E", e2ePassed, { runs, countersZero, killsComplete, killPoints: cert?.KILL_POINTS_FIRED ?? [], evidence: cert ? `artifacts/certification/AUTOPILOT_V3_R1_E2E-${S}.json` : null, evidenceSha256: cert ? sha256(readFileSync(r1Path)) : null, v2ReportRestored: restored, reason: `exit ${certify.exitCode}, runs ${runs.map((item) => `${item.RUN}=${item.RESULT}`).join(" ")}, counters zero ${countersZero}, every kill point fired ${killsComplete}, V2 report restored ${restored}` });

  const replay = await tests("SELF_HEAL_REPLAY", REPLAY_SHARDS);
  record("SELF_HEAL_REPLAY", testsPassed(replay), { shards: REPLAY_SHARDS, tests: replay.tests, pass: replay.pass, fail: replay.fail, scenarios: "A-K", reason: `exit ${replay.exitCode}, ${replay.fail} failing` });

  if (failures.length > 0) {
    log("\nAttestation skipped: an earlier step failed, so S cannot be certified.");
    return { startedAt, runs };
  }
  const executor = await import(pathToFileURL(join(repoRoot, "dist", "services", "engineering-executor", "src", "index.js")).href);
  const selfDev = await import(pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "index.js")).href);
  const reuse = await import(pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "attestation-reuse.js")).href);
  const owned = await import(pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "run-owned-processes.js")).href);
  const project = executor.engineeringProjects(repoRoot).find((item) => item.id === PROJECT_ID);
  const identity = async () => selfDev.sandboxIdentity(project, await executor.detectTestSandbox(repoRoot, project));
  const verify = async () => selfDev.verifyAttestation({ root: repoRoot, project, revision: S, identity: await identity() });

  // ATTESTATION_EXECUTION_POLICY (carried over unchanged from V3 baseline revision 2): run-owned cleanup, one preflight, FRESH.
  const cleanup = await owned.cleanupRunOwnedProcesses({ rootPid: process.pid, startedAt });
  const ownedSummary = { snapshotAvailable: cleanup.snapshotAvailable, found: cleanup.found.map((item) => ({ pid: item.pid, name: item.name, workingSetMb: Math.round(item.workingSetMb) })), terminated: cleanup.terminated, alreadyExited: cleanup.alreadyExited, failed: cleanup.failed };
  log(`\n== RUN_OWNED_CLEANUP: snapshot ${cleanup.snapshotAvailable ? "read" : "unavailable"}, ${cleanup.found.length} run-owned process(es) found, ${cleanup.terminated.length} terminated, ${cleanup.failed.length} failed${cleanup.found.map((item) => `\n  ${item.pid} ${item.name} ${Math.round(item.workingSetMb)} MB`).join("")}`);
  const preflight = await selfDev.systemResourceProbe(repoRoot, project.profile.sandbox.memory)("GATE_ATTEST_PREFLIGHT");
  log(`== ATTESTATION_PREFLIGHT:\n${selfDev.formatPreflight(preflight)}`);
  const preflightSummary = { status: preflight.status, readings: preflight.readings, thresholds: preflight.thresholds, issues: preflight.issues };

  let attest;
  let fresh;
  const attestStartedAt = Date.now();
  if (preflight.status === "OK") {
    attest = await run("ATTESTATION", process.execPath, ["scripts/self-dev.mjs", "attest", "--as", operator, "--project", PROJECT_ID, "--revision", S], { BUNTY_AUTH_MODE: "development" });
    fresh = await verify();
  }
  const freshAttestation = fresh?.attestation;
  // Only an attestation produced by this gate counts as FRESH; an older one for S must not stand in for a failed run.
  const freshValid = fresh?.valid === true && freshAttestation?.revision === S && freshAttestation?.status === "PASS" && Date.parse(freshAttestation.startedAt) >= attestStartedAt - 1000;
  const blocked = preflight.status !== "OK" || attest?.exitCode === 3;
  let decision;
  let existing;
  if (blocked) {
    existing = await verify();
    decision = reuse.attestationReuseDecision(existing, { revision: S, treeSha: git("rev-parse", `${S}^{tree}`), expectedTests: steps.FULL_REGRESSION?.tests ?? 0, identity: await identity(), gateStartedAt: startedAt, now: new Date().toISOString() });
    log(`== ATTESTATION: fresh attestation resource-blocked; reuse ${decision.reuse ? `allowed: ${decision.attestationId}\n${decision.integrity}` : `refused: ${decision.reason}`}`);
  }
  const outcome = reuse.attestationOutcome({ preflightStatus: preflight.status, freshExit: attest?.exitCode, freshValid, reuse: decision });
  const attestation = outcome.mode === "REUSED_EXACT_HEAD" ? existing.attestation : freshValid ? freshAttestation : undefined;
  const blockedReason = blocked ? (preflight.status !== "OK" ? preflight.issues.join("; ") : "self-dev attest exit 3 (ENVIRONMENT_RESOURCE_BLOCKED)") : null;
  record("ATTESTATION", outcome.result !== "FAIL", {
    executionMode: outcome.mode,
    attestationId: attestation?.attestationId ?? null,
    revision: attestation?.revision ?? null,
    totals: attestation?.totals ?? null,
    bodySha256: attestation?.bodySha256 ?? null,
    issues: (fresh ?? existing)?.issues ?? [],
    freshExit: attest?.exitCode ?? null,
    freshBlockedReason: blockedReason,
    reason: outcome.reason,
  });
  steps.ATTESTATION.result = outcome.result;
  const integrity = outcome.mode === "REUSED_EXACT_HEAD" ? decision.integrity : freshValid ? `VERIFIED: body sha256 ${freshAttestation.bodySha256}, fresh attestation exit ${attest.exitCode}` : "NOT_VERIFIED";
  return {
    startedAt,
    runs,
    attestation,
    attestationEvidence: {
      mode: outcome.mode,
      integrity,
      ageMs: attestation ? Date.now() - Date.parse(attestation.finishedAt) : null,
      reuseReason: decision?.reason ?? "not evaluated: the fresh attestation was not resource-blocked",
      safeReuseAllowed: outcome.safeReuseAllowed,
      freshBlockedReason: blockedReason,
      preflight: preflightSummary,
      runOwned: ownedSummary,
    },
  };
}

const { startedAt, runs = [], attestation, attestationEvidence } = await gate();
const finalHead = head();
const finalDirty = dirtyTracked();
const stale = finalHead !== S || finalDirty.length > 0;
if (stale) failures.push(`STALE: HEAD ${finalHead} vs certified ${S}; dirty ${finalDirty.join(", ") || "none"}`);
const finalTags = pinnedTags();
const tagsUnchanged = Object.entries(PINNED_TAGS).every(([tag, commit]) => finalTags[tag] === commit);
if (!tagsUnchanged) failures.push(`TAGS: a stable tag moved during the gate (${JSON.stringify(finalTags)})`);
const stable = failures.length === 0;
const certificationId = `CERT-AV3R1-${S.slice(0, 12).toUpperCase()}-${sha256(startedAt).slice(0, 8).toUpperCase()}`;
const runResult = (name) => runs.find((item) => item.RUN === name)?.RESULT ?? "NOT_RUN";
const baselineText = existsSync(join(repoRoot, BASELINE_PATH)) ? readFileSync(join(repoRoot, BASELINE_PATH), "utf8") : null;
const manifest = {
  CERTIFICATION: "AUTOPILOT_V3_R1",
  DECISION: "DEC-043 R1",
  CERTIFICATION_ID: certificationId,
  CERTIFIED_HEAD: S,
  OPERATOR: operator,
  STARTED_AT: startedAt,
  FINISHED_AT: new Date().toISOString(),
  AUTOPILOT_V3_R1_STABLE: stable ? "YES" : "NO",
  STALE: stale,
  BASELINE: BASELINE_PATH,
  BASELINE_SHA256: baselineText === null ? null : sha256(baselineText),
  BASELINE_REVISION: baselineText === null ? null : (JSON.parse(baselineText).REVISION ?? null),
  BASELINE_DECISION: baselineText === null ? null : (JSON.parse(baselineText).DECISION ?? null),
  APPROVED_FROZEN_CORE_DEVIATIONS: baselineText === null ? null : Object.keys(JSON.parse(baselineText).APPROVED_FROZEN_CORE_DEVIATIONS ?? {}),
  ATTESTATION_ID: attestation?.attestationId ?? null,
  ATTESTATION: steps.ATTESTATION?.result ?? "NOT_RUN",
  ATTESTATION_EXECUTION_MODE: attestationEvidence?.mode ?? null,
  ATTESTATION_REVISION: attestation?.revision ?? null,
  ATTESTATION_INTEGRITY: attestationEvidence?.integrity ?? null,
  ATTESTATION_AGE: attestationEvidence?.ageMs == null ? null : `${Math.round(attestationEvidence.ageMs / 1000)}s`,
  REUSE_REASON: attestationEvidence?.reuseReason ?? null,
  SAFE_REUSE_ALLOWED: attestationEvidence ? (attestationEvidence.safeReuseAllowed ? "YES" : "NO") : null,
  FRESH_ATTESTATION_BLOCKED_REASON: attestationEvidence?.freshBlockedReason ?? null,
  ATTESTATION_PREFLIGHT: attestationEvidence?.preflight ?? null,
  RUN_OWNED_PROCESSES: attestationEvidence?.runOwned ?? null,
  E2E_RUN_A: runResult("RUN_A"),
  E2E_RUN_B: runResult("RUN_B"),
  E2E_RUN_C: runResult("RUN_C"),
  E2E_RUN_D: runResult("RUN_D"),
  FROZEN_CORE: steps.FROZEN_CORE ?? null,
  FROZEN_V3_CORE: steps.FROZEN_V3_CORE ?? null,
  FROZEN_V2_CORE: steps.FROZEN_V2_CORE ?? null,
  P5S: steps.P5S ?? null,
  ENVIRONMENT_RECOVERY: steps.ENVIRONMENT_RECOVERY ?? null,
  FOCUSED_DEC043: steps.FOCUSED_DEC043 ?? null,
  PHASE5_TESTS: steps.PHASE5_TESTS ?? null,
  FULL_REGRESSION_RESULT: steps.FULL_REGRESSION ?? null,
  SECURITY_RESULT: steps.SECURITY ?? null,
  SELF_HEAL_REPLAY: steps.SELF_HEAL_REPLAY ?? null,
  STEPS: steps,
  FAILURES: failures,
  REAL_MODEL_CALLS: 0,
  AUTO_MERGE: "GOVERNED_SELF_HEAL_POLICY_ONLY",
  TAG: stable ? TAG : null,
  PINNED_TAGS_UNCHANGED: tagsUnchanged,
  PINNED_TAGS: finalTags,
  GATE_LOG_SHA256: sha256(readFileSync(logPath)),
};
const manifestPath = join(outDir, `AUTOPILOT_V3_R1_CERTIFIED-${S}.json`);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

if (stable) {
  const existing = tagCommit(TAG);
  if (existing !== null && existing !== S) {
    log(`REFUSED: tag ${TAG} already points at ${existing}; a new certification needs a new decision.`);
    process.exit(1);
  }
  if (existing === null) {
    const message = [`AUTOPILOT_V3_R1_STABLE = YES (DEC-043 R1 exact-HEAD certification, V3 real-proof remediation)`, "", ...["CERTIFICATION_ID", "CERTIFIED_HEAD", "ATTESTATION_ID", "ATTESTATION_EXECUTION_MODE", "E2E_RUN_A", "E2E_RUN_B", "E2E_RUN_C", "E2E_RUN_D"].map((key) => `${key}: ${manifest[key]}`), `P5S: ${steps.P5S.result} (${steps.P5S.pass}/${steps.P5S.tests})`, `FULL_REGRESSION_RESULT: ${steps.FULL_REGRESSION.result} (${steps.FULL_REGRESSION.pass}/${steps.FULL_REGRESSION.tests})`, `SELF_HEAL_REPLAY: ${steps.SELF_HEAL_REPLAY.result} (${steps.SELF_HEAL_REPLAY.pass}/${steps.SELF_HEAL_REPLAY.tests})`, `SECURITY_RESULT: ${steps.SECURITY.result}`, `MANIFEST_SHA256: ${sha256(readFileSync(manifestPath))}`].join("\n");
    git("tag", "-a", TAG, S, "-m", message);
  }
  if (head() !== S) {
    log("STALE: HEAD moved while tagging.");
    process.exit(1);
  }
}

log("");
for (const key of ["CERTIFICATION_ID", "CERTIFIED_HEAD", "ATTESTATION_ID", "ATTESTATION_EXECUTION_MODE", "ATTESTATION_REVISION", "ATTESTATION_INTEGRITY", "ATTESTATION_AGE", "REUSE_REASON", "SAFE_REUSE_ALLOWED", "FRESH_ATTESTATION_BLOCKED_REASON", "E2E_RUN_A", "E2E_RUN_B", "E2E_RUN_C", "E2E_RUN_D", "AUTOPILOT_V3_R1_STABLE", "TAG"]) log(`${key} = ${manifest[key]}`);
for (const key of ["TAGS", "FROZEN_CORE", "FROZEN_V3_CORE", "FROZEN_V2_CORE", "P5S", "ENVIRONMENT_RECOVERY", "FOCUSED_DEC043", "PHASE5_TESTS", "FULL_REGRESSION", "SECURITY", "E2E", "SELF_HEAL_REPLAY", "ATTESTATION"]) log(`${key} = ${steps[key] ? `${steps[key].result}${steps[key].tests ? ` (${steps[key].pass}/${steps[key].tests})` : ""}` : "NOT_RUN"}`);
for (const failure of failures) log(`  - ${failure}`);
log(`Manifest: ${manifestPath}`);
if (stable) log(`Next (after the tag only): node scripts/bunty.mjs autopilot --as ${operator} --project PRJ-BUNTY --self-heal`);
process.exit(stable ? 0 : 1);
