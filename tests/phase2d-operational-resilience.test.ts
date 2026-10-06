import assert from "node:assert/strict";
import test from "node:test";
import { ToolGateway } from "../packages/security/src/index.js";
import {
  McpGateway,
  McpRegistry,
  createBackupManifest,
  defaultMcpRegistryEntry,
  defaultMcpToolContract,
  defaultPersistentDataInventory,
  defaultSecretRequirements,
  redactSecretLikeValues,
  type BackupFileReference,
} from "../packages/operations/src/index.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/index.js";

const fileRefs: readonly BackupFileReference[] = [
  {
    relativePath: "package.json",
    classification: "AUTHORITATIVE",
    checksumSha256: "a".repeat(64),
    sizeBytes: 100,
  },
];
const principal = createDevelopmentPrincipal({ roles: ["OPERATOR"] });

test("phase2d: persistent inventory classifies required state", () => {
  const inventory = defaultPersistentDataInventory();
  assert.equal(inventory.some((item) => item.id === "postgres-relational" && item.classification === "AUTHORITATIVE"), true);
  assert.equal(inventory.some((item) => item.id === "pgvector-records" && item.backupRequired), true);
  assert.equal(inventory.some((item) => item.id === "node-modules" && item.classification === "DO_NOT_BACKUP"), true);
  assert.equal(inventory.some((item) => item.id === "secrets" && item.classification === "SECRET"), true);
});

test("phase2d: backup manifest carries required operational metadata", () => {
  const manifest = createBackupManifest({
    createdAt: "2026-10-05T00:00:00.000Z",
    buntyVersion: "0.1.0",
    commitRef: "WORKTREE-NOT-GIT",
    schemaMigrationVersion: "0003_phase2c_memory_behavior.sql",
    databaseBackupRef: "artifacts/phase2d/backups/BKP-TEST/database.dump",
    fileArtifactRefs: fileRefs,
    backupType: "FULL",
    encryptionStatus: "NOT_ENCRYPTED_LOCAL_DEV",
    destination: { type: "LOCAL_FILESYSTEM", uri: "artifacts/phase2d/backups/BKP-TEST" },
    retentionClass: "MANUAL_RELEASE_CHECKPOINT",
  });
  assert.match(manifest.backupId, /^BKP-/);
  assert.equal(manifest.checksums["package.json"], "a".repeat(64));
  assert.equal(manifest.sizeBytes, 100);
  assert.equal(manifest.verificationStatus, "CREATED");
});

test("phase2d: secret requirements list names only", () => {
  const requirements = defaultSecretRequirements();
  assert.equal(requirements.some((item) => item.name === "DATABASE_URL"), true);
  assert.equal(requirements.some((item) => item.name.includes("=")), false);
});

test("phase2d: secret-like values are redacted before audit", () => {
  const redacted = redactSecretLikeValues({ apiKey: "value", token: "value", ordinary: "kept" });
  assert.equal(redacted.apiKey, "[REDACTED]");
  assert.equal(redacted.token, "[REDACTED]");
  assert.equal(redacted.ordinary, "kept");
});

test("phase2d: MCP read request must pass through Tool Gateway", () => {
  const registry = new McpRegistry([defaultMcpRegistryEntry()]);
  const gateway = new McpGateway(registry, new ToolGateway([defaultMcpToolContract()]));
  const result = gateway.evaluate({
    mcpId: defaultMcpRegistryEntry().mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    actionClass: "READ",
    input: { query: "status" },
    principal,
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
    simulatedResponse: { ok: true },
  });
  assert.equal(result.allowed, true);
  assert.equal(result.audit.mcpId, defaultMcpRegistryEntry().mcpId);
});

test("phase2d: MCP server unavailable fails safely", () => {
  const entry = { ...defaultMcpRegistryEntry(), status: "UNAVAILABLE" as const };
  const result = new McpGateway(new McpRegistry([entry]), new ToolGateway([defaultMcpToolContract()])).evaluate({
    mcpId: entry.mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    actionClass: "READ",
    input: {},
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
  });
  assert.equal(result.status, "SERVER_UNAVAILABLE");
});

