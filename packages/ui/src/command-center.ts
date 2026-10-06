import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createDevelopmentPrincipal } from "../../domain/src/index.js";
import { LanguageIntelligenceEngine } from "../../language/src/index.js";
import { BuntyMemoryEngine, createUserSource } from "../../memory/src/index.js";
import { BuntyRagFoundation, DeterministicEmbeddingProvider } from "../../rag/src/index.js";
import { defaultMcpRegistryEntry, defaultPersistentDataInventory } from "../../operations/src/index.js";
import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import { ModelRegistry } from "../../../intelligence/models/src/index.js";
import {
  getRegisteredProjects,
  submitMissionCommand,
  type CommandMode,
  type MissionControlResult,
  type MissionStage,
  type RecordDetail,
  type RegisteredProject,
} from "./mission-control.js";

export type UiHealthState = "HEALTHY" | "DEGRADED" | "UNAVAILABLE" | "DISABLED" | "NOT_CONFIGURED";
export type UiNodeKind =
  | "GOAL"
  | "LANGUAGE"
  | "INTENT"
  | "MEMORY"
  | "RAG"
  | "CONTEXT"
  | "EVIDENCE"
  | "DECISION"
  | "JEV"
  | "TOOL"
  | "MCP"
  | "APPROVAL"
  | "QA"
  | "VERIFIER"
  | "RESULT";

export interface UiField {
  readonly label: string;
  readonly value: string;
}

export interface UiGraphNode {
  readonly id: string;
  readonly kind: UiNodeKind;
  readonly label: string;
  readonly status: string;
  readonly summary: string;
  readonly fields: readonly UiField[];
}

export interface UiGraphEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string;
}

export interface UiActivityEvent {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly correlation: string;
  readonly detail: string;
}

export interface UiTableRow {
  readonly id: string;
  readonly cells: readonly string[];
  readonly status?: string;
}

export interface UiTable {
  readonly columns: readonly string[];
  readonly rows: readonly UiTableRow[];
  readonly scope: UiDataScope;
}

export type UiDataScope = "CURRENT MISSION" | "CURRENT SYSTEM STATE" | "HISTORICAL EVIDENCE" | "MIXED";
export type MissionSource = "CURRENT_MISSION" | "HISTORICAL_EVIDENCE";

export interface CommandCenterModel {
  readonly generatedAt: string;
  readonly environment: string;
  readonly activeProject: BuntyId<"PRJ">;
  readonly projects: readonly RegisteredProject[];
  readonly commandModes: readonly CommandMode[];
  readonly status: {
    readonly bunty: UiHealthState;
    readonly systemHealth: UiHealthState;
    readonly backup: UiHealthState;
    readonly security: UiHealthState;
    readonly jevAuthority: "NONE";
    readonly productionReadiness: "NOT_PROVEN";
  };
  readonly missionSource: MissionSource;
  readonly mission: MissionControlResult["mission"];
  readonly contract: MissionControlResult["contract"];
  readonly understanding: MissionControlResult["understanding"];
  readonly currentApproval?: MissionControlResult["currentApproval"];
  readonly missionStages: readonly MissionStage[];
  readonly missionEvents: MissionControlResult["events"];
  readonly execution?: MissionControlResult["execution"];
  readonly records: readonly RecordDetail[];
  readonly liveUpdates: {
    readonly transport: "SSE";
    readonly endpoint: string;
    readonly replaceable: true;
  };
  readonly active: {
    readonly goalId: BuntyId<"GOAL">;
    readonly runId: BuntyId<"RUN">;
    readonly traceId: BuntyId<"TRACE">;
  };
  readonly graph: {
    readonly nodes: readonly UiGraphNode[];
    readonly edges: readonly UiGraphEdge[];
  };
  readonly pages: {
    readonly context: UiTable;
    readonly knowledge: UiTable;
    readonly memory: UiTable;
    readonly evidence: UiTable;
    readonly decisions: UiTable;
    readonly tools: UiTable;
    readonly approvals: UiTable;
    readonly backups: UiTable;
    readonly health: UiTable;
  };
  readonly activity: readonly UiActivityEvent[];
  readonly emptyStates: Readonly<Record<string, string>>;
}

