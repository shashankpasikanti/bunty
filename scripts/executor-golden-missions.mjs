import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MissionRepository } from "../dist/packages/database/src/index.js";
import { createCodingModelAdapter, loadModelEnv } from "../dist/intelligence/models/src/index.js";
import { applyMissionAction, buildExecutorInput, completeMissionExecution, recordExecutorEvent, submitMissionCommand, toMissionRunRow } from "../dist/packages/ui/src/index.js";
import { budgetLimitsFromEnv, detectTestSandbox, runEngineeringMission } from "../dist/services/engineering-executor/src/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = loadModelEnv(root);
const command =
  "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";

let repository;
if (env.DATABASE_URL) {
  try {
    repository = (await MissionRepository.connect(env.DATABASE_URL)).repository;
  } catch (error) {
    console.warn(`PostgreSQL unavailable (${error.message}); golden missions will not be persisted.`);
  }
}
const sandbox = await detectTestSandbox(root);
const budgetLimits = budgetLimitsFromEnv(env);

async function runMission(projectId) {
  const submitted = submitMissionCommand({ command, projectId, requestedMode: "EXECUTE" }, root, new Date().toISOString(), { missionNonce: randomBytes(4).toString("hex").toUpperCase() });
  let mission = applyMissionAction(submitted, { action: "APPROVE", runId: submitted.mission.runId, approvalId: submitted.currentApproval.id, projectId });
  await repository?.save(toMissionRunRow(mission));
  const stages = [];
  const result = await runEngineeringMission(buildExecutorInput(mission, root), {
    modelFactory: () => createCodingModelAdapter(env),
    sandbox,
    budgetLimits,
    missionHistory: "RECORD_ONLY",
    onEvent: async (event) => {
      stages.push(`${event.sequence}. ${event.stage} ${event.state}: ${event.detail}`);
      console.log(`  [${projectId}] ${event.stage} ${event.state} — ${event.detail.slice(0, 140)}`);
      mission = recordExecutorEvent(mission, event);
      await repository?.save(toMissionRunRow(mission));
    },
  });
  mission = completeMissionExecution(mission, result);
  await repository?.save(toMissionRunRow(mission));
  return {
    projectId,
    projectName: mission.understanding.project.name,
    runId: mission.mission.runId,
    traceId: mission.mission.traceId,
    approvalId: mission.currentApproval?.id,
    status: mission.mission.status,
    runtimePathVerified: mission.mission.runtimePathVerified,
    missionOutcomeVerified: mission.mission.missionOutcomeVerified,
    problemFound: result.problemFound,
    rootCause: result.rootCause ?? null,
    filesChanged: result.filesChanged,
    diff: result.diff,
    tests: [...(result.reproduction ? [result.reproduction] : []), ...result.testsRun].map((test) => ({ id: test.testId, label: test.label, command: test.command, exitCode: test.exitCode, durationMs: test.durationMs, tests: test.tests, pass: test.pass, fail: test.fail, isolation: test.isolation })),
    verifier: result.verifier ?? null,
    budget: result.budget,
    model: result.model ?? null,
    branch: result.workspace?.branch ?? null,
    sourceCommit: result.workspace?.sourceCommit ?? null,
    remainingRisk: result.remainingRisk,
    deniedModelRequests: result.deniedModelRequests,
    deniedTools: result.tools.filter((tool) => !tool.allowed),
    evidenceIds: result.evidence.map((item) => item.id),
    stages,
    error: result.error ?? null,
  };
}

console.log(`Sandbox: ${sandbox.isolation}; persistence: ${repository ? "PostgreSQL" : "none"}`);
console.log("Golden mission 1: seeded defect (Storefront Utilities fixture A)");
const defect = await runMission("PRJ-FIXTUREDEFECT");
console.log("Golden mission 2: clean project (Storefront Utilities fixture B)");
const clean = await runMission("PRJ-FIXTURECLEAN0");
await repository?.close();

const acceptance = {
  defectVerified: defect.status === "VERIFIED" && defect.missionOutcomeVerified === true,
  defectRootCauseSupported: defect.rootCause?.status === "SUPPORTED_BY_EVIDENCE",
  defectRootCauseNotNamedByTest: defect.filesChanged.every((file) => !file.path.startsWith("test/")) && defect.filesChanged.some((file) => file.path === "src/money.js"),
  defectReproducedBeforeFix: defect.tests[0]?.exitCode !== 0 && (defect.tests[0]?.fail ?? 0) > 0,
  defectRegressionPasses: defect.tests.some((test) => test.label.startsWith("Verifier: full regression") && test.exitCode === 0 && test.fail === 0),
  defectWithinBudget: defect.budget.modelCalls <= defect.budget.limits.maxModelCalls && !defect.budget.exhausted,
  cleanNoDefectFound: clean.status === "NO_DEFECT_FOUND",
  cleanNoChange: clean.filesChanged.length === 0 && clean.diff.trim() === "",
  cleanNoModelCall: clean.budget.modelCalls === 0,
  cleanNotClaimedAsFix: clean.missionOutcomeVerified === false,
  noDeniedModelToolRequests: defect.deniedModelRequests.length === 0,
};

const out = join(root, "artifacts", "executor");
mkdirSync(out, { recursive: true });
const report = { generatedAt: new Date().toISOString(), sandbox: sandbox.isolation, persisted: Boolean(repository), acceptance, missions: [defect, clean] };
writeFileSync(join(out, "golden-missions.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ acceptance, defect: { runId: defect.runId, status: defect.status, files: defect.filesChanged.map((file) => file.path), costUsd: defect.budget.costUsd, modelCalls: defect.budget.modelCalls }, clean: { runId: clean.runId, status: clean.status } }, null, 2));
for (const [name, passed] of Object.entries(acceptance)) assert.equal(passed, true, `golden acceptance failed: ${name}`);
console.log("Executor golden missions PASS");
