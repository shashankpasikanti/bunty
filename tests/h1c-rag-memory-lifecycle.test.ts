import assert from "node:assert/strict";
import test from "node:test";
import type { AuthenticatedPrincipal, ResourceScope } from "../packages/contracts/src/auth.js";
import { createBuntyId } from "../packages/contracts/src/index.js";
import type { AuthorizationScope } from "../packages/evidence/src/index.js";
import { BuntyMemoryEngine, createUserSource, type MemoryCandidate } from "../packages/memory/src/index.js";
import { BuntyRagFoundation, DeterministicEmbeddingProvider, type RagSourceRecord } from "../packages/rag/src/index.js";
import { AuthorizationEngine } from "../packages/security/src/index.js";

const projectId = createBuntyId("PRJ", "h1c");
const userId = createBuntyId("USR", "h1c-user");
const scope: AuthorizationScope = {
  tenantId: "ORG-H1C0000000",
  projectId,
  workspaceId: "workspace-h1c",
  userId,
  permissions: ["context:read", "evidence:read", "rag:retrieve", "memory:read", "memory:write"],
};

const runId = createBuntyId("RUN", "h1c");
const taskId = createBuntyId("TASK", "h1c");
const traceId = createBuntyId("TRACE", "h1c");

function principal(overrides: Partial<AuthenticatedPrincipal> = {}): AuthenticatedPrincipal {
  return {
    userId,
    sessionId: createBuntyId("SES", "h1c"),
    roles: ["OPERATOR"],
    scope: {
      tenantId: createBuntyId("ORG", "h1c"),
      projectIds: [projectId],
    },
    ...overrides,
  };
}

function resource(kind: ResourceScope["kind"], resourceId: string): ResourceScope {
  return {
    kind,
    resourceId,
    tenantId: createBuntyId("ORG", "h1c"),
    projectId,
    ownerUserId: userId,
    sensitivity: "INTERNAL",
  };
}

function source(seed: string, overrides: Partial<RagSourceRecord> = {}): RagSourceRecord {
  return {
    id: createBuntyId("SRC", seed),
    title: seed,
    kind: "PROJECT_DOCUMENT",
    ref: `docs/${seed}.md`,
    authorizationScope: scope,
    trustLevel: "TRUSTED_PROJECT",
    sensitivity: "INTERNAL",
    registeredAt: "2026-10-06T00:00:00.000Z",
    ...overrides,
  };
}

function memory(overrides: Partial<MemoryCandidate> = {}): MemoryCandidate {
  return {
    memoryType: "PROJECT_MEMORY",
    projectId,
    userId,
    authorizationScope: scope,
    source: createUserSource("h1c"),
    origin: "USER_INSTRUCTION",
    content: "H1-C memory lifecycle baseline topic.",
    observedAt: "2026-10-06T00:00:00.000Z",
    confidence: 0.9,
    trustLevel: "AUTHORIZED_INTERNAL",
    sensitivity: "INTERNAL",
    retentionPolicy: "PROJECT",
    evidenceIds: [createBuntyId("EVD", "h1c")],
    linkage: { runId, taskId, traceId },
    topicKey: "h1c",
    ...overrides,
  };
}

test("h1c: document lifecycle covers ingest query update reindex archive and delete", () => {
  const rag = new BuntyRagFoundation(new DeterministicEmbeddingProvider());
  const inputSource = source("h1c-lifecycle");
  const v1 = rag.ingestDocument({
    source: inputSource,
    title: "Lifecycle",
    content: "# Lifecycle\n\nDOC-H1C exact retrieval alpha.",
    mimeType: "text/markdown",
    version: "v1",
    capturedAt: "2026-10-06T00:00:00.000Z",
    asOf: "2026-10-06T00:00:00.000Z",
  });
  const exact = rag.retrieve({ query: v1.chunks[0]?.id ?? "", authorizationScope: scope, topK: 1, runId, taskId, traceId });
  assert.equal(exact.telemetry.exactIdHitCount, 1);

  const v2 = rag.updateDocument({
    source: inputSource,
    title: "Lifecycle",
    content: "# Lifecycle\n\nDOC-H1C exact retrieval beta.",
    mimeType: "text/markdown",
    version: "v2",
    capturedAt: "2026-10-06T00:01:00.000Z",
    asOf: "2026-10-06T00:01:00.000Z",
  });
  assert.equal(rag.listDocuments().find((doc) => doc.id === v1.document.id)?.status, "ARCHIVED");
  assert.equal(v2.document.previousDocumentId, v1.document.id);

  const reindexed = rag.reindexDocument({
    documentId: v2.document.id,
    version: "v3",
    parserVersion: "parser-v2",
    chunkingVersion: "chunking-v2",
    metadataVersion: "metadata-v2",
    capturedAt: "2026-10-06T00:02:00.000Z",
    asOf: "2026-10-06T00:02:00.000Z",
  });
  assert.equal(reindexed.document.parserVersion, "parser-v2");
  assert.equal(reindexed.chunks.every((chunk) => chunk.parserVersion === "parser-v2" && chunk.chunkingVersion === "chunking-v2"), true);
  assert.equal(rag.listChunks().filter((chunk) => chunk.documentId === v2.document.id && chunk.current).length, 0);

  rag.archiveDocument(reindexed.document.id);
  assert.equal(rag.retrieve({ query: reindexed.document.id, authorizationScope: scope, topK: 5, runId, taskId, traceId }).results.length, 0);

  rag.deleteDocument(reindexed.document.id);
  assert.equal(rag.listDocuments().find((doc) => doc.id === reindexed.document.id)?.status, "DELETED");
  assert.equal(rag.listEmbeddedChunks().some((item) => reindexed.chunks.some((chunk) => chunk.id === item.chunkId)), false);
});

