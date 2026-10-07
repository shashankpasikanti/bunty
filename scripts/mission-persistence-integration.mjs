import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MissionRepository } from "../dist/packages/database/src/index.js";
import { loadModelEnv, ScriptedModelAdapter } from "../dist/intelligence/models/src/index.js";
import {
  applyMissionAction,
  buildExecutorInput,
  completeMissionExecution,
  recordExecutorEvent,
  recoverInterruptedMission,
  submitMissionCommand,
  toMissionRunRow,
} from "../dist/packages/ui/src/index.js";
import { LocalProcessTestSandbox, removeRunWorktree, resolveEngineeringProject, runEngineeringMission } from "../dist/services/engineering-executor/src/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = loadModelEnv(root);
if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not configured. Run `npm run db:up` with a local .env first.");
const command = "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result.";
const goodFix = JSON.stringify({
  rootCause: { summary: "toCents truncates the floating-point product.", affectedFiles: ["src/money.js"], reasoning: "19.99 * 100 is 1998.999…", confidence: 0.9 },
  edits: [{ file: "src/money.js", search: "return Math.trunc(amount * 100);", replace: "return Math.round(amount * 100);", reason: "Round to the nearest cent." }],
});

function approve(mission) {
  return applyMissionAction(mission, { action: "APPROVE", runId: mission.mission.runId, approvalId: mission.currentApproval.id, projectId: mission.contract.projectId });
}

const checks = {};
const first = await MissionRepository.connect(env.DATABASE_URL);
checks.migrationsApplied = first.migrations;
const repo = first.repository;

// Completed executor mission persisted with full lineage.
let completed = approve(submitMissionCommand({ command, projectId: "PRJ-FIXTUREDEFECT" }, root, new Date().toISOString(), { missionNonce: randomBytes(4).toString("hex").toUpperCase() }));
await repo.save(toMissionRunRow(completed));
const result = await runEngineeringMission(buildExecutorInput(completed, root), {
  model: new ScriptedModelAdapter([goodFix]),
  sandbox: new LocalProcessTestSandbox(),
  writeEvidenceFile: false,
  missionHistory: "RECORD_ONLY",
  onEvent: async (event) => {
    completed = recordExecutorEvent(completed, event);
    await repo.save(toMissionRunRow(completed));
  },
});
completed = completeMissionExecution(completed, result);
await repo.save(toMissionRunRow(completed));

// Interrupted mission: server "dies" mid-patch.
let interrupted = approve(submitMissionCommand({ command, projectId: "PRJ-FIXTUREDEFECT" }, root, new Date().toISOString(), { missionNonce: randomBytes(4).toString("hex").toUpperCase() }));
const runKey = interrupted.mission.runId;
for (const [sequence, stage, state] of [[1, "INSPECTING_REPOSITORY", "RUNNING"], [2, "INSPECTING_REPOSITORY", "PASSED"], [3, "REPRODUCING_PROBLEM", "PASSED"], [4, "ANALYZING_ROOT_CAUSE", "PASSED"], [5, "APPLYING_PATCH", "RUNNING"]]) {
  interrupted = recordExecutorEvent(interrupted, { sequence, stage, state, detail: `${stage} ${state}`, timestamp: new Date().toISOString(), taskId: interrupted.stages.find((item) => item.taskId)?.taskId ?? "TASK-UNKNOWN0001", refs: [] });
}
await repo.save(toMissionRunRow(interrupted));
await repo.close();

// Simulated restart: new connection, recovery pass.
const second = await MissionRepository.connect(env.DATABASE_URL);
const reopened = second.repository;
const executing = await reopened.listByStatus(["EXECUTING"]);
checks.interruptedFoundAfterRestart = executing.some((mission) => mission.mission.runId === runKey);
for (const mission of executing) await reopened.save(toMissionRunRow(recoverInterruptedMission(mission)));
const recovered = await reopened.load(runKey);
const reloaded = await reopened.load(completed.mission.runId);
checks.recoveredStatus = recovered.mission.status;
checks.recoveredNotVerified = recovered.mission.missionOutcomeVerified === false;
checks.completedStatus = reloaded.mission.status;
checks.completedOutcomeVerified = reloaded.mission.missionOutcomeVerified;
checks.completedFilesChanged = reloaded.execution.result.filesChanged.map((file) => file.path);
checks.completedVerifier = reloaded.execution.result.verifier.verdict;
checks.lineageCompleted = await reopened.lineage(completed.mission.runId);
checks.lineageInterrupted = await reopened.lineage(runKey);
checks.recordLookup = await reopened.findRunIdByRecordId(reloaded.execution.result.filesChanged[0].fileId);
checks.latestRunId = (await reopened.latest())?.mission.runId;
await reopened.close();

assert.equal(checks.interruptedFoundAfterRestart, true);
assert.equal(checks.recoveredStatus, "REQUIRES_REVIEW");
assert.equal(checks.recoveredNotVerified, true);
assert.equal(checks.completedStatus, "VERIFIED");
assert.equal(checks.completedOutcomeVerified, true);
assert.deepEqual(checks.completedFilesChanged, ["src/money.js"]);
assert.equal(checks.completedVerifier, "VERIFIED");
assert.ok(checks.lineageCompleted.tasks >= 6 && checks.lineageCompleted.events >= 12 && checks.lineageCompleted.approvals === 1 && checks.lineageCompleted.results === 1, JSON.stringify(checks.lineageCompleted));
assert.ok(checks.lineageInterrupted.results === 0 && checks.lineageInterrupted.events >= 5);
assert.equal(checks.recordLookup, completed.mission.runId);

for (const runId of [completed.mission.runId, runKey]) {
  await removeRunWorktree(resolveEngineeringProject("PRJ-FIXTUREDEFECT", buildExecutorInput(completed, root).principal, root), runId, root).catch(() => undefined);
}

const out = join(root, "artifacts", "executor");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "mission-persistence-integration.json"), `${JSON.stringify({ generatedAt: new Date().toISOString(), database: "postgres (local docker, 127.0.0.1)", checks }, null, 2)}\n`);
console.log(JSON.stringify({ status: "PASSED", checks }, null, 2));