test("phase2d: MCP timeout fails safely", () => {
  const entry = defaultMcpRegistryEntry();
  const result = new McpGateway(new McpRegistry([entry]), new ToolGateway([defaultMcpToolContract()])).evaluate({
    mcpId: entry.mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    actionClass: "READ",
    input: {},
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
    simulateTimeout: true,
  });
  assert.equal(result.status, "TIMEOUT");
});

test("phase2d: MCP invalid schema and malformed response fail safely", () => {
  const entry = defaultMcpRegistryEntry();
  const gateway = new McpGateway(new McpRegistry([entry]), new ToolGateway([defaultMcpToolContract()]));
  const invalid = gateway.evaluate({
    mcpId: entry.mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    actionClass: "READ",
    input: [] as unknown as Record<string, unknown>,
    principal,
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
  });
  const malformed = gateway.evaluate({
    mcpId: entry.mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    actionClass: "READ",
    input: {},
    principal,
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
    simulatedResponse: "not-json-object",
  });
  assert.equal(invalid.status, "INVALID_SCHEMA");
  assert.equal(malformed.status, "MALFORMED_RESPONSE");
});

test("phase2d: MCP unauthorized and unknown tools fail safely", () => {
  const entry = defaultMcpRegistryEntry();
  const gateway = new McpGateway(new McpRegistry([entry]), new ToolGateway([defaultMcpToolContract()]));
  assert.equal(gateway.evaluate({
    mcpId: entry.mcpId,
    toolName: "unknown",
    requestedScope: "mcp:local:read",
    actionClass: "READ",
    input: {},
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
  }).status, "UNKNOWN_TOOL");
  assert.equal(gateway.evaluate({
    mcpId: entry.mcpId,
    toolName: "read_context",
    requestedScope: "secrets:read",
    actionClass: "READ",
    input: {},
    principal,
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
  }).status, "UNAUTHORIZED_TOOL");
});

test("phase2d: MCP version mismatch, missing secret, approval and external write denial fail safely", () => {
  const secured = { ...defaultMcpRegistryEntry(), authMethod: "EXTERNAL_SECRET_REF" as const, credentialRef: "MCP_PROVIDER_TOKEN", approvalPolicy: "REQUIRED_FOR_WRITE" as const };
  const gateway = new McpGateway(new McpRegistry([secured]), new ToolGateway([{ ...defaultMcpToolContract(), actionClass: "REVERSIBLE_WRITE", allowedScopes: ["mcp:local:read"] }]));
  const base = {
    mcpId: secured.mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    input: {},
    runId: "RUN-PHASE2DTEST" as const,
    taskId: "TASK-PHASE2DTEST" as const,
    traceId: "TRACE-PHASE2DTEST" as const,
  };
  assert.equal(gateway.evaluate({ ...base, actionClass: "REVERSIBLE_WRITE", observedServerVersion: "wrong" }).status, "VERSION_MISMATCH");
  assert.equal(gateway.evaluate({ ...base, actionClass: "REVERSIBLE_WRITE" }).status, "SECRET_MISSING");
  assert.equal(gateway.evaluate({ ...base, actionClass: "REVERSIBLE_WRITE", secretAvailable: true }).status, "APPROVAL_REQUIRED");

  const openReadEntry = { ...defaultMcpRegistryEntry(), approvalPolicy: "NEVER" as const };
  const externalWrite = new McpGateway(new McpRegistry([openReadEntry]), new ToolGateway([defaultMcpToolContract()])).evaluate({
    mcpId: openReadEntry.mcpId,
    toolName: "read_context",
    requestedScope: "mcp:local:read",
    actionClass: "EXTERNAL_COMMUNICATION",
    input: {},
    runId: "RUN-PHASE2DTEST",
    taskId: "TASK-PHASE2DTEST",
    traceId: "TRACE-PHASE2DTEST",
  });
  assert.equal(externalWrite.status, "EXTERNAL_WRITE_DENIED");
});