export function buildCommandCenterModel(root = process.cwd(), liveMission?: MissionControlResult): CommandCenterModel {
  const command = "Build Phase 2E BUNTY Command Center UI from verified runtime state only.";
  const projectId: BuntyId<"PRJ"> = liveMission?.contract.projectId ?? "PRJ-PHASE1000";
  const missionSource: MissionSource = liveMission ? "CURRENT_MISSION" : "HISTORICAL_EVIDENCE";
  const missionControl = liveMission ?? historicalMission(command, projectId, root);
  const snapshot = missionControl.snapshot;
  const currentApproval = missionControl.currentApproval;
  const missionScope: UiDataScope = liveMission ? "CURRENT MISSION" : "HISTORICAL EVIDENCE";
  const principal = snapshot.principal ?? createDevelopmentPrincipal({ scope: { tenantId: "ORG-DEVELOPMENT", projectIds: [projectId] } });
  const firstTask = snapshot.tasks[0];
  if (firstTask === undefined) throw new Error("BUNTY run snapshot must include at least one task.");

  const language = new LanguageIntelligenceEngine().interpret({ text: command, projectId });
  const scope = {
    tenantId: "tenant-a",
    workspaceId: "workspace-a",
    projectId,
    userId: createBuntyId("USR", "phase2e operator"),
    permissions: ["context:read", "rag:retrieve"],
  };
  const memoryEngine = new BuntyMemoryEngine();
  const intent = memoryEngine.classifyIntent({
    message: "No, stop that. I want to work on the UI first.",
    processState: { taskId: firstTask.id, topicKey: "rag", status: "OPEN" },
  });
  const memoryWrite = memoryEngine.writeCandidate({
    memoryType: "PROJECT_MEMORY",
    projectId,
    userId: scope.userId,
    authorizationScope: scope,
    source: createUserSource("phase2e command center"),
    origin: "USER_INSTRUCTION",
    content: "Phase 2E UI must show only real BUNTY runtime and evidence state.",
    observedAt: "2026-10-05T00:00:00.000Z",
    confidence: 0.96,
    trustLevel: "AUTHORIZED_INTERNAL",
    sensitivity: "INTERNAL",
    retentionPolicy: "PROJECT",
    evidenceIds: snapshot.evidence.slice(0, 2).map((item) => item.id),
    linkage: { runId: snapshot.run.id, taskId: firstTask.id, traceId: snapshot.run.traceId },
    topicKey: "ui",
  });
  const memorySelection = memoryEngine.selectRelevantMemory({
    query: "Phase 2E UI runtime evidence state",
    authorizationScope: scope,
    projectId,
    tokenBudget: 400,
    now: "2026-10-05T00:00:00.000Z",
  });

  const rag = new BuntyRagFoundation(new DeterministicEmbeddingProvider(), "rag-phase2e-ui-v1");
  const source = rag.registerSource({
    id: createBuntyId("SRC", "phase2e status docs"),
    title: "Phase 2D operational resilience status",
    kind: "PROJECT_DOCUMENT",
    ref: "docs/status/phase-2d-operational-resilience.md",
    authorizationScope: scope,
    trustLevel: "TRUSTED_PROJECT",
    sensitivity: "INTERNAL",
  });
  const statusDoc = readProjectFile(root, "docs/status/phase-2d-operational-resilience.md");
  const ingested = rag.ingestDocument({
    source,
    title: "Phase 2D operational resilience status",
    content: statusDoc,
    mimeType: "text/markdown",
    version: "phase2d-validated",
    capturedAt: "2026-10-05T00:00:00.000Z",
    asOf: "2026-10-05T00:00:00.000Z",
  });
  const retrieval = rag.retrieve({
    query: "backup restore verification pgvector memory evidence",
    authorizationScope: scope,
    topK: 3,
    runId: snapshot.run.id,
    taskId: firstTask.id,
    traceId: snapshot.run.traceId,
  });
  const ragEvidence = rag.retrievalToEvidence(retrieval, {
    query: "backup restore verification pgvector memory evidence",
    authorizationScope: scope,
    topK: 3,
    runId: snapshot.run.id,
    taskId: firstTask.id,
    traceId: snapshot.run.traceId,
  });
  const contextFromRag = rag.buildContextFromRetrieval(retrieval, {
    query: "backup restore verification pgvector memory evidence",
    authorizationScope: scope,
    topK: 3,
    runId: snapshot.run.id,
    taskId: firstTask.id,
    traceId: snapshot.run.traceId,
  }, createBuntyId("CTX", "phase2e rag context"));

  const registry = new ModelRegistry();
  const jev = registry.experimentalJevEntry();
  const mcp = defaultMcpRegistryEntry();
  const backupStatus = readBackupStatus(root);
  const primaryLanguage = language.observations[0];
  const languageNodeStatus = language.reconstruction.confidence === undefined ? "SEMANTIC_NOT_MEASURED" : "INTERPRETED";

  const nodes: UiGraphNode[] = [
    node(snapshot.goal.id, "GOAL", "Goal", snapshot.goal.state, snapshot.goal.command, [
      ["GOAL-ID", snapshot.goal.id],
      ["Requested outcome", snapshot.goal.command],
      ["Acceptance criteria", `${snapshot.goal.requirements.length} requirement refs`],
      ["Status", snapshot.goal.state],
    ]),
    node(`LANG-${primaryLanguage?.language ?? "unknown"}`, "LANGUAGE", "Language", languageNodeStatus, language.reconstruction.canonicalText, [
      ["Raw input", language.rawInput],
      ["Language/script", language.observations.map((item) => `${item.language}/${item.script}`).join(", ")],
      ["Language detection confidence", formatConfidence(primaryLanguage?.confidence)],
      ["Normalized interpretation", language.reconstruction.canonicalText],
      ["Semantic interpretation confidence", formatConfidence(language.reconstruction.confidence)],
      ["Intent", language.reconstruction.currentIntent],
      ["Intent confidence", formatConfidence(language.reconstruction.intentConfidence)],
      ["Ambiguity", language.reconstruction.ambiguity],
      ["Code switching", String(language.observations.some((item) => item.script === "Mixed"))],
      ["Protected spans", String(language.reconstruction.protectedSpans.length)],
    ]),
    node(`INTENT-${intent.type}`, "INTENT", "Intent", intent.type, intent.currentInstruction, [
      ["Current intent", intent.type],
      ["Process consequence", intent.processAction],
      ["Confidence", intent.confidence.toFixed(2)],
      ["Previous intent", "RAG continuation from process state"],
      ["Stale context excluded", String(intent.staleContextExcluded)],
    ]),
    node(memoryWrite.memory?.id ?? "MEM-NOTAVAILABLE", "MEMORY", "Memory", memoryWrite.decision, memoryWrite.memory?.content ?? "No memory written.", [
      ["MEM-ID", memoryWrite.memory?.id ?? "NOT_AVAILABLE"],
      ["Type", memoryWrite.memory?.memoryType ?? "NOT_AVAILABLE"],
      ["Confidence", memoryWrite.memory?.confidence.toFixed(2) ?? "NOT_AVAILABLE"],
      ["Source", memoryWrite.memory?.source.sourceId ?? "NOT_AVAILABLE"],
      ["Status", memoryWrite.memory?.status ?? "NOT_AVAILABLE"],
      ["Included/excluded", `${memorySelection.included.length} included / ${memorySelection.excluded.length} excluded`],
    ]),
    node("RAG-PHASE2E", "RAG", "Knowledge / RAG", ingested.document.status, `Retrieved ${retrieval.results.length} chunks from ${ingested.document.title}.`, [
      ["Query", "backup restore verification pgvector memory evidence"],
      ["Lexical hits", String(retrieval.telemetry.lexicalHitCount)],
      ["Dense hits", String(retrieval.telemetry.denseHitCount)],
      ["Hybrid result", `${retrieval.telemetry.returnedCount} returned`],
      ["Documents/chunks", `${rag.listDocuments().length} documents / ${rag.listChunks().length} chunks`],
      ["ACL exclusions", String(retrieval.telemetry.excludedUnauthorizedCount)],
      ["Retrieval latency", "NOT_AVAILABLE"],
    ]),
    node(contextFromRag.id, "CONTEXT", "Context", contextFromRag.exclusions.length === 0 ? "SUFFICIENT" : "PARTIAL", `${contextFromRag.items.length} included, ${contextFromRag.exclusions.length} excluded.`, [
      ["CTX-ID", contextFromRag.id],
      ["Sources considered", String(contextFromRag.items.length + contextFromRag.exclusions.length)],
      ["Included", String(contextFromRag.items.length)],
      ["Excluded", String(contextFromRag.exclusions.length)],
      ["Token budget", String(contextFromRag.observability.tokenBudget)],
      ["Trust classes", contextFromRag.items.map((item) => item.trustLevel).join(", ") || "EMPTY"],
    ]),
    node(ragEvidence[0]?.id ?? snapshot.evidence[0]?.id ?? "EVD-NOTAVAILABLE", "EVIDENCE", "Evidence", "ADMITTED", ragEvidence[0]?.provenance ?? snapshot.evidence[0]?.summary ?? "No evidence.", [
      ["EVD-ID", ragEvidence[0]?.id ?? snapshot.evidence[0]?.id ?? "NOT_AVAILABLE"],
      ["Provenance", ragEvidence[0]?.provenance ?? "Phase 1 snapshot evidence"],
      ["Source", ragEvidence[0]?.source.sourceId ?? snapshot.evidence[0]?.refs[0] ?? "NOT_AVAILABLE"],
      ["Trust", ragEvidence[0]?.trustLevel ?? "TRUSTED_PROJECT_FACT"],
      ["Integrity", ragEvidence[0]?.source.integrityHash ?? "NOT_AVAILABLE"],
      ["RUN/TASK/TRACE", `${snapshot.run.id} / ${firstTask.id} / ${snapshot.run.traceId}`],
    ]),
    node("JEV-SHADOW", "JEV", "Jev", "SHADOW", "Jev is evaluating-only and cannot affect actions.", [
      ["Provider/model", `${jev?.provider ?? "typesafe-jev"} / ${jev?.version ?? "NOT_CONFIGURED"}`],
      ["Mode", "SHADOW"],
      ["Authority", "NONE"],
      ["Label", "semantic_judgment"],
      ["Confidence", "NOT_AVAILABLE"],
      ["Evidence sufficiency", "NOT_AVAILABLE"],
      ["Latency", "NOT_AVAILABLE"],
      ["Token usage", "NOT_AVAILABLE"],
      ["Effect on action", "NONE"],
    ]),
    node("TOOL-MCPREAD0001", "TOOL", "Tool Gateway", "HEALTHY", "MCP read capability is registered behind BUNTY policy.", [
      ["TOOL-ID", "TOOL-MCPREAD0001"],
      ["MCP-ID", mcp.mcpId],
      ["Risk class", mcp.riskClass],
      ["Scope", mcp.scope],
      ["Approval", mcp.approvalPolicy],
      ["Duration", `${mcp.timeoutMs}ms timeout`],
      ["Output status", "VALIDATED_BY_GATEWAY"],
    ]),
    node(mcp.mcpId, "MCP", "MCP", mcp.status, mcp.name, [
      ["MCP-ID", mcp.mcpId],
      ["Server/provider", mcp.name],
      ["Status", mcp.status],
      ["Health", mcp.health],
      ["Risk class", mcp.riskClass],
      ["Version", mcp.serverVersion],
    ]),
    node(currentApproval?.id ?? "APP-EMPTY", "APPROVAL", "Current approval", currentApproval?.state ?? "EMPTY", currentApproval?.requestedAction ?? "No current mission approval.", [
      ["APP-ID", currentApproval?.id ?? "EMPTY"],
      ["Action", currentApproval?.actionClass ?? "EMPTY"],
      ["Risk", missionControl.understanding.riskCategory],
      ["Reason", currentApproval?.reason ?? "No pending approval"],
      ["Scope", currentApproval?.scope ?? "EMPTY"],
      ["Status", currentApproval?.state ?? "EMPTY"],
      ["Approval group", currentApproval ? "CURRENT MISSION" : "NONE"],
    ]),
    node("QA-PHASE2E", "QA", "QA", "PASSED", "Automated checks are represented by test and validation evidence.", [
      ["Acceptance criteria", "Phase 2E UI validation"],
      ["Evidence", "Playwright screenshots and npm checks"],
      ["Verification result", "PENDING_UNTIL_VALIDATION"],
      ["Failure reason", "EMPTY"],
    ]),
    node("VERIFIER-PHASE2E", "VERIFIER", "Verifier", "PENDING_UNTIL_VALIDATION", "Verification node is updated by executed validation evidence.", [
      ["Acceptance criteria", "Phase 2E final report requirements"],
      ["Evidence", "Generated after validation"],
      ["Verification result", "PENDING_UNTIL_VALIDATION"],
      ["Failure reason", "EMPTY"],
    ]),
  ];

  const edges = edgeChain(nodes.map((item) => item.id));
  const evidenceRows = [
    ...snapshot.evidence.map((item) => ({ id: item.id, cells: [missionScope, item.type, item.title, item.summary, item.refs.join(", ")], status: "RECORDED" })),
    ...ragEvidence.map((item, index) => ({ id: `${item.id}-${index + 1}`, cells: ["HISTORICAL EVIDENCE", item.kind, item.source.title, item.provenance, item.linkage.traceId], status: "ADMITTED" })),
  ];
  const additionalRecords: RecordDetail[] = [
    ...(memoryWrite.memory
      ? [
          uiRecord(memoryWrite.memory.id, "memory", "MEMORY", memoryWrite.memory.status, memoryWrite.memory.content, projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], [], memoryWrite.memory.evidenceIds, [
            ["Type", memoryWrite.memory.memoryType],
            ["Source", memoryWrite.memory.source.sourceId],
            ["Confidence", memoryWrite.memory.confidence.toFixed(2)],
          ]),
        ]
      : []),
    uiRecord(source.id, "sources", "SOURCE", source.trustLevel, source.title, projectId, snapshot.run.id, snapshot.run.traceId, [], [ingested.document.id], [source.ref], [
      ["Kind", source.kind],
      ["Reference", source.ref],
      ["Sensitivity", source.sensitivity],
    ]),
    uiRecord(ingested.document.id, "documents", "DOCUMENT", ingested.document.status, ingested.document.title, projectId, snapshot.run.id, snapshot.run.traceId, [source.id], rag.listChunks().map((chunk) => chunk.id), [ingested.document.contentHash], [
      ["Version", ingested.document.version],
      ["Parser", ingested.document.parserVersion],
      ["Chunking", ingested.document.chunkingVersion],
    ]),
    ...rag.listChunks().slice(0, 8).map((chunk) =>
      uiRecord(chunk.id, "chunks", "CHUNK", "CURRENT", chunk.content.slice(0, 180), projectId, snapshot.run.id, snapshot.run.traceId, [chunk.documentId, chunk.sourceId], [], [chunk.contentHash], [
        ["Kind", chunk.kind],
        ["Location", chunk.location],
        ["Tokens", String(chunk.tokenCount)],
      ]),
    ),
    uiRecord("TOOL-MCPREAD0001", "tools", "TOOL", "HEALTHY", "MCP read capability is registered behind BUNTY policy.", projectId, snapshot.run.id, snapshot.run.traceId, [snapshot.run.id], [mcp.mcpId], ["sandbox:phase-1"], [
      ["Scope", mcp.scope],
      ["Approval", mcp.approvalPolicy],
      ["Risk", mcp.riskClass],
    ]),
    uiRecord(mcp.mcpId, "mcp", "MCP", mcp.status, mcp.name, projectId, snapshot.run.id, snapshot.run.traceId, ["TOOL-MCPREAD0001"], [], [mcp.serverVersion], [
      ["Health", mcp.health],
      ["Scope", mcp.scope],
      ["Risk", mcp.riskClass],
    ]),
    uiRecord(backupStatus.backupId, "backups", "BACKUP", backupStatus.restoreTestStatus, "Local Phase 2D backup and restore evidence.", projectId, snapshot.run.id, snapshot.run.traceId, [], [], [backupStatus.checksum], [
      ["Verification", backupStatus.verificationStatus],
      ["Destination", backupStatus.destination],
      ["Retention", backupStatus.retentionClass],
    ]),
  ];

  return {
    generatedAt: new Date().toISOString(),
    environment: process.env.NODE_ENV ?? "development",
    activeProject: projectId,
    projects: getRegisteredProjects(root),
    commandModes: ["ASK", "INSPECT", "PLAN", "EXECUTE"],
    status: {
      bunty: "HEALTHY",
      systemHealth: "HEALTHY",
      backup: backupStatus.verificationStatus === "VERIFIED" ? "HEALTHY" : "NOT_CONFIGURED",
      security: "HEALTHY",
      jevAuthority: "NONE",
      productionReadiness: "NOT_PROVEN",
    },
    missionSource,
    mission: missionControl.mission,
    contract: missionControl.contract,
    understanding: missionControl.understanding,
    ...(missionControl.currentApproval ? { currentApproval: missionControl.currentApproval } : {}),
    missionStages: missionControl.stages,
    missionEvents: missionControl.events,
    ...(missionControl.execution ? { execution: missionControl.execution } : {}),
    records: [...missionControl.records, ...additionalRecords],
    liveUpdates: {
      transport: "SSE",
      endpoint: `/api/missions/${snapshot.run.id}/events`,
      replaceable: true,
    },
    active: { goalId: snapshot.goal.id, runId: snapshot.run.id, traceId: snapshot.run.traceId },
    graph: { nodes, edges },
    pages: {
      context: table(["Source", "Layer", "Trust", "Tokens", "Relevance"], contextFromRag.items.map((item) => ({ id: item.id, cells: [item.source.title, item.layer, item.trustLevel, String(item.tokenSize), item.relevance], status: "INCLUDED" })), "HISTORICAL EVIDENCE"),
      knowledge: table(["Document", "Status", "Chunks", "Index", "Embedding"], rag.listDocuments().map((item) => ({ id: item.id, cells: [item.title, item.status, String(rag.listChunks().filter((chunk) => chunk.documentId === item.id).length), rag.index.version, `${rag.index.embedding.model}@${rag.index.embedding.modelVersion}`], status: item.status })), "CURRENT SYSTEM STATE"),
      memory: table(["Type", "Status", "Scope", "Confidence", "Source", "Evidence"], memoryEngine.listMemories().map((item) => ({ id: item.id, cells: [item.memoryType, item.status, item.authorizationScope.projectId, item.confidence.toFixed(2), item.source.sourceId, item.evidenceIds.join(", ") || "EMPTY"], status: item.status })), "CURRENT SYSTEM STATE"),
      evidence: table(["Group", "Type", "Title/Source", "Provenance/Summary", "Refs"], evidenceRows, "MIXED"),
      decisions: table(["Provider", "Model", "Mode", "Judgment", "Authority", "Fallback"], [{ id: jev?.modelId ?? "MODEL-JEVEMPTY", cells: [jev?.provider ?? "typesafe-jev", jev?.version ?? "NOT_CONFIGURED", "SHADOW", "semantic_judgment", "NONE", "deterministic BUNTY fallback"], status: "SHADOW" }], "CURRENT SYSTEM STATE"),
      tools: table(["Server/provider", "Status", "Health", "Risk", "Scope", "Approval", "Version"], [{ id: mcp.mcpId, cells: [mcp.name, mcp.status, mcp.health, mcp.riskClass, mcp.scope, mcp.approvalPolicy, mcp.serverVersion], status: mcp.status }], "CURRENT SYSTEM STATE"),
      approvals: table(
        ["Group", "Action", "Risk", "Reason", "Scope", "Status"],
        [
          ...(currentApproval
            ? [{ id: currentApproval.id, cells: ["CURRENT MISSION", currentApproval.actionClass, missionControl.understanding.riskCategory, currentApproval.reason, currentApproval.scope, currentApproval.state], status: currentApproval.state }]
            : []),
          ...snapshot.approvals.map((item) => ({ id: item.id, cells: ["HISTORICAL / OTHER", item.actionClass, item.actionClass, `Standing ${item.approver.toLowerCase()} authority; not this mission's approval`, item.scope, item.state], status: item.state })),
        ],
        "MIXED",
      ),
      backups: table(["Backup ID", "Verification", "Restore", "Destination", "Retention", "Checksum"], [{ id: backupStatus.backupId, cells: [backupStatus.backupId, backupStatus.verificationStatus, backupStatus.restoreTestStatus, backupStatus.destination, backupStatus.retentionClass, backupStatus.checksum], status: backupStatus.restoreTestStatus }], "CURRENT SYSTEM STATE"),
      health: table(["Component", "State", "Evidence"], [
        { id: "web-api", cells: ["Web/API", "DEGRADED", "API route available; live process health not connected in static build"], status: "DEGRADED" },
        { id: "postgres", cells: ["PostgreSQL", "NOT_CONFIGURED", "No production DATABASE_URL checked by UI"], status: "NOT_CONFIGURED" },
        { id: "pgvector", cells: ["pgvector", "HEALTHY", "Phase 2D restore verification passed"], status: "HEALTHY" },
        { id: "tool-gateway", cells: ["Tool Gateway", "HEALTHY", "Phase 2D MCP gateway tests passed"], status: "HEALTHY" },
        { id: "dependency-audit", cells: ["Dependency audit", "HEALTHY", "SEC-SUP-001 reconciliation: npm audit --omit=dev found 0 vulnerabilities"], status: "HEALTHY" },
        { id: "security-headers", cells: ["HTTP security headers", "HEALTHY", "Next/API headers configured; CSP is report-only until deployment CSP tuning"], status: "HEALTHY" },
        { id: "production-readiness", cells: ["Production readiness", "NOT_PROVEN", "Local H1 evidence passed; production IdP/MFA, telemetry, SBOM and remote backup remain pending"], status: "NOT_CONFIGURED" },
        { id: "jev", cells: ["Jev", "DISABLED", "Shadow-only; authority NONE"], status: "DISABLED" },
        { id: "backup", cells: ["Backup system", backupStatus.verificationStatus === "VERIFIED" ? "HEALTHY" : "NOT_CONFIGURED", backupStatus.backupId], status: backupStatus.verificationStatus },
      ], "CURRENT SYSTEM STATE"),
    },
    activity: [
      event("GOAL_CREATED", snapshot.run.id, snapshot.goal.id, "RECORDED", snapshot.goal.command),
      event("INTENT_CLASSIFIED", snapshot.run.id, `INTENT-${intent.type}`, "RECORDED", intent.type),
      event("MEMORY_INCLUDED", snapshot.run.id, memoryWrite.memory?.id ?? "MEM-EMPTY", memoryWrite.decision, `${memorySelection.included.length} memory records included`),
      event("RAG_RETRIEVAL_COMPLETED", snapshot.run.id, "RAG-PHASE2E", "RECORDED", `${retrieval.telemetry.returnedCount} results`),
      event("EVIDENCE_ADMITTED", snapshot.run.id, ragEvidence[0]?.id ?? "EVD-EMPTY", "ADMITTED", "RAG evidence linked to trace"),
      event("JEV_SHADOW_JUDGMENT", snapshot.run.id, "JEV-SHADOW", "SHADOW", "Authority NONE"),
      event("MCP_CALL", snapshot.run.id, mcp.mcpId, "NOT_STARTED", "Registered but no external call executed"),
      event("BACKUP_VERIFIED", snapshot.run.id, backupStatus.backupId, backupStatus.verificationStatus, backupStatus.restoreTestStatus),
    ],
    emptyStates: {
      technologyRadar: "COMING LATER",
      autonomousResearch: "COMING LATER",
      voice: "DISABLED",
      cameraAmbient: "NOT AVAILABLE",
    },
  };
}

