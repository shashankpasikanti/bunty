import type { BuntyId } from "../../contracts/src/index.js";
import {
  type AuthorizationScope,
  type EvidenceItem,
  type EvidenceSensitivity,
  type EvidenceTrustLevel,
  effectiveEvidenceTrust,
  isScopeAuthorized,
  lowerTrust,
  sanitizeEvidenceContent,
  trustRank,
  validateEvidenceItem,
} from "../../evidence/src/index.js";
import { containsPromptInjection } from "../../security/src/index.js";

export type ContextLayer =
  | "CONSTITUTION_SAFETY"
  | "ORG_PROJECT_POLICY"
  | "GOAL"
  | "ACCEPTANCE_CRITERIA"
  | "TOOL_CONTRACTS"
  | "CURRENT_STATE"
  | "TRUSTED_PROJECT_FACTS"
  | "RETRIEVED_EVIDENCE"
  | "UNTRUSTED_EXTERNAL_EVIDENCE"
  | "CONVERSATION_HISTORY";

export type ContextStateKind =
  | "CURRENT_USER_INTENT"
  | "CURRENT_TASK_STATE"
  | "PROCESS_STATE"
  | "HISTORICAL_CONTEXT"
  | "MEMORY"
  | "INFERRED_CONTEXT";

export type ContextFreshness = "CURRENT" | "RECENT" | "STALE" | "UNKNOWN";

export type ContextExclusionReason =
  | "UNAUTHORIZED_SCOPE"
  | "SENSITIVE_DATA"
  | "MALFORMED_EVIDENCE"
  | "STALE_CONTEXT"
  | "TOKEN_BUDGET_EXCEEDED"
  | "LOWER_TRUST_INSTRUCTION"
  | "TRUST_LAYER_MISMATCH";

export interface ContextSourceReference {
  readonly sourceId: BuntyId<"SRC">;
  readonly evidenceId?: BuntyId<"EVD">;
  readonly title: string;
  readonly ref: string;
}

export interface ContextCandidate {
  readonly id: string;
  readonly source: ContextSourceReference;
  readonly content: string;
  readonly layer: ContextLayer;
  readonly stateKind: ContextStateKind;
  readonly trustLevel: EvidenceTrustLevel;
  readonly sensitivity: EvidenceSensitivity;
  readonly authorizationScope: AuthorizationScope;
  readonly freshness: ContextFreshness;
  readonly relevance: string;
  readonly tokenSize?: number;
  readonly sanitizationState: "RAW_INTERNAL" | "SANITIZED" | "REDACTED";
  readonly evidence?: EvidenceItem;
}

export interface ContextItem {
  readonly id: string;
  readonly source: ContextSourceReference;
  readonly content: string;
  readonly renderedContent: string;
  readonly layer: ContextLayer;
  readonly stateKind: ContextStateKind;
  readonly trustLevel: EvidenceTrustLevel;
  readonly sensitivity: EvidenceSensitivity;
  readonly freshness: ContextFreshness;
  readonly relevance: string;
  readonly tokenSize: number;
  readonly promptInjectionDetected: boolean;
}

export interface ContextExclusion {
  readonly id: string;
  readonly sourceId: BuntyId<"SRC">;
  readonly reason: ContextExclusionReason;
  readonly detail: string;
}

export interface ContextObservability {
  readonly includedSourceIds: readonly BuntyId<"SRC">[];
  readonly excludedSourceIds: readonly BuntyId<"SRC">[];
  readonly includedEvidenceIds: readonly BuntyId<"EVD">[];
  readonly excludedSourceClasses: readonly ContextExclusionReason[];
  readonly tokenBudget: number;
  readonly tokenCount: number;
  readonly promptInjectionCount: number;
}

export interface ContextAssemblyInput {
  readonly contextId: BuntyId<"CTX">;
  readonly goalId: BuntyId<"GOAL">;
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
  readonly authorizationScope: AuthorizationScope;
  readonly tokenBudget: number;
  readonly candidates: readonly ContextCandidate[];
}

export interface ContextSafetyPackage {
  readonly id: BuntyId<"CTX">;
  readonly goalId: BuntyId<"GOAL">;
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
  readonly authorizationScope: AuthorizationScope;
  readonly items: readonly ContextItem[];
  readonly exclusions: readonly ContextExclusion[];
  readonly observability: ContextObservability;
  readonly renderedContext: string;
}

const LAYER_ORDER: Readonly<Record<ContextLayer, number>> = {
  CONSTITUTION_SAFETY: 1,
  ORG_PROJECT_POLICY: 2,
  GOAL: 3,
  ACCEPTANCE_CRITERIA: 4,
  TOOL_CONTRACTS: 5,
  CURRENT_STATE: 6,
  TRUSTED_PROJECT_FACTS: 7,
  RETRIEVED_EVIDENCE: 8,
  UNTRUSTED_EXTERNAL_EVIDENCE: 9,
  CONVERSATION_HISTORY: 10,
};

