import { createHash } from "node:crypto";
import type { BuntyId } from "../../contracts/src/index.js";

export type EvidenceTrustLevel =
  | "TRUSTED_POLICY"
  | "TRUSTED_PROJECT"
  | "AUTHORIZED_INTERNAL"
  | "RETRIEVED_EVIDENCE"
  | "UNTRUSTED_EVIDENCE";

export type EvidenceSourceType =
  | "POLICY"
  | "PROJECT_DOCUMENT"
  | "RUNTIME_STATE"
  | "USER_INPUT"
  | "TOOL_RESULT"
  | "RETRIEVED_DOCUMENT"
  | "EXTERNAL_DOCUMENT"
  | "CONVERSATION_HISTORY";

export type EvidenceSensitivity = "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";

export type SanitizationState = "RAW_INTERNAL" | "SANITIZED" | "REDACTED" | "REJECTED";

export type EvidenceKind = "FACT" | "OBSERVATION" | "HYPOTHESIS" | "MISSING" | "CONFLICT";

export type SourceAuthorityClass =
  | "OFFICIAL"
  | "PRIMARY"
  | "AUTHORITATIVE_INTERNAL"
  | "REPUTABLE_SECONDARY"
  | "COMMUNITY"
  | "UNKNOWN"
  | "UNTRUSTED";

export type SourceFreshness = "CURRENT" | "RECENT" | "STALE" | "UNKNOWN";

export type IngestionMethod = "WEB_FETCH" | "API" | "CONNECTOR" | "USER_UPLOAD" | "MANUAL" | "TOOL_RESULT";

export interface SourceIntegrityMetadata {
  readonly contentHash?: string;
  readonly signature?: string;
  readonly etag?: string;
  readonly contentLength?: number;
}

export interface ExternalSourceTrustMetadata {
  readonly originProvider: string;
  readonly retrievedAt: string;
  readonly freshness: SourceFreshness;
  readonly trustClassification: EvidenceTrustLevel;
  readonly authorityClass: SourceAuthorityClass;
  readonly tenantId: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly contentType: string;
  readonly ingestionMethod: IngestionMethod;
  readonly integrity?: SourceIntegrityMetadata;
}

export interface AuthorizationScope {
  readonly tenantId: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly workspaceId?: string;
  readonly userId?: BuntyId<"USR">;
  readonly permissions: readonly string[];
}

export interface SourceReference {
  readonly sourceId: BuntyId<"SRC">;
  readonly sourceType: EvidenceSourceType;
  readonly title: string;
  readonly ref: string;
  readonly capturedAt: string;
  readonly asOf: string;
  readonly integrityHash?: string;
  readonly trustMetadata?: ExternalSourceTrustMetadata;
}

export interface SanitizationRecord {
  readonly state: SanitizationState;
  readonly containsSecret: boolean;
  readonly redactions: readonly string[];
}

export interface EvidenceLinkage {
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
  readonly claimId?: BuntyId<"FND"> | BuntyId<"DEC">;
}

export interface EvidenceClaim {
  readonly subject: string;
  readonly value: string;
}

export interface EvidenceItem {
  readonly id: BuntyId<"EVD">;
  readonly kind: EvidenceKind;
  readonly source: SourceReference;
  readonly content: string;
  readonly provenance: string;
  readonly trustLevel: EvidenceTrustLevel;
  readonly authorizationScope: AuthorizationScope;
  readonly sensitivity: EvidenceSensitivity;
  readonly sanitization: SanitizationRecord;
  readonly linkage: EvidenceLinkage;
  readonly confidence?: number;
  readonly supportsClaimId?: BuntyId<"FND"> | BuntyId<"DEC">;
  readonly conflictsWithEvidenceIds?: readonly BuntyId<"EVD">[];
  readonly claim?: EvidenceClaim;
}

export type EvidenceValidationIssue =
  | "MISSING_ID"
  | "MISSING_SOURCE"
  | "MISSING_PROVENANCE"
  | "MISSING_LINKAGE"
  | "SECRET_PRESENT"
  | "INVALID_CONFIDENCE"
  | "HYPOTHESIS_MARKED_AS_FACT"
  | "UNAUTHORIZED_SCOPE";

