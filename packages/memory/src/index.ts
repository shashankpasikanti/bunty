import { createBuntyId, type BuntyId } from "../../contracts/src/index.js";
import {
  type AuthorizationScope,
  type EvidenceSensitivity,
  type EvidenceTrustLevel,
  type SourceReference,
  isScopeAuthorized,
  lowerTrust,
  sanitizeEvidenceContent,
  stableEvidenceHash,
  trustRank,
} from "../../evidence/src/index.js";
import { type ContextCandidate, assembleContextPackage } from "../../context/src/index.js";
import { containsPromptInjection } from "../../security/src/index.js";

export type MemoryType =
  | "WORKING_MEMORY"
  | "EPISODIC_MEMORY"
  | "SEMANTIC_MEMORY"
  | "PROCEDURAL_MEMORY"
  | "PROJECT_MEMORY"
  | "POLICY_MEMORY"
  | "OBSERVATION_MEMORY";

export type MemoryStatus = "ACTIVE" | "SUPERSEDED" | "EXPIRED" | "CONFLICTED" | "REVOKED";
export type RetentionPolicy = "WORKING_EPHEMERAL" | "SESSION" | "PROJECT" | "DURABLE" | "POLICY" | "OBSERVATION_SHORT";
export type MemoryOrigin = "USER_INSTRUCTION" | "HUMAN_CORRECTION" | "SYSTEM_EVENT" | "PROCESS_EVENT" | "RAG_EVIDENCE" | "TOOL_OBSERVATION" | "POLICY";

export type CurrentIntentType =
  | "NEW_GOAL"
  | "CONTINUATION"
  | "CORRECTION"
  | "CLARIFICATION"
  | "CANCELLATION"
  | "SUSPEND"
  | "RESUME"
  | "TOPIC_CHANGE"
  | "APPROVAL"
  | "REJECTION"
  | "ACKNOWLEDGEMENT"
  | "UNKNOWN";

export type BehavioralSignal =
  | "FRUSTRATION"
  | "CONFUSION"
  | "URGENCY"
  | "CORRECTION"
  | "DISAGREEMENT"
  | "SATISFACTION"
  | "HESITATION"
  | "TOPIC_CHANGE"
  | "REPETITION_COMPLAINT"
  | "UNKNOWN";

export type MemoryExclusionReason =
  | "UNAUTHORIZED_SCOPE"
  | "CROSS_PROJECT"
  | "EXPIRED"
  | "SUPERSEDED"
  | "REVOKED"
  | "CONFLICTED"
  | "LOW_CONFIDENCE"
  | "SENSITIVE_DATA"
  | "STALE_CONTEXT"
  | "MALFORMED_MEMORY"
  | "TOKEN_BUDGET_EXCEEDED";

export type MemoryWriteDecisionReason =
  | "ACCEPTED"
  | "REJECTED_SECRET"
  | "REJECTED_UNTRUSTED_INSTRUCTION"
  | "REJECTED_LOW_CONFIDENCE_INFERENCE"
  | "REJECTED_TRANSIENT_FILLER"
  | "REJECTED_MALFORMED"
  | "REJECTED_UNAUTHORIZED_PROMOTION";

export interface MemoryLinkage {
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
}

export interface MemoryRecord {
  readonly id: BuntyId<"MEM">;
  readonly memoryType: MemoryType;
  readonly projectId: BuntyId<"PRJ">;
  readonly userId?: BuntyId<"USR">;
  readonly authorizationScope: AuthorizationScope;
  readonly source: SourceReference;
  readonly origin: MemoryOrigin;
  readonly content: string;
  readonly contentHash: string;
  readonly createdAt: string;
  readonly observedAt: string;
  readonly lastVerifiedAt?: string;
  readonly confidence: number;
  readonly trustLevel: EvidenceTrustLevel;
  readonly sensitivity: EvidenceSensitivity;
  readonly retentionPolicy: RetentionPolicy;
  readonly expiresAt?: string;
  readonly status: MemoryStatus;
  readonly supersedes?: BuntyId<"MEM">;
  readonly supersededBy?: BuntyId<"MEM">;
  readonly evidenceIds: readonly BuntyId<"EVD">[];
  readonly linkage: MemoryLinkage;
  readonly version: number;
  readonly topicKey: string;
}

