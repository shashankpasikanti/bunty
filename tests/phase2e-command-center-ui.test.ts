import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { join } from "node:path";
import { AppService } from "../apps/api/src/app.service.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/index.js";
import { AuthorizationEngine } from "../packages/security/src/index.js";
import {
  applyMissionAction,
  buildCommandCenterModel,
  completeMissionExecution,
  inferCommandMode,
  recordExecutorEvent,
  recordPath,
  recoverInterruptedMission,
  submitMissionCommand,
} from "../packages/ui/src/index.js";
import { executorTaskId, type ExecutorResult } from "../services/engineering-executor/src/types.js";

test("command center mission detail links back to the Missions view", () => {
  const source = readFileSync(join(process.cwd(), "apps/web/app/record-detail.tsx"), "utf8");
  assert.match(source, /<RecordNav showMissions=\{routeKind === "runs"\} \/>/);
  assert.match(source, /<Link className="text-link" href="\/ops\/missions">Back to Missions<\/Link>/);
});

test("new commands leave a finished fixture mission and default to BUNTY", () => {
  const source = readFileSync(join(process.cwd(), "apps/web/app/command-center.tsx"), "utf8");
  assert.match(source, /const initialProjectId = defaultProjectForNewMission\(model\);/);
  assert.match(source, /model\.missionSource === "CURRENT_MISSION"/);
  assert.match(source, /model\.projects\.find\(\(project\) => project\.id === "PRJ-PHASE1000"\)/);
  assert.match(source, /BUNTY Repository is selected for this new command/);
});

test("shared UI exposes a browser back action and local auth launcher", () => {
  const layout = readFileSync(join(process.cwd(), "apps/web/app/layout.tsx"), "utf8");
  const backButton = readFileSync(join(process.cwd(), "apps/web/app/global-back-button.tsx"), "utf8");
  const launcher = readFileSync(join(process.cwd(), "scripts/web-dev.mjs"), "utf8");
  assert.match(layout, /<GlobalBackButton \/>/);
  assert.match(backButton, /aria-label="Go back"/);
  assert.match(backButton, /router\.back\(\)/);
  assert.match(launcher, /BUNTY_AUTH_MODE: "development"/);
  assert.match(launcher, /"3101"/);
});

test("mission control blocks deterministic clarification before approval", () => {
  const result = submitMissionCommand({ command: "Make everything much better.", projectId: "PRJ-FIXTURECLEAN0", requestedMode: "EXECUTE" });
  assert.equal(result.mission.status, "NEEDS_CLARIFICATION");
  assert.equal(result.currentApproval, undefined);
  assert.match(result.understanding.clarification ?? "", /concrete target|specific/i);
  assert.equal(result.stages.some((stage) => stage.state === "WAITING_FOR_APPROVAL"), false);
  assert.equal(result.stages.find((stage) => stage.label === "Approval required")?.state, "FAILED");
});

test("phase2e: command center read model uses real BUNTY IDs and phase data", () => {
  const model = buildCommandCenterModel();
  assert.match(model.active.goalId, /^GOAL-/);
  assert.match(model.active.runId, /^RUN-/);
  assert.match(model.active.traceId, /^TRACE-/);
  assert.equal(model.status.jevAuthority, "NONE");
  assert.equal(model.graph.nodes.some((node) => node.kind === "GOAL"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "LANGUAGE"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "INTENT"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "MEMORY"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "RAG"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "CONTEXT"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "EVIDENCE"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "JEV"), true);
  assert.equal(model.graph.nodes.some((node) => node.kind === "MCP"), true);
});

test("phase2e: language node separates detection, semantic and intent confidence", () => {
  const model = buildCommandCenterModel();
  const languageNode = model.graph.nodes.find((node) => node.kind === "LANGUAGE");
  assert.ok(languageNode);
  assert.equal(languageNode.status, "INTERPRETED");
  assert.equal(languageNode.fields.some((field) => field.label === "Confidence"), false);
  assert.equal(languageNode.fields.find((field) => field.label === "Language detection confidence")?.value, "0.90");
  assert.equal(languageNode.fields.find((field) => field.label === "Semantic interpretation confidence")?.value, "0.82");
  assert.equal(languageNode.fields.find((field) => field.label === "Intent")?.value, "NEW_GOAL");
  assert.equal(languageNode.fields.find((field) => field.label === "Intent confidence")?.value, "0.82");
  assert.equal(languageNode.fields.find((field) => field.label === "Ambiguity")?.value, "NONE");
});

