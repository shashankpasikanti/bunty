/** DEC-043 vocabulary shared by diagnosis, policy, failure memory and the supervisor. */
export const SELF_HEAL_CLASSES = [
  "CODE_DEFECT",
  "TEST_DEFECT",
  "HARNESS_DEFECT",
  "CONTRACT_DEFECT",
  "CONTEXT_DEFECT",
  "ENVIRONMENT",
  "RESOURCE_BLOCK",
  "PROVIDER_FAILURE",
  "STATE_DIVERGENCE",
  "SECURITY_EVENT",
  "UNKNOWN",
] as const;
export type SelfHealClass = (typeof SELF_HEAL_CLASSES)[number];

export const ROOT_CAUSE_ASSESSMENTS = ["PROVEN", "LIKELY", "UNPROVEN"] as const;
export type RootCauseAssessment = (typeof ROOT_CAUSE_ASSESSMENTS)[number];

/**
 * What a diagnosis allows the supervisor to do without a human.
 * AUTO_REPLAN: a fresh work order for the same slice, ACs and scope (DEC-040 path, model calls allowed).
 * WAIT_FOR_RESOURCES / WAIT_FOR_PROVIDER: a bounded wait, then the same autopilot again (no code change).
 * ENGINE_RECOVERY: the certified autopilot recovers on its own (reverify, replay); only re-run it.
 * PROPOSED_PATCH: the fix is known but lies in protected or frozen code or outside the approved scope; it is evidence for a human.
 */
export const SAFE_AUTO_FIXES = ["NONE", "AUTO_REPLAN", "WAIT_FOR_RESOURCES", "WAIT_FOR_PROVIDER", "ENGINE_RECOVERY", "PROPOSED_PATCH"] as const;
export type SafeAutoFix = (typeof SAFE_AUTO_FIXES)[number];

export const EXECUTION_MODES = ["DETERMINISTIC_LOCAL", "LOCAL_MODEL", "CLOUD_MODEL", "CLOUD_REQUIRED"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

/** The standing authorization under which the supervisor approves, merges, replans and completes (DEC-043). */
export const SELF_HEAL_AUTHORITY = "USR-SHASHANK001_SELF_HEAL_POLICY";
export const SELF_HEAL_OWNER = "USR-SHASHANK001";
export const MAX_SELF_HEAL_CYCLES_PER_FAILURE_SIGNATURE = 2;