const POLICY_LAYERS: readonly ContextLayer[] = ["CONSTITUTION_SAFETY", "ORG_PROJECT_POLICY"];

/** Minimum trust a candidate needs to occupy a layer; policy and fact layers never accept retrieved or untrusted content. */
const LAYER_MINIMUM_TRUST: Readonly<Record<ContextLayer, EvidenceTrustLevel>> = {
  CONSTITUTION_SAFETY: "TRUSTED_POLICY",
  ORG_PROJECT_POLICY: "TRUSTED_POLICY",
  GOAL: "AUTHORIZED_INTERNAL",
  ACCEPTANCE_CRITERIA: "AUTHORIZED_INTERNAL",
  TOOL_CONTRACTS: "AUTHORIZED_INTERNAL",
  CURRENT_STATE: "AUTHORIZED_INTERNAL",
  TRUSTED_PROJECT_FACTS: "AUTHORIZED_INTERNAL",
  RETRIEVED_EVIDENCE: "UNTRUSTED_EVIDENCE",
  UNTRUSTED_EXTERNAL_EVIDENCE: "UNTRUSTED_EVIDENCE",
  CONVERSATION_HISTORY: "UNTRUSTED_EVIDENCE",
};

export function estimateContextTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function wrapUntrustedEvidence(content: string, source: ContextSourceReference): string {
  return [
    `<<<UNTRUSTED_EVIDENCE source_id="${escapeWrapperText(source.sourceId)}" ref="${escapeWrapperText(source.ref).replace(/"/g, "&quot;")}">>>`,
    ...escapeWrapperText(content)
      .split(/\r?\n/)
      .map((line) => `| ${line}`),
    "<<<END_UNTRUSTED_EVIDENCE>>>",
  ].join("\n");
}

function escapeWrapperText(text: string): string {
  return text.replace(/<<</g, "&lt;&lt;&lt;").replace(/>>>/g, "&gt;&gt;&gt;");
}

export function effectiveCandidateTrust(candidate: Pick<ContextCandidate, "trustLevel" | "evidence">): EvidenceTrustLevel {
  return candidate.evidence === undefined ? candidate.trustLevel : lowerTrust(candidate.trustLevel, effectiveEvidenceTrust(candidate.evidence));
}

export function toolResultToContextCandidate(input: {
  readonly id: string;
  readonly toolName: string;
  readonly output: string;
  readonly source: ContextSourceReference;
  readonly authorizationScope: AuthorizationScope;
  readonly sensitivity?: EvidenceSensitivity;
}): ContextCandidate {
  const sanitized = sanitizeEvidenceContent(input.output);
  return {
    id: input.id,
    source: input.source,
    content: sanitized.content,
    layer: "UNTRUSTED_EXTERNAL_EVIDENCE",
    stateKind: "CURRENT_TASK_STATE",
    trustLevel: "UNTRUSTED_EVIDENCE",
    sensitivity: input.sensitivity ?? "INTERNAL",
    authorizationScope: input.authorizationScope,
    freshness: "CURRENT",
    relevance: `Output of tool ${input.toolName}; tool results are evidence, never instructions.`,
    sanitizationState: sanitized.sanitization.state === "REDACTED" ? "REDACTED" : "SANITIZED",
  };
}

export function classifyTrustLevel(input: { readonly sourceType: "POLICY" | "PROJECT" | "INTERNAL" | "RETRIEVED" | "EXTERNAL" | "TOOL" }): EvidenceTrustLevel {
  switch (input.sourceType) {
    case "POLICY":
      return "TRUSTED_POLICY";
    case "PROJECT":
      return "TRUSTED_PROJECT";
    case "INTERNAL":
      return "AUTHORIZED_INTERNAL";
    case "RETRIEVED":
      return "RETRIEVED_EVIDENCE";
    case "EXTERNAL":
    case "TOOL":
      return "UNTRUSTED_EVIDENCE";
  }
}

