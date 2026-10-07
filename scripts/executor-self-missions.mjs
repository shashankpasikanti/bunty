import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MissionRepository } from "../dist/packages/database/src/index.js";
import { createCodingModelAdapter, loadModelEnv } from "../dist/intelligence/models/src/index.js";
import { applyMissionAction, buildExecutorInput, completeMissionExecution, recordExecutorEvent, submitMissionCommand, toMissionRunRow } from "../dist/packages/ui/src/index.js";
import { budgetLimitsFromEnv, detectTestSandbox, resolveEngineeringProject, runEngineeringMission } from "../dist/services/engineering-executor/src/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const projectId = "PRJ-PHASE1000";
const env = loadModelEnv(root);
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
const command =
  "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

const repoBefore = { head: git("rev-parse", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), status: git("status", "--porcelain") };
if (repoBefore.status) console.warn(`Note: ${repoBefore.status.split("\n").length} uncommitted change(s) exist; missions only see the committed HEAD ${repoBefore.head.slice(0, 10)}.`);

let repository;
if (env.DATABASE_URL) {
  try {
    repository = (await MissionRepository.connect(env.DATABASE_URL)).repository;
  } catch (error) {
    console.warn(`PostgreSQL unavailable (${error.message}); self missions will not be persisted.`);
  }
}

function seedDefectCommit() {
  const seedPath = join(root, "artifacts", "executor", "seeds", `self-defect-${randomBytes(3).toString("hex")}`);
  mkdirSync(dirname(seedPath), { recursive: true });
  git("worktree", "add", "-q", "--detach", seedPath, repoBefore.head);
  try {
    const target = join(seedPath, "packages", "context", "src", "index.ts");
    const source = readFileSync(target, "utf8");
    const injected = source.replace(/(case "INTERNAL":\r?\n)\s+return "AUTHORIZED_INTERNAL";\r?\n/, "$1");
    assert.notEqual(injected, source, "defect seed did not apply");
    writeFileSync(target, injected);
    execFileSync("git", ["-c", "user.name=BUNTY Seed", "-c", "user.email=bunty-seed@localhost", "-c", "commit.gpgsign=false", "commit", "-q", "-am", "Seed: switch fallthrough in classifyTrustLevel (self-mission fixture)"], { cwd: seedPath });
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: seedPath, encoding: "utf8" }).trim();
  } finally {
    git("worktree", "remove", "--force", seedPath);
    if (existsSync(seedPath)) rmSync(seedPath, { recursive: true, force: true });
  }
}

async function runMission(label, baseCommit) {
  const submitted = submitMissionCommand({ command, projectId, requestedMode: "EXECUTE" }, root, new Date().toISOString(), { missionNonce: randomBytes(4).toString("hex").toUpperCase() });
  let mission = applyMissionAction(submitted, { action: "APPROVE", runId: submitted.mission.runId, approvalId: submitted.currentApproval.id, projectId });
  await repository?.save(toMissionRunRow(mission));
  const input = buildExecutorInput(mission, root);
  const project = resolveEngineeringProject(projectId, input.principal, root);
  const sandbox = await detectTestSandbox(root, project);
  console.log(`[${label}] ${mission.mission.runId} on ${baseCommit ? `seeded commit ${baseCommit.slice(0, 10)}` : `HEAD ${repoBefore.head.slice(0, 10)}`} (${sandbox.isolation})`);
  const stages = [];
  const result = await runEngineeringMission(input, {
    modelFactory: () => createCodingModelAdapter(env),
    sandbox,
    budgetLimits: budgetLimitsFromEnv(env),
    missionHistory: "RECORD_ONLY",
    ...(baseCommit ? { baseCommit } : {}),
    onEvent: async (event) => {
      stages.push(`${event.sequence}. ${event.stage} ${event.state}: ${event.detail}`);
      console.log(`  [${label}] ${event.stage} ${event.state} — ${event.detail.slice(0, 160)}`);
      mission = recordExecutorEvent(mission, event);
      await repository?.save(toMissionRunRow(mission));
    },
  });
  mission = completeMissionExecution(mission, result);
  await repository?.save(toMissionRunRow(mission));
  return {
    label,
    projectId,
    projectName: mission.understanding.project.name,
    runId: mission.mission.runId,
    approvalId: mission.currentApproval?.id,
    status: mission.mission.status,
    missionOutcomeVerified: mission.mission.missionOutcomeVerified,
    problemFound: result.problemFound,
    rootCause: result.rootCause ?? null,
    filesChanged: result.filesChanged,
    diff: result.diff,
    tests: [...(result.reproduction ? [result.reproduction] : []), ...result.testsRun].map((test) => ({ id: test.testId, label: test.label, command: test.command, exitCode: test.exitCode, timedOut: test.timedOut, durationMs: test.durationMs, tests: test.tests, pass: test.pass, fail: test.fail, failingTests: test.failingTests, isolation: test.isolation })),
    verifier: result.verifier ?? null,
    budget: result.budget,
    model: result.model ?? null,
    branch: result.workspace?.branch ?? null,
    sourceCommit: result.workspace?.sourceCommit ?? null,
    remainingRisk: result.remainingRisk,
    deniedModelRequests: result.deniedModelRequests,
    deniedTools: result.tools.filter((tool) => !tool.allowed),
    stages,
    error: result.error ?? null,
  };
}

