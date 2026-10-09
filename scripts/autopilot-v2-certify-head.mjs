#!/usr/bin/env node
/**
 * AUTOPILOT V2 EXACT-HEAD CERTIFICATION GATE (DEC-041). The only way to claim AUTOPILOT_V2_STABLE. It runs the DEC-039
 * sequence against one resolved commit S with the V2 baseline; the V1 gate, the V1 tag and its manifest are untouched.
 *
 *   0. tags: bunty-autopilot-v1-stable still at its recorded commit; bunty-autopilot-v2-stable absent or already at S
 *   1. S = HEAD, tracked tree clean (runtime churn files excepted)   6. node scripts/autopilot-certify.mjs --v2 (RUN A/B/C/D)
 *   2. npm run build + every Phase 5 shard (p5a..p5l)                7. node scripts/self-dev.mjs attest --revision S (Docker)
 *   3. frozen core blobs at S equal AUTOPILOT_V2_BASELINE.json      8. HEAD still S and tree still clean, else STALE
 *   4. npm run check                                                 9. manifest + tag bunty-autopilot-v2-stable -> S
 *   5. npm run security
 *
 * Usage: node scripts/autopilot-v2-certify-head.mjs --as USR-...      (PowerShell, at least 2 GB free for Docker)
 * Evidence: artifacts/certification/AUTOPILOT_V2_CERTIFIED-<S>.json and artifacts/certification/gate-v2-<S>.log
 * Exit 0 only when S is certified and tagged.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TAG = "bunty-autopilot-v2-stable";
const V1_TAG = "bunty-autopilot-v1-stable";
const BASELINE_PATH = "docs/self-improvement/AUTOPILOT_V2_BASELINE.json";
const PROJECT_ID = "PRJ-PHASE1000";
const RUNTIME_CHURN = new Set([".bunty/CURRENT_STATE.json", ".bunty/RUN_HISTORY.json", "apps/web/next-env.d.ts"]);
const PHASE5_SHARDS = [
  "p5a-mission-foundation",
  "p5b-scope-authorization",
  "p5c-work-order-compiler",
  "p5d-mission-slicer",
  "p5e-autopilot",
  "p5f-project-runtime",
  "p5g-retry-gate",
  "p5h-environment-recovery",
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
];
const CERT_COUNTERS = ["UNEXPECTED_CURSOR_INTERVENTIONS", "UNEXPECTED_MANUAL_STEPS", "BLIND_MODEL_RETRIES", "DUPLICATE_WORK_ORDERS", "LOST_CHECKPOINTS", "STATE_DIVERGENCE", "CROSS_PROJECT_CONTAMINATION", "STALE_APPROVAL_REQUESTS"];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const outDir = join(repoRoot, "artifacts", "certification");

const asIndex = process.argv.indexOf("--as");
const operator = asIndex > 0 ? process.argv[asIndex + 1] : undefined;
if (!/^USR-[A-Z0-9]{10,}$/.test(operator ?? "")) {
  console.error("autopilot-v2-certify-head: --as USR-<ID> is required to name the human operator.");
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
const logPath = join(outDir, `gate-v2-${S}.log`);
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
      resolveRun({ name, exitCode: code, output, ...counts });
    });
  });
}

const steps = {};
const failures = [];
const record = (key, passed, detail) => {
  steps[key] = { result: passed ? "PASS" : "FAIL", ...detail };
  if (!passed) failures.push(`${key}: ${detail.reason ?? "failed"}`);
  return passed;
};

async function gate() {
  const startedAt = new Date().toISOString();
  log(`AUTOPILOT V2 exact-HEAD certification of ${S} by ${operator} at ${startedAt}`);
  const baselineFile = join(repoRoot, BASELINE_PATH);
  if (!record("BASELINE", existsSync(baselineFile), { path: BASELINE_PATH, reason: `${BASELINE_PATH} is missing` })) return { startedAt };
  const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  const v1At = tagCommit(V1_TAG);
  const v2At = tagCommit(TAG);
  const tagsOk = v1At === baseline.V1_CERTIFICATION.CERTIFIED_COMMIT && (v2At === null || v2At === S);
  if (!record("TAGS", tagsOk, { v1: v1At, v1Expected: baseline.V1_CERTIFICATION.CERTIFIED_COMMIT, v2: v2At, reason: `${V1_TAG} -> ${v1At ?? "absent"} (expected ${baseline.V1_CERTIFICATION.CERTIFIED_COMMIT}); ${TAG} -> ${v2At ?? "absent"}; a tag is never moved, a new certification needs a new decision` })) return { startedAt };
  const dirty = dirtyTracked();
  if (!record("CLEAN_TREE", dirty.length === 0, { dirty, reason: `tracked changes outside runtime churn: ${dirty.join(", ")}` })) return { startedAt };

  const build = await run("BUILD", "npm", ["run", "build"]);
  if (!record("BUILD", build.exitCode === 0, { reason: `exit ${build.exitCode}` })) return { startedAt };
  const certification = await import(pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "certification.js")).href);
  const drift = await certification.frozenCoreDrift(repoRoot, S, baseline.FROZEN_CORE_BLOBS);
  record("FROZEN_CORE", drift.length === 0, { files: Object.keys(baseline.FROZEN_CORE_BLOBS).length, drift, reason: `frozen core differs from the V2 baseline at ${S}: ${drift.map((item) => item.path).join(", ")}` });
  // The Phase 5 files share fixture repositories, so they run one at a time as in npm test and the attestation.
  const phase5 = await run("PHASE5", process.execPath, ["--test", "--test-concurrency=1", "--test-reporter=tap", ...PHASE5_SHARDS.map((name) => `dist/tests/${name}.test.js`)]);
  record("PHASE5_TESTS", phase5.exitCode === 0 && phase5.fail === 0 && phase5.tests > 0, { shards: PHASE5_SHARDS.length, tests: phase5.tests, pass: phase5.pass, fail: phase5.fail, reason: `exit ${phase5.exitCode}, ${phase5.fail} failing` });
  const check = await run("FULL_REGRESSION", "npm", ["run", "check"]);
  record("FULL_REGRESSION", check.exitCode === 0 && check.fail === 0 && check.tests > 0, { command: "npm run check", tests: check.tests, pass: check.pass, fail: check.fail, reason: `exit ${check.exitCode}, ${check.fail} failing` });
  const security = await run("SECURITY", "npm", ["run", "security"]);
  record("SECURITY", security.exitCode === 0, { command: "npm run security", reason: `exit ${security.exitCode}` });

  const certify = await run("E2E", process.execPath, ["scripts/autopilot-certify.mjs", "--v2"]);
  const certPath = join(outDir, "AUTOPILOT_V2_CERTIFICATION.json");
  const cert = existsSync(certPath) ? JSON.parse(readFileSync(certPath, "utf8")) : undefined;
  const runs = cert?.RUNS?.map((item) => ({ RUN: item.RUN, RESULT: item.RESULT, KILLS_FIRED: item.KILLS_FIRED, SCRIPTED_MODEL_CALLS: item.SCRIPTED_MODEL_CALLS })) ?? [];
  const countersZero = cert !== undefined && CERT_COUNTERS.every((key) => cert[key] === 0);
  const killsComplete = cert !== undefined && Array.isArray(cert.KILL_POINTS_PLANNED) && cert.KILL_POINTS_PLANNED.length > 0 && cert.KILL_POINTS_PLANNED.every((name) => cert.KILL_POINTS_FIRED.includes(name));
  const e2ePassed = certify.exitCode === 0 && runs.length === 4 && runs.every((item) => item.RESULT === "PASS") && countersZero && killsComplete && cert.LIVE_PRJ_BUNTY_STATE_UNTOUCHED === true && cert.REAL_MODEL_CALLS === 0;
  record("E2E", e2ePassed, { runs, countersZero, killsComplete, killPoints: cert?.KILL_POINTS_FIRED ?? [], evidenceSha256: cert ? sha256(readFileSync(certPath)) : null, reason: `exit ${certify.exitCode}, runs ${runs.map((item) => `${item.RUN}=${item.RESULT}`).join(" ")}, counters zero ${countersZero}, every kill point fired ${killsComplete}` });

  if (failures.length > 0) {
    log("\nAttestation skipped: an earlier step failed, so S cannot be certified.");
    return { startedAt, runs };
  }
  const attest = await run("ATTESTATION", process.execPath, ["scripts/self-dev.mjs", "attest", "--as", operator, "--project", PROJECT_ID, "--revision", S], { BUNTY_AUTH_MODE: "development" });
  const executor = await import(pathToFileURL(join(repoRoot, "dist", "services", "engineering-executor", "src", "index.js")).href);
  const selfDev = await import(pathToFileURL(join(repoRoot, "dist", "services", "self-development", "src", "index.js")).href);
  const project = executor.engineeringProjects(repoRoot).find((item) => item.id === PROJECT_ID);
  const sandbox = await executor.detectTestSandbox(repoRoot, project);
  const verified = await selfDev.verifyAttestation({ root: repoRoot, project, revision: S, identity: await selfDev.sandboxIdentity(project, sandbox) });
  const attestation = verified.attestation;
  const attested = attest.exitCode === 0 && verified.valid && attestation?.revision === S && attestation?.status === "PASS";
  record("ATTESTATION", attested, {
    attestationId: attestation?.attestationId ?? null,
    revision: attestation?.revision ?? null,
    totals: attestation?.totals ?? null,
    bodySha256: attestation?.bodySha256 ?? null,
    issues: verified.issues,
    reason: `exit ${attest.exitCode}, valid ${verified.valid}, ${verified.issues.map((issue) => issue.code).join(", ")}`,
  });
  return { startedAt, runs, attestation };
}

const { startedAt, runs = [], attestation } = await gate();
const finalHead = head();
const finalDirty = dirtyTracked();
const stale = finalHead !== S || finalDirty.length > 0;
if (stale) failures.push(`STALE: HEAD ${finalHead} vs certified ${S}; dirty ${finalDirty.join(", ") || "none"}`);
const stable = failures.length === 0;
const certificationId = `CERT-AV2-${S.slice(0, 12).toUpperCase()}-${sha256(startedAt).slice(0, 8).toUpperCase()}`;
const runResult = (name) => runs.find((item) => item.RUN === name)?.RESULT ?? "NOT_RUN";
const manifest = {
  CERTIFICATION: "AUTOPILOT_V2_EXACT_HEAD",
  DECISION: "DEC-041",
  CERTIFICATION_ID: certificationId,
  CERTIFIED_HEAD: S,
  OPERATOR: operator,
  STARTED_AT: startedAt,
  FINISHED_AT: new Date().toISOString(),
  AUTOPILOT_V2_STABLE: stable ? "YES" : "NO",
  STALE: stale,
  BASELINE: BASELINE_PATH,
  BASELINE_SHA256: existsSync(join(repoRoot, BASELINE_PATH)) ? sha256(readFileSync(join(repoRoot, BASELINE_PATH))) : null,
  BASELINE_REVISION: existsSync(join(repoRoot, BASELINE_PATH)) ? (JSON.parse(readFileSync(join(repoRoot, BASELINE_PATH), "utf8")).REVISION ?? null) : null,
  BASELINE_DECISION: existsSync(join(repoRoot, BASELINE_PATH)) ? (JSON.parse(readFileSync(join(repoRoot, BASELINE_PATH), "utf8")).DECISION ?? null) : null,
  ATTESTATION_ID: attestation?.attestationId ?? null,
  E2E_RUN_A: runResult("RUN_A"),
  E2E_RUN_B: runResult("RUN_B"),
  E2E_RUN_C: runResult("RUN_C"),
  E2E_RUN_D: runResult("RUN_D"),
  FROZEN_CORE: steps.FROZEN_CORE ?? null,
  PHASE5_TESTS: steps.PHASE5_TESTS ?? null,
  FULL_REGRESSION_RESULT: steps.FULL_REGRESSION ?? null,
  SECURITY_RESULT: steps.SECURITY ?? null,
  STEPS: steps,
  FAILURES: failures,
  REAL_MODEL_CALLS: 0,
  AUTO_MERGE: false,
  TAG: stable ? TAG : null,
  V1_TAG_UNCHANGED: steps.TAGS?.result === "PASS",
  GATE_LOG_SHA256: sha256(readFileSync(logPath)),
};
const manifestPath = join(outDir, `AUTOPILOT_V2_CERTIFIED-${S}.json`);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

if (stable) {
  const existing = tagCommit(TAG);
  if (existing !== null && existing !== S) {
    log(`REFUSED: tag ${TAG} already points at ${existing}; a new certification needs a new decision.`);
    process.exit(1);
  }
  if (existing === null) {
    const message = [`AUTOPILOT_V2_STABLE = YES (DEC-041 exact-HEAD certification)`, "", ...["CERTIFICATION_ID", "CERTIFIED_HEAD", "ATTESTATION_ID", "E2E_RUN_A", "E2E_RUN_B", "E2E_RUN_C", "E2E_RUN_D"].map((key) => `${key}: ${manifest[key]}`), `FULL_REGRESSION_RESULT: ${steps.FULL_REGRESSION.result} (${steps.FULL_REGRESSION.pass}/${steps.FULL_REGRESSION.tests})`, `SECURITY_RESULT: ${steps.SECURITY.result}`, `MANIFEST_SHA256: ${sha256(readFileSync(manifestPath))}`].join("\n");
    git("tag", "-a", TAG, S, "-m", message);
  }
  if (head() !== S) {
    log("STALE: HEAD moved while tagging.");
    process.exit(1);
  }
}

log("");
for (const key of ["CERTIFICATION_ID", "CERTIFIED_HEAD", "ATTESTATION_ID", "E2E_RUN_A", "E2E_RUN_B", "E2E_RUN_C", "E2E_RUN_D", "AUTOPILOT_V2_STABLE", "TAG"]) log(`${key} = ${manifest[key]}`);
for (const key of ["TAGS", "FROZEN_CORE", "PHASE5_TESTS", "FULL_REGRESSION", "SECURITY", "E2E", "ATTESTATION"]) log(`${key} = ${steps[key] ? `${steps[key].result}${steps[key].tests ? ` (${steps[key].pass}/${steps[key].tests})` : ""}` : "NOT_RUN"}`);
for (const failure of failures) log(`  - ${failure}`);
log(`Manifest: ${manifestPath}`);
process.exit(stable ? 0 : 1);