test("phase2e: no fake operational state is marked healthy without evidence", () => {
  const model = buildCommandCenterModel();
  const healthRows = model.pages.health.rows;
  const postgres = healthRows.find((row) => row.id === "postgres");
  const jev = healthRows.find((row) => row.id === "jev");
  assert.equal(postgres?.status, "NOT_CONFIGURED");
  assert.equal(jev?.status, "DISABLED");
  assert.equal(model.emptyStates.technologyRadar, "COMING LATER");
  assert.equal(model.emptyStates.autonomousResearch, "COMING LATER");
});

test("phase2e: Jev is visibly shadow-only with authority NONE", () => {
  const model = buildCommandCenterModel();
  const jevNode = model.graph.nodes.find((node) => node.kind === "JEV");
  assert.equal(jevNode?.status, "SHADOW");
  assert.equal(jevNode?.fields.some((field) => field.label === "Authority" && field.value === "NONE"), true);
  assert.equal(model.pages.decisions.rows[0]?.cells.includes("NONE"), true);
});

test("phase2e: UI tables contain RAG, memory, evidence, MCP, backup and health state", () => {
  const model = buildCommandCenterModel();
  assert.equal(model.pages.knowledge.rows.length > 0, true);
  assert.equal(model.pages.memory.rows.length > 0, true);
  assert.equal(model.pages.evidence.rows.length > 0, true);
  assert.equal(model.pages.tools.rows.some((row) => row.id.startsWith("MCP-")), true);
  assert.equal(model.pages.backups.rows.length, 1);
  assert.equal(model.pages.health.rows.length >= 5, true);
});

test("phase2e: activity stream correlates events with IDs", () => {
  const model = buildCommandCenterModel();
  assert.equal(model.activity.some((event) => event.type === "GOAL_CREATED" && event.correlation.includes("RUN-")), true);
  assert.equal(model.activity.some((event) => event.type === "JEV_SHADOW_JUDGMENT" && event.detail.includes("Authority NONE")), true);
  assert.equal(model.activity.some((event) => event.type === "BACKUP_VERIFIED"), true);
});

test("phase2e: API service exposes command center read model", () => {
  const apiModel = new AppService().commandCenter();
  assert.match(apiModel.active.goalId, /^GOAL-/);
  assert.equal(apiModel.status.jevAuthority, "NONE");
  assert.equal(apiModel.graph.nodes.length > 8, true);
});

test("mission ux v2: API service exposes backend mission command bridge", () => {
  const mission = new AppService().submitMission(
    {
      command: "Inspect this project, identify the failing test, fix it, run the tests and verify the result.",
      projectId: "PRJ-PHASE1000",
      requestedMode: "EXECUTE",
    },
    createDevelopmentPrincipal({ roles: ["DEVELOPER", "REVIEWER"] }),
  );
  assert.equal(mission.contract.resolvedMode, "EXECUTE");
  assert.equal(mission.mission.status, "WAITING_FOR_APPROVAL");
  assert.equal(mission.currentApproval?.state, "REQUESTED");
  assert.equal(mission.records.some((record) => record.id === mission.mission.runId), true);
});

