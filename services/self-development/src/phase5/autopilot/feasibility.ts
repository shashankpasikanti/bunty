import { existsSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../../packages/contracts/src/ids.js";
import { maxBehaviourCriteria } from "../../../../engineering-executor/src/acceptance.js";
import { engineeringProjects } from "../../../../engineering-executor/src/project-registry.js";
import { draftFromInput, type SelfDevInput } from "../../cli-input.js";
import { protectedMatch } from "../../protected-boundary.js";
import { ScopeAuthorizationError, resolveScopeGrant, type ScopeGrant } from "../../scope-authorization.js";
import { WORK_ORDER_LIMITS, createWorkOrder, validateWorkOrder, type WorkOrder } from "../../work-order.js";
import { workStateOf } from "../continue-controller.js";
import type { Mission } from "../mission-contract.js";
import { sliceGateIssues } from "../mission-slicer.js";

/**
 * Execution-feasibility preflight (DEC-034). Every known execution constraint is checked together, before any work order is
 * planned or run, so a predictable limit never becomes a surprise runtime failure. Pure verdict over gathered facts.
 */
export const FEASIBILITY_VERDICTS = ["READY_TO_EXECUTE", "AUTO_SPLIT_REQUIRED", "SAFE_RECOVERY_REQUIRED", "HUMAN_DECISION_REQUIRED", "POLICY_BLOCKED", "ENVIRONMENT_BLOCKED"] as const;
export type FeasibilityVerdict = (typeof FEASIBILITY_VERDICTS)[number];

/** Safe recoveries the preflight may ask for; anything else is a human decision. */
export type FeasibilityRecovery = "ATTESTATION_MISSING" | "STALE_ATTESTATION" | "DEPENDENCY_NOT_ACCEPTED" | "WAITING_FOR_INTEGRATION" | "MISSION_TOO_LARGE";

/** Attestation issues that a fresh attestation of the same committed revision can resolve. */
export const RECOVERABLE_ATTESTATION_CODES: readonly string[] = ["ATTESTATION_MISSING", "REVISION_MISMATCH", "TREE_MISMATCH", "MANIFEST_MISMATCH", "PACKAGE_JSON_MISMATCH", "PACKAGE_LOCK_MISMATCH", "ISOLATION_MISMATCH", "IMAGE_MISMATCH", "NODE_VERSION_MISMATCH"];
/** Attestation issues that mean the evidence itself cannot be trusted. */
export const TAMPER_ATTESTATION_CODES: readonly string[] = ["BODY_HASH_MISMATCH", "LEDGER_INVALID", "NOT_LEDGERED", "UNKNOWN_SCHEMA", "PROJECT_MISMATCH"];

export interface ResourceFact {
  readonly status: "OK" | "ENVIRONMENT_RESOURCE_BLOCKED";
  readonly issues: readonly string[];
}

export interface AttestationFact {
  readonly valid: boolean;
  readonly issues: readonly { readonly code: string; readonly detail: string }[];
  readonly attestationId?: string;
}

export interface FeasibilityFacts {
  readonly projectId: string;
  readonly missionProjectId: string;
  readonly runtimeProjectId: string;
  readonly candidateProjectId: string;
  readonly missionApproved: boolean;
  readonly executionPath: string;
  readonly risk: string;
  readonly acceptanceCount: number;
  readonly maxAcceptance: number;
  readonly files: readonly string[];
  readonly maxFiles: number;
  readonly changedLineCeiling: number;
  readonly maxChangedLinesAllowed: number;
  readonly protectedPaths: readonly string[];
  readonly scopeGrantIssues: readonly string[];
  readonly workOrderIssues: readonly string[];
  readonly dependencyIssues: readonly string[];
  readonly integrationPending: boolean;
  readonly missingFiles: readonly string[];
  readonly testsDeclared: number;
  readonly modelCalls: number;
  readonly maxModelCalls: number;
  readonly costUsd: number;
  readonly maxCostUsd: number;
  readonly resources: ResourceFact;
  readonly attestation: AttestationFact;
}

export interface FeasibilityCheck {
  readonly NAME: string;
  readonly PASSED: boolean;
  readonly DETAIL: string;
}

export interface FeasibilityResult {
  readonly verdict: FeasibilityVerdict;
  readonly checks: readonly FeasibilityCheck[];
  readonly recoveries: readonly FeasibilityRecovery[];
  /** Why the verdict is not READY_TO_EXECUTE. */
  readonly reasons: readonly string[];
}

export function assessFeasibility(facts: FeasibilityFacts): FeasibilityResult {
  const checks: FeasibilityCheck[] = [];
  const add = (name: string, problems: readonly string[], ok: string) => checks.push({ NAME: name, PASSED: problems.length === 0, DETAIL: problems.length === 0 ? ok : problems.join(" ") });
  const isolation = [
    ...(facts.missionProjectId === facts.projectId ? [] : [`The mission belongs to ${facts.missionProjectId}, not ${facts.projectId}.`]),
    ...(facts.candidateProjectId === facts.runtimeProjectId ? [] : [`The work targets ${facts.candidateProjectId}, not the mission's runtime project ${facts.runtimeProjectId}.`]),
  ];
  add("PROJECT_ISOLATION", isolation, `Work stays in ${facts.runtimeProjectId}.`);
  add("MISSION_APPROVAL", facts.missionApproved ? [] : ["The mission has no recorded human approval."], "Mission approved by a human.");
  add("EXECUTION_PATH", facts.executionPath === "SELF_DEV_ENGINE" ? [] : [`Execution path ${facts.executionPath} needs an approved scope change.`], "Certified self-development engine.");
  add("SECURITY", facts.risk === "LOW" || facts.risk === "MEDIUM" ? [] : [`Risk ${facts.risk} is above what a work order permits.`], `Risk ${facts.risk}.`);
  add("PROTECTED_PATHS", facts.protectedPaths.map((path) => `${path} is protected and not covered by the mission's scope grant.`), "No protected path outside the scope grant.");
  add("SCOPE_AUTHORIZATION", facts.scopeGrantIssues, "Scope grant re-checked against the mission store.");
  add("ACCEPTANCE_COUNT", facts.acceptanceCount > facts.maxAcceptance ? [`${facts.acceptanceCount} canonical acceptance criteria exceed the bounded-mission limit of ${facts.maxAcceptance}.`] : [], `${facts.acceptanceCount} of at most ${facts.maxAcceptance} acceptance criteria.`);
  add("MAX_FILES", facts.files.length > facts.maxFiles ? [`${facts.files.length} files exceed the limit of ${facts.maxFiles}.`] : [], `${facts.files.length} of at most ${facts.maxFiles} files.`);
  add("CHANGED_LINES", facts.changedLineCeiling > facts.maxChangedLinesAllowed ? [`The changed-line ceiling ${facts.changedLineCeiling} exceeds the certified ${facts.maxChangedLinesAllowed}.`] : [], `Changed lines bounded by ${facts.changedLineCeiling}.`);
  add("WORK_ORDER_BOUNDS", facts.workOrderIssues, "Work order validates exactly as self-dev plan validates it.");
  add("REQUIRED_FILES", facts.missingFiles.map((path) => `${path} must exist at HEAD before this work can run.`), "Every file the work modifies exists.");
  add("TESTS_EVIDENCE", facts.testsDeclared > 0 ? [] : ["No test requirement is declared, so no evidence would prove the work."], `${facts.testsDeclared} named test requirement(s).`);
  add("MODEL_BUDGET", facts.modelCalls >= 1 && facts.modelCalls <= facts.maxModelCalls ? [] : [`${facts.modelCalls} model calls is outside 1 to ${facts.maxModelCalls}.`], `At most ${facts.modelCalls} model calls.`);
  add("COST_BUDGET", facts.costUsd > 0 && facts.costUsd <= facts.maxCostUsd ? [] : [`Cost ceiling $${facts.costUsd} is outside the mission budget of $${facts.maxCostUsd}.`], `Cost ceiling $${facts.costUsd}.`);
  add("DEPENDENCIES", facts.dependencyIssues, "Every earlier slice is ACCEPTED and merged.");
  add("RESOURCES", facts.resources.status === "OK" ? [] : facts.resources.issues.length > 0 ? [...facts.resources.issues] : ["Resources are below the preflight thresholds."], "Memory, Docker and disk are above the thresholds.");
  add("BASELINE_ATTESTATION", facts.attestation.valid ? [] : facts.attestation.issues.map((issue) => `${issue.code}: ${issue.detail}`), `Valid attestation ${facts.attestation.attestationId ?? ""}`.trim());

  const failed = (name: string) => checks.find((check) => check.NAME === name && !check.PASSED);
  const reasonsOf = (names: readonly string[]) => checks.filter((check) => names.includes(check.NAME) && !check.PASSED).map((check) => `${check.NAME}: ${check.DETAIL}`);
  const codes = facts.attestation.valid ? [] : facts.attestation.issues.map((issue) => issue.code);
  const tampered = codes.some((code) => TAMPER_ATTESTATION_CODES.includes(code));

  const policy = ["PROJECT_ISOLATION", "EXECUTION_PATH", "SECURITY", "PROTECTED_PATHS", "SCOPE_AUTHORIZATION"];
  if (policy.some(failed) || tampered) return { verdict: "POLICY_BLOCKED", checks, recoveries: [], reasons: [...reasonsOf(policy), ...(tampered ? reasonsOf(["BASELINE_ATTESTATION"]) : [])] };
  const human = ["MISSION_APPROVAL", "MAX_FILES", "CHANGED_LINES", "WORK_ORDER_BOUNDS", "REQUIRED_FILES", "TESTS_EVIDENCE", "MODEL_BUDGET", "COST_BUDGET"];
  if (failed("ACCEPTANCE_COUNT") && !human.some(failed)) return { verdict: "AUTO_SPLIT_REQUIRED", checks, recoveries: ["MISSION_TOO_LARGE"], reasons: reasonsOf(["ACCEPTANCE_COUNT"]) };
  if (human.some(failed) || failed("ACCEPTANCE_COUNT")) return { verdict: "HUMAN_DECISION_REQUIRED", checks, recoveries: [], reasons: reasonsOf([...human, "ACCEPTANCE_COUNT"]) };
  if (failed("RESOURCES")) return { verdict: "ENVIRONMENT_BLOCKED", checks, recoveries: [], reasons: reasonsOf(["RESOURCES"]) };
  const recoveries: FeasibilityRecovery[] = [];
  if (failed("DEPENDENCIES")) recoveries.push(facts.integrationPending ? "WAITING_FOR_INTEGRATION" : "DEPENDENCY_NOT_ACCEPTED");
  if (!facts.attestation.valid) {
    if (!codes.every((code) => RECOVERABLE_ATTESTATION_CODES.includes(code))) return { verdict: "HUMAN_DECISION_REQUIRED", checks, recoveries: [], reasons: [...reasonsOf(["BASELINE_ATTESTATION"]), "The baseline at this revision is attested as failing; re-attesting the same revision would not change it."] };
    recoveries.push(codes.includes("ATTESTATION_MISSING") ? "ATTESTATION_MISSING" : "STALE_ATTESTATION");
  }
  if (recoveries.length > 0) return { verdict: "SAFE_RECOVERY_REQUIRED", checks, recoveries, reasons: reasonsOf(["DEPENDENCIES", "BASELINE_ATTESTATION"]) };
  return { verdict: "READY_TO_EXECUTE", checks, recoveries: [], reasons: [] };
}

/** What is about to be planned (a prepared input) or run (a planned work order). */
export interface FeasibilityCandidate {
  readonly order: WorkOrder;
  readonly workId?: string;
}

export function candidateFromInput(input: SelfDevInput, requester: string, createdAt?: string): FeasibilityCandidate {
  return { order: createWorkOrder(draftFromInput(input, requester as BuntyId<"USR">, createdAt)) };
}

export interface GatherOptions {
  readonly root: string;
  readonly projectId: string;
  readonly mission: Mission;
  readonly candidate: FeasibilityCandidate;
  readonly closure?: ReadonlyMap<string, string>;
  readonly isIntegrated: (commit: string) => boolean;
  readonly resources: ResourceFact;
  readonly attestation: AttestationFact;
}

/** Gathers facts from the mission store, the work-order contract, the scope grant and the slice plan. Read-only. */
export function gatherFeasibilityFacts(options: GatherOptions): FeasibilityFacts {
  const { root, mission, candidate, closure } = options;
  const order = candidate.order;
  const runtime = engineeringProjects(root).find((project) => project.id === mission.RUNTIME_PROJECT_ID);
  let grant: ScopeGrant | undefined;
  const scopeGrantIssues: string[] = [];
  try {
    grant = resolveScopeGrant(root, order, closure);
  } catch (error) {
    if (!(error instanceof ScopeAuthorizationError)) throw error;
    scopeGrantIssues.push(...error.reasons);
  }
  const validation = validateWorkOrder(order, closure, grant);
  const protectedPaths = order.ALLOWED_SCOPE.filter((path) => protectedMatch(path, closure, grant) !== undefined);
  const stateOf = workStateOf(root);
  const dependencyIssues = mission.SLICE_PLAN !== undefined || order.SLICE !== undefined ? sliceGateIssues(mission, order.SLICE, candidate.workId, stateOf, options.isIntegrated) : [];
  const recorded = mission.SLICE_PLAN?.SLICES.find((slice) => slice.SLICE_ID === order.SLICE?.SLICE_ID);
  const missingFiles = (recorded?.FILES ?? []).filter((file) => file.ACTION === "MODIFY" && !existsSync(join(root, file.PATH))).map((file) => file.PATH);
  return {
    projectId: options.projectId,
    missionProjectId: mission.PROJECT_ID,
    runtimeProjectId: mission.RUNTIME_PROJECT_ID,
    candidateProjectId: order.PROJECT_ID,
    missionApproved: /^USR-/.test(mission.APPROVED_BY ?? "") && ["APPROVED", "RUNNING", "PARTIALLY_VERIFIED"].includes(mission.STATUS),
    executionPath: mission.EXECUTION_PATH,
    risk: order.RISK_LEVEL,
    acceptanceCount: order.ACCEPTANCE_CRITERIA.filter((text) => /^AC-\d{2,3}\s/.test(text)).length,
    maxAcceptance: maxBehaviourCriteria,
    files: order.ALLOWED_SCOPE,
    maxFiles: Math.min(order.MAX_FILES, runtime?.profile.featureScope.maxFiles ?? WORK_ORDER_LIMITS.maxFiles),
    changedLineCeiling: recorded?.MAX_CHANGED_LINES ?? runtime?.profile.featureScope.maxChangedLines ?? 0,
    maxChangedLinesAllowed: runtime?.profile.featureScope.maxChangedLines ?? 0,
    protectedPaths,
    scopeGrantIssues,
    workOrderIssues: validation.issues,
    dependencyIssues,
    integrationPending: dependencyIssues.some((issue) => issue.includes("merged into HEAD")),
    missingFiles,
    testsDeclared: order.TEST_REQUIREMENTS.length,
    modelCalls: order.MODEL_BUDGET.maxModelCalls,
    maxModelCalls: Math.min(mission.MODEL_POLICY.maxModelCalls, WORK_ORDER_LIMITS.maxModelCalls),
    costUsd: order.MODEL_BUDGET.maxCostUsd,
    maxCostUsd: Math.min(mission.COST_BUDGET.maxCostUsd, WORK_ORDER_LIMITS.maxCostUsd),
    resources: options.resources,
    attestation: options.attestation,
  };
}
