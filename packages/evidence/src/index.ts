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

const SECRET_PATTERNS: readonly { readonly pattern: RegExp; readonly label: string }[] = [
  { pattern: /AKIA[0-9A-Z]{16}/, label: "AWS_ACCESS_KEY" },
  { pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, label: "PRIVATE_KEY" },
  { pattern: /\b(?:OPENROUTER|JEV|OPENAI|ANTHROPIC|GOOGLE)_?API_?KEY\b/i, label: "API_KEY_NAME" },
  { pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/, label: "MODEL_PROVIDER_KEY" },
  { pattern: /\b(?:password|secret|token)\s*=\s*[^;\s]+/i, label: "INLINE_SECRET" },
];

export function stableEvidenceHash(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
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
  const conflictingEvidence = validEvidence.filter((item) => item.kind === "CONFLICT" || (item.conflictsWithEvidenceIds?.length ?? 0) > 0);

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