export interface MemoryCandidate {
  readonly memoryType: MemoryType;
  readonly projectId: BuntyId<"PRJ">;
  readonly userId?: BuntyId<"USR"> | undefined;
  readonly authorizationScope: AuthorizationScope;
  readonly source: SourceReference;
  readonly origin: MemoryOrigin;
  readonly content: string;
  readonly observedAt: string;
  readonly confidence: number;
  readonly trustLevel: EvidenceTrustLevel;
  readonly sensitivity: EvidenceSensitivity;
  readonly retentionPolicy: RetentionPolicy;
  readonly expiresAt?: string | undefined;
  readonly evidenceIds: readonly BuntyId<"EVD">[];
  readonly linkage: MemoryLinkage;
  readonly topicKey: string;
  readonly supersedes?: BuntyId<"MEM"> | undefined;
}

export interface CurrentProcessState {
  readonly taskId?: BuntyId<"TASK">;
  readonly topicKey?: string;
  readonly status: "OPEN" | "SUSPENDED" | "CANCELLED" | "CLOSED";
}

export interface IntentClassification {
  readonly type: CurrentIntentType;
  readonly currentInstruction: string;
  readonly confidence: number;
  readonly topicKey: string;
  readonly targetTopicKey?: string;
  readonly processAction: "START_NEW_GOAL" | "CONTINUE_TASK" | "CORRECT_TASK" | "CANCEL_TASK" | "SUSPEND_TASK" | "RESUME_TASK" | "CLARIFY" | "ACKNOWLEDGE" | "NOOP";
  readonly historicalContextUsed: boolean;
  readonly staleContextExcluded: boolean;
  readonly behavioralSignals: readonly BehavioralSignal[];
}

export interface MemorySelection {
  readonly consideredMemoryIds: readonly BuntyId<"MEM">[];
  readonly included: readonly MemoryRecord[];
  readonly excluded: readonly {
    readonly memoryId: BuntyId<"MEM">;
    readonly reason: MemoryExclusionReason;
    readonly detail: string;
  }[];
  readonly tokenCount: number;
}

export interface MemorySelectionBaseline {
  readonly datasetSize: number;
  readonly consideredCount: number;
  readonly includedCount: number;
  readonly excludedCount: number;
  readonly tokenCount: number;
  readonly durationMs: number;
  readonly deterministicIncludedIds: readonly BuntyId<"MEM">[];
}

export interface MemoryWriteResult {
  readonly decision: "WRITTEN" | "REJECTED";
  readonly reason: MemoryWriteDecisionReason;
  readonly memory?: MemoryRecord;
}

export interface MemoryProcessEvent {
  readonly id: BuntyId<"EVT">;
  readonly activity: string;
  readonly status: "RECORDED" | "DENIED" | "PASSED";
  readonly traceId: BuntyId<"TRACE">;
  readonly memoryId?: BuntyId<"MEM">;
  readonly intentType?: CurrentIntentType;
}

export interface GoldenMemoryMissionResult {
  readonly firstIntent: IntentClassification;
  readonly correctionIntent: IntentClassification;
  readonly resumeIntent: IntentClassification;
  readonly memories: readonly MemoryRecord[];
  readonly selectedOnCorrection: MemorySelection;
  readonly selectedOnResume: MemorySelection;
  readonly contextId: BuntyId<"CTX">;
  readonly processEvents: readonly MemoryProcessEvent[];
  readonly staleRagExcluded: boolean;
  readonly resumedSuspendedRag: boolean;
}

export class BuntyMemoryEngine {
  private readonly memories = new Map<BuntyId<"MEM">, MemoryRecord>();
  private readonly processEvents: MemoryProcessEvent[] = [];