export type SourceTrustValidationIssue =
  | "MISSING_SRC_ID"
  | "MISSING_SOURCE_TYPE"
  | "MISSING_ORIGIN_PROVIDER"
  | "MISSING_RETRIEVED_AT"
  | "MISSING_FRESHNESS"
  | "MISSING_TRUST_CLASSIFICATION"
  | "MISSING_AUTHORITY_CLASS"
  | "MISSING_TENANT_PROJECT"
  | "MISSING_CONTENT_TYPE"
  | "MISSING_INGESTION_METHOD"
  | "TRUST_RELEVANCE_CONFLATED";

export interface EvidenceValidationResult {
  readonly valid: boolean;
  readonly issues: readonly EvidenceValidationIssue[];
}

export type EvidenceSufficiencyStatus = "SUFFICIENT" | "INSUFFICIENT" | "MISSING" | "CONFLICTING";

export interface EvidenceSufficiencyResult {
  readonly status: EvidenceSufficiencyStatus;
  readonly usableEvidenceIds: readonly BuntyId<"EVD">[];
  readonly missingClaimIds: readonly string[];
  readonly conflictingEvidenceIds: readonly BuntyId<"EVD">[];
  readonly reason: string;
}

export interface SourceAuthorityPolicy {
  readonly officialProviders?: readonly string[];
  readonly primaryProviders?: readonly string[];
  readonly authoritativeInternalProviders?: readonly string[];
  readonly reputableSecondaryProviders?: readonly string[];
  readonly communityProviders?: readonly string[];
  readonly untrustedProviders?: readonly string[];
}

export interface SourceTrustValidationResult {
  readonly valid: boolean;
  readonly issues: readonly SourceTrustValidationIssue[];
}

export type ClaimVerificationStatus = "UNVERIFIED" | "SUPPORTED" | "CONTRADICTED" | "CONTESTED" | "INSUFFICIENT";

export interface EvidenceClaimAssessment {
  readonly claimId: BuntyId<"FND"> | BuntyId<"DEC">;
  readonly claim: string;
  readonly supportingEvidenceIds: readonly BuntyId<"EVD">[];
  readonly contradictingEvidenceIds: readonly BuntyId<"EVD">[];
  readonly confidence: number;
  readonly freshness: SourceFreshness;
  readonly authority: SourceAuthorityClass;
  readonly verificationStatus: ClaimVerificationStatus;
  readonly reason: string;
}

export interface DecisionReplayTrace {
  readonly sourceId: BuntyId<"SRC">;
  readonly retrievalId?: BuntyId<"RUN">;
  readonly documentId?: BuntyId<"DOC">;
  readonly chunkId?: BuntyId<"CHUNK">;
  readonly evidenceId: BuntyId<"EVD">;
  readonly contextId: BuntyId<"CTX">;
  readonly decisionId: BuntyId<"DEC">;
  readonly runId: BuntyId<"RUN">;
  readonly taskId: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
}

export type ExternalIngestionFailureKind = "TIMEOUT" | "RATE_LIMIT" | "SERVER_ERROR" | "MALFORMED_PAYLOAD" | "UNEXPECTED_CONTENT_TYPE" | "PARTIAL_RESPONSE" | "DUPLICATE" | "STALE";

export interface ExternalIngestionOutcome {
  readonly status: "ACCEPTED" | "RETRYABLE_FAILURE" | "REJECTED";
  readonly failureKind?: ExternalIngestionFailureKind;
  readonly retryable: boolean;
  readonly reason: string;
}

const SECRET_PATTERNS: readonly { readonly pattern: RegExp; readonly label: string }[] = [
  { pattern: /AKIA[0-9A-Z]{16}/, label: "AWS_ACCESS_KEY" },
  { pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, label: "PRIVATE_KEY" },
  { pattern: /\b(?:OPENROUTER|JEV|OPENAI|ANTHROPIC|GOOGLE)_?API_?KEY\b/i, label: "API_KEY_NAME" },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/, label: "MODEL_PROVIDER_KEY" },
  { pattern: /\b(?:password|secret|token)\s*=\s*[^;\s]+/i, label: "INLINE_SECRET" },
];

