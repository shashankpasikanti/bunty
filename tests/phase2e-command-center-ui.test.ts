import assert from "node:assert/strict";
import test from "node:test";
import { AppService } from "../apps/api/src/app.service.js";
import {
  buildCommandCenterModel,
  inferCommandMode,
  recordPath,
  submitMissionCommand,
} from "../packages/ui/src/index.js";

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
  const mission = new AppService().submitMission({
    command: "Inspect this project, identify the failing test, fix it, run the tests and verify the result.",
    projectId: "PRJ-PHASE1000",
    requestedMode: "EXECUTE",
  });
  assert.equal(mission.contract.resolvedMode, "EXECUTE");
  assert.equal(mission.mission.status, "VERIFIED");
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
  assert.equal(result.mission.status, "VERIFIED");
  assert.equal(result.stages.some((stage) => stage.label === "Verification" && stage.state === "PASSED"), true);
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
  assert.equal(result.mission.status, "WAITING_FOR_APPROVAL");
  assert.equal(result.stages.some((stage) => stage.state === "WAITING_FOR_APPROVAL"), true);
  assert.equal(result.stages.find((stage) => stage.label === "Executing")?.state, "NOT_STARTED");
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
  assert.equal(model.records.some((record) => record.authorization === "DENIED"), true);
});

test("mission ux v2: local health is separated from production readiness", () => {
  const model = buildCommandCenterModel();
  assert.equal(model.status.systemHealth, "HEALTHY");
  assert.equal(model.status.security, "HEALTHY");
  assert.equal(model.status.productionReadiness, "NOT_PROVEN");
  assert.equal(model.pages.health.rows.some((row) => row.id === "production-readiness" && row.status === "NOT_CONFIGURED"), true);
});