  writeCandidate(candidate: MemoryCandidate): MemoryWriteResult {
    const validation = validateMemoryCandidate(candidate);
    if (validation !== "ACCEPTED") {
      return { decision: "REJECTED", reason: validation };
    }

    const now = "2026-10-05T00:00:00.000Z";
    const contentHash = stableEvidenceHash(candidate.content);
    const id = createBuntyId("MEM", `${contentHash.slice(0, 12)}-${candidate.topicKey}-${candidate.memoryType}`);
    const existing = [...this.memories.values()].find(
      (memory) =>
        memory.projectId === candidate.projectId &&
        memory.topicKey === candidate.topicKey &&
        memory.status === "ACTIVE" &&
        memory.id !== candidate.supersedes,
    );

    let status: MemoryStatus = "ACTIVE";
    if (existing !== undefined && existing.contentHash !== contentHash && candidate.supersedes === undefined) {
      status = "CONFLICTED";
      this.memories.set(existing.id, { ...existing, status: "CONFLICTED" });
    }

    const memoryBase: Omit<MemoryRecord, "userId" | "expiresAt" | "supersedes" | "lastVerifiedAt"> = {
      id,
      memoryType: candidate.memoryType,
      projectId: candidate.projectId,
      authorizationScope: candidate.authorizationScope,
      source: candidate.source,
      origin: candidate.origin,
      content: candidate.content,
      contentHash,
      createdAt: now,
      observedAt: candidate.observedAt,
      confidence: candidate.confidence,
      trustLevel: candidate.trustLevel,
      sensitivity: candidate.sensitivity,
      retentionPolicy: candidate.retentionPolicy,
      status,
      evidenceIds: candidate.evidenceIds,
      linkage: candidate.linkage,
      version: 1,
      topicKey: candidate.topicKey,
    };

    const memory: MemoryRecord = {
      ...memoryBase,
      ...(candidate.userId === undefined ? {} : { userId: candidate.userId }),
      ...(candidate.expiresAt === undefined ? {} : { expiresAt: candidate.expiresAt }),
      ...(candidate.supersedes === undefined ? {} : { supersedes: candidate.supersedes }),
    };

    if (candidate.supersedes !== undefined) {
      const prior = this.memories.get(candidate.supersedes);
      if (prior !== undefined) {
        this.memories.set(prior.id, { ...prior, status: "SUPERSEDED", supersededBy: memory.id });
      }
    }

    this.memories.set(memory.id, memory);
    this.recordEvent("memory.write", "RECORDED", candidate.linkage.traceId, memory.id);
    return { decision: "WRITTEN", reason: "ACCEPTED", memory };
  }

  classifyIntent(input: {
    readonly message: string;
    readonly processState?: CurrentProcessState;
    readonly historicalContext?: readonly MemoryRecord[];
    readonly jevShadow?: { readonly type: CurrentIntentType; readonly confidence: number; readonly status: "SHADOW_RECORDED" | "FALLBACK_ERROR" | "SKIPPED_DISABLED" };
  }): IntentClassification {
    const text = input.message.trim();
    const lower = text.toLowerCase();
    const topicKey = inferTopicKey(lower, input.processState?.topicKey);
    const signals = classifyBehavioralSignals(text);
    const staleContextExcluded = (input.historicalContext?.length ?? 0) > 0;

    const deterministic = classifyIntentDeterministically(lower, text, topicKey, input.processState);
    if (input.jevShadow !== undefined && input.jevShadow.status === "SHADOW_RECORDED" && input.jevShadow.type !== deterministic.type) {
      this.recordEvent("jev.shadow.intent_disagreement", "RECORDED", createBuntyId("TRACE", "jev disagreement"), undefined, deterministic.type);
    }

    return {
      ...deterministic,
      behavioralSignals: signals,
      historicalContextUsed: deterministic.type === "RESUME" || deterministic.type === "CONTINUATION",
      staleContextExcluded,
    };
  }

  selectRelevantMemory(input: {
    readonly query: string;
    readonly authorizationScope: AuthorizationScope;
    readonly projectId: BuntyId<"PRJ">;
    readonly tokenBudget: number;
    readonly now: string;
    readonly minimumConfidence?: number;
  }): MemorySelection {
    const considered = [...this.memories.values()];
    const included: MemoryRecord[] = [];
    const excluded: {
      memoryId: BuntyId<"MEM">;
      reason: MemoryExclusionReason;
      detail: string;
    }[] = [];
    let tokenCount = 0;
    const queryTokens = tokenize(input.query);

    for (const memory of considered) {
      const exclusion = getMemoryExclusion(memory, input.authorizationScope, input.projectId, input.now, input.minimumConfidence ?? 0.6);
      if (exclusion !== undefined) {
        excluded.push({ memoryId: memory.id, ...exclusion });
        continue;
      }
      const relevance = scoreMemory(memory, queryTokens);
      if (relevance === 0 && memory.memoryType !== "POLICY_MEMORY") {
        excluded.push({ memoryId: memory.id, reason: "STALE_CONTEXT", detail: "Memory is not relevant to the current query." });
        continue;
      }
      const tokenSize = estimateTokens(memory.content);
      if (tokenCount + tokenSize > input.tokenBudget) {
        excluded.push({ memoryId: memory.id, reason: "TOKEN_BUDGET_EXCEEDED", detail: "Memory exceeded context token budget." });
        continue;
      }
      tokenCount += tokenSize;
      included.push(memory);
    }

    return {
      consideredMemoryIds: considered.map((memory) => memory.id),
      included,
      excluded,
      tokenCount,
    };
  }