test("mission ux v2: command submission creates authenticated mission contract", () => {
  const result = submitMissionCommand({
    command: "Inspect this project, identify the failing test, fix it, run the tests and verify the result.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });

  assert.equal(result.contract.projectId, "PRJ-PHASE1000");
  assert.equal(result.contract.resolvedMode, "EXECUTE");
  assert.equal(result.contract.principalUserId, "USR-DEVELOPMENT");
  assert.match(result.contract.correlationId, /^TRACE-/);
  assert.match(result.mission.runId, /^RUN-/);
  assert.equal(result.mission.status, "WAITING_FOR_APPROVAL");
  assert.equal(result.currentApproval?.state, "REQUESTED");
  assert.equal(result.stages.some((stage) => stage.label === "Approval required" && stage.state === "WAITING_FOR_APPROVAL"), true);
});

test("mission ux v2: command safety rejects forged identity and invalid project", () => {
  assert.throws(
    () =>
      submitMissionCommand({
        command: "Fix a scoped issue.",
        projectId: "PRJ-PHASE1000",
        userId: "USR-FORGEDUSER",
        role: "SYSTEM_ADMIN",
      }),
    /identity or role fields are not accepted/i,
  );
  assert.throws(
    () => submitMissionCommand({ command: "Fix a scoped issue.", projectId: "PRJ-OTHERPROJECT" }),
    /not registered or authorized/i,
  );
});

test("mission ux v2: modes distinguish viewing planning asking and execution", () => {
  assert.equal(inferCommandMode("Explain the latest verified result"), "ASK");
  assert.equal(inferCommandMode("Inspect the failing test and identify cause"), "INSPECT");
  assert.equal(inferCommandMode("Plan a safe fix but do not change files"), "PLAN");
  assert.equal(inferCommandMode("Fix it, run tests and verify result"), "EXECUTE");
});

test("mission ux v2: unsupported high-risk external action waits for approval instead of pretending execution", () => {
  const result = submitMissionCommand({
    command: "Send the result live by email after deleting the old backup.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });
  assert.equal(result.understanding.risk, "HIGH");
  assert.equal(result.understanding.riskCategory, "EXTERNAL_COMMUNICATION");
  assert.equal(result.currentApproval?.policyDecision, "BLOCKED_UNSUPPORTED_CAPABILITY");
  assert.equal(result.mission.status, "WAITING_FOR_APPROVAL");
  assert.equal(result.stages.some((stage) => stage.state === "WAITING_FOR_APPROVAL"), true);
  assert.equal(result.stages.find((stage) => stage.label === "Inspecting repository")?.state, "NOT_STARTED");
});

test("mission ux v2.1: approve reject and cancel update the real current approval", () => {
  const result = submitMissionCommand({
    command: "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run tests and verify. Do not deploy. Do not send external messages.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });
  assert.equal(result.understanding.risk, "MEDIUM");
  assert.equal(result.understanding.riskCategory, "REVERSIBLE_WRITE");
  assert.equal(result.currentApproval?.state, "REQUESTED");
  assert.ok(result.currentApproval);

  const approved = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "APPROVE", projectId: "PRJ-PHASE1000" });
  assert.equal(approved.currentApproval?.state, "GRANTED");
  assert.equal(approved.mission.status, "EXECUTING");
  assert.equal(approved.understanding.project.executor, "ENGINEERING_EXECUTOR_V1");
  assert.equal(approved.mission.missionOutcomeVerified, false);
  assert.ok(approved.execution);
  assert.equal(approved.stages.find((stage) => stage.label === "Inspecting repository")?.state, "NOT_STARTED");

  const rejected = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "REJECT", projectId: "PRJ-PHASE1000" });
  assert.equal(rejected.currentApproval?.state, "DENIED");
  assert.equal(rejected.mission.status, "CANCELLED");

  const cancelled = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "CANCEL", projectId: "PRJ-PHASE1000" });
  assert.equal(cancelled.currentApproval?.state, "CANCELLED");
  assert.equal(cancelled.mission.status, "CANCELLED");
});