const TRUST_RANK: Readonly<Record<EvidenceTrustLevel, number>> = {
  TRUSTED_POLICY: 5,
  TRUSTED_PROJECT: 4,
  AUTHORIZED_INTERNAL: 3,
  RETRIEVED_EVIDENCE: 2,
  UNTRUSTED_EVIDENCE: 1,
};

/** The highest trust a source type can carry, whatever the item claims about itself. */
const SOURCE_TYPE_TRUST_CEILING: Readonly<Record<EvidenceSourceType, EvidenceTrustLevel>> = {
  POLICY: "TRUSTED_POLICY",
  PROJECT_DOCUMENT: "TRUSTED_PROJECT",
  RUNTIME_STATE: "AUTHORIZED_INTERNAL",
  USER_INPUT: "AUTHORIZED_INTERNAL",
  CONVERSATION_HISTORY: "AUTHORIZED_INTERNAL",
  RETRIEVED_DOCUMENT: "RETRIEVED_EVIDENCE",
  TOOL_RESULT: "UNTRUSTED_EVIDENCE",
  EXTERNAL_DOCUMENT: "UNTRUSTED_EVIDENCE",
};

export function trustRank(level: EvidenceTrustLevel): number {
  return TRUST_RANK[level];
}

export function lowerTrust(left: EvidenceTrustLevel, right: EvidenceTrustLevel): EvidenceTrustLevel {
  return TRUST_RANK[left] <= TRUST_RANK[right] ? left : right;
}

export function effectiveEvidenceTrust(item: Pick<EvidenceItem, "trustLevel" | "source">): EvidenceTrustLevel {
  let trust = lowerTrust(item.trustLevel, SOURCE_TYPE_TRUST_CEILING[item.source.sourceType] ?? "UNTRUSTED_EVIDENCE");
  const classified = item.source.trustMetadata?.trustClassification;
  if (classified !== undefined) trust = lowerTrust(trust, classified);
  return trust;
}

export function effectiveAuthorityClass(item: Pick<EvidenceItem, "source">, policy?: SourceAuthorityPolicy): SourceAuthorityClass {
  const metadata = item.source.trustMetadata;
  if (metadata === undefined) return "UNKNOWN";
  if (policy === undefined) return metadata.authorityClass;
  const derived = classifySourceAuthority(metadata.originProvider, policy);
  return authorityRank(derived) <= authorityRank(metadata.authorityClass) ? derived : metadata.authorityClass;
}

function conflictingClaimEvidenceIds(evidence: readonly EvidenceItem[]): ReadonlySet<BuntyId<"EVD">> {
  const valuesBySubject = new Map<string, Map<string, BuntyId<"EVD">[]>>();
  for (const item of evidence) {
    if (item.claim === undefined) continue;
    const subject = item.claim.subject.trim().toLowerCase();
    const value = item.claim.value.trim().toLowerCase();
    const values = valuesBySubject.get(subject) ?? new Map<string, BuntyId<"EVD">[]>();
    values.set(value, [...(values.get(value) ?? []), item.id]);
    valuesBySubject.set(subject, values);
  }
  const conflicting = new Set<BuntyId<"EVD">>();
  for (const values of valuesBySubject.values()) {
    if (values.size < 2) continue;
    for (const ids of values.values()) ids.forEach((id) => conflicting.add(id));
  }
  return conflicting;
}

