import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createBuntyId } from "../packages/contracts/src/index.js";
import { sanitizeOperationalError, type BuntyErrorClass } from "../packages/errors/src/index.js";
import { EventRecorder, validateObservationCorrelation } from "../packages/observability/src/index.js";
import {
  buildFileReference,
  createBackupManifest,
  createRecoveryTimingBaseline,
  summarizePerformanceMeasurement,
  validateRemoteBackupAdapter,
  verifyBackupManifest,
} from "../packages/operations/src/index.js";

test("h1e: backup verification detects corrupted checksums missing files and migration metadata", async () => {
  const root = join(process.cwd(), "artifacts", "h1e", "backup-test");
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "config.txt"), "safe config", "utf8");
  const ref = await buildFileReference(root, "config.txt", "AUTHORITATIVE");
  const manifest = createBackupManifest({
    backupId: createBuntyId("BKP", "h1e"),
    createdAt: "2026-10-06T00:00:00.000Z",
    buntyVersion: "0.1.0",
    commitRef: "TEST",
    schemaMigrationVersion: "0004_h1a_auth_rbac.sql",
    fileArtifactRefs: [ref],
    backupType: "CONFIG_METADATA",
    encryptionStatus: "NOT_ENCRYPTED_LOCAL_DEV",
    destination: { type: "LOCAL_FILESYSTEM", uri: root },
    retentionClass: "MANUAL_RELEASE_CHECKPOINT",
  });
  assert.equal((await verifyBackupManifest(root, manifest)).status, "VERIFIED");
  assert.equal((await verifyBackupManifest(root, { ...manifest, fileArtifactRefs: [{ ...ref, checksumSha256: "bad" }] })).status, "FAILED");
  assert.equal((await verifyBackupManifest(root, { ...manifest, fileArtifactRefs: [{ ...ref, relativePath: "missing.txt" }] })).status, "FAILED");
});

test("h1e: remote backup adapters are architecture-ready without live credentials", () => {
  const valid = validateRemoteBackupAdapter({
    provider: "S3_COMPATIBLE",
    endpoint: "https://object-storage.example.invalid",
    bucketOrContainer: "bunty-backups",
    credentialRef: "secret-manager:BACKUP_STORAGE",
    encryptionRequired: true,
  });
  assert.equal(valid.status, "ARCHITECTURE_READY");

  const invalid = validateRemoteBackupAdapter({
    provider: "AZURE_BLOB",
    bucketOrContainer: "",
    credentialRef: "BACKUP_STORAGE_KEY=raw-secret",
    encryptionRequired: true,
  });
  assert.equal(invalid.status, "INVALID");
});

test("h1e: local RPO/RTO and performance baselines are measurements not production guarantees", () => {
  const recovery = createRecoveryTimingBaseline({
    backupDurationMs: 100,
    verificationDurationMs: 50,
    restoreDurationMs: 250,
    measuredAt: "2026-10-06T00:00:00.000Z",
    scope: "LOCAL_SYNTHETIC",
  });
  assert.equal(recovery.guarantee, "NO_PRODUCTION_RPO_RTO_CLAIM");

  const perf = summarizePerformanceMeasurement("authorization", [5, 1, 3, 9, 2], 5);
  assert.equal(perf.p50Ms, 3);
  assert.equal(perf.p95Ms, 9);
  assert.equal(perf.iterations, 5);
});

test("h1e: observability events carry correlation IDs and redact secrets", () => {
  const recorder = new EventRecorder();
  const event = recorder.structured({
    domain: "authorization",
    activity: "policy.evaluate",
    status: "ALLOWED",
    runId: createBuntyId("RUN", "h1e"),
    taskId: createBuntyId("TASK", "h1e"),
    traceId: createBuntyId("TRACE", "h1e"),
    correlationIds: {
      runId: createBuntyId("RUN", "h1e"),
      traceId: createBuntyId("TRACE", "h1e"),
    },
    payload: {
      status: "ALLOW",
      token: "abc123",
    },
  });
  assert.equal(validateObservationCorrelation(event), true);
  assert.equal(event.payload.token, "[REDACTED]");
});

test("h1e: error taxonomy covers required classes and UI sanitization", () => {
  const required: readonly BuntyErrorClass[] = [
    "USER_INPUT",
    "AUTH",
    "POLICY",
    "DEPENDENCY",
    "MODEL",
    "TOOL",
    "DATABASE",
    "NETWORK",
    "TIMEOUT",
    "VALIDATION",
    "SECURITY",
    "INTERNAL",
  ];
  assert.equal(required.length, 12);
  const sanitized = sanitizeOperationalError({
    errorId: createBuntyId("ERR", "h1e"),
    code: "DATABASE_CONNECTION_FAILED",
    class: "DATABASE",
    severity: "HIGH",
    retryable: true,
    component: "postgres://user:secret@example",
    traceId: createBuntyId("TRACE", "h1e-error"),
    recommendedAction: "Retry after dependency health check.",
  });
  assert.equal("component" in sanitized, false);
});