const missions = [];
if (!only || only === "clean") missions.push(await runMission("clean-head"));
if (!only || only === "defect") missions.push(await runMission("seeded-defect", seedDefectCommit()));
await repository?.close();

const repoAfter = { head: git("rev-parse", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), status: git("status", "--porcelain") };
const clean = missions.find((item) => item.label === "clean-head");
const defect = missions.find((item) => item.label === "seeded-defect");
const acceptance = {
  authoritativeBranchUntouched: repoAfter.head === repoBefore.head && repoAfter.branch === repoBefore.branch && repoAfter.status === repoBefore.status,
  ranBuntyNpmTestSuite: missions.every((item) => item.tests[0]?.command === "npm test" && (item.tests[0]?.tests ?? 0) > 0),
  fullSuitePassedAfterwards: missions.every((item) => item.tests.some((test) => test.command === "npm test" && test.exitCode === 0 && (test.tests ?? 0) > 100)),
  ...(clean
    ? {
        cleanNoDefectFound: clean.status === "NO_DEFECT_FOUND",
        cleanNoChange: clean.filesChanged.length === 0 && clean.diff.trim() === "",
        cleanNoModelCall: clean.budget.modelCalls === 0,
      }
    : {}),
  ...(defect
    ? {
        defectReproduced: defect.tests[0]?.exitCode !== 0 && (defect.tests[0]?.fail ?? 0) > 0,
        defectVerified: defect.status === "VERIFIED" && defect.missionOutcomeVerified === true,
        defectFixInContextModule: defect.filesChanged.length === 1 && defect.filesChanged[0]?.path === "packages/context/src/index.ts",
        defectFocusedRunUsedBuild: defect.tests.some((test) => test.command.startsWith("npm run build && node --test")),
        defectRegressionPasses: defect.tests.some((test) => test.label.startsWith("Verifier: full regression") && test.exitCode === 0 && test.fail === 0),
        defectWithinBudget: !defect.budget.exhausted,
      }
    : {}),
  noDeniedModelToolRequests: missions.every((item) => item.deniedModelRequests.length === 0),
};

const out = join(root, "artifacts", "executor");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "self-missions.json"), `${JSON.stringify({ generatedAt: new Date().toISOString(), persisted: Boolean(repository), repoBefore: { head: repoBefore.head, branch: repoBefore.branch }, acceptance, missions }, null, 2)}\n`);
console.log(JSON.stringify({ acceptance, missions: missions.map((item) => ({ label: item.label, runId: item.runId, status: item.status, files: item.filesChanged.map((file) => file.path), modelCalls: item.budget.modelCalls, costUsd: item.budget.costUsd, elapsedMs: item.budget.elapsedMs })) }, null, 2));
for (const [name, passed] of Object.entries(acceptance)) assert.equal(passed, true, `self-mission acceptance failed: ${name}`);
console.log("BUNTY self missions PASS");