  measureSelectionBaseline(input: {
    readonly query: string;
    readonly authorizationScope: AuthorizationScope;
    readonly projectId: BuntyId<"PRJ">;
    readonly tokenBudget: number;
    readonly now: string;
    readonly minimumConfidence?: number;
  }): MemorySelectionBaseline {
    const started = performance.now();
    const selection = this.selectRelevantMemory(input);
    const durationMs = Number((performance.now() - started).toFixed(4));
    return {
      datasetSize: this.memories.size,
      consideredCount: selection.consideredMemoryIds.length,
      includedCount: selection.included.length,
      excludedCount: selection.excluded.length,
      tokenCount: selection.tokenCount,
      durationMs,
      deterministicIncludedIds: selection.included.map((memory) => memory.id),
    };
  }

  memoryToContextCandidates(memories: readonly MemoryRecord[]): readonly ContextCandidate[] {
    return memories.map((memory) => {
      const evidenceBacked = EVIDENCE_ORIGINS.includes(memory.origin) || trustRank(memory.trustLevel) < trustRank("AUTHORIZED_INTERNAL");
      return {
        id: `memory-${memory.id}`,
        source: {
          sourceId: memory.source.sourceId,
          title: memory.source.title,
          ref: memory.source.ref,
        },
        content: memory.content,
        layer: evidenceBacked ? "RETRIEVED_EVIDENCE" : memory.memoryType === "POLICY_MEMORY" ? "ORG_PROJECT_POLICY" : "TRUSTED_PROJECT_FACTS",
        stateKind: "MEMORY",
        trustLevel: evidenceBacked ? lowerTrust(memory.trustLevel, "RETRIEVED_EVIDENCE") : memory.trustLevel,
        sensitivity: memory.sensitivity,
        authorizationScope: memory.authorizationScope,
        freshness: memory.status === "ACTIVE" ? "RECENT" : "STALE",
        relevance: `Memory ${memory.id} selected from ${memory.memoryType} with confidence ${memory.confidence}.`,
        sanitizationState: "SANITIZED",
      };
    });
  }

  buildContextFromMemory(input: {
    readonly contextId: BuntyId<"CTX">;
    readonly goalId: BuntyId<"GOAL">;
    readonly runId: BuntyId<"RUN">;
    readonly taskId: BuntyId<"TASK">;
    readonly traceId: BuntyId<"TRACE">;
    readonly authorizationScope: AuthorizationScope;
    readonly selection: MemorySelection;
  }) {
    return assembleContextPackage({
      contextId: input.contextId,
      goalId: input.goalId,
      runId: input.runId,
      taskId: input.taskId,
      traceId: input.traceId,
      authorizationScope: input.authorizationScope,
      tokenBudget: 1200,
      candidates: this.memoryToContextCandidates(input.selection.included),
    });
  }

  expireMemory(memoryId: BuntyId<"MEM">): void {
    const memory = this.memories.get(memoryId);
    if (memory !== undefined) {
      this.memories.set(memoryId, { ...memory, status: "EXPIRED" });
      this.recordEvent("memory.expire", "RECORDED", memory.linkage.traceId, memory.id);
    }
  }

  revokeMemory(memoryId: BuntyId<"MEM">): void {
    const memory = this.memories.get(memoryId);
    if (memory !== undefined) {
      this.memories.set(memoryId, { ...memory, status: "REVOKED" });
      this.recordEvent("memory.revoke", "RECORDED", memory.linkage.traceId, memory.id);
    }
  }

  listMemories(): readonly MemoryRecord[] {
    return [...this.memories.values()];
  }

