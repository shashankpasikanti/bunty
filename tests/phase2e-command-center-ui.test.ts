import assert from "node:assert/strict";
import test from "node:test";
import { AppService } from "../apps/api/src/app.service.js";
import { buildCommandCenterModel } from "../packages/ui/src/index.js";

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
