import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { join, normalize, relative, sep } from "node:path";
import type { AuthenticatedPrincipal, BuntyId, ToolActionClass, ToolInvocationRequest } from "../../contracts/src/index.js";
import { createBuntyId } from "../../contracts/src/index.js";
import { ToolGateway } from "../../security/src/index.js";

export type PersistentDataClass = "AUTHORITATIVE" | "REGENERABLE" | "OPTIONAL" | "TEMPORARY" | "SECRET" | "DO_NOT_BACKUP";
export type BackupType = "FULL" | "DATABASE" | "ARTIFACTS" | "CONFIG_METADATA";
export type BackupDestinationType = "LOCAL_FILESYSTEM" | "S3_COMPATIBLE_OBJECT_STORAGE" | "AZURE_BLOB" | "FUTURE_PROVIDER";
export type BackupStatus = "CREATED" | "VERIFIED" | "FAILED" | "CORRUPT" | "RESTORE_VERIFIED";
export type RetentionClass = "DAILY" | "WEEKLY" | "MONTHLY" | "MANUAL_RELEASE_CHECKPOINT";
export type EncryptionStatus = "NOT_ENCRYPTED_LOCAL_DEV" | "EXTERNAL_DESTINATION_ENCRYPTED" | "CUSTOMER_MANAGED";

export interface PersistentDataInventoryItem {
  readonly id: string;
  readonly name: string;
  readonly location: string;
  readonly classification: PersistentDataClass;
  readonly backupRequired: boolean;
  readonly restoreRequirement: string;
  readonly notes: string;
}

export interface BackupDestination {
  readonly type: BackupDestinationType;
  readonly uri: string;
  readonly credentialRef?: string;
}

export type RemoteBackupProvider = "S3_COMPATIBLE" | "AWS_S3" | "AZURE_BLOB" | "VPS_OBJECT_STORAGE";

export interface RemoteBackupAdapterConfig {
  readonly provider: RemoteBackupProvider;
  readonly endpoint?: string;
  readonly bucketOrContainer: string;
  readonly region?: string;
  readonly credentialRef: string;
  readonly encryptionRequired: true;
}

export interface RemoteBackupValidation {
  readonly status: "ARCHITECTURE_READY" | "INVALID";
  readonly checks: readonly { readonly name: string; readonly status: "PASS" | "FAIL"; readonly detail?: string }[];
}

export interface BackupFileReference {
  readonly relativePath: string;
  readonly classification: PersistentDataClass;
  readonly checksumSha256: string;
  readonly sizeBytes: number;
}

export interface BackupManifest {
  readonly backupId: BuntyId<"BKP">;
  readonly createdAt: string;
  readonly buntyVersion: string;
  readonly commitRef: string;
  readonly schemaMigrationVersion: string;
  readonly databaseBackupRef?: string;
  readonly fileArtifactRefs: readonly BackupFileReference[];
  readonly checksums: Readonly<Record<string, string>>;
  readonly sizeBytes: number;
  readonly backupType: BackupType;
  readonly encryptionStatus: EncryptionStatus;
  readonly destination: BackupDestination;
  readonly verificationStatus: BackupStatus;
  readonly retentionClass: RetentionClass;
  readonly restoreTestStatus: BackupStatus;
}

export interface ManifestVerification {
  readonly status: BackupStatus;
  readonly checks: readonly { readonly name: string; readonly status: "PASS" | "FAIL"; readonly detail?: string }[];
}

export interface RecoveryTimingBaseline {
  readonly backupDurationMs: number;
  readonly verificationDurationMs: number;
  readonly restoreDurationMs: number;
  readonly measuredAt: string;
  readonly scope: "LOCAL_SYNTHETIC" | "LOCAL_RUNTIME";
  readonly guarantee: "NO_PRODUCTION_RPO_RTO_CLAIM";
}

export interface PerformanceMeasurement {
  readonly name: string;
  readonly iterations: number;
  readonly datasetSize: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
}