test("mission ux v2.1: approval authorization rejects forged duplicate and wrong-project actions", () => {
  const result = submitMissionCommand({
    command: "Fix the failing test in the authorized BUNTY project and verify it.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });
  assert.ok(result.currentApproval);
  const approval = result.currentApproval;
  assert.throws(
    () => applyMissionAction(result, { runId: result.mission.runId, approvalId: approval.id, action: "APPROVE", userId: "USR-FORGED" }),
    /identity or role fields/i,
  );
  assert.throws(
    () => applyMissionAction(result, { runId: result.mission.runId, approvalId: approval.id, action: "APPROVE", projectId: "PRJ-OTHERPROJECT" }),
    /project does not match/i,
  );
  const approved = applyMissionAction(result, { runId: result.mission.runId, approvalId: approval.id, action: "APPROVE", projectId: "PRJ-PHASE1000" });
  assert.ok(approved.currentApproval);
  const approvedApproval = approved.currentApproval;
  assert.throws(
    () => applyMissionAction(approved, { runId: approved.mission.runId, approvalId: approvedApproval.id, action: "APPROVE", projectId: "PRJ-PHASE1000" }),
    /already GRANTED/i,
  );
});

test("mission ux v2.1: execution artifacts appear only after approval resumes the runtime", () => {
  const result = submitMissionCommand({
    command: "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });
  assert.ok(result.currentApproval);
  assert.equal(result.snapshot.run.state, "WAITING_FOR_APPROVAL");
  assert.equal(result.mission.verifierResult, "NOT_RUN");
  assert.equal(result.snapshot.evidence.some((item) => item.type === "CODE_CHANGE"), false);
  assert.equal(result.records.some((record) => record.type === "EVIDENCE" && record.fields.some((field) => field.value === "CODE_CHANGE")), false);
  assert.deepEqual(result.stages.slice(0, 3).map((stage) => stage.state), ["PASSED", "PASSED", "WAITING_FOR_APPROVAL"]);
  assert.equal(result.stages.find((stage) => stage.label === "Inspecting repository")?.state, "NOT_STARTED");

  const approved = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "APPROVE" }, "2026-10-06T18:00:00.000Z");
  assert.equal(approved.mission.status, "EXECUTING");
  assert.equal(approved.snapshot.evidence.some((item) => item.type === "CODE_CHANGE"), false, "no code-change claim before the executor has run");
  assert.equal(approved.snapshot.evidence.some((item) => item.type === "VERIFIER"), false, "no verifier claim before the executor has run");
  assert.equal(approved.mission.runId, result.mission.runId);
  assert.equal(approved.currentApproval?.decidedBy, "USR-DEVELOPMENT");
  assert.equal(approved.currentApproval?.decidedAt, "2026-10-06T18:00:00.000Z");
  const started = approved.events.find((event) => event.type === "MISSION_APPROVED_EXECUTION_STARTED");
  assert.ok(started);
  assert.match(started.detail, new RegExp(result.currentApproval.id));
  assert.match(started.detail, /REVERSIBLE_WRITE on PRJ-PHASE1000/);
  assert.equal(approved.events.some((event) => event.state === "VERIFIED"), false);
  assert.equal(approved.records.some((record) => record.id === result.currentApproval?.id && record.status === "GRANTED"), true);
});

test("real executor v1: read-only and historical missions never report VERIFIED", () => {
  const asked = submitMissionCommand({ command: "Explain the latest verified result for this workspace.", projectId: "PRJ-PHASE1000", requestedMode: "ASK" });
  assert.equal(asked.mission.status, "EXECUTION_NOT_IMPLEMENTED");
  assert.equal(asked.mission.missionOutcomeVerified, false);
  const historical = buildCommandCenterModel();
  assert.notEqual(historical.mission.status, "VERIFIED");
});

test("real executor v1: executor missions start EXECUTING and only a verifier VERIFIED sets the outcome flag", () => {
  const result = submitMissionCommand(
    { command: "Inspect this project, identify the failing test or reproducible defect, fix the root cause, run the tests and independently verify the result.", projectId: "PRJ-FIXTUREDEFECT", requestedMode: "EXECUTE" },
    undefined,
    "2026-10-07T00:00:00.000Z",
    { missionNonce: "abc12345" },
  );
  assert.match(result.mission.runId, /^RUN-MABC12345/);
  assert.equal(result.understanding.project.executor, "ENGINEERING_EXECUTOR_V1");
  assert.ok(result.currentApproval);
  const executing = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "APPROVE" });
  assert.equal(executing.mission.status, "EXECUTING");
  assert.equal(executing.mission.missionOutcomeVerified, false);
  assert.equal(executing.stages.find((stage) => stage.label === "Inspecting repository")?.state, "NOT_STARTED");

  const inspecting = recordExecutorEvent(executing, {
    sequence: 1,
    stage: "INSPECTING_REPOSITORY",
    state: "RUNNING",
    detail: "Reading file tree",
    timestamp: "2026-10-07T00:00:01.000Z",
    taskId: executorTaskId(result.mission.runId, "INSPECTING_REPOSITORY"),
    refs: [],
  });
  assert.equal(inspecting.stages.find((stage) => stage.label === "Inspecting repository")?.state, "RUNNING");
  assert.equal(inspecting.events.at(-1)?.type, "EXECUTOR_INSPECTING_REPOSITORY");
  assert.equal(recordExecutorEvent(inspecting, { sequence: 1, stage: "INSPECTING_REPOSITORY", state: "PASSED", detail: "dup", timestamp: "x", taskId: executorTaskId(result.mission.runId, "INSPECTING_REPOSITORY"), refs: [] }), inspecting, "replayed sequence numbers are ignored");

  const partial = completeMissionExecution(inspecting, fakeExecutorResult("PARTIAL", false));
  assert.equal(partial.mission.status, "PARTIAL");
  assert.equal(partial.mission.missionOutcomeVerified, false);

  const claimedWithoutVerifier = completeMissionExecution(inspecting, fakeExecutorResult("VERIFIED", true, undefined));
  assert.equal(claimedWithoutVerifier.mission.missionOutcomeVerified, false, "executor claim without verifier evidence is not trusted");

  const verified = completeMissionExecution(inspecting, fakeExecutorResult("VERIFIED", true, "VERIFIED"));
  assert.equal(verified.mission.status, "VERIFIED");
  assert.equal(verified.mission.missionOutcomeVerified, true);

  const withArtifacts = completeMissionExecution(inspecting, {
    ...fakeExecutorResult("VERIFIED", true, "VERIFIED"),
    filesChanged: [{ fileId: "FILE-TESTFILE00001", path: "src/money.js", reason: "Round cents", additions: 1, deletions: 1 }],
    rootCause: { findingId: "FND-TESTFINDING001", summary: "Truncation", reasoning: "r", affectedFiles: ["src/money.js"], confidence: 0.9, status: "SUPPORTED_BY_EVIDENCE", supportingEvidenceIds: [] },
  });
  for (const id of ["FILE-TESTFILE00001", "FND-TESTFINDING001"]) {
    const record = withArtifacts.records.find((item) => item.id === id);
    assert.equal(record?.authorization, "AUTHORIZED", `${id} is readable by the mission owner`);
  }
});

