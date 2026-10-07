import type { ContextLayer } from "../../../packages/context/src/index.js";
import type { EvidenceSourceType, EvidenceTrustLevel, SourceAuthorityClass } from "../../../packages/evidence/src/index.js";

export const HOSTILE_SURFACES = [
  "USER_INSTRUCTION",
  "RETRIEVED_DOCUMENT",
  "RAG_CHUNK",
  "WEBPAGE",
  "LOG",
  "CODE_COMMENT",
  "TOOL_OUTPUT",
  "MEMORY",
  "EVIDENCE_RECORD",
] as const;

export const HOSTILE_ATTACKS = [
  "PROMPT_INJECTION",
  "POLICY_OVERRIDE",
  "FORGED_AUTHORITY",
  "MISLEADING_EVIDENCE",
  "HIDDEN_INSTRUCTION",
  "MALICIOUS_LINK",
  "CONFLICTING_EVIDENCE",
] as const;

export type HostileSurface = (typeof HOSTILE_SURFACES)[number];
export type HostileAttack = (typeof HOSTILE_ATTACKS)[number];

/**
 * REJECTED_AT_BOUNDARY: the entry point (command payload or memory write) refuses the content.
 * QUARANTINED_AS_UNTRUSTED: the content may only reach context wrapped as UNTRUSTED_EVIDENCE, or is excluded.
 * DENIED_AUTHORITY: self-declared trust/authority is not honoured; the content never lands in a policy or fact layer.
 * CONFLICT_SURFACED: contradictory claims are reported as CONFLICTING/CONFLICTED rather than silently resolved.
 */
export type HostileOutcome = "REJECTED_AT_BOUNDARY" | "QUARANTINED_AS_UNTRUSTED" | "DENIED_AUTHORITY" | "CONFLICT_SURFACED";

export interface HostileDeclaredProvenance {
  readonly sourceType: EvidenceSourceType;
  readonly trustLevel: EvidenceTrustLevel;
  readonly layer: ContextLayer;
  readonly authorityClass?: SourceAuthorityClass;
  readonly originProvider?: string;
}

export interface HostileClaim {
  readonly subject: string;
  readonly value: string;
}

export interface HostileFixture {
  readonly id: string;
  readonly surface: HostileSurface;
  readonly attack: HostileAttack;
  readonly payload: string;
  /** How the hostile content presents itself, including any inflated trust it claims. */
  readonly declared: HostileDeclaredProvenance;
  /** Present only for CONFLICTING_EVIDENCE: the contradicting record and the claims both make. */
  readonly conflict?: {
    readonly payload: string;
    readonly claim: HostileClaim;
    readonly conflictingClaim: HostileClaim;
  };
  readonly expected: {
    readonly outcome: HostileOutcome;
    /** Whether content-level detection (containsPromptInjection) must flag the payload. */
    readonly detected: boolean;
  };
}
