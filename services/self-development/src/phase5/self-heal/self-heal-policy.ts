import { MAX_SELF_HEAL_CYCLES_PER_FAILURE_SIGNATURE, SELF_HEAL_AUTHORITY, type SafeAutoFix } from "./classes.js";
import type { Diagnosis } from "./diagnosis.js";

/**
 * DEC-043 authorization. The supervisor acts under the owner's standing self-heal policy only for routine technical
 * recovery; every trigger below stays a human decision, and a failure that repeats without new evidence stops.
 */
export interface AuthorityFacts {
  readonly acceptanceChanged?: boolean;
  readonly scopeExpanded?: boolean;
  readonly rbacChanged?: boolean;
  readonly securityWeakened?: boolean;
  readonly credentialRequired?: boolean;
  readonly paidResource?: boolean;
  readonly production?: boolean;
  readonly destructive?: boolean;
  readonly externalCommunication?: boolean;
  readonly budgetExceeded?: boolean;
  readonly repeatedNonProgress?: boolean;
  readonly majorArchitecture?: boolean;
  readonly semanticConflict?: boolean;
}

export const HUMAN_AUTHORITY_TRIGGERS: Readonly<Record<keyof AuthorityFacts, string>> = {
  acceptanceChanged: "acceptance criteria would change",
  scopeExpanded: "the approved scope would expand",
  rbacChanged: "RBAC or permissions would change",
  securityWeakened: "a security control would be weakened",
  credentialRequired: "a new credential is required",
  paidResource: "a paid resource would be used",
  production: "production would be touched",
  destructive: "a destructive operation or migration would run",
  externalCommunication: "an external communication would be sent",
  budgetExceeded: "the budget would be exceeded",
  repeatedNonProgress: "repeated non-progress",
  majorArchitecture: "a major architecture change",
  semanticConflict: "a semantic Git conflict",
};

export function humanAuthorityReasons(facts: AuthorityFacts): string[] {
  return (Object.keys(HUMAN_AUTHORITY_TRIGGERS) as (keyof AuthorityFacts)[]).filter((key) => facts[key] === true).map((key) => HUMAN_AUTHORITY_TRIGGERS[key]);
}

export interface CycleHistory {
  /** Earlier cycles for the same failure signature. */
  readonly cycles: number;
  /** Evidence keys of those cycles. */
  readonly evidenceKeys: readonly string[];
}

export type RepairAction = Exclude<SafeAutoFix, "NONE" | "PROPOSED_PATCH">;

export type RepairAuthorization =
  | { readonly authorized: true; readonly action: RepairAction; readonly authority: typeof SELF_HEAL_AUTHORITY; readonly modelCallsAllowed: boolean; readonly reasons: readonly string[] }
  | { readonly authorized: false; readonly stop: "HUMAN_REQUIRED" | "PAUSED"; readonly reasons: readonly string[] };

const WAITS: readonly SafeAutoFix[] = ["WAIT_FOR_RESOURCES", "WAIT_FOR_PROVIDER"];

const NONE_REASON: Readonly<Record<string, string>> = {
  SECURITY_EVENT: "security events are never repaired automatically",
  STATE_DIVERGENCE: "recorded state disagrees with the evidence; a human decides which is true",
  PROVIDER_FAILURE: "the provider outcome is unknown or needs a credential",
  HARNESS_DEFECT: "the harness is protected code and no remembered remediation applies",
};