test("h1c: vector failures fail closed with explicit validation issues", () => {
  const rag = new BuntyRagFoundation(new DeterministicEmbeddingProvider({ dimensions: 4 }));
  const ingested = rag.ingestDocument({
    source: source("h1c-vector"),
    title: "Vector",
    content: "Vector lifecycle content one.\n\nVector lifecycle content two.",
    mimeType: "text/plain",
    version: "v1",
    capturedAt: "2026-10-06T00:00:00.000Z",
    asOf: "2026-10-06T00:00:00.000Z",
  });
  const first = ingested.chunks[0];
  const second = ingested.chunks[1];
  assert.ok(first);
  assert.ok(second);

  rag.setChunkEmbeddingForValidation(first.id, [0, 0, 0, 0]);
  assert.equal(rag.validateVectorState(first.id).issues.includes("NULL_VECTOR"), true);
  assert.throws(() => rag.retrieve({ query: "Vector lifecycle", authorizationScope: scope, topK: 2, runId, taskId, traceId }), /null vector/);

  rag.setChunkEmbeddingForValidation(first.id, [1, 2]);
  assert.equal(rag.validateVectorState(first.id).issues.includes("DIMENSION_MISMATCH"), true);

  rag.setChunkEmbeddingForValidation(first.id, [1, Number.NaN, 0, 0]);
  assert.equal(rag.validateVectorState(first.id).issues.includes("CORRUPTED_VECTOR"), true);

  rag.setChunkEmbeddingForValidation(first.id, [1, 0, 0, 0]);
  rag.setChunkEmbeddingForValidation(second.id, [1, 0, 0, 0]);
  assert.equal(rag.validateVectorState(first.id).issues.includes("DUPLICATE_VECTOR"), true);

  rag.setChunkEmbeddingForValidation(first.id, [1, 0, 0, 0], createBuntyId("INDEX", "stale"));
  assert.equal(rag.validateVectorState(first.id).issues.includes("STALE_INDEX_VERSION"), true);
});

test("h1c: exact identifier retrieval does not depend on semantic similarity", () => {
  const rag = new BuntyRagFoundation(new DeterministicEmbeddingProvider());
  const ingested = rag.ingestDocument({
    source: source("h1c-exact-id"),
    title: "Exact",
    content: "The semantic content intentionally avoids the lookup words.",
    mimeType: "text/plain",
    version: "v1",
    capturedAt: "2026-10-06T00:00:00.000Z",
    asOf: "2026-10-06T00:00:00.000Z",
  });
  const chunk = ingested.chunks[0];
  assert.ok(chunk);

  const byChunk = rag.retrieve({ query: `find ${chunk.id}`, authorizationScope: scope, topK: 1, runId, taskId, traceId });
  const byDocument = rag.retrieve({ query: `find ${ingested.document.id}`, authorizationScope: scope, topK: 5, runId, taskId, traceId });
  const bySource = rag.retrieve({ query: `find ${ingested.document.sourceId}`, authorizationScope: scope, topK: 5, runId, taskId, traceId });

  assert.equal(byChunk.results[0]?.chunk.id, chunk.id);
  assert.equal(byDocument.results.every((result) => result.document.id === ingested.document.id), true);
  assert.equal(bySource.results.every((result) => result.source.id === ingested.document.sourceId), true);
});