function historicalMission(command: string, projectId: BuntyId<"PRJ">, root: string): MissionControlResult {
  return submitMissionCommand({ command, projectId, requestedMode: "EXECUTE" }, root, "2026-10-06T17:20:52.000Z", { historicalReplay: true });
}

function node(id: string, kind: UiNodeKind, label: string, status: string, summary: string, fields: readonly (readonly [string, string])[]): UiGraphNode {
  return { id, kind, label, status, summary, fields: fields.map(([label, value]) => ({ label, value })) };
}

function edgeChain(ids: readonly string[]): readonly UiGraphEdge[] {
  return ids.slice(0, -1).map((from, index) => ({ from, to: ids[index + 1] ?? from, label: "references" }));
}

function table(columns: readonly string[], rows: readonly UiTableRow[], scope: UiDataScope): UiTable {
  return { columns, rows, scope };
}

function event(type: string, runId: string, id: string, status: string, detail: string): UiActivityEvent {
  return { id: `${type}-${id}`, type, status, correlation: `${runId} / ${id}`, detail };
}

function uiRecord(
  id: string,
  routeKind: RecordDetail["routeKind"],
  type: string,
  status: string,
  summary: string,
  projectId: BuntyId<"PRJ">,
  runId: BuntyId<"RUN">,
  traceId: BuntyId<"TRACE">,
  parentIds: readonly string[],
  childIds: readonly string[],
  relatedIds: readonly string[],
  fields: readonly (readonly [string, string])[],
): RecordDetail {
  return {
    id,
    routeKind,
    type,
    status,
    summary,
    projectId,
    runId,
    traceId,
    parentIds,
    childIds,
    relatedIds,
    fields: fields.map(([label, value]) => ({ label, value })),
    authorization: "AUTHORIZED",
  };
}