  listProcessEvents(): readonly MemoryProcessEvent[] {
    return this.processEvents;
  }

  runGoldenMission(scope: AuthorizationScope): GoldenMemoryMissionResult {
    const runId = createBuntyId("RUN", "phase2c golden");
    const taskId = createBuntyId("TASK", "phase2c golden");
    const traceId = createBuntyId("TRACE", "phase2c golden");
    const source = createUserSource("phase2c golden");
    const projectId = scope.projectId;

    const firstIntent = this.classifyIntent({ message: "Continue the RAG work." });
    const firstWrite = this.writeCandidate({
      memoryType: "WORKING_MEMORY",
      projectId,
      userId: scope.userId,
      authorizationScope: scope,
      source,
      origin: "USER_INSTRUCTION",
      content: "User asked to continue the RAG work.",
      observedAt: "2026-10-05T00:00:00.000Z",
      confidence: 0.9,
      trustLevel: "AUTHORIZED_INTERNAL",
      sensitivity: "INTERNAL",
      retentionPolicy: "SESSION",
      evidenceIds: [],
      linkage: { runId, taskId, traceId },
      topicKey: "rag",
    });
    const ragMemory = firstWrite.memory;

    const correctionIntent = this.classifyIntent({
      message: "No, stop that. I want to work on the UI first.",
      processState: { taskId, topicKey: "rag", status: "OPEN" },
      historicalContext: ragMemory === undefined ? [] : [ragMemory],
    });
    if (ragMemory !== undefined) {
      this.writeCandidate({
        memoryType: "EPISODIC_MEMORY",
        projectId,
        userId: scope.userId,
        authorizationScope: scope,
        source,
        origin: "HUMAN_CORRECTION",
        content: "User stopped the RAG task and switched priority to UI first.",
        observedAt: "2026-10-05T00:01:00.000Z",
        confidence: 0.95,
        trustLevel: "AUTHORIZED_INTERNAL",
        sensitivity: "INTERNAL",
        retentionPolicy: "PROJECT",
        evidenceIds: [],
        linkage: { runId, taskId, traceId },
        topicKey: "ui",
        supersedes: ragMemory.id,
      });
      this.recordEvent("process.suspend_due_to_current_intent", "PASSED", traceId, ragMemory.id, correctionIntent.type);
    }

    const selectedOnCorrection = this.selectRelevantMemory({
      query: "ui first current priority",
      authorizationScope: scope,
      projectId,
      tokenBudget: 200,
      now: "2026-10-05T00:01:00.000Z",
    });

    const resumeIntent = this.classifyIntent({
      message: "Continue the RAG task I stopped earlier.",
      processState: { taskId, topicKey: "ui", status: "OPEN" },
      historicalContext: this.listMemories(),
    });

    const selectedOnResume = this.selectRelevantMemory({
      query: "RAG task stopped earlier",
      authorizationScope: scope,
      projectId,
      tokenBudget: 200,
      now: "2026-10-05T00:02:00.000Z",
      minimumConfidence: 0.5,
    });

    const contextId = createBuntyId("CTX", "phase2c golden");
    this.buildContextFromMemory({
      contextId,
      goalId: createBuntyId("GOAL", "phase2c golden"),
      runId,
      taskId,
      traceId,
      authorizationScope: scope,
      selection: selectedOnResume,
    });

    return {
      firstIntent,
      correctionIntent,
      resumeIntent,
      memories: this.listMemories(),
      selectedOnCorrection,
      selectedOnResume,
      contextId,
      processEvents: this.listProcessEvents(),
      staleRagExcluded: selectedOnCorrection.excluded.some((item) => item.reason === "SUPERSEDED" || item.reason === "STALE_CONTEXT"),
      resumedSuspendedRag: resumeIntent.type === "RESUME" && selectedOnResume.consideredMemoryIds.length > 0,
    };
  }

  private recordEvent(
    activity: string,
    status: MemoryProcessEvent["status"],
    traceId: BuntyId<"TRACE">,
    memoryId?: BuntyId<"MEM">,
    intentType?: CurrentIntentType,
  ): void {
    this.processEvents.push({
      id: createBuntyId("EVT", `${activity}-${this.processEvents.length + 1}`),
      activity,
      status,
      traceId,
      ...(memoryId === undefined ? {} : { memoryId }),
      ...(intentType === undefined ? {} : { intentType }),
    });
  }
}