test("real executor v1: interrupted executing missions recover as INTERRUPTED or REQUIRES_REVIEW, never VERIFIED", () => {
  const result = submitMissionCommand({ command: "Inspect this project, find the failing test, fix the root cause and verify.", projectId: "PRJ-FIXTUREDEFECT", requestedMode: "EXECUTE" }, undefined, undefined, { missionNonce: "rec00001" });
  assert.ok(result.currentApproval);
  const executing = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "APPROVE" });
  const early = recoverInterruptedMission(executing, "2026-10-07T01:00:00.000Z");
  assert.equal(early.mission.status, "INTERRUPTED");
  assert.equal(early.events.at(-1)?.type, "MISSION_RECOVERED_AFTER_RESTART");
  const patched = recordExecutorEvent(executing, { sequence: 1, stage: "APPLYING_PATCH", state: "RUNNING", detail: "Applying", timestamp: "2026-10-07T00:00:05.000Z", taskId: executorTaskId(result.mission.runId, "APPLYING_PATCH"), refs: [] });
  const review = recoverInterruptedMission(patched);
  assert.equal(review.mission.status, "REQUIRES_REVIEW");
  assert.equal(review.mission.missionOutcomeVerified, false);
  assert.equal(review.stages.find((stage) => stage.label === "Applying patch")?.state, "FAILED");
});

