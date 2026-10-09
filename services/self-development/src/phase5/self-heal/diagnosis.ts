import { createHash } from "node:crypto";
import type { FailureClass, FailureLayer, RootCauseStatus } from "../error-intelligence.js";
import { patternApplies, type FailurePattern, type PatternEnvironment } from "../failure-patterns.js";
import { SECURITY_HALT_CODES } from "../mission-replan.js";
import type { RootCauseAssessment, SafeAutoFix, SelfHealClass } from "./classes.js";

/**
 * DEC-043 deterministic diagnosis. A pure function of collected evidence: no model, no I/O. It never upgrades a guess to
 * PROVEN: PROVEN needs a direct measurement (resources, a provider response, a ledger fact), an applicable remembered
 * remediation, or a failing acceptance assertion of the candidate itself.
 */
export interface FocusedFailure {
  readonly kind: string;
  readonly title: string;
  readonly expected?: string;
  readonly actual?: string;
}

export interface WorkFacts {
  readonly workId: string;
  readonly sliceId: string | null;
  readonly status: string;
  readonly haltCode: string | null;
  readonly disposition: string | null;
  readonly haltReason: string | null;
  readonly focusedFailures: readonly FocusedFailure[];
  /** Files the approved work order may change. */
  readonly scope: readonly string[];
  /** Model requests with no recorded response (MODEL_CALL_OUTCOME_UNKNOWN). */
  readonly pendingModelCalls: number;
  /** The engine's own ENVIRONMENT_RESOURCE_BLOCKED ledger entry for this work order: a recorded measurement. */
  readonly resourceBlock?: { readonly stage: string; readonly issues: readonly string[] } | null;
}

export interface MissionFacts {
  readonly missionId: string;
  readonly status: string;
  readonly replanEligible: boolean;
  readonly replanReason: string | null;
}

export interface IncidentFacts {
  readonly CLASS: FailureClass;
  readonly LAYER: FailureLayer;
  readonly ROOT_CAUSE_STATUS: RootCauseStatus;
  readonly FAILURE_CODE?: string;
  readonly SUMMARY: string;
}

export interface DiagnosisInput {
  readonly outcome: string;
  readonly gate: string | null;
  readonly head: string;
  readonly incident?: IncidentFacts;
  readonly work?: WorkFacts;
  readonly mission?: MissionFacts;
  readonly resources?: { readonly ok: boolean; readonly issues: readonly string[] };
  readonly patterns: readonly FailurePattern[];
  readonly environment: PatternEnvironment;
  readonly inHead: (commit: string) => boolean;
  /** Frozen-core and protected paths; a repair touching one needs a human and recertification. */
  readonly protectedPaths: readonly string[];
}

export interface Diagnosis {
  readonly FAILURE_SIGNATURE: string;
  /** Changes when the evidence changes; a second cycle on the same signature needs a new key. */
  readonly EVIDENCE_KEY: string;
  readonly FAILURE_CODE: string;
  readonly ROOT_CAUSE_CLASS: SelfHealClass;
  readonly ROOT_CAUSE_STATUS: RootCauseAssessment;
  readonly ROOT_CAUSE: string;
  readonly KNOWN_PATTERN: string | null;
  readonly SAFE_AUTO_FIX: SafeAutoFix;
  readonly MODEL_NEEDED: boolean;
  readonly REPAIR_SCOPE: readonly string[];
  readonly RECERTIFICATION_REQUIRED: boolean;
  /** The known fix of a PROPOSED_PATCH, shown to the human as evidence. */
  readonly PROPOSED_REPAIR: string | null;
  readonly EVIDENCE: readonly string[];
}

const STATE_CODES: readonly string[] = ["STATE_DIVERGENCE", "STATE_CORRUPTION", "LEDGER_TAMPERED", "CHECKPOINT_TAMPERED", "CHECKPOINT_MISMATCH", "MISSION_STATE_MISMATCH"];
const PROVIDER_LAYERS: readonly FailureLayer[] = ["PROVIDER", "NETWORK", "MODEL"];