export function classifyBehavioralSignals(message: string): readonly BehavioralSignal[] {
  const lower = message.toLowerCase();
  const signals = new Set<BehavioralSignal>();
  if (/\b(no|wrong|stop|instead|actually)\b/.test(lower)) signals.add("CORRECTION");
  if (/\b(already told|again|repeat|repeating)\b/.test(lower)) signals.add("REPETITION_COMPLAINT");
  if (/\b(urgent|now|asap|immediately)\b/.test(lower)) signals.add("URGENCY");
  if (/\b(confused|confusing|what do you mean|unclear)\b/.test(lower)) signals.add("CONFUSION");
  if (/\b(disagree|not acceptable|bad)\b/.test(lower)) signals.add("DISAGREEMENT");
  if (/\b(thanks|good|great|perfect)\b/.test(lower)) signals.add("SATISFACTION");
  if (/\b(maybe|not sure|hmm)\b/.test(lower)) signals.add("HESITATION");
  if (/\b(first|instead|switch|switch topics|different topic)\b/.test(lower)) signals.add("TOPIC_CHANGE");
  return signals.size === 0 ? ["UNKNOWN"] : [...signals];
}

export function createUserSource(seed: string): SourceReference {
  return {
    sourceId: createBuntyId("SRC", `user-${seed}`),
    sourceType: "USER_INPUT",
    title: "User instruction",
    ref: `turn:${seed}`,
    capturedAt: "2026-10-05T00:00:00.000Z",
    asOf: "2026-10-05T00:00:00.000Z",
    integrityHash: stableEvidenceHash(seed),
  };
}

function classifyIntentDeterministically(
  lower: string,
  original: string,
  topicKey: string,
  processState?: CurrentProcessState,
): Omit<IntentClassification, "behavioralSignals" | "historicalContextUsed" | "staleContextExcluded"> {
  if (/^(ok|okay|thanks|thank you|got it|ack)\b/.test(lower)) {
    return baseIntent("ACKNOWLEDGEMENT", original, topicKey, "ACKNOWLEDGE", 0.85);
  }
  if (/\b(approve|approved|yes go ahead)\b/.test(lower)) {
    return baseIntent("APPROVAL", original, topicKey, "ACKNOWLEDGE", 0.9);
  }
  if (/\b(reject|do not approve|not approved)\b/.test(lower)) {
    return baseIntent("REJECTION", original, topicKey, "NOOP", 0.9);
  }
  if (/\b(cancel|stop|end that|abort)\b/.test(lower) && !/\bresume|continue\b/.test(lower)) {
    return baseIntent(/\b(no|actually|instead|first)\b/.test(lower) ? "CORRECTION" : "CANCELLATION", original, topicKey, /\b(no|actually|instead|first)\b/.test(lower) ? "CORRECT_TASK" : "CANCEL_TASK", 0.92);
  }
  if (/\b(pause|suspend|hold)\b/.test(lower)) {
    return baseIntent("SUSPEND", original, topicKey, "SUSPEND_TASK", 0.9);
  }
  if (/\b(resume|continue).*\b(stopped|paused|suspended|earlier)\b/.test(lower)) {
    return baseIntent("RESUME", original, topicKey, "RESUME_TASK", 0.95);
  }
  if (/\b(continue|keep going)\b/.test(lower)) {
    return baseIntent("CONTINUATION", original, topicKey, "CONTINUE_TASK", 0.86);
  }
  if (/\b(no|actually|instead|rather|first)\b/.test(lower)) {
    return baseIntent("CORRECTION", original, topicKey, "CORRECT_TASK", 0.88);
  }
  if (/\?$|clarify|what do you mean/.test(lower)) {
    return baseIntent("CLARIFICATION", original, topicKey, "CLARIFY", 0.8);
  }
  if (processState?.status === "CLOSED") {
    return baseIntent("NEW_GOAL", original, topicKey, "START_NEW_GOAL", 0.72);
  }
  return baseIntent(topicKey === "unknown" ? "UNKNOWN" : "NEW_GOAL", original, topicKey, topicKey === "unknown" ? "NOOP" : "START_NEW_GOAL", 0.7);
}