export interface SecretRequirement {
  readonly name: string;
  readonly purpose: string;
  readonly loadingModes: readonly ("ENVIRONMENT_VARIABLE" | "AWS_SECRETS_MANAGER" | "AZURE_KEY_VAULT" | "VPS_SECRET_FILE" | "FUTURE_PROVIDER")[];
}

export type McpTransport = "STDIO" | "HTTP" | "SSE" | "WEBSOCKET" | "FUTURE_TRANSPORT";
export type McpRiskClass = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type McpStatus = "DISABLED" | "HEALTHY" | "UNAVAILABLE" | "VERSION_MISMATCH";
export type McpApprovalPolicy = "NEVER" | "REQUIRED_FOR_WRITE" | "ALWAYS";
export type McpAuthMethod = "NONE" | "EXTERNAL_SECRET_REF" | "OAUTH_EXTERNAL" | "FUTURE_PROVIDER";
export type McpDataClassification = "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | "SECRET_METADATA_ONLY";

export interface McpRegistryEntry {
  readonly mcpId: BuntyId<"MCP">;
  readonly name: string;
  readonly serverVersion: string;
  readonly transport: McpTransport;
  readonly capabilities: readonly string[];
  readonly allowedTools: readonly string[];
  readonly riskClass: McpRiskClass;
  readonly authMethod: McpAuthMethod;
  readonly credentialRef?: string;
  readonly scope: string;
  readonly status: McpStatus;
  readonly health: "UNKNOWN" | "PASS" | "FAIL";
  readonly timeoutMs: number;
  readonly approvalPolicy: McpApprovalPolicy;
  readonly dataClassification: McpDataClassification;
  readonly lastVerifiedAt?: string;
  readonly configurationVersion: string;
  readonly gatewayToolId: BuntyId<"TOOL">;
}

export interface McpGatewayRequest {
  readonly mcpId: BuntyId<"MCP">;
  readonly toolName: string;
  readonly requestedScope: string;
  readonly actionClass: ToolActionClass;
  readonly input: Readonly<Record<string, unknown>>;
  readonly principal?: AuthenticatedPrincipal;
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
  readonly secretAvailable?: boolean;
  readonly approvalGranted?: boolean;
  readonly observedServerVersion?: string;
  readonly simulatedResponse?: unknown;
  readonly simulateTimeout?: boolean;
}

export interface McpGatewayResult {
  readonly allowed: boolean;
  readonly status:
    | "ALLOWED"
    | "SERVER_UNAVAILABLE"
    | "TIMEOUT"
    | "INVALID_SCHEMA"
    | "MALFORMED_RESPONSE"
    | "UNAUTHORIZED_TOOL"
    | "UNKNOWN_TOOL"
    | "VERSION_MISMATCH"
    | "SECRET_MISSING"
    | "APPROVAL_REQUIRED"
    | "EXTERNAL_WRITE_DENIED";
  readonly reason: string;
  readonly audit: {
    readonly runId: BuntyId<"RUN">;
    readonly taskId: BuntyId<"TASK">;
    readonly traceId: BuntyId<"TRACE">;
    readonly toolId: BuntyId<"TOOL">;
    readonly mcpId: BuntyId<"MCP">;
  };
}

