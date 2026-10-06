import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BuntyCore, createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import { SandboxAdapter } from "../dist/services/sandbox/src/sandbox-adapter.js";
import { ModelRegistry } from "../dist/intelligence/models/src/index.js";
import { applyMissionAction, submitMissionCommand } from "../dist/packages/ui/src/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const artifactRoot = join(root, "artifacts");
const evidenceDir = join(artifactRoot, "evidence");
const sandboxRoot = join(artifactRoot, "sandboxes");
mkdirSync(evidenceDir, { recursive: true });
mkdirSync(sandboxRoot, { recursive: true });

const principal = createDevelopmentPrincipal();
const snapshot = new BuntyCore().submitCommand({
  command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
  principal,
  requestedProjectId: "PRJ-PHASE1000",
});
const sandbox = new SandboxAdapter(sandboxRoot).createWorkspace(snapshot.run.id);
const modelRoute = new ModelRegistry().route({ operation: "planning", risk: "LOW" });

const evidence = {
  generatedAt: new Date().toISOString(),
  snapshot,
  sandbox,
  modelRoute,
  acceptance: {
    commandCreatesGoal: snapshot.goal.id.startsWith("GOAL-"),
    contextCreatesCtx: snapshot.context.id.startsWith("CTX-"),
    plannerCreatesTaskGraph: snapshot.tasks.length >= 6,
    runTaskTraceEventsExist:
      snapshot.run.id.startsWith("RUN-") &&
      snapshot.run.traceId.startsWith("TRACE-") &&
      snapshot.processEvents.every((event) => event.id.startsWith("EVT-")),
    evidenceBundleExists: snapshot.evidence.length >= 9,
    noCriticalSecurityDefect: snapshot.securityFindings.length === 0,
    verifierPassed: snapshot.verifierResult === "PASSED",
    rollbackCleanupRecorded: snapshot.evidence.some((item) => item.type === "ROLLBACK"),
  },
};

const path = join(evidenceDir, "phase-1-golden-mission.json");
writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(`Golden mission evidence written to ${path}`);

const missionUxCommand =
  "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";
const stageState = (result, label) => result.stages.find((stage) => stage.label === label)?.state;
const pending = submitMissionCommand({ command: missionUxCommand, projectId: "PRJ-PHASE1000", requestedMode: "EXECUTE" }, root);
const approval = pending.currentApproval;
const approved = approval
  ? applyMissionAction(pending, { runId: pending.mission.runId, approvalId: approval.id, action: "APPROVE", projectId: "PRJ-PHASE1000" })
  : undefined;
const replayChecks = {
  titleIsSummary: pending.understanding.title !== missionUxCommand && pending.understanding.title.length <= 80,
  riskIsReversibleWrite: pending.understanding.riskCategory === "REVERSIBLE_WRITE" && pending.understanding.risk === "MEDIUM",
  negativeConstraintsAreRestrictions: pending.understanding.restrictedActions.length >= 4,
  understandingPassed: stageState(pending, "Understanding") === "PASSED",
  planningPassed: stageState(pending, "Planning") === "PASSED",
  approvalRequired: pending.mission.status === "WAITING_FOR_APPROVAL" && approval?.state === "REQUESTED",
  noCodeChangeBeforeApproval: !pending.snapshot.evidence.some((item) => item.type === "CODE_CHANGE"),
  approvalGranted: approved?.currentApproval?.state === "GRANTED" && approved.currentApproval.id === approval?.id,
  runtimeResumedSameRun: approved?.mission.runId === pending.mission.runId && approved?.mission.traceId === pending.mission.traceId,
  executorStartEventRecorded: Boolean(approved?.events.some((event) => event.type === "MISSION_APPROVED_EXECUTION_STARTED")),
  buntyRepositoryIsExecutorProject: pending.understanding.project.executor === "ENGINEERING_EXECUTOR_V1",
  executorStarted: approved?.mission.status === "EXECUTING" && Boolean(approved?.execution),
  honestOutcomeNotVerified: approved?.mission.missionOutcomeVerified === false && approved?.mission.status !== "VERIFIED",
  noFixtureCodeChangeClaim: !approved?.snapshot.evidence.some((item) => item.type === "CODE_CHANGE" || item.type === "VERIFIER"),
};
const replayPath = join(evidenceDir, "mission-ux-v2-1-golden-mission.json");
writeFileSync(
  replayPath,
  `${JSON.stringify({ generatedAt: new Date().toISOString(), command: missionUxCommand, approvalId: approval?.id, runId: pending.mission.runId, traceId: pending.mission.traceId, finalStatus: approved?.mission.status, checks: replayChecks }, null, 2)}\n`,
  "utf8",
);
const failedChecks = Object.entries(replayChecks).filter(([, passed]) => !passed).map(([name]) => name);
if (failedChecks.length > 0) {
  console.error(`Mission UX V2.1 golden replay FAILED: ${failedChecks.join(", ")}`);
  process.exit(1);
}
console.log(`Mission UX V2.1 golden replay PASS (${approval.id}, ${pending.mission.runId}) written to ${replayPath}`);
