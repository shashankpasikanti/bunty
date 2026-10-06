import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createBuntyId, phase1ToolContracts } from "../dist/packages/contracts/src/index.js";
import { createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import { evaluateEvidenceSufficiency } from "../dist/packages/evidence/src/index.js";
import { BuntyMemoryEngine, createUserSource } from "../dist/packages/memory/src/index.js";
import { buildFileReference, createBackupManifest, summarizePerformanceMeasurement, verifyBackupManifest } from "../dist/packages/operations/src/index.js";
import { BuntyRagFoundation, DeterministicEmbeddingProvider } from "../dist/packages/rag/src/index.js";
import { AuthorizationEngine, ToolGateway } from "../dist/packages/security/src/index.js";
import { buildCommandCenterModel } from "../dist/packages/ui/src/index.js";

const root = process.cwd();
const evidenceDir = join(root, "artifacts", "h1e", "performance");
const projectId = createBuntyId("PRJ", "h1e-perf");
const userId = createBuntyId("USR", "h1e-perf");
const runId = createBuntyId("RUN", "h1e-perf");
const taskId = createBuntyId("TASK", "h1e-perf");
const traceId = createBuntyId("TRACE", "h1e-perf");
const scope = {
  tenantId: "tenant-h1e",
  projectId,
  userId,
  permissions: ["context:read", "evidence:read", "rag:retrieve", "memory:read", "memory:write"],
};

function measure(name, datasetSize, iterations, fn) {
  const samples = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    fn(index);
    samples.push(performance.now() - started);
  }
  return summarizePerformanceMeasurement(name, samples, datasetSize);
}

async function measureAsync(name, datasetSize, iterations, fn) {
  const samples = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    await fn(index);
    samples.push(performance.now() - started);
  }
  return summarizePerformanceMeasurement(name, samples, datasetSize);
}

const principal = createDevelopmentPrincipal({ userId, projectIds: [projectId], roles: ["OPERATOR"] });
const auth = new AuthorizationEngine();
const rag = new BuntyRagFoundation(new DeterministicEmbeddingProvider());
const memory = new BuntyMemoryEngine();

const ragSource = {
  id: createBuntyId("SRC", "h1e-perf"),
  title: "H1-E performance corpus",
  kind: "PROJECT_DOCUMENT",
  ref: "fixture:h1e",
  authorizationScope: scope,
  trustLevel: "TRUSTED_PROJECT",
  sensitivity: "INTERNAL",
  registeredAt: "2026-10-06T00:00:00.000Z",
};
rag.ingestDocument({
  source: ragSource,
  title: "Performance Corpus",
  content: Array.from({ length: 120 }, (_, index) => `## Section ${index}\nBUNTY performance baseline retrieval content ${index}.`).join("\n\n"),
  mimeType: "text/markdown",
  version: "v1",
  capturedAt: "2026-10-06T00:00:00.000Z",
  asOf: "2026-10-06T00:00:00.000Z",
});

for (let index = 0; index < 500; index += 1) {
  memory.writeCandidate({
    memoryType: "PROJECT_MEMORY",
    projectId,
    userId,
    authorizationScope: scope,
    source: createUserSource(`h1e-${index}`),
    origin: "USER_INSTRUCTION",
    content: `Performance memory ${index} about baseline topic ${index % 20}.`,
    observedAt: "2026-10-06T00:00:00.000Z",
    confidence: 0.9,
    trustLevel: "AUTHORIZED_INTERNAL",
    sensitivity: "INTERNAL",
    retentionPolicy: "PROJECT",
    evidenceIds: [],
    linkage: { runId, taskId, traceId },
    topicKey: `perf-${index}`,
  });
}

const gateway = new ToolGateway(phase1ToolContracts);
const resource = {
  kind: "TOOL",
  resourceId: "TOOL-SANDBOX0001",
  tenantId: principal.scope.tenantId,
  projectId,
  sensitivity: "INTERNAL",
};
const backupReference = await buildFileReference(root, "package.json", "AUTHORITATIVE");

const measurements = [
  measure("authorization-policy", 1, 50, () =>
    auth.evaluate(principal, {
      action: "RAG_READ",
      resource: { kind: "RAG", resourceId: "h1e", tenantId: principal.scope.tenantId, projectId, sensitivity: "INTERNAL" },
    }),
  ),
  measure("rag-retrieval", 120, 30, (index) =>
    rag.retrieve({ query: `baseline retrieval content ${index % 20}`, authorizationScope: scope, topK: 5, runId, taskId, traceId }),
  ),
  measure("memory-selection", 500, 30, (index) =>
    memory.selectRelevantMemory({ query: `baseline topic ${index % 20}`, authorizationScope: scope, projectId, tokenBudget: 2000, now: "2026-10-06T00:00:00.000Z" }),
  ),
  measure("evidence-sufficiency", 1, 50, () => evaluateEvidenceSufficiency([], [], scope)),
  measure("tool-gateway-policy", 1, 50, () =>
    gateway.evaluate({ toolId: "TOOL-SANDBOX0001", requestedScope: "sandbox:phase-1", actionClass: "REVERSIBLE_WRITE", input: {}, principal, resource }),
  ),
  measure("command-center-read-model", 1, 30, () => buildCommandCenterModel()),
  await measureAsync("backup-manifest-verification", 1, 10, async () =>
    verifyBackupManifest(
      root,
      createBackupManifest({
        createdAt: "2026-10-06T00:00:00.000Z",
        buntyVersion: "0.1.0",
        commitRef: "LOCAL",
        schemaMigrationVersion: "0004_h1a_auth_rbac.sql",
        fileArtifactRefs: [backupReference],
        backupType: "CONFIG_METADATA",
        encryptionStatus: "NOT_ENCRYPTED_LOCAL_DEV",
        destination: { type: "LOCAL_FILESYSTEM", uri: "artifacts/h1e/performance" },
        retentionClass: "MANUAL_RELEASE_CHECKPOINT",
      }),
    ),
  ),
];

await mkdir(evidenceDir, { recursive: true });
await writeFile(
  join(evidenceDir, "h1e-performance-baseline.json"),
  JSON.stringify(
    {
      status: "PASS",
      measuredAt: new Date().toISOString(),
      machine: {
        platform: process.platform,
        node: process.version,
      },
      scale: {
        ragDocuments: 1,
        ragSections: 120,
        memoryRecords: 500,
        claim: "LOCAL_SYNTHETIC_NOT_PRODUCTION_SCALE",
      },
      measurements,
    },
    null,
    2,
  ),
  "utf8",
);
console.log(`H1-E performance baseline written to ${join(evidenceDir, "h1e-performance-baseline.json")}`);