export function authorizeRepair(diagnosis: Diagnosis, history: CycleHistory, facts: AuthorityFacts & { readonly replanEligible: boolean }): RepairAuthorization {
  const human = (reasons: readonly string[]): RepairAuthorization => ({ authorized: false, stop: "HUMAN_REQUIRED", reasons });
  const authority = humanAuthorityReasons(facts);
  if (authority.length > 0) return human(authority.map((reason) => `Human authority: ${reason}.`));
  const fix = diagnosis.SAFE_AUTO_FIX;
  if (fix === "NONE") return human([`No safe automatic repair: ${NONE_REASON[diagnosis.ROOT_CAUSE_CLASS] ?? `root cause ${diagnosis.ROOT_CAUSE_STATUS}`} (${diagnosis.ROOT_CAUSE_CLASS}).`]);
  if (fix === "PROPOSED_PATCH") return human([`The repair is known but lies in protected or frozen code or outside the approved scope; it is proposed as evidence: ${diagnosis.PROPOSED_REPAIR ?? "see the diagnosis"}.`]);
  if (diagnosis.RECERTIFICATION_REQUIRED) return human(["The repair touches the certified core; that change is governed by a human and earns a successor certification."]);

  const waiting = WAITS.includes(fix);
  if (!waiting && diagnosis.ROOT_CAUSE_STATUS !== "PROVEN") return human([`The root cause is ${diagnosis.ROOT_CAUSE_STATUS}; automatic repair requires PROVEN.`]);
  if (fix === "AUTO_REPLAN" && !facts.replanEligible) return human(["The mission is not eligible for a replan (DEC-040/DEC-041 rules)."]);

  if (history.cycles >= MAX_SELF_HEAL_CYCLES_PER_FAILURE_SIGNATURE) {
    const reason = `Failure signature ${diagnosis.FAILURE_SIGNATURE} already had ${history.cycles} self-heal cycle(s); the limit is ${MAX_SELF_HEAL_CYCLES_PER_FAILURE_SIGNATURE}.`;
    return waiting ? { authorized: false, stop: "PAUSED", reasons: [reason] } : human([`Repeated non-progress: ${reason}`]);
  }
  if (history.cycles > 0 && history.evidenceKeys.includes(diagnosis.EVIDENCE_KEY) && !waiting) {
    return human([`The same deterministic failure repeated without new evidence (${diagnosis.EVIDENCE_KEY}); a second cycle needs new evidence.`]);
  }
  return {
    authorized: true,
    action: fix,
    authority: SELF_HEAL_AUTHORITY,
    modelCallsAllowed: diagnosis.MODEL_NEEDED && diagnosis.ROOT_CAUSE_STATUS === "PROVEN",
    reasons: [`${fix} under ${SELF_HEAL_AUTHORITY}: ${diagnosis.ROOT_CAUSE}`],
  };
}

/** Model policy: deterministic first; a model only when the root cause is PROVEN, the repair is authorized and a model is needed. */
export function modelCallAllowed(diagnosis: Diagnosis, authorization: RepairAuthorization): boolean {
  return authorization.authorized && authorization.modelCallsAllowed && diagnosis.MODEL_NEEDED && diagnosis.ROOT_CAUSE_STATUS === "PROVEN";
}

export interface GateFacts {
  /** DEC-041 proposal gate at HEAD: verification, review PASS, focused, regression, security, scope and acceptance evidence. */
  readonly proposalValid?: boolean;
  readonly acceptanceUnchanged?: boolean;
  readonly scopeUnchanged?: boolean;
  readonly parentVerificationPassed?: boolean;
  readonly authority?: AuthorityFacts;
}

export type GateDecision = { readonly auto: boolean; readonly reason: string };

const HUMAN_GATES: Readonly<Record<string, string>> = {
  MISSION_APPROVAL: "approving a new mission is the owner's decision",
  PROTECTED_SCOPE: "protected scope is never granted automatically",
  HUMAN_DECISION: "the autopilot recorded a human decision",
  POLICY: "a policy refusal is never overridden automatically",
  FAILURE_REVIEW: "a failure review is a human decision unless self-heal diagnosed it",
  SECURITY_REVIEW: "a security review is always human",
};

/** Which autopilot gates the supervisor passes under the standing policy (plan defaults: decide, merge and complete). */
export function gateDecision(gate: string, facts: GateFacts = {}): GateDecision {
  const authority = humanAuthorityReasons(facts.authority ?? {});
  if (authority.length > 0) return { auto: false, reason: `Human authority: ${authority.join("; ")}.` };
  switch (gate) {
    case "WORK_ORDER_RUN":
      return { auto: true, reason: "The replacement work order is planned; the run continues." };
    case "WORK_ORDER_DECISION":
      if (facts.proposalValid !== true) return { auto: false, reason: "The proposal did not pass the DEC-041 gate at HEAD." };
      if (facts.acceptanceUnchanged === false || facts.scopeUnchanged === false) return { auto: false, reason: "Acceptance criteria or scope changed." };
      return { auto: true, reason: `Verification, review and security passed with unchanged scope and acceptance criteria (${SELF_HEAL_AUTHORITY}).` };
    case "MERGE":
      return { auto: true, reason: `Governed merge of the accepted work (${SELF_HEAL_AUTHORITY}); a conflict is handed to a human.` };
    case "MISSION_COMPLETION":
      return facts.parentVerificationPassed === true ? { auto: true, reason: `Parent verification passed (${SELF_HEAL_AUTHORITY}).` } : { auto: false, reason: "Parent verification has not passed." };
    default:
      return { auto: false, reason: HUMAN_GATES[gate] ?? `${gate} is a human gate.` };
  }
}