export function defaultPersistentDataInventory(): readonly PersistentDataInventoryItem[] {
  return [
    { id: "postgres-relational", name: "PostgreSQL relational data", location: "PostgreSQL", classification: "AUTHORITATIVE", backupRequired: true, restoreRequirement: "pg_dump/pg_restore", notes: "Goals, runs, tasks, approvals, evidence, audit and process events." },
    { id: "pgvector-records", name: "pgvector-backed embeddings", location: "PostgreSQL pgvector", classification: "AUTHORITATIVE", backupRequired: true, restoreRequirement: "pg_dump/pg_restore with vector extension", notes: "Dense vectors and index metadata are part of the database backup." },
    { id: "rag-metadata", name: "RAG sources/documents/chunks", location: "PostgreSQL", classification: "AUTHORITATIVE", backupRequired: true, restoreRequirement: "database restore", notes: "Source metadata, chunks, retrieval runs and evidence links." },
    { id: "memory", name: "Memory and behavioral intelligence", location: "PostgreSQL", classification: "AUTHORITATIVE", backupRequired: true, restoreRequirement: "database restore", notes: "Memory records, current-intent events and behavior observations." },
    { id: "migrations", name: "Database migrations", location: "packages/database/migrations", classification: "AUTHORITATIVE", backupRequired: true, restoreRequirement: "repository recovery", notes: "Required to reconcile schema after restore." },
    { id: "generated-evidence", name: "Generated evidence bundles", location: "artifacts", classification: "OPTIONAL", backupRequired: true, restoreRequirement: "artifact restore when audit trail is needed", notes: "Classify per artifact; not every file is authoritative." },
    { id: "experiment-evidence", name: "Experiment outputs", location: "artifacts/experiments", classification: "OPTIONAL", backupRequired: true, restoreRequirement: "artifact restore for reproducibility", notes: "Jev shadow outputs do not change authority." },
    { id: "node-modules", name: "Installed dependencies", location: "node_modules", classification: "DO_NOT_BACKUP", backupRequired: false, restoreRequirement: "npm ci", notes: "Regenerate from package-lock.json." },
    { id: "dist", name: "Compiled JavaScript", location: "dist", classification: "REGENERABLE", backupRequired: false, restoreRequirement: "npm run build", notes: "Build output is not authoritative." },
    { id: "secrets", name: "Secrets and credentials", location: "environment/secret manager", classification: "SECRET", backupRequired: false, restoreRequirement: "restore from approved secret manager", notes: "Names only may be documented; values are never backed up." },
    { id: "runtime-temp", name: "Temporary runtime files", location: "tmp/cache", classification: "TEMPORARY", backupRequired: false, restoreRequirement: "none", notes: "Do not rely on temporary state for recovery." },
  ];
}

export function defaultSecretRequirements(): readonly SecretRequirement[] {
  return [
    { name: "DATABASE_URL", purpose: "BUNTY PostgreSQL connection string", loadingModes: ["ENVIRONMENT_VARIABLE", "AWS_SECRETS_MANAGER", "AZURE_KEY_VAULT", "VPS_SECRET_FILE", "FUTURE_PROVIDER"] },
    { name: "OPENROUTER_API_KEY", purpose: "Optional model/provider credential", loadingModes: ["ENVIRONMENT_VARIABLE", "AWS_SECRETS_MANAGER", "AZURE_KEY_VAULT", "VPS_SECRET_FILE", "FUTURE_PROVIDER"] },
    { name: "JEV_API_KEY", purpose: "Optional Jev shadow provider credential", loadingModes: ["ENVIRONMENT_VARIABLE", "AWS_SECRETS_MANAGER", "AZURE_KEY_VAULT", "VPS_SECRET_FILE", "FUTURE_PROVIDER"] },
    { name: "MCP_*", purpose: "External MCP provider credentials by approved connector", loadingModes: ["ENVIRONMENT_VARIABLE", "AWS_SECRETS_MANAGER", "AZURE_KEY_VAULT", "VPS_SECRET_FILE", "FUTURE_PROVIDER"] },
    { name: "BACKUP_STORAGE_*", purpose: "Object storage or filesystem backup destination credentials", loadingModes: ["ENVIRONMENT_VARIABLE", "AWS_SECRETS_MANAGER", "AZURE_KEY_VAULT", "VPS_SECRET_FILE", "FUTURE_PROVIDER"] },
  ];
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  hash.update(await fs.readFile(path));
  return hash.digest("hex");
}

export async function buildFileReference(root: string, relativePath: string, classification: PersistentDataClass): Promise<BackupFileReference> {
  const normalized = normalize(relativePath);
  if (normalized.startsWith("..") || normalized.includes(`..${sep}`)) {
    throw new Error(`Backup file must stay inside repository root: ${relativePath}`);
  }
  const absolutePath = join(root, normalized);
  const stats = await fs.stat(absolutePath);
  if (!stats.isFile()) throw new Error(`Backup reference is not a file: ${relativePath}`);
  return {
    relativePath: normalized.split(sep).join("/"),
    classification,
    checksumSha256: await sha256File(absolutePath),
    sizeBytes: stats.size,
  };
}