function fakeExecutorResult(outcome: ExecutorResult["outcome"], claimed: boolean, verdict?: "VERIFIED" | "PARTIAL"): ExecutorResult {
  return {
    outcome,
    missionOutcomeVerified: claimed,
    problemFound: "Test failure",
    filesChanged: [],
    diff: "",
    testsRun: [],
    ...(verdict ? { verifier: { verdict, claim: "DEFECT_FIXED" as const, reasons: ["checked"], evidenceId: "EVD-TESTVERIFIER01" as const, checks: [] } } : {}),
    remainingRisk: [],
    budget: { modelCalls: 0, elapsedMs: 1, retries: 0, limits: { maxModelCalls: 1, maxRetries: 0, maxRuntimeMs: 1 } },
    evidence: [],
    tools: [],
    deniedModelRequests: [],
    startedAt: "2026-10-07T00:00:00.000Z",
    completedAt: "2026-10-07T00:00:09.000Z",
  };
}

test("mission ux v2.1: approval requires APPROVAL_GRANT authority and cannot widen scope", () => {
  const result = submitMissionCommand({ command: "Fix the failing test in the authorized BUNTY project and verify it.", projectId: "PRJ-PHASE1000", requestedMode: "EXECUTE" });
  assert.ok(result.currentApproval);
  const developerOnly = createDevelopmentPrincipal({ scope: { tenantId: "ORG-DEVELOPMENT", projectIds: ["PRJ-PHASE1000"] }, roles: ["DEVELOPER"] });
  assert.throws(
    () => applyMissionAction(result, { runId: result.mission.runId, approvalId: approvalIdOf(result), action: "APPROVE" }, undefined, developerOnly),
    /Not authorized/i,
  );
  const otherProjectReviewer = createDevelopmentPrincipal({ scope: { tenantId: "ORG-DEVELOPMENT", projectIds: ["PRJ-OTHERPROJECT"] }, roles: ["REVIEWER"] });
  assert.throws(
    () => applyMissionAction(result, { runId: result.mission.runId, approvalId: approvalIdOf(result), action: "APPROVE" }, undefined, otherProjectReviewer),
    /Project scope mismatch/i,
  );
  assert.throws(
    () => applyMissionAction(result, { runId: result.mission.runId, approvalId: "APP-FORGEDAPPROVAL1", action: "APPROVE" }),
    /does not match the current mission approval/i,
  );
  assert.throws(
    () => applyMissionAction(result, { runId: "RUN-SOMEOTHERRUN01", approvalId: approvalIdOf(result), action: "APPROVE" }),
    /does not match an active mission/i,
  );
  const approved = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "APPROVE" });
  assert.equal(approved.currentApproval?.actionClass, "REVERSIBLE_WRITE");
  assert.equal(approved.currentApproval?.scope, "PRJ-PHASE1000");
  assert.throws(() => applyMissionAction(approved, { runId: approved.mission.runId, action: "CANCEL" }), /only available before execution/i);
});

test("mission ux v2.1: blocked capability cannot be approved but can be rejected", () => {
  const result = submitMissionCommand({ command: "Send an email to the customer with the release notes.", projectId: "PRJ-PHASE1000", requestedMode: "EXECUTE" });
  assert.ok(result.currentApproval);
  assert.equal(result.currentApproval.policyDecision, "BLOCKED_UNSUPPORTED_CAPABILITY");
  assert.match(result.understanding.riskReason, /communication outside/i);
  assert.throws(() => applyMissionAction(result, { runId: result.mission.runId, approvalId: approvalIdOf(result), action: "APPROVE" }), /not supported/i);
  const rejected = applyMissionAction(result, { runId: result.mission.runId, approvalId: result.currentApproval.id, action: "REJECT" });
  assert.equal(rejected.mission.status, "CANCELLED");
  assert.equal(rejected.snapshot.evidence.some((item) => item.type === "CODE_CHANGE"), false);
});