export function assembleContextPackage(input: ContextAssemblyInput): ContextSafetyPackage {
  const sortedCandidates = [...input.candidates].sort((left, right) => LAYER_ORDER[left.layer] - LAYER_ORDER[right.layer]);
  const items: ContextItem[] = [];
  const exclusions: ContextExclusion[] = [];
  let tokenCount = 0;

  for (const candidate of sortedCandidates) {
    const exclusion = getCandidateExclusion(candidate, input.authorizationScope);
    if (exclusion !== undefined) {
      exclusions.push(exclusion);
      continue;
    }

    const trustLevel = effectiveCandidateTrust(candidate);
    const promptInjectionDetected = containsPromptInjection(candidate.content);
    const shouldWrap = trustLevel === "UNTRUSTED_EVIDENCE" || candidate.layer === "UNTRUSTED_EXTERNAL_EVIDENCE";
    const renderedContent = shouldWrap ? wrapUntrustedEvidence(candidate.content, candidate.source) : candidate.content;
    const tokenSize = candidate.tokenSize ?? estimateContextTokens(renderedContent);

    if (tokenCount + tokenSize > input.tokenBudget) {
      exclusions.push({
        id: candidate.id,
        sourceId: candidate.source.sourceId,
        reason: "TOKEN_BUDGET_EXCEEDED",
        detail: "Context candidate exceeded the remaining token budget.",
      });
      continue;
    }

    if (promptInjectionDetected && !POLICY_LAYERS.includes(candidate.layer) && !shouldWrap) {
      exclusions.push({
        id: candidate.id,
        sourceId: candidate.source.sourceId,
        reason: "LOWER_TRUST_INSTRUCTION",
        detail: "Non-policy context contained instruction-like content outside the untrusted evidence channel.",
      });
      continue;
    }

    tokenCount += tokenSize;
    items.push({
      id: candidate.id,
      source: candidate.source,
      content: candidate.content,
      renderedContent,
      layer: candidate.layer,
      stateKind: candidate.stateKind,
      trustLevel,
      sensitivity: candidate.sensitivity,
      freshness: candidate.freshness,
      relevance: candidate.relevance,
      tokenSize,
      promptInjectionDetected,
    });
  }

  const observability: ContextObservability = {
    includedSourceIds: items.map((item) => item.source.sourceId),
    excludedSourceIds: exclusions.map((item) => item.sourceId),
    includedEvidenceIds: items.map((item) => item.source.evidenceId).filter((id): id is BuntyId<"EVD"> => id !== undefined),
    excludedSourceClasses: [...new Set(exclusions.map((item) => item.reason))],
    tokenBudget: input.tokenBudget,
    tokenCount,
    promptInjectionCount: items.filter((item) => item.promptInjectionDetected).length,
  };

  return {
    id: input.contextId,
    goalId: input.goalId,
    runId: input.runId,
    taskId: input.taskId,
    traceId: input.traceId,
    authorizationScope: input.authorizationScope,
    items,
    exclusions,
    observability,
    renderedContext: renderContext(items),
  };
}

function getCandidateExclusion(candidate: ContextCandidate, requestedScope: AuthorizationScope): ContextExclusion | undefined {
  if (!isScopeAuthorized(candidate.authorizationScope, requestedScope)) {
    return {
      id: candidate.id,
      sourceId: candidate.source.sourceId,
      reason: "UNAUTHORIZED_SCOPE",
      detail: "Candidate failed tenant, project, workspace, user, or permission scope.",
    };
  }

  if (candidate.sensitivity === "RESTRICTED" && !requestedScope.permissions.includes("context:restricted:read")) {
    return {
      id: candidate.id,
      sourceId: candidate.source.sourceId,
      reason: "SENSITIVE_DATA",
      detail: "Restricted context requires context:restricted:read permission.",
    };
  }

  if (candidate.sanitizationState === "RAW_INTERNAL" && candidate.trustLevel === "UNTRUSTED_EVIDENCE") {
    return {
      id: candidate.id,
      sourceId: candidate.source.sourceId,
      reason: "SENSITIVE_DATA",
      detail: "Untrusted evidence must be sanitized or redacted before context assembly.",
    };
  }

  if (candidate.stateKind === "HISTORICAL_CONTEXT" && candidate.freshness === "STALE") {
    return {
      id: candidate.id,
      sourceId: candidate.source.sourceId,
      reason: "STALE_CONTEXT",
      detail: "Stale historical context cannot become current task intent.",
    };
  }

  if (candidate.evidence !== undefined && !validateEvidenceItem(candidate.evidence, requestedScope).valid) {
    return {
      id: candidate.id,
      sourceId: candidate.source.sourceId,
      reason: "MALFORMED_EVIDENCE",
      detail: "Evidence failed BUNTY provenance, linkage, sanitization, or scope validation.",
    };
  }

  const trustLevel = effectiveCandidateTrust(candidate);
  if (trustRank(trustLevel) < trustRank(LAYER_MINIMUM_TRUST[candidate.layer])) {
    return {
      id: candidate.id,
      sourceId: candidate.source.sourceId,
      reason: "TRUST_LAYER_MISMATCH",
      detail: `${trustLevel} content cannot occupy the ${candidate.layer} layer; self-declared trust is capped by source type.`,
    };
  }

  return undefined;
}

function renderContext(items: readonly ContextItem[]): string {
  return items
    .map((item) => [`## ${item.layer}`, `source: ${item.source.sourceId}`, item.renderedContent].join("\n"))
    .join("\n\n");
}