export function createBackupManifest(input: {
  readonly backupId?: BuntyId<"BKP">;
  readonly createdAt: string;
  readonly buntyVersion: string;
  readonly commitRef: string;
  readonly schemaMigrationVersion: string;
  readonly databaseBackupRef?: string;
  readonly fileArtifactRefs: readonly BackupFileReference[];
  readonly backupType: BackupType;
  readonly encryptionStatus: EncryptionStatus;
  readonly destination: BackupDestination;
  readonly retentionClass: RetentionClass;
  readonly verificationStatus?: BackupStatus;
  readonly restoreTestStatus?: BackupStatus;
}): BackupManifest {
  const checksums = Object.fromEntries(input.fileArtifactRefs.map((ref) => [ref.relativePath, ref.checksumSha256]));
  const base = {
    backupId: input.backupId ?? createBuntyId("BKP", `${input.createdAt}-${input.backupType}`),
    createdAt: input.createdAt,
    buntyVersion: input.buntyVersion,
    commitRef: input.commitRef,
    schemaMigrationVersion: input.schemaMigrationVersion,
    fileArtifactRefs: input.fileArtifactRefs,
    checksums,
    sizeBytes: input.fileArtifactRefs.reduce((sum, ref) => sum + ref.sizeBytes, 0),
    backupType: input.backupType,
    encryptionStatus: input.encryptionStatus,
    destination: input.destination,
    verificationStatus: input.verificationStatus ?? "CREATED",
    retentionClass: input.retentionClass,
    restoreTestStatus: input.restoreTestStatus ?? "CREATED",
  };
  return input.databaseBackupRef === undefined ? base : { ...base, databaseBackupRef: input.databaseBackupRef };
}

export async function verifyBackupManifest(root: string, manifest: BackupManifest): Promise<ManifestVerification> {
  const checks: { name: string; status: "PASS" | "FAIL"; detail?: string }[] = [];
  checks.push({ name: "manifest-has-backup-id", status: manifest.backupId.startsWith("BKP-") ? "PASS" : "FAIL" });
  checks.push({ name: "schema-migration-version-present", status: manifest.schemaMigrationVersion.length > 0 ? "PASS" : "FAIL" });
  checks.push({ name: "destination-present", status: manifest.destination.uri.length > 0 ? "PASS" : "FAIL" });
  checks.push({ name: "migration-version-current", status: manifest.schemaMigrationVersion >= "0004_h1a_auth_rbac.sql" ? "PASS" : "FAIL" });
  checks.push({ name: "manifest-file-refs-present", status: manifest.fileArtifactRefs.length > 0 ? "PASS" : "FAIL" });

  for (const ref of manifest.fileArtifactRefs) {
    const path = join(root, ref.relativePath);
    try {
      const stats = await fs.stat(path);
      const checksum = await sha256File(path);
      checks.push({ name: `file-exists:${ref.relativePath}`, status: stats.isFile() && stats.size > 0 ? "PASS" : "FAIL" });
      checks.push({ name: `checksum:${ref.relativePath}`, status: checksum === ref.checksumSha256 ? "PASS" : "FAIL" });
    } catch (error) {
      checks.push({ name: `file:${ref.relativePath}`, status: "FAIL", detail: String(error) });
    }
  }

  if (manifest.databaseBackupRef) {
    try {
      const stats = await fs.stat(join(root, manifest.databaseBackupRef));
      checks.push({ name: "database-backup-ref", status: stats.isFile() && stats.size > 0 ? "PASS" : "FAIL" });
    } catch (error) {
      checks.push({ name: "database-backup-ref", status: "FAIL", detail: String(error) });
    }
  }

  return {
    status: checks.every((check) => check.status === "PASS") ? "VERIFIED" : "FAILED",
    checks,
  };
}