/** Maps the 18 internal failure classes onto the DEC-043 classes. Provider and environment failures are never CODE_DEFECT. */
export function selfHealClassOf(failureClass: FailureClass, layer: FailureLayer, code: string | null = null): SelfHealClass {
  if (code !== null && STATE_CODES.includes(code)) return "STATE_DIVERGENCE";
  if (code === "MODEL_CALL_OUTCOME_UNKNOWN" || (code !== null && code.startsWith("PROVIDER_"))) return "PROVIDER_FAILURE";
  if (code === "ENVIRONMENT_RESOURCE_BLOCKED") return "RESOURCE_BLOCK";
  switch (failureClass) {
    case "CODE_DEFECT":
    case "MODEL_DEFECT":
      return "CODE_DEFECT";
    case "TEST_DEFECT":
    case "HARNESS_DEFECT":
    case "CONTRACT_DEFECT":
    case "CONTEXT_DEFECT":
    case "SECURITY_EVENT":
      return failureClass;
    case "POLICY_DENIAL":
      return "SECURITY_EVENT";
    case "RESOURCE_EXHAUSTION":
      return "RESOURCE_BLOCK";
    case "EXTERNAL_PROVIDER":
      return "PROVIDER_FAILURE";
    case "AUTH_FAILURE":
      return PROVIDER_LAYERS.includes(layer) ? "PROVIDER_FAILURE" : "SECURITY_EVENT";
    case "TIMEOUT":
    case "NETWORK_FAILURE":
      return PROVIDER_LAYERS.includes(layer) ? "PROVIDER_FAILURE" : "ENVIRONMENT";
    case "DATA_QUALITY":
      return "STATE_DIVERGENCE";
    case "DEPENDENCY_FAILURE":
    case "CONFIGURATION":
    case "ENVIRONMENT":
      return "ENVIRONMENT";
    default:
      return "UNKNOWN";
  }
}