test("h1c: memory lifecycle excludes superseded expired conflicted and revoked chains", () => {
  const engine = new BuntyMemoryEngine();
  const active = engine.writeCandidate(memory({ content: "Memory chain version one.", topicKey: "chain" })).memory;
  assert.ok(active);
  const superseding = engine.writeCandidate(memory({ content: "Memory chain version two.", topicKey: "chain", supersedes: active.id })).memory;
  assert.ok(superseding);
  const conflict = engine.writeCandidate(memory({ content: "Conflicting chain claim.", topicKey: "chain" })).memory;
  assert.ok(conflict);
  const revoked = engine.writeCandidate(memory({ content: "Revoked chain memory.", topicKey: "revoked" })).memory;
  assert.ok(revoked);
  engine.revokeMemory(revoked.id);
  const expired = engine.writeCandidate(memory({ content: "Expired chain memory.", topicKey: "expired", expiresAt: "2026-10-05T00:00:00.000Z" })).memory;
  assert.ok(expired);

  const selection = engine.selectRelevantMemory({ query: "chain memory", authorizationScope: scope, projectId, tokenBudget: 500, now: "2026-10-06T00:00:00.000Z" });
  assert.equal(selection.excluded.some((item) => item.memoryId === active.id && item.reason === "SUPERSEDED"), true);
  assert.equal(selection.excluded.some((item) => item.memoryId === conflict.id && item.reason === "CONFLICTED"), true);
  assert.equal(selection.excluded.some((item) => item.memoryId === revoked.id && item.reason === "REVOKED"), true);
  assert.equal(selection.excluded.some((item) => item.memoryId === expired.id && item.reason === "EXPIRED"), true);
});

test("h1c: bounded memory scale selection is measured and deterministic", () => {
  const engine = new BuntyMemoryEngine();
  for (let index = 0; index < 300; index += 1) {
    engine.writeCandidate(memory({ content: `Scale memory ${index} for retrieval topic ${index % 10}.`, topicKey: `scale-${index}` }));
  }
  const first = engine.measureSelectionBaseline({ query: "Scale memory retrieval topic 7", authorizationScope: scope, projectId, tokenBudget: 4000, now: "2026-10-06T00:00:00.000Z" });
  const second = engine.measureSelectionBaseline({ query: "Scale memory retrieval topic 7", authorizationScope: scope, projectId, tokenBudget: 4000, now: "2026-10-06T00:00:00.000Z" });
  assert.equal(first.datasetSize, 300);
  assert.equal(first.consideredCount, 300);
  assert.equal(first.includedCount > 0, true);
  assert.equal(first.durationMs >= 0, true);
  assert.deepEqual(first.deterministicIncludedIds, second.deterministicIncludedIds);
});

test("h1c: RAG and memory use H1-A principal scope for cross-boundary authorization", () => {
  const auth = new AuthorizationEngine();
  const actor = principal();
  const ragDecision = auth.evaluate(actor, { action: "RAG_READ", resource: resource("RAG", "h1c-rag") });
  const memoryDecision = auth.evaluate(actor, { action: "MEMORY_READ", resource: resource("MEMORY", "h1c-memory") });
  assert.equal(ragDecision.decision, "ALLOW");
  assert.equal(memoryDecision.decision, "ALLOW");

  const foreignActor = principal({
    scope: {
      tenantId: createBuntyId("ORG", "foreign"),
      projectIds: [createBuntyId("PRJ", "foreign")],
    },
  });
  const denied = auth.evaluate(foreignActor, { action: "RAG_READ", resource: resource("RAG", "h1c-rag") });
  assert.equal(denied.decision, "DENY");

  const rag = new BuntyRagFoundation(new DeterministicEmbeddingProvider());
  rag.ingestDocument({
    source: source("h1c-auth"),
    title: "Auth",
    content: "Authorized RAG content.",
    mimeType: "text/plain",
    version: "v1",
    capturedAt: "2026-10-06T00:00:00.000Z",
    asOf: "2026-10-06T00:00:00.000Z",
  });
  const crossTenantScope = { ...scope, tenantId: "ORG-FOREIGN000" };
  assert.equal(rag.retrieve({ query: "Authorized RAG content", authorizationScope: crossTenantScope, topK: 3, runId, taskId, traceId }).results.length, 0);

  const memoryEngine = new BuntyMemoryEngine();
  memoryEngine.writeCandidate(memory({ content: "Authorized memory content." }));
  assert.equal(
    memoryEngine.selectRelevantMemory({ query: "Authorized memory content", authorizationScope: crossTenantScope, projectId, tokenBudget: 100, now: "2026-10-06T00:00:00.000Z" }).included.length,
    0,
  );
});