export function validateRemoteBackupAdapter(config: RemoteBackupAdapterConfig): RemoteBackupValidation {
  const checks = [
    { name: "provider-supported", status: ["S3_COMPATIBLE", "AWS_S3", "AZURE_BLOB", "VPS_OBJECT_STORAGE"].includes(config.provider) ? "PASS" as const : "FAIL" as const },
    { name: "destination-present", status: config.bucketOrContainer.trim().length > 0 ? "PASS" as const : "FAIL" as const },
    { name: "credential-reference-only", status: config.credentialRef.trim().length > 0 && !config.credentialRef.includes("=") ? "PASS" as const : "FAIL" as const },
    { name: "encryption-required", status: config.encryptionRequired === true ? "PASS" as const : "FAIL" as const },
  ];
  return {
    status: checks.every((check) => check.status === "PASS") ? "ARCHITECTURE_READY" : "INVALID",
    checks,
  };
}

export function createRecoveryTimingBaseline(input: {
  readonly backupDurationMs: number;
  readonly verificationDurationMs: number;
  readonly restoreDurationMs: number;
  readonly measuredAt: string;
  readonly scope: RecoveryTimingBaseline["scope"];
}): RecoveryTimingBaseline {
  return {
    ...input,
    guarantee: "NO_PRODUCTION_RPO_RTO_CLAIM",
  };
}

export function summarizePerformanceMeasurement(name: string, samplesMs: readonly number[], datasetSize: number): PerformanceMeasurement {
  const sorted = [...samplesMs].sort((left, right) => left - right);
  return {
    name,
    iterations: sorted.length,
    datasetSize,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
  };
}

export class McpRegistry {
  private readonly entries = new Map<BuntyId<"MCP">, McpRegistryEntry>();

  constructor(entries: readonly McpRegistryEntry[] = []) {
    for (const entry of entries) this.register(entry);
  }

  register(entry: McpRegistryEntry): void {
    if (entry.credentialRef?.includes("=")) throw new Error("MCP registry stores credential references only, never raw values.");
    this.entries.set(entry.mcpId, entry);
  }

  get(mcpId: BuntyId<"MCP">): McpRegistryEntry | undefined {
    return this.entries.get(mcpId);
  }

  list(): readonly McpRegistryEntry[] {
    return [...this.entries.values()];
  }
}

export class McpGateway {
  constructor(private readonly registry: McpRegistry, private readonly toolGateway: ToolGateway) {}