export function assessmentOf(status: RootCauseStatus | undefined): RootCauseAssessment {
  if (status === "PROVEN" || status === "REMEDIATED" || status === "VERIFIED") return "PROVEN";
  if (status === "REPRODUCED" || status === "SUSPECTED") return "LIKELY";
  return "UNPROVEN";
}

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function normalize(text: string): string {
  return text
    .replace(/\b[A-Z]+-[A-Z0-9]{10,}\b/g, "<ID>")
    .replace(/\b[0-9a-f]{7,64}\b/gi, "<SHA>")
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<TIME>")
    .replace(/[A-Za-z]:[\\/][^\s"']*/g, "<PATH>")
    .replace(/\d+/g, "<N>")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Stable across work orders of the same slice: a replan that fails the same way has the same signature (anti-thrashing),
 * while IDs, hashes, times and counts never make two identical failures look different.
 */
export function selfHealSignature(input: Pick<DiagnosisInput, "outcome" | "incident" | "work" | "mission">, code: string): string {
  return sha([
    "DEC-043",
    input.outcome,
    code,
    input.mission?.missionId ?? null,
    input.work?.sliceId ?? null,
    input.work?.haltCode ?? null,
    input.work?.disposition ?? null,
    (input.work?.focusedFailures ?? []).map((item) => `${item.kind}:${normalize(item.title)}`).sort(),
    input.incident ? [input.incident.CLASS, input.incident.LAYER] : null,
  ]).slice(0, 16);
}

export function evidenceKeyOf(input: DiagnosisInput): string {
  return sha([
    input.head,
    input.work?.workId ?? null,
    (input.work?.focusedFailures ?? []).map((item) => [item.title, item.expected ?? null, item.actual ?? null]),
    input.resources?.issues ?? [],
    input.incident?.SUMMARY ?? null,
  ]).slice(0, 16);
}

const within = (paths: readonly string[], allowed: readonly string[]) => paths.every((path) => allowed.includes(path));
const touches = (paths: readonly string[], guarded: readonly string[]) => paths.some((path) => guarded.some((item) => path === item || (item.endsWith("/") && path.startsWith(item))));

export function diagnose(input: DiagnosisInput): Diagnosis {
  const work = input.work;
  const code = input.incident?.FAILURE_CODE ?? work?.haltCode ?? (input.outcome === "ENVIRONMENT_BLOCKED" ? "ENVIRONMENT_RESOURCE_BLOCKED" : input.incident?.CLASS ?? "UNKNOWN");
  const base = {
    FAILURE_SIGNATURE: selfHealSignature(input, code),
    EVIDENCE_KEY: evidenceKeyOf(input),
    FAILURE_CODE: code,
    KNOWN_PATTERN: null as string | null,
    MODEL_NEEDED: false,
    REPAIR_SCOPE: [] as readonly string[],
    RECERTIFICATION_REQUIRED: false,
    PROPOSED_REPAIR: null as string | null,
  };
  const evidence = [
    `OUTCOME: ${input.outcome}${input.gate ? ` (${input.gate})` : ""}`,
    `FAILURE_CODE: ${code}`,
    ...(input.incident ? [`INCIDENT: ${input.incident.CLASS}/${input.incident.LAYER} ${input.incident.ROOT_CAUSE_STATUS} — ${input.incident.SUMMARY}`] : []),
    ...(work ? [`WORK: ${work.workId} ${work.status}${work.haltCode ? ` ${work.haltCode}` : ""}${work.disposition ? ` (${work.disposition})` : ""}`] : []),
    ...(input.mission ? [`MISSION: ${input.mission.missionId} ${input.mission.status}; replan ${input.mission.replanEligible ? "eligible" : `not eligible: ${input.mission.replanReason ?? "unknown"}`}`] : []),
    ...(input.resources ? [`RESOURCES: ${input.resources.ok ? "OK" : input.resources.issues.join("; ")}`] : []),
  ];
  const result = (fields: Omit<Diagnosis, keyof typeof base | "EVIDENCE"> & Partial<typeof base>): Diagnosis => ({ ...base, ...fields, EVIDENCE: evidence });
  const incidentClass = input.incident ? selfHealClassOf(input.incident.CLASS, input.incident.LAYER, code) : null;

  if (input.outcome === "ENVIRONMENT_BLOCKED") {
    const resourceClass: SelfHealClass = incidentClass === "ENVIRONMENT" ? "ENVIRONMENT" : "RESOURCE_BLOCK";
    if (input.resources && !input.resources.ok) return result({ ROOT_CAUSE_CLASS: resourceClass, ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: `Measured resources are below the thresholds: ${input.resources.issues.join("; ")}.`, SAFE_AUTO_FIX: "WAIT_FOR_RESOURCES" });
    return result({ ROOT_CAUSE_CLASS: resourceClass, ROOT_CAUSE_STATUS: input.resources ? "PROVEN" : "LIKELY", ROOT_CAUSE: "The autopilot preflight measured a resource block; resources are sufficient again, so the same run continues.", SAFE_AUTO_FIX: input.resources ? "ENGINE_RECOVERY" : "WAIT_FOR_RESOURCES" });
  }

  const haltCode = work?.haltCode ?? null;
  if (input.gate === "SECURITY_REVIEW" || SECURITY_HALT_CODES.includes(code) || (haltCode !== null && SECURITY_HALT_CODES.includes(haltCode)) || incidentClass === "SECURITY_EVENT") {
    return result({ ROOT_CAUSE_CLASS: "SECURITY_EVENT", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: `A security event was recorded (${haltCode ?? code}); security events are never repaired automatically.`, SAFE_AUTO_FIX: "NONE" });
  }
  if (STATE_CODES.includes(code) || incidentClass === "STATE_DIVERGENCE") {
    return result({ ROOT_CAUSE_CLASS: "STATE_DIVERGENCE", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: `Recorded state disagrees with the evidence (${code}); the supervisor fails closed and never guesses the truth.`, SAFE_AUTO_FIX: "NONE" });
  }
  if (code === "MODEL_CALL_OUTCOME_UNKNOWN" || haltCode === "MODEL_CALL_OUTCOME_UNKNOWN" || (work?.pendingModelCalls ?? 0) > 0) {
    return result({ FAILURE_CODE: "MODEL_CALL_OUTCOME_UNKNOWN", ROOT_CAUSE_CLASS: "PROVIDER_FAILURE", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: "A model request was sent and no response was recorded; it may have been billed, so it is never sent again blindly.", SAFE_AUTO_FIX: "NONE" });
  }
  if (incidentClass === "PROVIDER_FAILURE") {
    const credential = input.incident?.CLASS === "AUTH_FAILURE";
    return result({ ROOT_CAUSE_CLASS: "PROVIDER_FAILURE", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: credential ? "The model provider refused the credential; a new credential is a human decision." : `The model provider failed (${code}); the candidate code is not at fault.`, SAFE_AUTO_FIX: credential ? "NONE" : "WAIT_FOR_PROVIDER" });
  }

  // Durable work failure evidence (DEC-043 R1): a work order the engine halted on its own measured resource block is a
  // RESOURCE_BLOCK whether or not an incident record exists. A human decision the autopilot recorded is never overridden,
  // and an incident of another class keeps the remaining precedence.
  if (haltCode === "ENVIRONMENT_RESOURCE_BLOCKED" && work && input.gate !== "HUMAN_DECISION" && (incidentClass === null || incidentClass === "RESOURCE_BLOCK")) {
    const recorded = work.resourceBlock ? `${work.workId} was halted by its own measured resource preflight (${work.resourceBlock.stage}: ${work.resourceBlock.issues.join("; ")})` : null;
    if (recorded) evidence.push(`RESOURCE_HALT: ${work.resourceBlock!.stage} ${work.resourceBlock!.issues.join("; ")}`);
    if (input.resources && !input.resources.ok) return result({ ROOT_CAUSE_CLASS: "RESOURCE_BLOCK", ROOT_CAUSE_STATUS: recorded ? "PROVEN" : "LIKELY", ROOT_CAUSE: `${recorded ?? `${work.workId} halted with ENVIRONMENT_RESOURCE_BLOCKED`}; resources are still below the thresholds: ${input.resources.issues.join("; ")}.`, SAFE_AUTO_FIX: "WAIT_FOR_RESOURCES" });
    if (input.resources?.ok && recorded) return result({ ROOT_CAUSE_CLASS: "RESOURCE_BLOCK", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: `${recorded}; resources are sufficient again, so the engine re-verifies the same preserved patch (ENVIRONMENT_RECOVERY) with no model call.`, SAFE_AUTO_FIX: "ENGINE_RECOVERY" });
    if (!recorded) return result({ ROOT_CAUSE_CLASS: "RESOURCE_BLOCK", ROOT_CAUSE_STATUS: "LIKELY", ROOT_CAUSE: `${work.workId} halted with ENVIRONMENT_RESOURCE_BLOCKED but its ledger holds no resource measurement; nothing is resumed on that alone.`, SAFE_AUTO_FIX: input.resources ? "NONE" : "WAIT_FOR_RESOURCES" });
    return result({ ROOT_CAUSE_CLASS: "RESOURCE_BLOCK", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: `${recorded}; current resources were not measured.`, SAFE_AUTO_FIX: "WAIT_FOR_RESOURCES" });
  }

  const applicable = input.patterns.find(
    (pattern) =>
      patternApplies(pattern, {
        failureCode: input.incident?.FAILURE_CODE ?? null,
        haltCode,
        disposition: work?.disposition ?? null,
        workId: work?.workId ?? null,
        selfHealClass: incidentClass,
        detail: [input.incident?.SUMMARY, work?.haltReason].filter((item): item is string => typeof item === "string" && item !== "").join("\n") || null,
        environment: input.environment,
        inHead: input.inHead,
      }).applies,
  );
  if (applicable?.REPAIR && applicable.ROOT_CAUSE_CLASS) {
    const paths = applicable.REPAIR.PATHS ?? [];
    const guarded = touches(paths, input.protectedPaths);
    const outside = paths.length > 0 && !within(paths, work?.scope ?? []);
    const proposeOnly = applicable.REPAIR.ACTION === "PROPOSED_PATCH" || (applicable.REPAIR.ACTION === "AUTO_REPLAN" && (guarded || outside));
    const fix: SafeAutoFix = proposeOnly ? "PROPOSED_PATCH" : applicable.REPAIR.ACTION;
    evidence.push(`KNOWN_PATTERN: ${applicable.PATTERN_ID} (${applicable.LESSON_ID}) — ${applicable.FAILURE_PATTERN}`);
    return result({
      KNOWN_PATTERN: applicable.PATTERN_ID,
      ROOT_CAUSE_CLASS: applicable.ROOT_CAUSE_CLASS,
      ROOT_CAUSE_STATUS: "PROVEN",
      ROOT_CAUSE: applicable.ROOT_CAUSE ?? applicable.FAILURE_PATTERN,
      SAFE_AUTO_FIX: fix,
      MODEL_NEEDED: fix === "AUTO_REPLAN",
      REPAIR_SCOPE: fix === "AUTO_REPLAN" ? (work?.scope ?? []) : paths,
      RECERTIFICATION_REQUIRED: guarded,
      PROPOSED_REPAIR: proposeOnly ? applicable.REPAIR.DESCRIPTION : null,
    });
  }

  if (work && work.disposition === "IMPLEMENTATION_REPAIR_REQUIRED") {
    const assertions = work.focusedFailures.filter((item) => item.kind === "ASSERTION" && item.expected !== undefined && item.actual !== undefined);
    if (assertions.length > 0) {
      evidence.push(...assertions.map((item) => `ASSERTION: ${item.title} — expected ${item.expected}, actual ${item.actual}`));
      return result({ ROOT_CAUSE_CLASS: "CODE_DEFECT", ROOT_CAUSE_STATUS: "PROVEN", ROOT_CAUSE: `The candidate of ${work.workId} fails ${assertions.length} acceptance assertion(s) of its approved tests; a fresh implementation within the same scope is required.`, SAFE_AUTO_FIX: "AUTO_REPLAN", MODEL_NEEDED: true, REPAIR_SCOPE: work.scope });
    }
    return result({ ROOT_CAUSE_CLASS: "CODE_DEFECT", ROOT_CAUSE_STATUS: "LIKELY", ROOT_CAUSE: `${work.workId} was classified IMPLEMENTATION_REPAIR_REQUIRED without a recorded assertion; the defect is not proven.`, SAFE_AUTO_FIX: "NONE" });
  }
  if (work && work.disposition === "HARNESS_RECOVERY") {
    return result({ ROOT_CAUSE_CLASS: "HARNESS_DEFECT", ROOT_CAUSE_STATUS: assessmentOf(input.incident?.ROOT_CAUSE_STATUS), ROOT_CAUSE: `${work.workId} stopped in the harness (${haltCode ?? "HALTED"}); the harness is protected code and no remembered remediation applies at this HEAD.`, SAFE_AUTO_FIX: "NONE" });
  }
  if (work && work.disposition === "ENVIRONMENT_RECOVERY") {
    return result({ ROOT_CAUSE_CLASS: "ENVIRONMENT", ROOT_CAUSE_STATUS: assessmentOf(input.incident?.ROOT_CAUSE_STATUS), ROOT_CAUSE: `${work.workId} was interrupted by the environment and the autopilot's own recovery was exhausted.`, SAFE_AUTO_FIX: "NONE" });
  }
  return result({
    ROOT_CAUSE_CLASS: incidentClass ?? "UNKNOWN",
    ROOT_CAUSE_STATUS: assessmentOf(input.incident?.ROOT_CAUSE_STATUS),
    ROOT_CAUSE: input.incident?.SUMMARY ?? `No recorded incident explains ${input.outcome}${input.gate ? ` (${input.gate})` : ""}.`,
    SAFE_AUTO_FIX: "NONE",
  });
}
