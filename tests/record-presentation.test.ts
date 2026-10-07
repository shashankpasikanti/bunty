import assert from "node:assert/strict";
import test from "node:test";
import { buildCommandCenterModel, NOT_AVAILABLE, presentRecord, routeKindForId, type RecordDetail } from "../packages/ui/src/index.js";

const model = buildCommandCenterModel();
const lookup = (id: string): RecordDetail | undefined => model.records.find((item) => item.id === id && item.authorization === "AUTHORIZED");
const projectName = (projectId: string): string | undefined => model.projects.find((project) => project.id === projectId)?.name;
const first = (routeKind: RecordDetail["routeKind"]): RecordDetail => {
  const record = model.records.find((item) => item.routeKind === routeKind && item.authorization === "AUTHORIZED");
  assert.ok(record, `expected a backed ${routeKind} record`);
  return record;
};

test("record presentation: task-plan evidence gets a human title, meaning and current-mission scope", () => {
  const evidence = model.records.find((item) => item.routeKind === "evidence" && item.fields.some((field) => field.label === "Type" && field.value === "TASK_GRAPH"));
  assert.ok(evidence);
  const view = presentRecord(evidence, { currentRunId: evidence.runId, lookup, projectName });
  assert.equal(view.title, "Task plan evidence");
  assert.match(view.summary, /tasks planned and passed/);
  assert.match(view.meaning ?? "", /steps BUNTY planned/);
  assert.equal(view.scope, "CURRENT MISSION");
  assert.match(view.relatedSummary, /\d+ tasks?/);
  assert.ok(!view.title.includes(evidence.id) && !view.summary.includes(evidence.id), "IDs stay out of the human layer");
});

test("record presentation: technical IDs and raw fields remain available under Technical details", () => {
  for (const record of model.records.filter((item) => item.authorization === "AUTHORIZED")) {
    const view = presentRecord(record, { lookup, projectName });
    const technical = new Map(view.technical.map((fact) => [fact.label, fact.value]));
    assert.equal(technical.get("ID"), record.id);
    assert.equal(technical.get("Record type"), record.type);
    assert.equal(technical.get("Raw status"), record.status);
    assert.equal(technical.get("Run ID"), record.runId ?? NOT_AVAILABLE);
    assert.equal(technical.get("Trace ID"), record.traceId ?? NOT_AVAILABLE);
    for (const field of record.fields) assert.ok(view.technical.some((fact) => fact.label === field.label && fact.value === field.value), `${record.id} keeps ${field.label}`);
  }
});

test("record presentation: knowledge records are current system, named from real linked records", () => {
  const source = first("sources");
  const document = first("documents");
  const chunk = first("chunks");
  const memory = first("memory");
  for (const record of [source, document, chunk, memory]) assert.equal(presentRecord(record, { currentRunId: record.runId, lookup }).scope, "CURRENT SYSTEM");

  const documentView = presentRecord(document, { lookup });
  assert.equal(documentView.title, document.summary);
  assert.ok(documentView.summary.includes(source.summary), "document names its source by title");
  assert.ok(documentView.facts.some((fact) => fact.label === "Chunks" && Number(fact.value) > 0));

  const chunkView = presentRecord(chunk, { lookup });
  assert.equal(chunkView.title, `Passage from "${document.summary}"`);
  assert.ok(chunkView.facts.some((fact) => fact.label === "Document" && fact.value === document.summary));

  const memoryView = presentRecord(memory, { lookup });
  assert.equal(memoryView.summary, memory.summary);
  assert.notEqual(memoryView.title, "MEMORY");
});

test("record presentation: shows NOT_AVAILABLE instead of guessing when data is missing", () => {
  const bare: RecordDetail = { id: "EVD-UNKNOWNTYPE01", routeKind: "evidence", type: "EVIDENCE", status: "RECORDED", summary: "", parentIds: [], childIds: [], relatedIds: [], fields: [], authorization: "AUTHORIZED" };
  const view = presentRecord(bare);
  assert.equal(view.meaning, NOT_AVAILABLE);
  assert.equal(view.summary, NOT_AVAILABLE);
  assert.equal(view.facts.find((fact) => fact.label === "Project")?.value, NOT_AVAILABLE);
  assert.equal(view.scope, "HISTORICAL");
  assert.equal(view.relatedSummary, "No linked records.");
  assert.equal(presentRecord(first("tasks")).meaning, undefined, "records outside the knowledge/evidence set get no invented meaning");
});

test("record presentation: Source -> Document -> Chunk -> Evidence links resolve to the correct record type", () => {
  const source = first("sources");
  const documentIds = source.childIds.filter((id) => routeKindForId(id) === "documents");
  assert.ok(documentIds.length > 0);
  for (const documentId of documentIds) {
    const document = lookup(documentId);
    assert.equal(document?.routeKind, "documents");
    for (const chunkId of document?.childIds.filter((id) => routeKindForId(id) === "chunks") ?? []) {
      const chunk = lookup(chunkId);
      if (!chunk) continue;
      assert.equal(chunk.routeKind, "chunks");
      assert.ok(chunk.parentIds.includes(documentId), "chunk links back to its document");
    }
  }
  for (const record of model.records.filter((item) => item.authorization === "AUTHORIZED")) {
    for (const id of [...record.parentIds, ...record.childIds, ...record.relatedIds]) {
      const target = lookup(id);
      if (target) assert.equal(target.routeKind, routeKindForId(id) ?? target.routeKind, `${record.id} -> ${id} opens the matching record type`);
    }
  }
  const memory = first("memory");
  const evidenceId = memory.relatedIds.find((id) => routeKindForId(id) === "evidence");
  if (evidenceId) assert.equal(lookup(evidenceId)?.routeKind, "evidence");
});