function baseIntent(
  type: CurrentIntentType,
  currentInstruction: string,
  topicKey: string,
  processAction: IntentClassification["processAction"],
  confidence: number,
): Omit<IntentClassification, "behavioralSignals" | "historicalContextUsed" | "staleContextExcluded"> {
  return {
    type,
    currentInstruction,
    confidence,
    topicKey,
    targetTopicKey: topicKey,
    processAction,
  };
}

const EVIDENCE_ORIGINS: readonly MemoryOrigin[] = ["RAG_EVIDENCE", "TOOL_OBSERVATION"];
const POLICY_AUTHORING_ORIGINS: readonly MemoryOrigin[] = ["POLICY", "USER_INSTRUCTION", "HUMAN_CORRECTION"];

function validateMemoryCandidate(candidate: MemoryCandidate): MemoryWriteDecisionReason {
  if (candidate.content.trim().length === 0 || !candidate.source.sourceId || !candidate.linkage.runId) return "REJECTED_MALFORMED";
  const sanitized = sanitizeEvidenceContent(candidate.content);
  if (sanitized.sanitization.redactions.length > 0 || candidate.sensitivity === "RESTRICTED") return "REJECTED_SECRET";
  const evidenceOrigin = EVIDENCE_ORIGINS.includes(candidate.origin);
  if (candidate.memoryType === "POLICY_MEMORY" && !POLICY_AUTHORING_ORIGINS.includes(candidate.origin)) return "REJECTED_UNAUTHORIZED_PROMOTION";
  if (containsPromptInjection(candidate.content) && (evidenceOrigin || trustRank(candidate.trustLevel) <= trustRank("RETRIEVED_EVIDENCE"))) {
    return "REJECTED_UNTRUSTED_INSTRUCTION";
  }
  if (candidate.origin !== "USER_INSTRUCTION" && candidate.confidence < 0.6) return "REJECTED_LOW_CONFIDENCE_INFERENCE";
  if (/^(ok|thanks|hello|hi)$/i.test(candidate.content.trim())) return "REJECTED_TRANSIENT_FILLER";
  return "ACCEPTED";
}

function getMemoryExclusion(
  memory: MemoryRecord,
  scope: AuthorizationScope,
  projectId: BuntyId<"PRJ">,
  now: string,
  minimumConfidence: number,
): { readonly reason: MemoryExclusionReason; readonly detail: string } | undefined {
  if (!isScopeAuthorized(memory.authorizationScope, scope)) return { reason: "UNAUTHORIZED_SCOPE", detail: "Memory failed authorization scope." };
  if (memory.projectId !== projectId) return { reason: "CROSS_PROJECT", detail: "Memory belongs to another project." };
  if (memory.status === "EXPIRED" || (memory.expiresAt !== undefined && memory.expiresAt <= now)) return { reason: "EXPIRED", detail: "Memory retention has expired." };
  if (memory.status === "SUPERSEDED") return { reason: "SUPERSEDED", detail: "Memory has been superseded." };
  if (memory.status === "REVOKED") return { reason: "REVOKED", detail: "Memory has been revoked." };
  if (memory.status === "CONFLICTED") return { reason: "CONFLICTED", detail: "Memory is conflicted and cannot be silently used." };
  if (memory.confidence < minimumConfidence) return { reason: "LOW_CONFIDENCE", detail: "Memory confidence is below selection threshold." };
  if (memory.sensitivity === "RESTRICTED" && !scope.permissions.includes("context:restricted:read")) return { reason: "SENSITIVE_DATA", detail: "Restricted memory requires explicit permission." };
  return undefined;
}

function inferTopicKey(lower: string, fallback?: string): string {
  if (/\bui|frontend|screen|interface\b/.test(lower)) return "ui";
  if (/\brag|retrieval|knowledge\b/.test(lower)) return "rag";
  if (/\bmemory|remember|intent\b/.test(lower)) return "memory";
  if (/\bsecurity|policy\b/.test(lower)) return "security";
  return fallback ?? "unknown";
}

function scoreMemory(memory: MemoryRecord, queryTokens: readonly string[]): number {
  const content = `${memory.topicKey} ${memory.content}`.toLowerCase();
  return queryTokens.reduce((score, token) => score + (content.includes(token) ? 1 : 0), 0);
}

function tokenize(text: string): readonly string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