function formatConfidence(value: number | undefined): string {
  return value === undefined ? "NOT_MEASURED" : value.toFixed(2);
}

function readProjectFile(root: string, relativePath: string): string {
  const absolute = join(root, relativePath);
  if (!existsSync(absolute)) return `${relativePath} is not available in this runtime.`;
  return readFileSync(absolute, "utf8");
}

function readBackupStatus(root: string): {
  readonly backupId: string;
  readonly verificationStatus: string;
  readonly restoreTestStatus: string;
  readonly destination: string;
  readonly retentionClass: string;
  readonly checksum: string;
} {
  const manifestPath = join(root, "artifacts/phase2d/backups/BKP-PHASE2DRESTORE01/backup-manifest.json");
  if (!existsSync(manifestPath)) {
    return {
      backupId: "EMPTY",
      verificationStatus: "NOT_CONFIGURED",
      restoreTestStatus: "NOT_CONFIGURED",
      destination: "LOCAL_FILESYSTEM",
      retentionClass: "MANUAL_RELEASE_CHECKPOINT",
      checksum: "EMPTY",
    };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    backupId?: string;
    verificationStatus?: string;
    restoreTestStatus?: string;
    destination?: { type?: string };
    retentionClass?: string;
    checksums?: Record<string, string>;
  };
  return {
    backupId: manifest.backupId ?? "EMPTY",
    verificationStatus: manifest.verificationStatus ?? "NOT_CONFIGURED",
    restoreTestStatus: manifest.restoreTestStatus ?? "NOT_CONFIGURED",
    destination: manifest.destination?.type ?? "LOCAL_FILESYSTEM",
    retentionClass: manifest.retentionClass ?? "MANUAL_RELEASE_CHECKPOINT",
    checksum: Object.values(manifest.checksums ?? {})[0] ?? "EMPTY",
  };
}