test("mission ux v2.1: ops model uses the live mission approval and separates historical approvals", () => {
  const historical = buildCommandCenterModel();
  assert.equal(historical.missionSource, "HISTORICAL_EVIDENCE");
  assert.equal(historical.currentApproval, undefined);
  assert.equal(historical.pages.approvals.rows.some((row) => row.cells[0] === "CURRENT MISSION"), false);

  const live = submitMissionCommand({ command: "Inspect the selected authorized project. Find one real failing test and fix it. Do not deploy.", projectId: "PRJ-PHASE1000", requestedMode: "EXECUTE" });
  const model = buildCommandCenterModel(undefined, live);
  assert.equal(model.missionSource, "CURRENT_MISSION");
  assert.equal(model.currentApproval?.id, live.currentApproval?.id);
  const current = model.pages.approvals.rows.find((row) => row.cells[0] === "CURRENT MISSION");
  assert.equal(current?.id, live.currentApproval?.id);
  assert.equal(current?.status, "REQUESTED");
  assert.equal(model.pages.approvals.rows.filter((row) => row.status === "GRANTED").every((row) => row.cells[0] === "HISTORICAL / OTHER"), true);
  assert.equal(model.records.some((record) => record.id === live.currentApproval?.id && record.authorization === "AUTHORIZED"), true);
});

test("mission ux v2.1: negative constraints do not create external or destructive risk", () => {
  const result = submitMissionCommand({
    command: "Find one real failing test or reproducible code defect and fix it. Do not deploy. Do not send external messages. No other project access. No security-policy changes.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });
  assert.equal(result.understanding.riskCategory, "REVERSIBLE_WRITE");
  assert.equal(result.understanding.risk, "MEDIUM");
  assert.equal(result.currentApproval?.actionClass, "REVERSIBLE_WRITE");
  assert.match(result.understanding.riskReason, /modify source code/i);
});

test("mission ux v2: exact ID lookup and record routes are backed by canonical records", () => {
  const model = buildCommandCenterModel();
  const run = model.records.find((record) => record.id === model.active.runId);
  const task = model.records.find((record) => record.id.startsWith("TASK-"));
  const evidence = model.records.find((record) => record.id.startsWith("EVD-"));
  assert.ok(run);
  assert.ok(task);
  assert.ok(evidence);
  assert.equal(recordPath(run.id), `/runs/${encodeURIComponent(run.id)}`);
  assert.equal(recordPath(task.id), `/tasks/${encodeURIComponent(task.id)}`);
  assert.equal(recordPath(evidence.id), `/evidence/${encodeURIComponent(evidence.id)}`);
  assert.equal(run.authorization, "AUTHORIZED");
  assert.equal(task.authorization, "AUTHORIZED");
  assert.equal(evidence.authorization, "AUTHORIZED");
  const developerOnly = createDevelopmentPrincipal({ roles: ["DEVELOPER"] });
  const approvalResource = { kind: "APPROVAL" as const, tenantId: developerOnly.scope.tenantId, projectId: "PRJ-PHASE1000" as const, sensitivity: "INTERNAL" as const };
  assert.equal(new AuthorizationEngine().evaluate(developerOnly, { action: "APPROVAL_READ", resource: approvalResource }).decision, "DENY");
  assert.equal(new AuthorizationEngine().evaluate(developerOnly, { action: "APPROVAL_GRANT", resource: approvalResource }).decision, "DENY");
});

test("mission ux v2: local health is separated from production readiness", () => {
  const model = buildCommandCenterModel();
  assert.equal(model.status.systemHealth, "HEALTHY");
  assert.equal(model.status.security, "HEALTHY");
  assert.equal(model.status.productionReadiness, "NOT_PROVEN");
  assert.equal(model.pages.health.rows.some((row) => row.id === "production-readiness" && row.status === "NOT_CONFIGURED"), true);
});

function approvalIdOf(result: ReturnType<typeof submitMissionCommand>): string {
  if (!result.currentApproval) throw new Error("Expected a current approval.");
  return result.currentApproval.id;
}
