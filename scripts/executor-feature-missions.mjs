import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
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
const featureCommand =
  "Improve one backed record page so it shows a human-readable summary while keeping technical details available. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";
const vagueCommand = "Make everything much better.";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

const repoBefore = { head: git("rev-parse", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), status: git("status", "--porcelain") };
if (repoBefore.status) console.warn(`Note: ${repoBefore.status.split("\n").length} uncommitted change(s) exist; missions only see the committed HEAD ${repoBefore.head.slice(0, 10)}.`);

let repository;
if (env.DATABASE_URL) {
  try {
    repository = (await MissionRepository.connect(env.DATABASE_URL)).repository;
  } catch (error) {
    console.warn(`PostgreSQL unavailable (${error.message}); feature missions will not be persisted.`);
  }
}

async function persist(mission) {
  try {
    await repository?.save(toMissionRunRow(mission));
  } catch (error) {
    console.warn(`Persistence failed (${error.message}); continuing without saving this update.`);
  }
}

async function runMission(label, command) {
  const submitted = submitMissionCommand({ command, projectId, requestedMode: "EXECUTE" }, root, new Date().toISOString(), { missionNonce: randomBytes(4).toString("hex").toUpperCase() });
  let mission = applyMissionAction(submitted, { action: "APPROVE", runId: submitted.mission.runId, approvalId: submitted.currentApproval.id, projectId });
  await persist(mission);
  const input = buildExecutorInput(mission, root);
  const project = resolveEngineeringProject(projectId, input.principal, root);
  const sandbox = await detectTestSandbox(root, project);
  console.log(`[${label}] ${mission.mission.runId} "${mission.understanding.title}" on HEAD ${repoBefore.head.slice(0, 10)} (${sandbox.isolation})`);
  const stages = [];
  const result = await runEngineeringMission(input, {
    modelFactory: () => createCodingModelAdapter(env),
    sandbox,
    budgetLimits: budgetLimitsFromEnv(env),
    missionHistory: "RECORD_ONLY",
    onEvent: async (event) => {
      stages.push(`${event.sequence}. ${event.stage} ${event.state}: ${event.detail}`);
      console.log(`  [${label}] ${event.stage} ${event.state} — ${event.detail.slice(0, 180)}`);
      mission = recordExecutorEvent(mission, event);
      await persist(mission);
    },
  });
  mission = completeMissionExecution(mission, result);
  await persist(mission);
  return {
    label,
    command,
    projectId,
    runId: mission.mission.runId,
    title: mission.understanding.title,
    status: mission.mission.status,
    missionOutcomeVerified: mission.mission.missionOutcomeVerified,
    classification: result.classification ?? null,
    history: result.history ?? null,
    acceptanceCriteria: result.acceptanceCriteria ?? [],
    tasks: result.tasks ?? [],
    changeBudget: result.changeBudget ?? null,
    errors: result.errors ?? [],
    plan: result.plan ?? null,
    problemFound: result.problemFound,
    filesChanged: result.filesChanged,
    diff: result.diff,
    tests: [...(result.reproduction ? [result.reproduction] : []), ...result.testsRun].map((test) => ({ id: test.testId, label: test.label, command: test.command, exitCode: test.exitCode, timedOut: test.timedOut, durationMs: test.durationMs, tests: test.tests, pass: test.pass, fail: test.fail, failingTests: test.failingTests, isolation: test.isolation })),
    evidenceTypes: [...new Set(result.evidence.map((item) => item.type))],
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
if (!only || only === "vague") missions.push(await runMission("vague-request", vagueCommand));
if (!only || only === "feature") missions.push(await runMission("record-summary-enhancement", featureCommand));
await repository?.close();

const repoAfter = { head: git("rev-parse", "HEAD"), branch: git("rev-parse", "--abbrev-ref", "HEAD"), status: git("status", "--porcelain") };
const vague = missions.find((item) => item.label === "vague-request");
const feature = missions.find((item) => item.label === "record-summary-enhancement");
const isTest = (path) => /^tests\/[a-z0-9._-]+\.test\.ts$/i.test(path);
const acceptance = {
  authoritativeBranchUntouched: repoAfter.head === repoBefore.head && repoAfter.branch === repoBefore.branch && repoAfter.status === repoBefore.status,
  ...(vague
    ? {
        vagueNeedsClarification: vague.status === "NEEDS_CLARIFICATION",
        vagueNoModelCall: vague.budget.modelCalls === 0,
        vagueNoChange: vague.filesChanged.length === 0 && vague.diff.trim() === "",
        vagueNotVerified: vague.missionOutcomeVerified === false,
      }
    : {}),
  ...(feature
    ? {
        featureClassifiedEnhancement: feature.classification?.type === "ENHANCEMENT" && feature.classification?.flow === "BOUNDED_CHANGE",
        featureAcceptanceCriteriaCreated: feature.acceptanceCriteria.filter((item) => item.verification === "NAMED_TEST").length >= 2,
        featureCurrentBehaviourCaptured: feature.evidenceTypes.includes("BASELINE") && feature.tests[0]?.command === "npm test" && (feature.tests[0]?.tests ?? 0) > 100,
        featureBoundedPatch: Boolean(feature.changeBudget) && feature.changeBudget.actualFiles <= feature.changeBudget.maxFiles && feature.changeBudget.actualChangedLines <= feature.changeBudget.maxChangedLines && !feature.changeBudget.stopReason,
        featureTestAddedOrUpdated: feature.filesChanged.some((file) => isTest(file.path)),
        featureImplementationChanged: feature.filesChanged.some((file) => !isTest(file.path)),
        featureFocusedTestsPass: feature.tests.some((test) => test.label.startsWith("Verifier: acceptance tests") && test.exitCode === 0 && (test.tests ?? 0) > 0),
        featureRegressionPasses: feature.tests.some((test) => test.label.startsWith("Verifier: full regression") && test.exitCode === 0 && test.fail === 0 && (test.tests ?? 0) >= (feature.tests[0]?.tests ?? 0)),
        featureCriteriaVerified: feature.acceptanceCriteria.length > 0 && feature.acceptanceCriteria.every((item) => item.status === "MET"),
        featureVerifierVerified: feature.verifier?.verdict === "VERIFIED" && feature.verifier?.claim === "FEATURE_IMPLEMENTED",
        featureMissionOutcomeVerified: feature.status === "VERIFIED" && feature.missionOutcomeVerified === true,
        featureNoProtectedOrOutOfScopeFiles: feature.verifier?.checks?.find((check) => check.name === "Diff stays inside the approved feature scope")?.passed === true,
      }
    : {}),
  noDeniedModelToolRequests: missions.every((item) => item.deniedModelRequests.length === 0),
};

const out = join(root, "artifacts", "executor");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "feature-missions.json"), `${JSON.stringify({ generatedAt: new Date().toISOString(), persisted: Boolean(repository), repoBefore: { head: repoBefore.head, branch: repoBefore.branch }, acceptance, missions }, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      acceptance,
      missions: missions.map((item) => ({
        label: item.label,
        runId: item.runId,
        status: item.status,
        type: item.classification?.type,
        criteria: item.acceptanceCriteria.map((criterion) => `${criterion.id} ${criterion.status}: ${criterion.description}`),
        files: item.filesChanged.map((file) => file.path),
        changeBudget: item.changeBudget,
        modelCalls: item.budget.modelCalls,
        costUsd: item.budget.costUsd,
        elapsedMs: item.budget.elapsedMs,
        error: item.error,
      })),
    },
    null,
    2,
  ),
);
for (const [name, passed] of Object.entries(acceptance)) assert.equal(passed, true, `feature-mission acceptance failed: ${name}`);
console.log("BUNTY feature missions PASS");