  evaluate(request: McpGatewayRequest): McpGatewayResult {
    const entry = this.registry.get(request.mcpId);
    const audit = {
      runId: request.runId,
      taskId: request.taskId,
      traceId: request.traceId,
      toolId: entry?.gatewayToolId ?? createBuntyId("TOOL", "unknown mcp"),
      mcpId: request.mcpId,
    };
    if (!entry) return { allowed: false, status: "SERVER_UNAVAILABLE", reason: "MCP entry is not registered.", audit };
    if (entry.status === "UNAVAILABLE" || entry.status === "DISABLED") return { allowed: false, status: "SERVER_UNAVAILABLE", reason: "MCP server is not available.", audit };
    if (request.simulateTimeout) return { allowed: false, status: "TIMEOUT", reason: "MCP server timed out before policy-safe completion.", audit };
    if (request.observedServerVersion && request.observedServerVersion !== entry.serverVersion) return { allowed: false, status: "VERSION_MISMATCH", reason: "MCP server version does not match registry.", audit };
    if (entry.authMethod !== "NONE" && request.secretAvailable !== true) return { allowed: false, status: "SECRET_MISSING", reason: "MCP credential is required but not available.", audit };
    if (!entry.allowedTools.includes(request.toolName)) return { allowed: false, status: "UNKNOWN_TOOL", reason: "Requested MCP tool is not registered for this server.", audit };
    if ((entry.approvalPolicy === "ALWAYS" || (entry.approvalPolicy === "REQUIRED_FOR_WRITE" && request.actionClass !== "READ")) && request.approvalGranted !== true) {
      return { allowed: false, status: "APPROVAL_REQUIRED", reason: "MCP request requires explicit approval.", audit };
    }
    if (["EXTERNAL_COMMUNICATION", "FINANCIAL", "DESTRUCTIVE", "PHYSICAL"].includes(request.actionClass) && request.approvalGranted !== true) {
      return { allowed: false, status: "EXTERNAL_WRITE_DENIED", reason: "External or high-impact MCP action denied without approval.", audit };
    }

    const mcpProjectId = request.principal?.scope.projectIds[0];
    const toolRequest: ToolInvocationRequest = {
      toolId: entry.gatewayToolId,
      requestedScope: request.requestedScope,
      actionClass: request.actionClass,
      input: request.input,
      ...(request.principal
        ? {
            principal: request.principal,
            resource: {
              kind: "MCP",
              resourceId: request.mcpId,
              tenantId: request.principal.scope.tenantId,
              ...(mcpProjectId ? { projectId: mcpProjectId } : {}),
              sensitivity: entry.dataClassification === "SECRET_METADATA_ONLY" ? "RESTRICTED" : "INTERNAL",
            },
          }
        : {}),
    };
    const gatewayResult = this.toolGateway.evaluate(toolRequest);
    if (!gatewayResult.allowed) return { allowed: false, status: "UNAUTHORIZED_TOOL", reason: gatewayResult.reason, audit };
    if (!isPlainRecord(request.input)) return { allowed: false, status: "INVALID_SCHEMA", reason: "MCP input must be a JSON object.", audit };
    if (request.simulatedResponse !== undefined && !isPlainRecord(request.simulatedResponse)) {
      return { allowed: false, status: "MALFORMED_RESPONSE", reason: "MCP response failed output validation.", audit };
    }

    return { allowed: true, status: "ALLOWED", reason: "MCP request allowed through BUNTY Tool Gateway.", audit };
  }
}

export function defaultMcpRegistryEntry(): McpRegistryEntry {
  return {
    mcpId: createBuntyId("MCP", "local read only mcp"),
    name: "local-read-only-reference",
    serverVersion: "phase2d-v1",
    transport: "STDIO",
    capabilities: ["read"],
    allowedTools: ["read_context"],
    riskClass: "LOW",
    authMethod: "NONE",
    scope: "mcp:local:read",
    status: "HEALTHY",
    health: "PASS",
    timeoutMs: 5000,
    approvalPolicy: "NEVER",
    dataClassification: "INTERNAL",
    lastVerifiedAt: new Date(0).toISOString(),
    configurationVersion: "phase2d-v1",
    gatewayToolId: "TOOL-MCPREAD0001",
  };
}

export function defaultMcpToolContract() {
  return {
    toolId: "TOOL-MCPREAD0001" as BuntyId<"TOOL">,
    version: "phase2d-v1",
    name: "mcp-read-only-adapter",
    purpose: "Route approved MCP read requests through BUNTY policy and audit controls.",
    actionClass: "READ" as ToolActionClass,
    allowedScopes: ["mcp:local:read"],
    forbiddenScopes: ["mcp:external:write", "prod:*", "secrets:*"],
    timeoutMs: 5000,
    approvalRequired: false,
    auditEventName: "mcp.invocation.completed",
  };
}

export function redactSecretLikeValues(input: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(input).map(([key, value]) => (/key|secret|token|password/i.test(key) ? [key, "[REDACTED]"] : [key, value])));
}

export function repositoryRelativePath(root: string, file: string): string {
  return relative(root, file).split(sep).join("/");
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function percentile(sortedSamples: readonly number[], percentileRank: number): number {
  if (sortedSamples.length === 0) return 0;
  const index = Math.min(sortedSamples.length - 1, Math.max(0, Math.ceil((percentileRank / 100) * sortedSamples.length) - 1));
  return Number((sortedSamples[index] ?? 0).toFixed(4));
}