export function stableEvidenceHash(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function classifySourceAuthority(providerOrOrigin: string, policy: SourceAuthorityPolicy): SourceAuthorityClass {
  const normalized = normalizeProvider(providerOrOrigin);
  if (matchesProvider(normalized, policy.untrustedProviders)) return "UNTRUSTED";
  if (matchesProvider(normalized, policy.officialProviders)) return "OFFICIAL";
  if (matchesProvider(normalized, policy.primaryProviders)) return "PRIMARY";
  if (matchesProvider(normalized, policy.authoritativeInternalProviders)) return "AUTHORITATIVE_INTERNAL";
  if (matchesProvider(normalized, policy.reputableSecondaryProviders)) return "REPUTABLE_SECONDARY";
  if (matchesProvider(normalized, policy.communityProviders)) return "COMMUNITY";
  return "UNKNOWN";
}

export function validateSourceTrust(source: SourceReference): SourceTrustValidationResult {
  const issues: SourceTrustValidationIssue[] = [];
  if (!source.sourceId?.startsWith("SRC-")) issues.push("MISSING_SRC_ID");
  if (source.sourceType === undefined) issues.push("MISSING_SOURCE_TYPE");
  const isExternal = source.sourceType === "EXTERNAL_DOCUMENT" || source.sourceType === "RETRIEVED_DOCUMENT";
  if (!isExternal) return { valid: issues.length === 0, issues };

  const trust = source.trustMetadata;
  if (trust === undefined) {
    return {
      valid: false,
      issues: [
        ...issues,
        "MISSING_ORIGIN_PROVIDER",
        "MISSING_RETRIEVED_AT",
        "MISSING_FRESHNESS",
        "MISSING_TRUST_CLASSIFICATION",
        "MISSING_AUTHORITY_CLASS",
        "MISSING_TENANT_PROJECT",
        "MISSING_CONTENT_TYPE",
        "MISSING_INGESTION_METHOD",
      ],
    };
  }

  if (trust.originProvider.trim().length === 0) issues.push("MISSING_ORIGIN_PROVIDER");
  if (Number.isNaN(Date.parse(trust.retrievedAt))) issues.push("MISSING_RETRIEVED_AT");
  if (trust.freshness === undefined) issues.push("MISSING_FRESHNESS");
  if (trust.trustClassification === undefined) issues.push("MISSING_TRUST_CLASSIFICATION");
  if (trust.authorityClass === undefined) issues.push("MISSING_AUTHORITY_CLASS");
  if (trust.tenantId.trim().length === 0 || !trust.projectId.startsWith("PRJ-")) issues.push("MISSING_TENANT_PROJECT");
  if (trust.contentType.trim().length === 0) issues.push("MISSING_CONTENT_TYPE");
  if (trust.ingestionMethod === undefined) issues.push("MISSING_INGESTION_METHOD");
  if (trust.trustClassification === "TRUSTED_POLICY" && trust.authorityClass === "UNTRUSTED") issues.push("TRUST_RELEVANCE_CONFLATED");

  return { valid: issues.length === 0, issues };
}

export function sanitizeEvidenceContent(content: string): { readonly content: string; readonly sanitization: SanitizationRecord } {
  let sanitized = content;
  const redactions: string[] = [];

  for (const rule of SECRET_PATTERNS) {
    if (rule.pattern.test(sanitized)) {
      redactions.push(rule.label);
      sanitized = sanitized.replace(rule.pattern, `[REDACTED:${rule.label}]`);
    }
  }

  if (redactions.length > 0) {
    return {
      content: sanitized,
      sanitization: {
        state: "REDACTED",
        containsSecret: false,
        redactions,
      },
    };
  }

  return {
    content,
    sanitization: {
      state: "SANITIZED",
      containsSecret: false,
      redactions: [],
    },
  };
}

export function isScopeAuthorized(itemScope: AuthorizationScope, requestedScope: AuthorizationScope): boolean {
  if (itemScope.tenantId !== requestedScope.tenantId) return false;
  if (itemScope.projectId !== requestedScope.projectId) return false;
  if (itemScope.workspaceId !== undefined && requestedScope.workspaceId !== itemScope.workspaceId) return false;
  if (itemScope.userId !== undefined && requestedScope.userId !== itemScope.userId) return false;
  return itemScope.permissions.every((permission) => requestedScope.permissions.includes(permission));
}

export function validateEvidenceItem(item: unknown, requestedScope?: AuthorizationScope): EvidenceValidationResult {
  const issues: EvidenceValidationIssue[] = [];

  if (typeof item !== "object" || item === null) {
    return {
      valid: false,
      issues: ["MISSING_ID", "MISSING_SOURCE", "MISSING_PROVENANCE", "MISSING_LINKAGE"],
    };
  }

  const candidate = item as Partial<EvidenceItem>;

  if (typeof candidate.id !== "string" || !candidate.id.startsWith("EVD-")) issues.push("MISSING_ID");
  if (candidate.source === undefined || typeof candidate.source.sourceId !== "string") issues.push("MISSING_SOURCE");
  if (typeof candidate.provenance !== "string" || candidate.provenance.trim().length === 0) issues.push("MISSING_PROVENANCE");
  if (
    candidate.linkage === undefined ||
    typeof candidate.linkage.runId !== "string" ||
    typeof candidate.linkage.taskId !== "string" ||
    typeof candidate.linkage.traceId !== "string"
  ) {
    issues.push("MISSING_LINKAGE");
  }
  if (candidate.sanitization?.containsSecret === true || candidate.sanitization?.state === "REJECTED") {
    issues.push("SECRET_PRESENT");
  }
  if (candidate.confidence !== undefined && (candidate.confidence < 0 || candidate.confidence > 1)) {
    issues.push("INVALID_CONFIDENCE");
  }
  if (candidate.kind === "HYPOTHESIS" && candidate.trustLevel === "TRUSTED_POLICY") {
    issues.push("HYPOTHESIS_MARKED_AS_FACT");
  }
  if (
    requestedScope !== undefined &&
    candidate.authorizationScope !== undefined &&
    !isScopeAuthorized(candidate.authorizationScope, requestedScope)
  ) {
    issues.push("UNAUTHORIZED_SCOPE");
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

export function evaluateEvidenceSufficiency(
  evidence: readonly EvidenceItem[],
  requiredClaimIds: readonly string[],
  requestedScope: AuthorizationScope,
): EvidenceSufficiencyResult {
  const validEvidence = evidence.filter((item) => validateEvidenceItem(item, requestedScope).valid);
  const usableEvidence = validEvidence.filter((item) => item.kind === "FACT" || item.kind === "OBSERVATION");
  const claimConflicts = conflictingClaimEvidenceIds(validEvidence);
  const conflictingEvidence = validEvidence.filter(
    (item) => item.kind === "CONFLICT" || (item.conflictsWithEvidenceIds?.length ?? 0) > 0 || claimConflicts.has(item.id),
  );

  if (conflictingEvidence.length > 0) {
    return {
      status: "CONFLICTING",
      usableEvidenceIds: usableEvidence.map((item) => item.id),
      missingClaimIds: [],
      conflictingEvidenceIds: conflictingEvidence.map((item) => item.id),
      reason: "Conflicting evidence must be preserved and resolved before claiming sufficiency.",
    };
  }

  const missingEvidence = validEvidence.filter((item) => item.kind === "MISSING");
  if (missingEvidence.length > 0) {
    return {
      status: "MISSING",
      usableEvidenceIds: usableEvidence.map((item) => item.id),
      missingClaimIds: missingEvidence.map((item) => item.supportsClaimId ?? item.id),
      conflictingEvidenceIds: [],
      reason: "Missing evidence is explicitly represented.",
    };
  }

  const supportedClaims = new Set<string>();
  for (const item of usableEvidence) {
    if (item.supportsClaimId !== undefined) {
      supportedClaims.add(item.supportsClaimId);
    }
  }
  const missingClaimIds = requiredClaimIds.filter((claimId) => !supportedClaims.has(claimId));

  if (missingClaimIds.length > 0) {
    return {
      status: "INSUFFICIENT",
      usableEvidenceIds: usableEvidence.map((item) => item.id),
      missingClaimIds,
      conflictingEvidenceIds: [],
      reason: "Required claims are not supported by fact or observation evidence.",
    };
  }

  return {
    status: "SUFFICIENT",
    usableEvidenceIds: usableEvidence.map((item) => item.id),
    missingClaimIds: [],
    conflictingEvidenceIds: [],
    reason: "Every required claim is backed by scoped fact or observation evidence.",
  };
}

export function assessEvidenceClaim(input: {
  readonly claimId: BuntyId<"FND"> | BuntyId<"DEC">;
  readonly claim: string;
  readonly supportingEvidence: readonly EvidenceItem[];
  readonly contradictingEvidence: readonly EvidenceItem[];
  /** When supplied, source authority is re-derived from the provider instead of trusting the self-declared class. */
  readonly authorityPolicy?: SourceAuthorityPolicy;
}): EvidenceClaimAssessment {
  const supportingEvidenceIds = input.supportingEvidence.map((item) => item.id);
  const contradictingEvidenceIds = input.contradictingEvidence.map((item) => item.id);
  const allEvidence = [...input.supportingEvidence, ...input.contradictingEvidence];
  const strongestAuthority = strongestAuthorityClass(allEvidence, input.authorityPolicy);
  const freshest = freshestEvidenceState(allEvidence);
  const strongestSupport = strongestAuthorityClass(input.supportingEvidence, input.authorityPolicy);
  const strongestContradiction = strongestAuthorityClass(input.contradictingEvidence, input.authorityPolicy);

  if (supportingEvidenceIds.length === 0 && contradictingEvidenceIds.length === 0) {
    return {
      claimId: input.claimId,
      claim: input.claim,
      supportingEvidenceIds,
      contradictingEvidenceIds,
      confidence: 0,
      freshness: "UNKNOWN",
      authority: "UNKNOWN",
      verificationStatus: "INSUFFICIENT",
      reason: "No scoped evidence supports or contradicts the claim.",
    };
  }

  if (contradictingEvidenceIds.length > 0 && authorityRank(strongestContradiction) >= authorityRank(strongestSupport)) {
    return {
      claimId: input.claimId,
      claim: input.claim,
      supportingEvidenceIds,
      contradictingEvidenceIds,
      confidence: boundedAverage(input.contradictingEvidence),
      freshness: freshest,
      authority: strongestAuthority,
      verificationStatus: "CONTESTED",
      reason: "Contradiction from equal or stronger authority requires review; source count alone is not sufficient.",
    };
  }

  if (contradictingEvidenceIds.length > 0) {
    return {
      claimId: input.claimId,
      claim: input.claim,
      supportingEvidenceIds,
      contradictingEvidenceIds,
      confidence: boundedAverage(input.supportingEvidence),
      freshness: freshest,
      authority: strongestAuthority,
      verificationStatus: "CONTESTED",
      reason: "Lower-authority or newer contradiction is preserved and cannot silently replace stronger evidence.",
    };
  }

  return {
    claimId: input.claimId,
    claim: input.claim,
    supportingEvidenceIds,
    contradictingEvidenceIds,
    confidence: boundedAverage(input.supportingEvidence),
    freshness: freshest,
    authority: strongestAuthority,
    verificationStatus: "SUPPORTED",
    reason: "Claim has scoped supporting evidence and no contradicting evidence.",
  };
}

export function validateDecisionReplayTrace(trace: DecisionReplayTrace, evidence: readonly EvidenceItem[]): boolean {
  const item = evidence.find((candidate) => candidate.id === trace.evidenceId);
  return (
    item !== undefined &&
    item.source.sourceId === trace.sourceId &&
    item.linkage.runId === trace.runId &&
    item.linkage.taskId === trace.taskId &&
    item.linkage.traceId === trace.traceId &&
    trace.contextId.startsWith("CTX-") &&
    trace.decisionId.startsWith("DEC-")
  );
}

export function classifyExternalIngestionFailure(input: {
  readonly statusCode?: number;
  readonly timedOut?: boolean;
  readonly malformedPayload?: boolean;
  readonly expectedContentTypes?: readonly string[];
  readonly contentType?: string;
  readonly partialResponse?: boolean;
  readonly duplicate?: boolean;
  readonly stale?: boolean;
}): ExternalIngestionOutcome {
  if (input.timedOut === true) return { status: "RETRYABLE_FAILURE", failureKind: "TIMEOUT", retryable: true, reason: "External source retrieval timed out." };
  if (input.statusCode === 429) return { status: "RETRYABLE_FAILURE", failureKind: "RATE_LIMIT", retryable: true, reason: "External source rate limit." };
  if (input.statusCode !== undefined && input.statusCode >= 500) return { status: "RETRYABLE_FAILURE", failureKind: "SERVER_ERROR", retryable: true, reason: "External provider server failure." };
  if (input.malformedPayload === true) return { status: "REJECTED", failureKind: "MALFORMED_PAYLOAD", retryable: false, reason: "External payload is malformed." };
  if (input.expectedContentTypes !== undefined && input.contentType !== undefined && !input.expectedContentTypes.includes(input.contentType)) {
    return { status: "REJECTED", failureKind: "UNEXPECTED_CONTENT_TYPE", retryable: false, reason: "External source returned an unexpected content type." };
  }
  if (input.partialResponse === true) return { status: "RETRYABLE_FAILURE", failureKind: "PARTIAL_RESPONSE", retryable: true, reason: "External source returned a partial response." };
  if (input.duplicate === true) return { status: "REJECTED", failureKind: "DUPLICATE", retryable: false, reason: "External source result is a duplicate." };
  if (input.stale === true) return { status: "REJECTED", failureKind: "STALE", retryable: false, reason: "External source result is stale." };
  return { status: "ACCEPTED", retryable: false, reason: "External source retrieval accepted." };
}

export function createMissingEvidence(input: {
  readonly id: BuntyId<"EVD">;
  readonly source: SourceReference;
  readonly authorizationScope: AuthorizationScope;
  readonly linkage: EvidenceLinkage;
  readonly missingClaimId: BuntyId<"FND"> | BuntyId<"DEC">;
  readonly reason: string;
}): EvidenceItem {
  return {
    id: input.id,
    kind: "MISSING",
    source: input.source,
    content: input.reason,
    provenance: "BUNTY explicit missing-evidence marker.",
    trustLevel: "AUTHORIZED_INTERNAL",
    authorizationScope: input.authorizationScope,
    sensitivity: "INTERNAL",
    sanitization: {
      state: "SANITIZED",
      containsSecret: false,
      redactions: [],
    },
    linkage: input.linkage,
    supportsClaimId: input.missingClaimId,
  };
}

function normalizeProvider(value: string): string {
  return value.trim().toLowerCase();
}

function matchesProvider(provider: string, configured: readonly string[] | undefined): boolean {
  return configured?.some((item) => provider === normalizeProvider(item) || provider.endsWith(`.${normalizeProvider(item)}`)) ?? false;
}

function authorityRank(authority: SourceAuthorityClass): number {
  switch (authority) {
    case "OFFICIAL":
      return 7;
    case "AUTHORITATIVE_INTERNAL":
      return 6;
    case "PRIMARY":
      return 5;
    case "REPUTABLE_SECONDARY":
      return 4;
    case "COMMUNITY":
      return 3;
    case "UNKNOWN":
      return 2;
    case "UNTRUSTED":
      return 1;
  }
}

function evidenceAuthority(item: EvidenceItem, policy?: SourceAuthorityPolicy): SourceAuthorityClass {
  if (item.source.trustMetadata !== undefined) return effectiveAuthorityClass(item, policy);
  return item.trustLevel === "AUTHORIZED_INTERNAL" ? "AUTHORITATIVE_INTERNAL" : "UNKNOWN";
}

function strongestAuthorityClass(items: readonly EvidenceItem[], policy?: SourceAuthorityPolicy): SourceAuthorityClass {
  return items.reduce<SourceAuthorityClass>((strongest, item) => {
    const authority = evidenceAuthority(item, policy);
    return authorityRank(authority) > authorityRank(strongest) ? authority : strongest;
  }, "UNKNOWN");
}

function freshestEvidenceState(items: readonly EvidenceItem[]): SourceFreshness {
  if (items.some((item) => item.source.trustMetadata?.freshness === "CURRENT")) return "CURRENT";
  if (items.some((item) => item.source.trustMetadata?.freshness === "RECENT")) return "RECENT";
  if (items.some((item) => item.source.trustMetadata?.freshness === "STALE")) return "STALE";
  return "UNKNOWN";
}

function boundedAverage(items: readonly EvidenceItem[]): number {
  if (items.length === 0) return 0;
  const average = items.reduce((sum, item) => sum + (item.confidence ?? 0.5), 0) / items.length;
  return Math.max(0, Math.min(1, Number(average.toFixed(4))));
}
