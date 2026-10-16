import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { engineeringProjects } from "../../../engineering-executor/src/project-registry.js";
import { ledgerPath, readLedger, verifyLedger } from "../audit-ledger.js";
import { scopeViolation } from "../protected-boundary.js";
import { PHASE5_SCOPE_POLICY, phase5ScopeEligibility } from "../scope-authorization.js";
import { acceptanceIdTokens } from "../test-identity.js";
import type { WorkOrder } from "../work-order.js";
import { environmentHaltCode, environmentRecoveryCountFor, preservedCandidateFor, workOrderCounters } from "../environment-recovery.js";
import { activeRunHolder, governedWorkOrder } from "../run-state.js";
import { buildFailureRecord, isProjectId, type FailureRecord } from "./error-intelligence.js";
import { HUMAN_PLACEHOLDER, docsDecision, humanCommand } from "./human-actions.js";
import { IncidentRegistry, incidentEntry, phase5Dir } from "./incident-registry.js";
import { HARNESS_REMEDIATIONS_PATH, loadHarnessRemediations, remediationFor, reverifyRemediations, type HarnessRemediation } from "./harness-remediations.js";
import { MAX_MISSION_ENVIRONMENT_RECOVERIES, MISSION_DEFAULTS, OPEN_MISSION_STATUSES, activeWorkIds, capabilityDoneLabel, createMission, linkWorkOrder, parentVerified, resumeAfterEnvironmentInterruption, retrySliceAfterHarnessDefect, transitionMission, validateMission, type EnvironmentRecovery, type ExecutionPath, type HarnessRetriedWork, type Mission, type MissionLevel, type MissionStatus, type ParentVerification } from "./mission-contract.js";
import { missionCompletionAction } from "./next-action-validator.js";
import { nextSliceAction, sliceGateIssues, sliceLabel, sliceProgress, type SliceWorkState } from "./mission-slicer.js";
import { MissionStateError, MissionStore, type MissionState } from "./mission-store.js";
import { writeFileAtomicSync } from "../atomic-file.js";
import { ACCEPTANCE_SPECS_PATH, acceptanceReadiness, proposeAcceptanceSpecDraft } from "./acceptance-spec-readiness.js";
import { capabilityStateProposalPath, writeCapabilityStateProposal } from "./capability-state-reconciliation.js";

export const CANONICAL_REGISTRY_PATHS = {
  currentState: "docs/status/BUNTY_CURRENT_STATE.json",
  capabilities: "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json",
  backlog: "docs/roadmap/BUNTY_BACKLOG.json",
  gaps: "docs/roadmap/BUNTY_GAP_REGISTER.json",
  projects: "docs/roadmap/BUNTY_PROJECT_REGISTRY.json",
  policy: "docs/self-improvement/BUNTY_CONTINUE_POLICY.json",
} as const;

export interface CapabilityRecord {
  readonly CAPABILITY_ID: string;
  readonly NAME: string;
  readonly AREA: string;
  readonly STATUS: string;
  readonly VERIFICATION_LEVEL: string;
  readonly PRIORITY: string;
  readonly DEPENDS_ON: readonly string[];
  readonly BACKLOG_REFS: readonly string[];
  readonly GAP_REFS: readonly string[];
}

export interface BacklogItem {
  readonly ID: string;
  readonly TITLE: string;
  readonly STATUS: string;
  readonly PRIORITY: string;
  readonly CAPABILITY_REFS: readonly string[];
  readonly REQUIRES_FROZEN_CHANGE?: string;
}

export interface GapRecord {
  readonly GAP_ID: string;
  readonly SEVERITY: string;
  readonly STATUS: string;
}

export interface ProjectRecord {
  readonly PROJECT_ID: string;
  readonly RUNTIME_PROJECT_ID?: string;
  readonly STATUS: string;
}

export interface ContinuePolicy {
  readonly project_id: BuntyId<"PRJ">;
  readonly runtime_project_id: BuntyId<"PRJ">;
  readonly phase_gate: { readonly allowed_phase: string; readonly require_self_build_ready: string; readonly allowed_phase5_statuses: readonly string[] };
  readonly allowed_backlog_prefixes: readonly string[];
  readonly eligible_backlog_statuses: readonly string[];
  readonly excluded_capability_statuses: readonly string[];
  readonly frozen_change_flag: "REQUIRES_FROZEN_CHANGE";
  readonly dependency_satisfied: { readonly minimum_verification_level: string; readonly or_statuses: readonly string[] };
  readonly verification_level_order: readonly string[];
  readonly risk: { readonly allowed_levels: readonly string[] };
  readonly capability_priority_rank: Readonly<Record<string, number>>;
  readonly backlog_priority_rank: Readonly<Record<string, number>>;
  readonly area_directories: Readonly<Record<string, readonly string[]>>;
}

export interface CanonicalRegistries {
  readonly currentState: { readonly phase4_self_development?: { readonly self_build_ready?: string }; readonly phase5_self_improvement?: { readonly status?: string } };
  readonly capabilities: readonly CapabilityRecord[];
  readonly backlog: readonly BacklogItem[];
  readonly gaps: readonly GapRecord[];
  readonly projects: readonly ProjectRecord[];
  readonly policy: ContinuePolicy;
  /** sha256 over the canonical files (line endings normalised); identical registries give identical MISSION_IDs. */
  readonly hash: string;
}

export class ControllerError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "ControllerError";
  }
}

/** Reads the canonical registries. Never writes them: the controller has no API that changes registry status. */
export function loadCanonicalRegistries(root: string): CanonicalRegistries {
  const texts: Record<string, string> = {};
  for (const [key, path] of Object.entries(CANONICAL_REGISTRY_PATHS)) {
    try {
      texts[key] = readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
    } catch {
      throw new ControllerError("REGISTRY_UNREADABLE", `Canonical registry ${path} cannot be read.`);
    }
  }
  const parse = (key: keyof typeof CANONICAL_REGISTRY_PATHS) => {
    try {
      return JSON.parse(texts[key] ?? "") as Record<string, unknown>;
    } catch {
      throw new ControllerError("REGISTRY_UNREADABLE", `Canonical registry ${CANONICAL_REGISTRY_PATHS[key]} is not valid JSON.`);
    }
  };
  const capabilities = parse("capabilities").capabilities;
  const backlog = parse("backlog").items;
  const gaps = parse("gaps").gaps;
  const projects = parse("projects").projects;
  const policy = parse("policy") as unknown as ContinuePolicy;
  if (!Array.isArray(capabilities) || !Array.isArray(backlog) || !Array.isArray(gaps) || !Array.isArray(projects)) throw new ControllerError("REGISTRY_CONTRACT_INVALID", "A canonical registry is missing its record list.");
  if (!isProjectId(policy.project_id) || !isProjectId(policy.runtime_project_id) || !policy.phase_gate || !Array.isArray(policy.allowed_backlog_prefixes)) throw new ControllerError("REGISTRY_CONTRACT_INVALID", "BUNTY_CONTINUE_POLICY.json is incomplete.");
  const hash = createHash("sha256");
  for (const key of Object.keys(CANONICAL_REGISTRY_PATHS)) hash.update(`${key}\n${texts[key]}\n`);
  return { currentState: parse("currentState"), capabilities, backlog, gaps, projects, policy, hash: hash.digest("hex") };
}

export interface Candidate {
  readonly capability: CapabilityRecord;
  readonly backlog: BacklogItem;
  readonly capabilityRank: number;
  readonly backlogRank: number;
  readonly blockingPower: number;
  readonly risk: MissionLevel;
  readonly executionPath: ExecutionPath;
  readonly executionReasons: readonly string[];
  readonly expectedScope: readonly string[];
}

export interface Exclusion {
  readonly id: string;
  readonly reason: string;
}

export type SelectionResult =
  | { readonly kind: "SELECTED"; readonly candidate: Candidate; readonly whySelected: string; readonly considered: readonly Candidate[]; readonly excluded: readonly Exclusion[]; readonly humanDecisions: readonly Exclusion[] }
  | { readonly kind: "AMBIGUOUS"; readonly tied: readonly Candidate[]; readonly considered: readonly Candidate[]; readonly excluded: readonly Exclusion[]; readonly humanDecisions: readonly Exclusion[] }
  | { readonly kind: "NONE"; readonly reason: string; readonly excluded: readonly Exclusion[]; readonly humanDecisions: readonly Exclusion[] }
  | { readonly kind: "REFUSED"; readonly code: string; readonly reason: string };

const RISK_ORDER: readonly MissionLevel[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function riskFor(capability: CapabilityRecord, gaps: readonly GapRecord[]): MissionLevel {
  const levels = capability.GAP_REFS.map((id) => gaps.find((gap) => gap.GAP_ID === id)).filter((gap): gap is GapRecord => gap !== undefined && gap.STATUS === "OPEN").map((gap) => RISK_ORDER.indexOf(gap.SEVERITY as MissionLevel));
  if (levels.some((level) => level < 0)) return "CRITICAL";
  return RISK_ORDER[Math.max(0, ...levels)] ?? "CRITICAL";
}

export function dependencySatisfied(dependency: CapabilityRecord | undefined, policy: ContinuePolicy): boolean {
  if (!dependency) return false;
  if (policy.dependency_satisfied.or_statuses.includes(dependency.STATUS)) return true;
  const order = policy.verification_level_order;
  const level = order.indexOf(dependency.VERIFICATION_LEVEL);
  return level >= 0 && level >= order.indexOf(policy.dependency_satisfied.minimum_verification_level);
}

/** Number of open capabilities that depend on this one, directly or through other capabilities. */
export function blockingPower(capabilityId: string, capabilities: readonly CapabilityRecord[], policy: ContinuePolicy): number {
  const closed = new Set(["PROVEN", "COMPLETE", "REJECTED", ...policy.dependency_satisfied.or_statuses]);
  const seen = new Set<string>();
  const queue = [capabilityId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const dependent of capabilities.filter((item) => item.DEPENDS_ON.includes(current))) {
      if (seen.has(dependent.CAPABILITY_ID) || closed.has(dependent.STATUS)) continue;
      seen.add(dependent.CAPABILITY_ID);
      queue.push(dependent.CAPABILITY_ID);
    }
  }
  seen.delete(capabilityId);
  return seen.size;
}

export type ScopeAuthorization = "NOT_REQUIRED" | "PENDING_HUMAN_APPROVAL" | "DENIED";

/**
 * Whether the certified engine may change the candidate's directories (protected boundary + runtime feature scope).
 * Protected Phase 5 capability paths become executable only through a P5-011 grant, which needs an eligible capability
 * and is issued at human mission approval; this check never grants anything itself.
 */
export function engineExecutability(root: string, area: string, policy: ContinuePolicy, capabilityId?: string): { readonly path: ExecutionPath; readonly reasons: readonly string[]; readonly scope: readonly string[]; readonly authorization: ScopeAuthorization } {
  const scope = policy.area_directories[area] ?? [];
  if (scope.length === 0) return { path: "NEEDS_APPROVED_SCOPE_CHANGE", reasons: [`Area ${area} has no mapped directory in the continue policy.`], scope, authorization: "DENIED" };
  const runtime = engineeringProjects(root).find((project) => project.id === policy.runtime_project_id);
  if (!runtime) return { path: "NEEDS_APPROVED_SCOPE_CHANGE", reasons: [`${policy.runtime_project_id} is not registered for the engineering executor.`], scope, authorization: "DENIED" };
  const reasons: string[] = [];
  const protectedScope = scope.filter((directory) => scopeViolation(directory) !== undefined);
  const eligibility = protectedScope.length > 0 ? phase5ScopeEligibility(policy.project_id, capabilityId, protectedScope) : undefined;
  const grantable = eligibility?.eligible === true && protectedScope.length === scope.length && policy.runtime_project_id === PHASE5_SCOPE_POLICY.runtimeProjectId;
  for (const directory of scope) {
    const violation = scopeViolation(directory);
    if (violation && !grantable) reasons.push(violation);
    if (!runtime.profile.featureScope.sourceDirectories.some((allowed) => directory.startsWith(allowed))) reasons.push(`${directory} is outside the ${runtime.id} feature scope.`);
  }
  if (eligibility && !grantable) reasons.push(...eligibility.reasons);
  const path: ExecutionPath = reasons.length > 0 ? "NEEDS_APPROVED_SCOPE_CHANGE" : "SELF_DEV_ENGINE";
  return { path, reasons, scope, authorization: path === "NEEDS_APPROVED_SCOPE_CHANGE" ? "DENIED" : grantable ? "PENDING_HUMAN_APPROVAL" : "NOT_REQUIRED" };
}

/** Deterministic, read-only selection of the next PRJ-BUNTY mission from the canonical registries. */
export function selectNextMission(registries: CanonicalRegistries, options: { readonly root: string; readonly projectId: string }): SelectionResult {
  const { policy } = registries;
  if (options.projectId !== policy.project_id) return { kind: "REFUSED", code: "PROJECT_NOT_ALLOWED", reason: `CONTINUE acts on ${policy.project_id} only; ${options.projectId} was refused.` };
  const project = registries.projects.find((item) => item.PROJECT_ID === policy.project_id);
  if (!project || project.STATUS !== "ACTIVE" || project.RUNTIME_PROJECT_ID !== policy.runtime_project_id) return { kind: "REFUSED", code: "REGISTRY_CONTRACT_INVALID", reason: `${policy.project_id} is not ACTIVE with runtime project ${policy.runtime_project_id} in the project registry.` };
  if (registries.currentState.phase4_self_development?.self_build_ready !== policy.phase_gate.require_self_build_ready) return { kind: "REFUSED", code: "REGISTRY_CONTRACT_INVALID", reason: "Current state does not record SELF_BUILD_READY = YES." };
  const phase5 = registries.currentState.phase5_self_improvement?.status ?? "";
  if (!policy.phase_gate.allowed_phase5_statuses.includes(phase5)) return { kind: "REFUSED", code: "REGISTRY_CONTRACT_INVALID", reason: `Phase 5 status ${phase5 || "missing"} is not an allowed phase for CONTINUE.` };

  const excluded: Exclusion[] = [];
  const humanDecisions: Exclusion[] = [];
  const considered: Candidate[] = [];
  const byId = new Map(registries.capabilities.map((capability) => [capability.CAPABILITY_ID, capability]));
  for (const item of registries.backlog) {
    if (!policy.allowed_backlog_prefixes.some((prefix) => item.ID.startsWith(prefix))) continue;
    if (item[policy.frozen_change_flag] === "YES") {
      if (policy.eligible_backlog_statuses.includes(item.STATUS)) humanDecisions.push({ id: item.ID, reason: `Requires an approved frozen-executor change (${item.TITLE}); a human decision, never selected automatically.` });
      continue;
    }
    if (!policy.eligible_backlog_statuses.includes(item.STATUS)) continue;
    const backlogRank = policy.backlog_priority_rank[item.PRIORITY];
    if (backlogRank === undefined) {
      excluded.push({ id: item.ID, reason: `Backlog priority ${item.PRIORITY} is not ranked by the policy.` });
      continue;
    }
    for (const capabilityId of item.CAPABILITY_REFS) {
      const capability = byId.get(capabilityId);
      const key = `${capabilityId} via ${item.ID}`;
      if (!capability) {
        excluded.push({ id: key, reason: "Capability is not in the registry." });
        continue;
      }
      if (policy.excluded_capability_statuses.includes(capability.STATUS)) {
        excluded.push({ id: key, reason: `Capability status ${capability.STATUS} is excluded.` });
        continue;
      }
      const unmet = capability.DEPENDS_ON.filter((dependency) => !dependencySatisfied(byId.get(dependency), policy));
      if (unmet.length > 0) {
        excluded.push({ id: key, reason: `Dependencies not satisfied: ${unmet.map((id) => `${id} (${byId.get(id)?.STATUS ?? "MISSING"}/${byId.get(id)?.VERIFICATION_LEVEL ?? "NONE"})`).join(", ")}.` });
        continue;
      }
      const risk = riskFor(capability, registries.gaps);
      if (!policy.risk.allowed_levels.includes(risk)) {
        excluded.push({ id: key, reason: `Risk ${risk} is outside the risk policy.` });
        continue;
      }
      const capabilityRank = policy.capability_priority_rank[capability.PRIORITY];
      if (capabilityRank === undefined) {
        excluded.push({ id: key, reason: `Capability priority ${capability.PRIORITY} is not ranked by the policy.` });
        continue;
      }
      const executability = engineExecutability(options.root, capability.AREA, policy, capability.CAPABILITY_ID);
      considered.push({ capability, backlog: item, capabilityRank, backlogRank, blockingPower: blockingPower(capability.CAPABILITY_ID, registries.capabilities, policy), risk, executionPath: executability.path, executionReasons: executability.reasons, expectedScope: executability.scope });
    }
  }
  if (considered.length === 0) return { kind: "NONE", reason: "No eligible candidate: every Phase 5 backlog capability is excluded, blocked by dependencies or needs a human decision.", excluded, humanDecisions };
  const compare = (a: Candidate, b: Candidate) => a.capabilityRank - b.capabilityRank || a.backlogRank - b.backlogRank || b.blockingPower - a.blockingPower;
  const ranked = [...considered].sort(compare);
  const best = ranked[0]!;
  const tied = ranked.filter((candidate) => compare(candidate, best) === 0);
  if (tied.length > 1) return { kind: "AMBIGUOUS", tied, considered: ranked, excluded, humanDecisions };
  const runnerUp = ranked[1];
  const whySelected = [
    `Highest-ranked of ${considered.length} eligible candidate(s): capability priority ${best.capability.PRIORITY}, backlog ${best.backlog.ID} priority ${best.backlog.PRIORITY}, unblocks ${best.blockingPower} open capabilit${best.blockingPower === 1 ? "y" : "ies"}.`,
    best.capability.DEPENDS_ON.length > 0 ? `Dependencies satisfied: ${best.capability.DEPENDS_ON.join(", ")}.` : "No dependencies.",
    runnerUp ? `Next best: ${runnerUp.capability.CAPABILITY_ID} (priority ${runnerUp.capability.PRIORITY}, backlog ${runnerUp.backlog.PRIORITY}, unblocks ${runnerUp.blockingPower}).` : "",
  ].filter(Boolean).join(" ");
  return { kind: "SELECTED", candidate: best, whySelected, considered: ranked, excluded, humanDecisions };
}

export function missionFromCandidate(candidate: Candidate, whySelected: string, registries: CanonicalRegistries, createdAt: string): Mission {
  return createMission({
    projectId: registries.policy.project_id,
    runtimeProjectId: registries.policy.runtime_project_id,
    capabilityId: candidate.capability.CAPABILITY_ID,
    backlogId: candidate.backlog.ID,
    goal: `${candidate.capability.NAME} (${candidate.capability.CAPABILITY_ID}) for backlog ${candidate.backlog.ID}: ${candidate.backlog.TITLE}`,
    why: whySelected,
    priority: (["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(candidate.capability.PRIORITY) ? candidate.capability.PRIORITY : "LOW") as MissionLevel,
    risk: candidate.risk,
    riskRefs: candidate.capability.GAP_REFS,
    dependencies: candidate.capability.DEPENDS_ON,
    expectedScope: candidate.expectedScope,
    executionPath: candidate.executionPath,
    registryHash: registries.hash,
    createdAt,
  });
}

function closedMissionFor(store: MissionStore, missionId: string): { readonly mission: Mission; readonly seq: number } | null {
  const entry = store.ledger.entries().filter((item) => item.event === "MISSION_CANCELLED" && item.ids.MISSION_ID === missionId).at(-1);
  const mission = (entry?.data as { readonly detail?: { readonly mission?: Mission } } | undefined)?.detail?.mission;
  return entry && mission?.MISSION_ID === missionId && mission.STATUS === "CANCELLED" ? { mission, seq: entry.seq } : null;
}

export interface ControllerContext {
  readonly root: string;
  readonly projectId?: string;
  readonly now?: () => string;
}

export interface FailureReport {
  readonly ERROR_ID: string;
  readonly INCIDENT_ID: string;
  readonly MISSION_ID: string | null;
  readonly WORK_ID: string | null;
  readonly PROJECT_ID: string;
  readonly CLASS: string;
  readonly EVIDENCE: readonly string[];
  readonly RETRY_SAFE: boolean;
  readonly HUMAN_REQUIRED: boolean;
  readonly NEXT_ACTION: string;
}

export type ControllerOutcome =
  | { readonly kind: "PLANNED" | "RESUMED"; readonly mission: Mission; readonly state: MissionState; readonly selection?: SelectionResult }
  | { readonly kind: "AMBIGUOUS" | "NONE" | "REQUIRES_REGISTRY_UPDATE"; readonly state: MissionState; readonly selection: SelectionResult | null; readonly message: string }
  | { readonly kind: "REFUSED"; readonly failure: FailureReport; readonly message: string };

const toReport = (record: FailureRecord): FailureReport => ({
  ERROR_ID: record.ERROR_ID,
  INCIDENT_ID: record.INCIDENT_ID,
  MISSION_ID: record.MISSION_ID ?? null,
  WORK_ID: record.WORK_ID ?? null,
  PROJECT_ID: record.PROJECT_ID,
  CLASS: record.CLASS,
  EVIDENCE: record.EVIDENCE,
  RETRY_SAFE: record.RETRY_SAFE,
  HUMAN_REQUIRED: record.HUMAN_REQUIRED,
  NEXT_ACTION: record.NEXT_ACTION,
});

/** Records a classified controller failure in the PRJ-BUNTY incident registry and returns the refusal. Never retries. */
export function refuse(context: ControllerContext, code: string, message: string, ids: { readonly missionId?: BuntyId<"MSN">; readonly workId?: BuntyId<"WORK"> } = {}, evidence: readonly string[] = []): ControllerOutcome {
  const projectId = loadPolicyProject(context.root);
  const record = buildFailureRecord({
    projectId,
    sourceKey: `CONTROLLER:${code}:${ids.missionId ?? "NO-MISSION"}:${ids.workId ?? "NO-WORK"}:${createHash("sha256").update(message).digest("hex").slice(0, 16)}`,
    code,
    summary: message,
    evidence: evidence.length > 0 ? evidence : [`artifacts/phase5/${projectId}/missions.jsonl`],
    ...(ids.missionId ? { missionId: ids.missionId } : {}),
    ...(ids.workId ? { workId: ids.workId } : {}),
  });
  new IncidentRegistry(context.root, projectId, context.now).record(incidentEntry(record, record.SUMMARY));
  return { kind: "REFUSED", failure: toReport(record), message };
}

export function loadPolicyProject(root: string): BuntyId<"PRJ"> {
  try {
    const policy = JSON.parse(readFileSync(join(root, CANONICAL_REGISTRY_PATHS.policy), "utf8")) as { project_id?: string };
    if (isProjectId(policy.project_id)) return policy.project_id;
  } catch {
    // fall through to the fixed project
  }
  return "PRJ-BUNTY";
}

function openStore(context: ControllerContext): { readonly store: MissionStore; readonly state: MissionState } | { readonly refused: ControllerOutcome } {
  const projectId = loadPolicyProject(context.root);
  if (context.projectId !== undefined && context.projectId !== projectId) return { refused: refuse(context, "PROJECT_NOT_ALLOWED", `CONTINUE acts on ${projectId} only; ${context.projectId} was refused.`) };
  const store = new MissionStore(context.root, projectId, context.now);
  try {
    const state = store.load();
    if (state.CURRENT_MISSION) {
      const issues = validateMission(state.CURRENT_MISSION);
      if (issues.length > 0) return { refused: refuse(context, "MISSION_STATE_MISMATCH", `Stored mission ${state.CURRENT_MISSION.MISSION_ID} is invalid: ${issues.join(" ")}`, { missionId: state.CURRENT_MISSION.MISSION_ID }) };
    }
    return { store, state };
  } catch (error) {
    if (error instanceof MissionStateError) return { refused: refuse(context, error.code, error.message) };
    throw error;
  }
}

/** A PLANNED mission's execution path is recomputed from the current policy; an approved mission's scope never changes. */
function resumeOpenMission(context: ControllerContext, store: MissionStore, state: MissionState, mission: Mission): ControllerOutcome {
  if (mission.STATUS !== "PLANNED") return { kind: "RESUMED", mission, state };
  let registries: CanonicalRegistries;
  try {
    registries = loadCanonicalRegistries(context.root);
  } catch {
    return { kind: "RESUMED", mission, state };
  }
  const capability = registries.capabilities.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  if (!capability) return { kind: "RESUMED", mission, state };
  const executability = engineExecutability(context.root, capability.AREA, registries.policy, capability.CAPABILITY_ID);
  if (executability.path === mission.EXECUTION_PATH && JSON.stringify(executability.scope) === JSON.stringify(mission.EXPECTED_SCOPE)) return { kind: "RESUMED", mission, state };
  const updated: Mission = { ...mission, EXECUTION_PATH: executability.path, EXPECTED_SCOPE: [...executability.scope] };
  const issues = validateMission(updated);
  if (issues.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `Re-evaluated mission ${mission.MISSION_ID} is invalid: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });
  const next = store.commit(
    "MISSION_SCOPE_REEVALUATED",
    { ...state, CURRENT_MISSION: updated, BLOCKERS: executability.path === "SELF_DEV_ENGINE" ? [] : [`NEEDS_APPROVED_SCOPE_CHANGE: ${executability.reasons.join(" ")}`] },
    {},
    { previous: { EXECUTION_PATH: mission.EXECUTION_PATH, EXPECTED_SCOPE: mission.EXPECTED_SCOPE }, authorization: executability.authorization },
  );
  return { kind: "RESUMED", mission: updated, state: next };
}

/**
 * "BUNTY, continue.": resume the open mission, or select, persist and show the next one.
 * It never executes anything; the mission waits for a human approval.
 */
export function continueMission(context: ControllerContext): ControllerOutcome {
  const opened = openStore(context);
  if ("refused" in opened) return opened.refused;
  const { store, state } = opened;
  if (state.CURRENT_MISSION && OPEN_MISSION_STATUSES.includes(state.CURRENT_MISSION.STATUS)) return resumeOpenMission(context, store, state, state.CURRENT_MISSION);
  let registries: CanonicalRegistries;
  try {
    registries = loadCanonicalRegistries(context.root);
  } catch (error) {
    if (error instanceof ControllerError) return refuse(context, error.code, error.message);
    throw error;
  }
  const selection = selectNextMission(registries, { root: context.root, projectId: context.projectId ?? registries.policy.project_id });
  if (selection.kind === "REFUSED") return refuse(context, selection.code, selection.reason);
  if (selection.kind === "AMBIGUOUS") {
    const message = `AMBIGUOUS: ${selection.tied.map((candidate) => `${candidate.capability.CAPABILITY_ID} (${candidate.backlog.ID})`).join(", ")} rank equally. A human must choose; CONTINUE stops.`;
    const next = store.commit("SELECTION_AMBIGUOUS", { ...state, NEXT_RECOMMENDED_MISSION: null, PENDING_APPROVAL: { GATE: "MISSION_APPROVAL", REF: "AMBIGUOUS", ACTION: docsDecision("REGISTRY_UPDATE", "choose between the tied candidates by updating their recorded priorities") }, BLOCKERS: [message] });
    return { kind: "AMBIGUOUS", state: next, selection, message };
  }
  if (selection.kind === "NONE") {
    const next = store.commit("SELECTION_NONE", { ...state, NEXT_RECOMMENDED_MISSION: null, PENDING_APPROVAL: null, BLOCKERS: [selection.reason, ...selection.humanDecisions.map((item) => `${item.id}: ${item.reason}`)] });
    return { kind: "NONE", state: next, selection, message: selection.reason };
  }
  const mission = missionFromCandidate(selection.candidate, selection.whySelected, registries, (context.now ?? (() => new Date().toISOString()))());
  if (state.CLOSED_MISSIONS.includes(mission.MISSION_ID)) {
    const historical = closedMissionFor(store, mission.MISSION_ID);
    const proposalPath = capabilityStateProposalPath(context.root, mission.PROJECT_ID, mission.MISSION_ID);
    if (historical && !existsSync(proposalPath)) {
      writeCapabilityStateProposal(context.root, historical.mission, { completedBy: historical.mission.CLOSED_BY ?? "USR-UNKNOWN", missionCompletedSeq: historical.seq, preserveCurrentState: true });
    }
    const proposal = historical ? ` A governed capability-state proposal is available at ${proposalPath}; review and apply it with ${humanCommand("CAPABILITY_STATE_APPLY", { as: HUMAN_PLACEHOLDER, proposal: `artifacts/phase5/${mission.PROJECT_ID}/drafts/${mission.MISSION_ID}.capability-state-proposal.json`, decision: "APPROVE" })}, or reject it with ${humanCommand("CAPABILITY_STATE_APPLY", { as: HUMAN_PLACEHOLDER, proposal: `artifacts/phase5/${mission.PROJECT_ID}/drafts/${mission.MISSION_ID}.capability-state-proposal.json`, decision: "REJECT", reason: "..." })}.` : "";
    const message = `Mission ${mission.MISSION_ID} for ${mission.CAPABILITY_ID} was already closed and the canonical registries have not changed since.${proposal} ${docsDecision("CAPABILITY_STATE", "review and govern the capability, backlog and evidence records before continuing")}`;
    return { kind: "REQUIRES_REGISTRY_UPDATE", state, selection, message };
  }
  const issues = validateMission(mission);
  if (issues.length > 0) return refuse(context, "REGISTRY_CONTRACT_INVALID", `Selected mission is invalid: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });
  if (mission.EXECUTION_PATH === "SELF_DEV_ENGINE") {
    const readiness = acceptanceReadiness(context.root, mission, registries, { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) });
    if (!readiness.ready) {
      const missingCommittedSpec = readiness.spec === null && readiness.missing.some((item) => item.includes(`No committed acceptance spec for ${mission.CAPABILITY_ID}`));
      if (missingCommittedSpec) {
        const proposal = proposeAcceptanceSpecDraft(context.root, mission, registries, { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) });
        if (proposal.kind === "DRAFT") {
          const draftDir = join(phase5Dir(context.root, mission.PROJECT_ID), "drafts");
          mkdirSync(draftDir, { recursive: true });
          const proposalRef = `artifacts/phase5/${mission.PROJECT_ID}/drafts/${mission.MISSION_ID}.acceptance-spec-proposal.json`;
          writeFileAtomicSync(join(draftDir, `${mission.MISSION_ID}.acceptance-spec-proposal.json`), `${JSON.stringify({
            SCHEMA: 1,
            KIND: "ACCEPTANCE_SPEC_DRAFT_PROPOSAL",
            STATUS: "DRAFT_HUMAN_REVIEW_REQUIRED",
            CAPABILITY_ID: mission.CAPABILITY_ID,
            BACKLOG_ID: mission.BACKLOG_ID,
            MISSION_ID: mission.MISSION_ID,
            TARGET: ACCEPTANCE_SPECS_PATH,
            HUMAN_DECISION: {
              APPROVE: humanCommand("ACCEPTANCE_SPEC_APPLY", { as: HUMAN_PLACEHOLDER, proposal: proposalRef, decision: "APPROVE" }),
              REJECT: humanCommand("ACCEPTANCE_SPEC_APPLY", { as: HUMAN_PLACEHOLDER, proposal: proposalRef, decision: "REJECT", reason: "..." }),
            },
            MODEL_CALLS: proposal.modelCalls,
            SOURCES: proposal.sources,
            SPEC: proposal.spec,
            VALIDATION: {
              ready: proposal.readiness.ready,
              specSha256: proposal.readiness.specSha256,
              criteria: proposal.readiness.summary,
            },
          }, null, 2)}\n`);
          const applyCommand = humanCommand("ACCEPTANCE_SPEC_APPLY", { as: HUMAN_PLACEHOLDER, proposal: proposalRef, decision: "APPROVE" });
          const rejectCommand = humanCommand("ACCEPTANCE_SPEC_APPLY", { as: HUMAN_PLACEHOLDER, proposal: proposalRef, decision: "REJECT", reason: "..." });
          const message = `HUMAN_DOCS_DECISION: EXECUTION_READY=NO for ${mission.CAPABILITY_ID} (${mission.BACKLOG_ID}). No committed acceptance spec exists, so BUNTY generated a bounded DRAFT acceptance-contract proposal at ${proposalRef} with ${proposal.spec.CRITERIA.length} source-backed criteria and ${proposal.modelCalls} model calls. APPROVE after review with ${applyCommand}; REJECT with ${rejectCommand}.`;
          const next = store.commit(
            "ACCEPTANCE_SPEC_DRAFT_PROPOSED",
            {
              ...state,
              CURRENT_MISSION: null,
              NEXT_RECOMMENDED_MISSION: { MISSION_ID: mission.MISSION_ID, CAPABILITY_ID: mission.CAPABILITY_ID, BACKLOG_ID: mission.BACKLOG_ID },
              PENDING_APPROVAL: null,
              BLOCKERS: [message],
            },
            {},
            { registryHash: registries.hash, capabilityId: mission.CAPABILITY_ID, backlogId: mission.BACKLOG_ID, proposal: proposalRef, executionReady: false, modelCalls: proposal.modelCalls },
          );
          return { kind: "REQUIRES_REGISTRY_UPDATE", state: next, selection, message: `${message} Strategic recommendation preserved; no mission was persisted and MISSION_APPROVAL was not requested.` };
        }
        const message = `HUMAN_DOCS_DECISION: EXECUTION_READY=NO for ${mission.CAPABILITY_ID} (${mission.BACKLOG_ID}). BUNTY could not safely draft an acceptance contract from canonical sources: ${proposal.missing.join(" ")}`;
        const next = store.commit(
          "EXECUTION_READINESS_BLOCKED",
          {
            ...state,
            CURRENT_MISSION: null,
            NEXT_RECOMMENDED_MISSION: { MISSION_ID: mission.MISSION_ID, CAPABILITY_ID: mission.CAPABILITY_ID, BACKLOG_ID: mission.BACKLOG_ID },
            PENDING_APPROVAL: null,
            BLOCKERS: [message],
          },
          {},
          { registryHash: registries.hash, capabilityId: mission.CAPABILITY_ID, backlogId: mission.BACKLOG_ID, executionReady: false, missing: proposal.missing, modelCalls: proposal.modelCalls },
        );
        return { kind: "REQUIRES_REGISTRY_UPDATE", state: next, selection, message: `${message} ${docsDecision("ACCEPTANCE_SPEC", "add or correct canonical design source quotes before BUNTY can draft criteria")} Strategic recommendation preserved; no mission was persisted and MISSION_APPROVAL was not requested.` };
      }
      const message = `HUMAN_DOCS_DECISION: EXECUTION_READY=NO for ${mission.CAPABILITY_ID} (${mission.BACKLOG_ID}). Missing/invalid prerequisite: ${readiness.missing.join(" ")}`;
      const next = store.commit(
        "EXECUTION_READINESS_BLOCKED",
        {
          ...state,
          CURRENT_MISSION: null,
          NEXT_RECOMMENDED_MISSION: { MISSION_ID: mission.MISSION_ID, CAPABILITY_ID: mission.CAPABILITY_ID, BACKLOG_ID: mission.BACKLOG_ID },
          PENDING_APPROVAL: null,
          BLOCKERS: [message],
        },
        {},
        { registryHash: registries.hash, capabilityId: mission.CAPABILITY_ID, backlogId: mission.BACKLOG_ID, executionReady: false, missing: readiness.missing, modelCalls: 0 },
      );
      return { kind: "REQUIRES_REGISTRY_UPDATE", state: next, selection, message: `${message} ${docsDecision("ACCEPTANCE_SPEC", "fix the committed acceptance specification or its cited source quotes")} Strategic recommendation preserved; no mission was persisted and MISSION_APPROVAL was not requested.` };
    }
  }
  const next = store.commit(
    "MISSION_PLANNED",
    {
      ...state,
      CURRENT_MISSION: mission,
      NEXT_RECOMMENDED_MISSION: { MISSION_ID: mission.MISSION_ID, CAPABILITY_ID: mission.CAPABILITY_ID, BACKLOG_ID: mission.BACKLOG_ID },
      PENDING_APPROVAL: { GATE: "MISSION_APPROVAL", REF: mission.MISSION_ID, ACTION: mission.NEXT_ACTION },
      BLOCKERS: mission.EXECUTION_PATH === "SELF_DEV_ENGINE" ? [] : [`NEEDS_APPROVED_SCOPE_CHANGE: ${selection.candidate.executionReasons.join(" ")}`],
    },
    {},
    { registryHash: registries.hash, considered: selection.considered.map((candidate) => candidate.capability.CAPABILITY_ID) },
  );
  return { kind: "PLANNED", mission, state: next, selection };
}

export interface HumanActor {
  readonly actor: string | undefined;
  readonly authMode: string | undefined;
}

function humanCheck(context: ControllerContext, actor: HumanActor, missionId?: BuntyId<"MSN">): ControllerOutcome | undefined {
  if (actor.authMode !== "development") return refuse(context, "APPROVER_NOT_HUMAN", "Refusing: set BUNTY_AUTH_MODE=development explicitly (production identity is fail-closed).", missionId ? { missionId } : {});
  if (typeof actor.actor !== "string" || !/^USR-[A-Z0-9]{10,}$/.test(actor.actor) || !isBuntyId(actor.actor)) return refuse(context, "APPROVER_NOT_HUMAN", "A human USR-<ID> identity is required; BUNTY and service principals cannot approve, complete or cancel missions.", missionId ? { missionId } : {});
  return undefined;
}

function currentMission(context: ControllerContext, missionId: string | undefined): { readonly store: MissionStore; readonly state: MissionState; readonly mission: Mission } | { readonly refused: ControllerOutcome } {
  const opened = openStore(context);
  if ("refused" in opened) return opened;
  const mission = opened.state.CURRENT_MISSION;
  if (!mission || mission.MISSION_ID !== missionId) return { refused: refuse(context, "MISSION_STATE_MISMATCH", `Mission ${missionId ?? "(none)"} is not the current mission (${mission?.MISSION_ID ?? "none"}).`) };
  return { ...opened, mission };
}

export function draftPath(root: string, projectId: string, missionId: string): string {
  return join(phase5Dir(root, projectId), "drafts", `${missionId}.work-order-input.json`);
}

/** Human approval of a planned mission. Writes an incomplete work-order input draft for the existing `self-dev plan`. */
export function approveMission(context: ControllerContext, missionId: string | undefined, actor: HumanActor): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  const denied = humanCheck(context, actor, mission.MISSION_ID);
  if (denied) return denied;
  if (mission.STATUS !== "PLANNED") return refuse(context, "MISSION_STATE_MISMATCH", `Mission ${mission.MISSION_ID} is ${mission.STATUS}; only a PLANNED mission can be approved.`, { missionId: mission.MISSION_ID });
  if (mission.EXECUTION_PATH !== "SELF_DEV_ENGINE") return refuse(context, "NEEDS_APPROVED_SCOPE_CHANGE", `Mission ${mission.MISSION_ID} targets ${mission.EXPECTED_SCOPE.join(", ")}, which the certified engine may not change. Only P5-011-authorizable paths for eligible capabilities can be approved; approval refused.`, { missionId: mission.MISSION_ID });
  const path = draftPath(context.root, mission.PROJECT_ID, mission.MISSION_ID);
  let approved: Mission;
  try {
    approved = transitionMission(mission, "APPROVED", { actor: actor.actor, nextAction: `Generate the work-order input: node scripts/bunty.mjs prepare --mission ${mission.MISSION_ID}; review ${path}, then run: node scripts/self-dev.mjs plan --as ${actor.actor} --input <draft>; then node scripts/bunty.mjs link --mission ${mission.MISSION_ID}` });
  } catch (error) {
    return refuse(context, "NEEDS_APPROVED_SCOPE_CHANGE", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const draft = {
    goal: mission.GOAL,
    project: mission.RUNTIME_PROJECT_ID,
    criteria: [],
    scope: [...mission.EXPECTED_SCOPE],
    tests: [],
    prohibited: [],
    maxFiles: 3,
    maxRepairs: MISSION_DEFAULTS.maxRetries,
    maxModelCalls: mission.MODEL_POLICY.maxModelCalls,
    risk: mission.RISK.LEVEL === "LOW" ? "LOW" : "MEDIUM",
    ...(approved.SCOPE_GRANT ? { mission: mission.MISSION_ID } : {}),
  };
  mkdirSync(join(phase5Dir(context.root, mission.PROJECT_ID), "drafts"), { recursive: true });
  writeFileAtomicSync(path, `${JSON.stringify(draft, null, 2)}\n`);
  const next = store.commit("MISSION_APPROVED", { ...state, CURRENT_MISSION: approved, PENDING_APPROVAL: { GATE: "WORK_ORDER_DRAFT", REF: path, ACTION: approved.NEXT_ACTION }, BLOCKERS: [] }, {}, { approvedBy: actor.actor, draft: path, scopeHash: approved.SCOPE_HASH, scopeGrant: approved.SCOPE_GRANT ?? null });
  return { kind: "RESUMED", mission: approved, state: next };
}

interface WorkOrderEvidence {
  readonly order: WorkOrder;
  readonly runIds: readonly BuntyId<"RUN">[];
  readonly commit: { readonly COMMIT_ID: string; readonly BRANCH: string | null } | null;
  readonly haltCode: string | null;
  readonly verified: boolean;
  /** USR identity recorded by the engine's own DECISION_APPROVED entry. */
  readonly approver: string | null;
}

const HALT_EVENTS = ["ENVIRONMENT_RESOURCE_BLOCKED", "WORK_REFUSED", "WORK_REJECTED", "ACCEPTANCE_CONTRACT_REFUSED", "PATH_REJECTED", "PATCH_REFUSED", "VALIDATION_REFUSED"];

/**
 * A stop caused by the harness rather than the change (DEC-035): the gate's own HARNESS_RECOVERY classification, or the
 * pre-DEC-035 shape of an executor that exhausted its budget and left an EMPTY patch with nothing redacted. A refused
 * patch with secret content or redactions is never reclassified; it stays a security event.
 */
export function harnessHaltCode(entries: readonly { readonly event: string; readonly data: unknown }[]): string | null {
  const halted = entries.filter((entry) => entry.event === "HALTED").at(-1)?.data as { disposition?: string; code?: string } | undefined;
  if (halted?.disposition === "HARNESS_RECOVERY" && typeof halted.code === "string") return halted.code;
  const refusedIndex = entries.map((entry) => entry.event).lastIndexOf("PATCH_REFUSED");
  if (refusedIndex === -1) return null;
  const refused = entries[refusedIndex]!.data as { status?: string; redactions?: readonly string[] };
  if (refused.status !== "EMPTY" || (refused.redactions ?? []).length > 0) return null;
  if (entries.slice(0, refusedIndex).some((entry) => entry.event === "CANDIDATE_PRODUCED")) return null;
  const run = entries.slice(0, refusedIndex).filter((entry) => entry.event === "EXECUTOR_RUN").at(-1)?.data as { executorOutcome?: string } | undefined;
  return run?.executorOutcome === "BUDGET_EXHAUSTED" || run?.executorOutcome === "INCONCLUSIVE" ? "MODEL_OUTPUT_EXHAUSTED_WITHOUT_CANDIDATE" : null;
}

/**
 * A stop of a stale-base replay (DEC-037) or of a run the process lost (DEC-038, RUN_INTERRUPTED): never a test defect
 * of the candidate.
 */
export function staleBaseHaltCode(entries: readonly { readonly event: string; readonly data: unknown }[]): string | null {
  const code = (entries.filter((entry) => entry.event === "HALTED").at(-1)?.data as { code?: string } | undefined)?.code;
  return code === "STALE_BASE_CONFLICT" || code === "STALE_BASE_REPLAY_FAILED" || code === "RUN_INTERRUPTED" || code === "MODEL_CALL_OUTCOME_UNKNOWN" ? code : null;
}

/** Reads a self-dev work order and its verified ledger. Read-only: the engine's artifacts are never modified. */
export function readWorkOrderEvidence(root: string, workId: string): WorkOrderEvidence | { readonly error: string } {
  if (!isBuntyId(workId) || !workId.startsWith("WORK-")) return { error: "WORK_ID is malformed." };
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  if (!existsSync(file)) return { error: `${workId} was not planned by self-dev (no work-order.json).` };
  const recorded = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">));
  const verification = verifyLedger(entries);
  if (!verification.valid) return { error: `Ledger for ${workId} failed verification at entry ${verification.brokenAt}: ${verification.reason}.` };
  const { order } = governedWorkOrder(recorded, entries);
  const runIds = [...new Set(entries.filter((entry) => entry.event === "EXECUTOR_RUN").map((entry) => (entry.data as { runId?: string }).runId).filter((id): id is string => typeof id === "string" && isBuntyId(id) && id.startsWith("RUN-")))] as BuntyId<"RUN">[];
  const approved = entries.filter((entry) => entry.event === "DECISION_APPROVED").at(-1);
  const approvedData = approved?.data as { COMMIT_ID?: string; acceptedBranch?: string; approverUserId?: string } | undefined;
  const commitId = approved?.ids.COMMIT_ID ?? approvedData?.COMMIT_ID;
  const halt = entries.filter((entry) => HALT_EVENTS.includes(entry.event)).at(-1);
  return {
    order,
    runIds,
    commit: commitId ? { COMMIT_ID: commitId, BRANCH: approvedData?.acceptedBranch ?? null } : null,
    haltCode: staleBaseHaltCode(entries) ?? environmentHaltCode(entries) ?? harnessHaltCode(entries) ?? halt?.event ?? (order.STATUS === "HUMAN_REVIEW_REQUIRED" ? "TEST_FAILED" : null),
    verified: entries.some((entry) => entry.event === "VERIFIED"),
    approver: typeof approvedData?.approverUserId === "string" ? approvedData.approverUserId : null,
  };
}

/** Engine state of a work order as the slicer sees it; unreadable or tampered evidence is "unknown". */
export function workStateOf(root: string): (workId: string) => SliceWorkState | undefined {
  return (workId) => {
    const evidence = readWorkOrderEvidence(root, workId);
    return "error" in evidence ? undefined : { status: evidence.order.STATUS, commit: evidence.commit?.COMMIT_ID ?? null };
  };
}

/** Unlinked self-dev work orders that name the mission (MISSION_ID), in WORK_ID order. Read-only. */
export function findMissionWorkOrders(root: string, mission: Pick<Mission, "MISSION_ID" | "WORK_IDS">): BuntyId<"WORK">[] {
  const directory = join(root, "artifacts", "self-dev");
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => /^WORK-[A-Z0-9]{10,}$/.test(name) && existsSync(join(directory, name, "work-order.json")))
    .filter((name) => {
      try {
        return (JSON.parse(readFileSync(join(directory, name, "work-order.json"), "utf8")) as Partial<WorkOrder>).MISSION_ID === mission.MISSION_ID;
      } catch {
        return false;
      }
    })
    .filter((name) => !mission.WORK_IDS.includes(name as BuntyId<"WORK">))
    .sort() as BuntyId<"WORK">[];
}

/** Links a work order that the existing `self-dev plan` created for the runtime project. Without --work, the one unlinked work order naming the mission is linked. */
export interface SliceGate {
  /** Whether an accepted slice commit is merged into HEAD; absent means nothing is (fail-closed). */
  readonly isIntegrated?: (commit: string) => boolean;
}

export function linkMissionWork(context: ControllerContext, missionId: string | undefined, workId: string | undefined, gate: SliceGate = {}): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  if (workId === undefined || workId === "true") {
    const found = findMissionWorkOrders(context.root, mission);
    if (found.length !== 1) return refuse(context, "MISSION_STATE_MISMATCH", found.length === 0 ? `No unlinked self-dev work order names ${mission.MISSION_ID}; run node scripts/self-dev.mjs plan with the prepared input first.` : `Several unlinked work orders name ${mission.MISSION_ID} (${found.join(", ")}); pass --work WORK-... to choose one.`, { missionId: mission.MISSION_ID });
    workId = found[0];
  }
  const evidence = readWorkOrderEvidence(context.root, workId ?? "");
  if ("error" in evidence) return refuse(context, "MISSION_STATE_MISMATCH", evidence.error, { missionId: mission.MISSION_ID });
  if (evidence.order.PROJECT_ID !== mission.RUNTIME_PROJECT_ID) return refuse(context, "PROJECT_NOT_ALLOWED", `${evidence.order.WORK_ID} belongs to ${evidence.order.PROJECT_ID}, not ${mission.RUNTIME_PROJECT_ID}.`, { missionId: mission.MISSION_ID, workId: evidence.order.WORK_ID });
  if (!/^USR-/.test(evidence.order.REQUESTER)) return refuse(context, "APPROVER_NOT_HUMAN", `${evidence.order.WORK_ID} was not requested by a human.`, { missionId: mission.MISSION_ID, workId: evidence.order.WORK_ID });
  if (mission.SLICE_PLAN !== undefined || evidence.order.SLICE !== undefined) {
    const unmet = sliceGateIssues(mission, evidence.order.SLICE, evidence.order.WORK_ID, workStateOf(context.root), gate.isIntegrated ?? (() => false));
    if (unmet.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `SLICE_DEPENDENCY_UNMET: ${unmet.join(" ")}`, { missionId: mission.MISSION_ID, workId: evidence.order.WORK_ID });
  }
  let linked: Mission;
  try {
    linked = linkWorkOrder(mission, evidence.order.WORK_ID, evidence.order);
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID, workId: evidence.order.WORK_ID });
  }
  const nextAction = `Run the governed work order: node scripts/self-dev.mjs run --as USR-<HUMAN> --work ${evidence.order.WORK_ID}; then node scripts/bunty.mjs sync`;
  const next = store.commit("WORK_ORDER_LINKED", { ...state, CURRENT_MISSION: { ...linked, NEXT_ACTION: nextAction }, PENDING_APPROVAL: { GATE: "WORK_ORDER_RUN", REF: evidence.order.WORK_ID, ACTION: nextAction } }, { WORK_ID: evidence.order.WORK_ID });
  return { kind: "RESUMED", mission: next.CURRENT_MISSION!, state: next };
}

function stepTo(mission: Mission, path: readonly MissionStatus[], nextAction: string): Mission {
  let current = mission;
  for (const status of path.slice(path.indexOf(mission.STATUS) + 1)) current = transitionMission(current, status, { nextAction });
  return current;
}

/** Moves a sliced mission toward `target` through RUNNING; every step goes through the lifecycle gates. */
function moveSliced(mission: Mission, target: "RUNNING" | "PARTIALLY_VERIFIED" | "VERIFYING", nextAction: string): Mission {
  let current: Mission = { ...mission, NEXT_ACTION: nextAction };
  if (current.STATUS === target) return current;
  if (current.STATUS === "APPROVED" || current.STATUS === "PARTIALLY_VERIFIED") current = transitionMission(current, "RUNNING", { nextAction });
  if (current.STATUS !== target) current = transitionMission(current, target, { nextAction });
  return current;
}

/**
 * DEC-033 sync: a slice that is not the last never completes the parent. An earlier slice ACCEPTED is PARTIALLY_VERIFIED;
 * every slice ACCEPTED is VERIFYING until parent-level verification passes; only then can a human complete the mission.
 */
function syncSlices(context: ControllerContext & SliceGate, mission: Mission): { readonly mission: Mission; readonly pending: MissionState["PENDING_APPROVAL"] | undefined } {
  const progress = sliceProgress(mission.SLICE_PLAN!, workStateOf(context.root), context.isIntegrated ?? (() => false));
  const action = nextSliceAction(mission, progress, parentVerified(mission));
  const current = progress.find((item) => item.status !== "ACCEPTED");
  if (!current) {
    if (parentVerified(mission)) {
      const completeAction = missionCompletionAction(mission.MISSION_ID);
      const ready = ["APPROVED", "PARTIALLY_VERIFIED"].includes(mission.STATUS) ? moveSliced(mission, "VERIFYING", completeAction) : mission;
      const updated = stepTo(ready, ["VERIFYING", "REVIEW", "HUMAN_APPROVAL"], completeAction);
      return { mission: updated, pending: { GATE: "MISSION_COMPLETION", REF: mission.MISSION_ID, ACTION: completeAction } };
    }
    if (["VERIFYING", "REVIEW", "HUMAN_APPROVAL"].includes(mission.STATUS)) return { mission: { ...mission, NEXT_ACTION: action }, pending: { GATE: "PARENT_VERIFICATION", REF: mission.MISSION_ID, ACTION: action } };
    return { mission: moveSliced(mission, "VERIFYING", action), pending: { GATE: "PARENT_VERIFICATION", REF: mission.MISSION_ID, ACTION: action } };
  }
  if (current.status === "IN_PROGRESS") {
    const status = current.work?.status;
    const updated = status !== undefined && !["DRAFT", "READY"].includes(status) ? moveSliced(mission, "RUNNING", action) : { ...mission, NEXT_ACTION: action };
    return { mission: updated, pending: { GATE: status === "PROPOSED" ? "WORK_ORDER_DECISION" : "WORK_ORDER_RUN", REF: current.slice.WORK_ID!, ACTION: action } };
  }
  const updated = progress.some((item) => item.status === "ACCEPTED") ? moveSliced(mission, "PARTIALLY_VERIFIED", action) : { ...mission, NEXT_ACTION: action };
  const previous = progress[progress.indexOf(current) - 1];
  return {
    mission: updated,
    pending: current.status === "WAITING_FOR_INTEGRATION" && previous?.slice.WORK_ID ? { GATE: "SLICE_INTEGRATION", REF: previous.slice.WORK_ID, ACTION: action } : { GATE: "WORK_ORDER_DRAFT", REF: mission.MISSION_ID, ACTION: action },
  };
}

/** Updates the mission from the engine's own work orders and ledgers. Failures are classified into incidents; nothing is retried. */
export function syncMission(context: ControllerContext, gate: SliceGate = {}): ControllerOutcome {
  const opened = openStore(context);
  if ("refused" in opened) return opened.refused;
  const { store, state } = opened;
  const mission = state.CURRENT_MISSION;
  if (!mission || activeWorkIds(mission).length === 0 || !OPEN_MISSION_STATUSES.includes(mission.STATUS)) return { kind: "NONE", state, selection: null, message: "No open mission with a linked work order to sync." };
  const evidence: WorkOrderEvidence[] = [];
  for (const workId of activeWorkIds(mission)) {
    const item = readWorkOrderEvidence(context.root, workId);
    if ("error" in item) return refuse(context, "LEDGER_TAMPERED", item.error, { missionId: mission.MISSION_ID, workId });
    evidence.push(item);
  }
  const latest = evidence.at(-1)!;
  const runIds = [...new Set(evidence.flatMap((item) => item.runIds))];
  const statuses = evidence.map((item) => item.order.STATUS);
  let updated: Mission = { ...mission, RUN_IDS: runIds };
  let pending = state.PENDING_APPROVAL;
  const incidents: BuntyId<"INC">[] = [...mission.INCIDENT_IDS];
  const started = statuses.some((status) => !["DRAFT", "READY"].includes(status));
  if (started && updated.STATUS === "APPROVED") updated = stepTo(updated, ["RUNNING"], "Self-development run in progress.");
  const recovering = pendingEnvironmentRecovery(context.root, mission);
  const stopped = evidence.find((item) => (item.order.STATUS === "REJECTED" || item.order.STATUS === "HUMAN_REVIEW_REQUIRED") && item.order.WORK_ID !== recovering?.WORK_ID);
  if (recovering && !stopped) {
    const action = `Re-verify the preserved candidate ${recovering.PATCH_ID} of ${recovering.WORK_ID} (no model call): ${humanCommand("AUTOPILOT", { as: "USR-<HUMAN>", project: mission.PROJECT_ID })}`;
    updated = { ...updated, NEXT_ACTION: action };
    pending = { GATE: "WORK_ORDER_RUN", REF: recovering.WORK_ID, ACTION: action };
  } else if (stopped && ["RUNNING", "PARTIALLY_VERIFIED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL"].includes(updated.STATUS)) {
    const code = stopped.order.STATUS === "REJECTED" ? "WORK_REJECTED" : stopped.haltCode ?? "UNKNOWN";
    const recoveries = (mission.ENVIRONMENT_RECOVERIES ?? []).filter((item) => item.WORK_ID === stopped.order.WORK_ID).length;
    const record = buildFailureRecord({
      projectId: mission.PROJECT_ID,
      sourceKey: `MISSION:${mission.MISSION_ID}:${stopped.order.WORK_ID}:${stopped.order.STATUS}${recoveries > 0 ? `:AFTER_ENVIRONMENT_RECOVERY_${recoveries}` : ""}`,
      code,
      summary: `${stopped.order.WORK_ID} stopped at ${stopped.order.STATUS} (${code}).`,
      evidence: [`artifacts/self-dev/${stopped.order.WORK_ID}/ledger.jsonl`],
      missionId: mission.MISSION_ID,
      workId: stopped.order.WORK_ID,
      ...(stopped.runIds[0] ? { runId: stopped.runIds[0] } : {}),
      nextAction: blockedDecision(mission.MISSION_ID),
    });
    new IncidentRegistry(context.root, mission.PROJECT_ID, context.now).record(incidentEntry(record, record.SUMMARY));
    if (!incidents.includes(record.INCIDENT_ID)) incidents.push(record.INCIDENT_ID);
    updated = stepTo({ ...updated, INCIDENT_IDS: incidents }, ["BLOCKED"], record.NEXT_ACTION);
    pending = { GATE: "BLOCKED_MISSION_DECISION", REF: record.INCIDENT_ID, ACTION: record.NEXT_ACTION };
  } else if (updated.SLICE_PLAN !== undefined) {
    const synced = syncSlices({ ...context, ...gate }, updated);
    updated = synced.mission;
    pending = synced.pending ?? pending;
  } else if (statuses.length > 0 && statuses.every((status) => status === "ACCEPTED")) {
    updated = stepTo(updated, ["VERIFYING", "REVIEW", "HUMAN_APPROVAL"], missionCompletionAction(mission.MISSION_ID));
    pending = { GATE: "MISSION_COMPLETION", REF: mission.MISSION_ID, ACTION: updated.NEXT_ACTION };
  } else if (statuses.includes("PROPOSED")) {
    updated = stepTo(updated, latest.verified ? ["VERIFYING", "REVIEW"] : ["VERIFYING"], `Human work-order decision required: node scripts/self-dev.mjs decide --as USR-<REVIEWER> --roles REVIEWER --work ${latest.order.WORK_ID} --decision APPROVE|REJECT`);
    pending = { GATE: "WORK_ORDER_DECISION", REF: latest.order.WORK_ID, ACTION: updated.NEXT_ACTION };
  }
  const accepted = [...evidence].reverse().find((item) => item.commit !== null);
  const next = store.commit(
    "MISSION_SYNCED",
    {
      ...state,
      CURRENT_MISSION: updated,
      PENDING_APPROVAL: pending,
      LAST_RUN: { WORK_ID: latest.order.WORK_ID, RUN_IDS: latest.runIds, WORK_STATUS: latest.order.STATUS, AT: (context.now ?? (() => new Date().toISOString()))() },
      LAST_ACCEPTED_COMMIT: accepted?.commit ? { COMMIT_ID: accepted.commit.COMMIT_ID, WORK_ID: accepted.order.WORK_ID, BRANCH: accepted.commit.BRANCH } : state.LAST_ACCEPTED_COMMIT,
      BLOCKERS: updated.STATUS === "BLOCKED" ? [`Mission blocked: ${pending?.REF ?? "see incidents"}`] : [],
    },
    { WORK_ID: latest.order.WORK_ID },
  );
  return { kind: "RESUMED", mission: updated, state: next };
}

/** NEXT_ACTION of a mission blocked by a stopped work order: only supported commands (DEC-041). */
export function blockedDecision(missionId: string): string {
  return `Human decision: inspect the evidence (${humanCommand("INCIDENTS")}), then plan a fresh work order at HEAD with ${humanCommand("REPLAN", { as: HUMAN_PLACEHOLDER, mission: missionId, reason: "..." })}; or ${humanCommand("CANCEL", { as: HUMAN_PLACEHOLDER, mission: missionId, reason: "..." })}.`;
}

const CAPABILITY_UNCHANGED = `Capability state is unchanged (NO_FALSE_DONE). ${docsDecision("CAPABILITY_STATE", "update STATUS, VERIFICATION_LEVEL and evidence")}`;

/** Human completion. Requires every linked work order to be ACCEPTED by the engine's own human decision. */
export function completeMission(context: ControllerContext, missionId: string | undefined, actor: HumanActor): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  const denied = humanCheck(context, actor, mission.MISSION_ID);
  if (denied) return denied;
  const statuses: Record<string, WorkOrder["STATUS"]> = {};
  for (const workId of mission.WORK_IDS) {
    const item = readWorkOrderEvidence(context.root, workId);
    if ("error" in item) return refuse(context, "LEDGER_TAMPERED", item.error, { missionId: mission.MISSION_ID, workId });
    statuses[workId] = item.order.STATUS;
  }
  let completed: Mission;
  const proposalPath = capabilityStateProposalPath(context.root, mission.PROJECT_ID, mission.MISSION_ID);
  try {
    completed = transitionMission(mission, "COMPLETE", {
      actor: actor.actor,
      workOrderStatuses: statuses,
      nextAction: `Capability state proposal pending: ${proposalPath}. ${docsDecision("CAPABILITY_STATE", "review the proposed STATUS, VERIFICATION_LEVEL and evidence update")}`,
    });
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const next = store.commit("MISSION_COMPLETED", {
    ...state,
    CURRENT_MISSION: null,
    LAST_COMPLETED_MISSION: { MISSION_ID: completed.MISSION_ID, CAPABILITY_ID: completed.CAPABILITY_ID, BACKLOG_ID: completed.BACKLOG_ID, STATUS: "COMPLETE", CLOSED_BY: actor.actor ?? null, AT: (context.now ?? (() => new Date().toISOString()))() },
    NEXT_RECOMMENDED_MISSION: null,
    PENDING_APPROVAL: null,
    BLOCKERS: [],
    CLOSED_MISSIONS: [...state.CLOSED_MISSIONS, completed.MISSION_ID],
  }, { MISSION_ID: completed.MISSION_ID }, { mission: completed });
  const completionEntry = store.ledger.entries().at(-1);
  writeCapabilityStateProposal(context.root, completed, { completedBy: actor.actor ?? "USR-UNKNOWN", missionCompletedSeq: completionEntry?.seq ?? 0 });
  return { kind: "RESUMED", mission: completed, state: next };
}

/** Facts gathered outside the controller (Git, attestation, sandboxed test run) for parent-level verification of a sliced mission. */
export interface ParentVerificationProbe {
  /** Resolved HEAD commit of the runtime repository. */
  readonly revision: string;
  readonly isIntegrated: (commit: string) => boolean;
  /** Attestation of `revision`: valid PASS, with the full regression suite and the security gate. */
  readonly attestation: { readonly valid: boolean; readonly fullRegression: boolean; readonly security: boolean; readonly detail: string };
  /** Test titles of the deliverable test file run at `revision`. */
  readonly deliverable: { readonly passing: readonly string[]; readonly failing: readonly string[]; readonly detail: string };
}

/** The deliverable test file of a sliced mission, which parent verification runs against the full acceptance contract. */
export function parentDeliverableTest(mission: Pick<Mission, "SLICE_PLAN">): string | undefined {
  return mission.SLICE_PLAN?.SLICES[0]?.FILES.map((file) => file.PATH).find((path) => /^tests\/[\w.-]+\.test\.ts$/.test(path));
}

/**
 * DEC-033 parent-level verification. Accepted slices prove only their own criteria; the parent passes only when, at one
 * revision that contains every accepted slice commit, the full acceptance contract, full regression, security, project
 * isolation and every human approval hold. PASS waits for human completion; FAIL blocks the mission with an incident.
 */
export function verifyParentMission(context: ControllerContext, missionId: string | undefined, probe: ParentVerificationProbe): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  const plan = mission.SLICE_PLAN;
  if (!plan) return refuse(context, "MISSION_STATE_MISMATCH", `${mission.MISSION_ID} is not sliced; parent verification applies to sliced missions only.`, { missionId: mission.MISSION_ID });
  if (mission.STATUS !== "VERIFYING") return refuse(context, "MISSION_STATE_MISMATCH", `${mission.MISSION_ID} is ${mission.STATUS}; parent verification runs only when every slice is ACCEPTED (VERIFYING). Run node scripts/bunty.mjs sync first.`, { missionId: mission.MISSION_ID });
  const checks: { NAME: string; PASSED: boolean; DETAIL: string }[] = [];
  const check = (name: string, problems: readonly string[], passed: string) => checks.push({ NAME: name, PASSED: problems.length === 0, DETAIL: problems.length === 0 ? passed : problems.join(" ") });
  const evidence = plan.SLICES.map((slice) => ({ slice, item: slice.WORK_ID ? readWorkOrderEvidence(context.root, slice.WORK_ID) : { error: `${sliceLabel(slice.INDEX)} has no work order.` } }));
  check("SLICES_ACCEPTED", evidence.flatMap(({ slice, item }) => ("error" in item ? [item.error] : item.order.STATUS !== "ACCEPTED" || !item.commit ? [`${sliceLabel(slice.INDEX)} (${item.order.WORK_ID}) is ${item.order.STATUS}.`] : [])), `${plan.SLICES.length} slices ACCEPTED.`);
  check("SLICES_INTEGRATED", evidence.flatMap(({ slice, item }) => ("error" in item || !item.commit ? [] : probe.isIntegrated(item.commit.COMMIT_ID) ? [] : [`${sliceLabel(slice.INDEX)} commit ${item.commit.COMMIT_ID} is not merged into ${probe.revision}.`])), `Every accepted slice commit is an ancestor of ${probe.revision}.`);
  const coverage: string[] = [];
  for (const id of plan.ACCEPTANCE_IDS) {
    const matches = probe.deliverable.passing.filter((title) => acceptanceIdTokens(title).includes(id));
    if (matches.length !== 1) coverage.push(`${id}: ${matches.length} passing tests (exactly 1 required).`);
  }
  if (probe.deliverable.failing.length > 0) coverage.push(`${probe.deliverable.failing.length} deliverable test(s) failed: ${probe.deliverable.failing.slice(0, 3).join("; ")}.`);
  check("ACCEPTANCE_CONTRACT", coverage, `${plan.ACCEPTANCE_IDS[0]}..${plan.ACCEPTANCE_IDS.at(-1)} each satisfied by exactly one passing test (${probe.deliverable.detail}).`);
  check("FULL_REGRESSION", probe.attestation.valid && probe.attestation.fullRegression ? [] : [`Full regression is not attested at ${probe.revision}: ${probe.attestation.detail}`], `Valid PASS attestation at ${probe.revision}.`);
  check("SECURITY", probe.attestation.valid && probe.attestation.security ? [] : [`The security gate is not attested at ${probe.revision}: ${probe.attestation.detail}`], "Security gate PASS in the attestation.");
  const files = plan.SLICES[0]!.FILES.map((file) => file.PATH);
  check("PROJECT_ISOLATION", evidence.flatMap(({ slice, item }) => {
    if ("error" in item) return [];
    const problems: string[] = [];
    if (item.order.PROJECT_ID !== mission.RUNTIME_PROJECT_ID) problems.push(`${item.order.WORK_ID} targets ${item.order.PROJECT_ID}, not ${mission.RUNTIME_PROJECT_ID}.`);
    if (item.order.MISSION_ID !== mission.MISSION_ID || item.order.SLICE?.SLICE_ID !== slice.SLICE_ID) problems.push(`${item.order.WORK_ID} does not carry the provenance of ${sliceLabel(slice.INDEX)}.`);
    const beyond = item.order.ALLOWED_SCOPE.filter((path) => !files.includes(path));
    if (beyond.length > 0) problems.push(`${item.order.WORK_ID} scope widened beyond the slice files: ${beyond.join(", ")}.`);
    return problems;
  }), `Every slice stayed in ${mission.RUNTIME_PROJECT_ID} within ${files.join(", ")}.`);
  check("HUMAN_APPROVALS", [
    ...(/^USR-/.test(mission.APPROVED_BY ?? "") ? [] : ["The mission has no human approval."]),
    ...evidence.flatMap(({ slice, item }) => ("error" in item ? [] : /^USR-/.test(item.approver ?? "") && /^USR-/.test(item.order.REQUESTER) ? [] : [`${sliceLabel(slice.INDEX)} (${item.order.WORK_ID}) lacks a human request or decision.`])),
  ], `Mission approved by ${mission.APPROVED_BY}; every slice requested and accepted by a human.`);
  const passed = checks.every((item) => item.PASSED);
  const now = (context.now ?? (() => new Date().toISOString()))();
  const verification: ParentVerification = { STATUS: passed ? "PASS" : "FAIL", REVISION: probe.revision, SLICE_WORK_IDS: plan.SLICES.flatMap((slice) => (slice.WORK_ID ? [slice.WORK_ID] : [])), CHECKS: checks, AT: now };
  let updated: Mission = { ...mission, SLICE_PLAN: { ...plan, PARENT_VERIFICATION: verification } };
  let pending: MissionState["PENDING_APPROVAL"];
  if (passed) {
    const action = missionCompletionAction(mission.MISSION_ID);
    updated = stepTo(updated, ["VERIFYING", "REVIEW", "HUMAN_APPROVAL"], action);
    pending = { GATE: "MISSION_COMPLETION", REF: mission.MISSION_ID, ACTION: action };
  } else {
    const failed = checks.filter((item) => !item.PASSED);
    const record = buildFailureRecord({
      projectId: mission.PROJECT_ID,
      sourceKey: `MISSION:${mission.MISSION_ID}:PARENT_VERIFICATION:${probe.revision}`,
      code: "TEST_FAILED",
      summary: `Parent verification of ${mission.MISSION_ID} failed at ${probe.revision}: ${failed.map((item) => `${item.NAME} (${item.DETAIL})`).join("; ")}`,
      evidence: [`artifacts/phase5/${mission.PROJECT_ID}/missions.jsonl`],
      missionId: mission.MISSION_ID,
      nextAction: `Human decision: inspect the failed parent checks (${humanCommand("STATUS")}), fix the cause, then re-run parent verification at HEAD with ${humanCommand("VERIFY", { as: HUMAN_PLACEHOLDER, mission: mission.MISSION_ID })}; or ${humanCommand("CANCEL", { as: HUMAN_PLACEHOLDER, mission: mission.MISSION_ID, reason: "..." })}. Accepted slices do not make the parent COMPLETE.`,
    });
    new IncidentRegistry(context.root, mission.PROJECT_ID, context.now).record(incidentEntry(record, record.SUMMARY));
    updated = stepTo({ ...updated, INCIDENT_IDS: mission.INCIDENT_IDS.includes(record.INCIDENT_ID) ? mission.INCIDENT_IDS : [...mission.INCIDENT_IDS, record.INCIDENT_ID] }, ["BLOCKED"], record.NEXT_ACTION);
    pending = { GATE: "BLOCKED_MISSION_DECISION", REF: record.INCIDENT_ID, ACTION: record.NEXT_ACTION };
  }
  const issues = validateMission(updated);
  if (issues.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `Parent verification produced an invalid mission: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });
  const next = store.commit("PARENT_VERIFIED", { ...state, CURRENT_MISSION: updated, PENDING_APPROVAL: pending, BLOCKERS: passed ? [] : [`Mission blocked: ${pending.REF}`] }, {}, { verification, modelCalls: 0 });
  return { kind: "RESUMED", mission: updated, state: next };
}

export function cancelMission(context: ControllerContext, missionId: string | undefined, actor: HumanActor, reason: string): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  const denied = humanCheck(context, actor, mission.MISSION_ID);
  if (denied) return denied;
  const running = activeWorkIds(mission).flatMap((workId) => {
    const pid = activeRunHolder(context.root, workId);
    return pid === null ? [] : [`${workId} (process ${pid})`];
  });
  if (running.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `Cancel refused while a work order is running: ${running.join(", ")}. Wait for the run to stop, then cancel.`, { missionId: mission.MISSION_ID });
  let cancelled: Mission;
  try {
    cancelled = transitionMission(mission, "CANCELLED", { actor: actor.actor, nextAction: `${CAPABILITY_UNCHANGED} Cancelled: ${reason || "no reason given"}` });
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const next = store.commit("MISSION_CANCELLED", {
    ...state,
    CURRENT_MISSION: null,
    LAST_COMPLETED_MISSION: { MISSION_ID: cancelled.MISSION_ID, CAPABILITY_ID: cancelled.CAPABILITY_ID, BACKLOG_ID: cancelled.BACKLOG_ID, STATUS: "CANCELLED", CLOSED_BY: actor.actor ?? null, AT: (context.now ?? (() => new Date().toISOString()))() },
    NEXT_RECOMMENDED_MISSION: null,
    PENDING_APPROVAL: null,
    BLOCKERS: [],
    CLOSED_MISSIONS: [...state.CLOSED_MISSIONS, cancelled.MISSION_ID],
  }, { MISSION_ID: cancelled.MISSION_ID }, { mission: cancelled, reason });
  return { kind: "RESUMED", mission: cancelled, state: next };
}

/** Why the blocked mission's slice cannot be retried, or the facts the SLICE_RETRY decision records. */
export function sliceRetryEligibility(root: string, mission: Mission): { readonly workId: BuntyId<"WORK">; readonly sliceId: BuntyId<"SLC">; readonly haltCode: string; readonly remediation: HarnessRemediation; readonly modelCalls: number; readonly costUsd: number; readonly anySliceAccepted: boolean } | { readonly reason: string } {
  if (mission.STATUS !== "BLOCKED") return { reason: `Mission ${mission.MISSION_ID} is ${mission.STATUS}, not BLOCKED.` };
  const plan = mission.SLICE_PLAN;
  if (!plan) return { reason: `Mission ${mission.MISSION_ID} is not sliced; a slice retry does not apply (${humanCommand("REPLAN")} or ${humanCommand("CANCEL")}).` };
  const stateOf = workStateOf(root);
  const slice = plan.SLICES.find((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status !== "ACCEPTED");
  if (!slice?.WORK_ID) return { reason: "No linked slice work order stopped the mission." };
  const evidence = readWorkOrderEvidence(root, slice.WORK_ID);
  if ("error" in evidence) return { reason: evidence.error };
  if (evidence.order.STATUS !== "HUMAN_REVIEW_REQUIRED") return { reason: `${slice.WORK_ID} is ${evidence.order.STATUS}, not a stopped work order.` };
  const entries = readLedger(ledgerPath(root, slice.WORK_ID));
  if (entries.some((entry) => entry.event === "PATCH_REFUSED" && (((entry.data as { status?: string }).status === "REJECTED_SECRET_CONTENT") || ((entry.data as { redactions?: readonly string[] }).redactions ?? []).length > 0))) return { reason: `${slice.WORK_ID} refused secret content; that is a security event, never a harness retry.` };
  let remediations: readonly HarnessRemediation[];
  try {
    remediations = loadHarnessRemediations(root);
  } catch (error) {
    return { reason: (error as Error).message };
  }
  const remediation = remediationFor(remediations, slice.WORK_ID, evidence.haltCode);
  if (typeof remediation === "string") return { reason: remediation };
  if (plan.SUPERSEDED_WORK.some((item) => item.DECISION === "DEC-035" && item.SLICE_ID === slice.SLICE_ID && item.REMEDIATION_ID === remediation.REMEDIATION_ID)) return { reason: `${slice.SLICE_ID} was already retried once for ${remediation.REMEDIATION_ID}.` };
  const usage = entries.filter((entry) => entry.event === "USAGE_RECORDED").map((entry) => entry.data as { modelCalls?: number; costUsd?: number });
  return {
    workId: slice.WORK_ID,
    sliceId: slice.SLICE_ID,
    haltCode: evidence.haltCode!,
    remediation,
    modelCalls: usage.reduce((sum, item) => sum + (item.modelCalls ?? 0), 0),
    costUsd: usage.reduce((sum, item) => sum + (item.costUsd ?? 0), 0),
    anySliceAccepted: plan.SLICES.some((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status === "ACCEPTED"),
  };
}

/**
 * DEC-035 SLICE_RETRY. A human (the autopilot's `--as USR`) replaces a slice work order that a registered, remediated
 * harness defect stopped. The old work order, its ledger and its incident stay untouched as history; approval, scope,
 * acceptance criteria and the slice plan are kept. Nothing is planned or run here.
 */
export function retryBlockedSlice(context: ControllerContext, missionId: string | undefined, actor: HumanActor): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  const denied = humanCheck(context, actor, mission.MISSION_ID);
  if (denied) return denied;
  const eligible = sliceRetryEligibility(context.root, mission);
  if ("reason" in eligible) return refuse(context, "MISSION_STATE_MISMATCH", `SLICE_RETRY refused: ${eligible.reason}`, { missionId: mission.MISSION_ID });
  const record = buildFailureRecord({
    projectId: mission.PROJECT_ID,
    sourceKey: `MISSION:${mission.MISSION_ID}:${eligible.workId}:SLICE_RETRY:${eligible.remediation.REMEDIATION_ID}`,
    code: eligible.haltCode,
    summary: `${eligible.workId} stopped at HUMAN_REVIEW_REQUIRED on a harness defect (${eligible.haltCode}) after ${eligible.modelCalls} model calls ($${eligible.costUsd.toFixed(4)}); remediated by ${eligible.remediation.REMEDIATION_ID} (${eligible.remediation.DECISION}).`,
    evidence: [`artifacts/self-dev/${eligible.workId}/ledger.jsonl`, HARNESS_REMEDIATIONS_PATH],
    missionId: mission.MISSION_ID,
    workId: eligible.workId,
    rootCauseStatus: "PROVEN",
    nextAction: `Historical: ${eligible.workId} is replaced by a new work order for ${eligible.sliceId} (SLICE_RETRY by ${actor.actor}). It is never re-run and never counted as ACCEPTED.`,
  });
  new IncidentRegistry(context.root, mission.PROJECT_ID, context.now).record(incidentEntry(record, record.SUMMARY));
  const retried: HarnessRetriedWork = {
    WORK_ID: eligible.workId,
    STATUS: "HUMAN_REVIEW_REQUIRED",
    HALT: eligible.haltCode,
    REASON: eligible.remediation.SUMMARY,
    MODEL_CALLS: eligible.modelCalls,
    COST_USD: Number(eligible.costUsd.toFixed(6)),
    SLICE_ID: eligible.sliceId,
    INCIDENT_ID: record.INCIDENT_ID,
    REMEDIATION_ID: eligible.remediation.REMEDIATION_ID,
    RETRIED_BY: actor.actor as BuntyId<"USR">,
    DECISION: "DEC-035",
  };
  const nextAction = `Plan a new work order for ${eligible.sliceId}: node scripts/bunty.mjs autopilot --as USR-<HUMAN>`;
  let resumed: Mission;
  try {
    resumed = retrySliceAfterHarnessDefect(mission, retried, { actor: actor.actor, anySliceAccepted: eligible.anySliceAccepted, nextAction });
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const issues = validateMission(resumed);
  if (issues.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `SLICE_RETRY refused by the mission contract: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });
  const next = store.commit(
    "SLICE_RETRY_RECORDED",
    { ...state, CURRENT_MISSION: resumed, PENDING_APPROVAL: { GATE: "WORK_ORDER_DRAFT", REF: mission.MISSION_ID, ACTION: nextAction }, BLOCKERS: [] },
    { WORK_ID: eligible.workId },
    { decision: "DEC-035", humanDecision: "SLICE_RETRY", decidedBy: actor.actor, remediation: eligible.remediation.REMEDIATION_ID, superseded: retried, approvalKept: mission.APPROVED_BY, scopeHash: mission.SCOPE_HASH, modelCalls: 0 },
  );
  return { kind: "RESUMED", mission: resumed, state: next };
}

/**
 * A recorded environment recovery whose re-verification has not run yet: the work order's ledger holds fewer recoveries
 * that reached verification. A recovery stopped by the resource preflight before verifying stays pending.
 */
export function pendingEnvironmentRecovery(root: string, mission: Pick<Mission, "ENVIRONMENT_RECOVERIES">): EnvironmentRecovery | undefined {
  const recoveries = mission.ENVIRONMENT_RECOVERIES ?? [];
  const latest = recoveries.at(-1);
  if (!latest) return undefined;
  const recorded = recoveries.filter((item) => item.WORK_ID === latest.WORK_ID).length;
  return workOrderCounters(readLedger(ledgerPath(root, latest.WORK_ID))).ENVIRONMENT_RECOVERY_COUNT < recorded ? latest : undefined;
}

export interface EnvironmentRecoveryFacts {
  readonly workId: BuntyId<"WORK">;
  readonly sliceId: BuntyId<"SLC"> | null;
  readonly patchId: string;
  readonly code: string;
  readonly remediationId: string | null;
  readonly priorIncidentId: BuntyId<"INC"> | null;
  readonly recoveriesUsed: number;
  readonly anySliceAccepted: boolean;
}

/**
 * Why the blocked mission's work order cannot be re-verified, or the facts an ENVIRONMENT_RECOVERY records (DEC-036).
 * `exhausted` marks a work order that already used every environment recovery: a human decides from there.
 */
export function environmentRecoveryEligibility(root: string, mission: Mission): EnvironmentRecoveryFacts | { readonly reason: string; readonly exhausted?: true } {
  if (mission.STATUS !== "BLOCKED") return { reason: `Mission ${mission.MISSION_ID} is ${mission.STATUS}, not BLOCKED.` };
  const stateOf = workStateOf(root);
  const slice = mission.SLICE_PLAN?.SLICES.find((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status !== "ACCEPTED");
  const workId = mission.SLICE_PLAN ? slice?.WORK_ID : activeWorkIds(mission).at(-1);
  if (!workId) return { reason: "No linked work order stopped the mission." };
  const evidence = readWorkOrderEvidence(root, workId);
  if ("error" in evidence) return { reason: evidence.error };
  const project = engineeringProjects(root).find((item) => item.id === evidence.order.PROJECT_ID);
  if (!project) return { reason: `${evidence.order.PROJECT_ID} is not a registered engineering project.` };
  let remediations: readonly HarnessRemediation[];
  try {
    remediations = reverifyRemediations(loadHarnessRemediations(root), root);
  } catch (error) {
    return { reason: (error as Error).message };
  }
  const entries = readLedger(ledgerPath(root, workId));
  const candidate = preservedCandidateFor({ workId, status: evidence.order.STATUS, entries, remediations, commandTimeoutMs: project.profile.commandTimeoutMs });
  if ("reason" in candidate) return candidate;
  const sameRecovery = (mission.ENVIRONMENT_RECOVERIES ?? []).filter((item) => item.WORK_ID === workId && item.CODE === candidate.code && (item.REMEDIATION_ID ?? null) === (candidate.remediationId ?? null)).length;
  const used = Math.max(sameRecovery, environmentRecoveryCountFor(entries, candidate.code, candidate.remediationId));
  if (used >= MAX_MISSION_ENVIRONMENT_RECOVERIES) return { reason: `${workId} already used ${used} of ${MAX_MISSION_ENVIRONMENT_RECOVERIES} environment recoveries; a human decides.`, exhausted: true };
  const priorIncidentId = (candidate.priorIncidentId as BuntyId<"INC"> | undefined) ?? mission.INCIDENT_IDS.at(-1) ?? null;
  return {
    workId,
    sliceId: slice?.SLICE_ID ?? null,
    patchId: candidate.changePackage.PATCH_ID,
    code: candidate.code,
    remediationId: candidate.remediationId ?? null,
    priorIncidentId,
    recoveriesUsed: used,
    anySliceAccepted: mission.SLICE_PLAN?.SLICES.some((item) => item.WORK_ID !== undefined && stateOf(item.WORK_ID)?.status === "ACCEPTED") ?? false,
  };
}

/**
 * DEC-036 ENVIRONMENT_RECOVERY. A human (the autopilot's `--as USR`) resumes a mission whose work order was stopped by the
 * environment, not by the change. A new PROVEN incident links to the historical one; the historical incident, the work
 * order, its ledger and its patch are untouched. Nothing is run here: the next step re-verifies the same patch.
 */
export function recordEnvironmentRecovery(context: ControllerContext, missionId: string | undefined, actor: HumanActor): ControllerOutcome {
  const loaded = currentMission(context, missionId);
  if ("refused" in loaded) return loaded.refused;
  const { store, state, mission } = loaded;
  const denied = humanCheck(context, actor, mission.MISSION_ID);
  if (denied) return denied;
  const eligible = environmentRecoveryEligibility(context.root, mission);
  if ("reason" in eligible) return refuse(context, "MISSION_STATE_MISMATCH", `ENVIRONMENT_RECOVERY refused: ${eligible.reason}`, { missionId: mission.MISSION_ID });
  const registry = new IncidentRegistry(context.root, mission.PROJECT_ID, context.now);
  const prior = eligible.priorIncidentId ? registry.failures().filter((item) => item.INCIDENT_ID === eligible.priorIncidentId).map((item) => item.ERROR_ID) : [];
  const record = buildFailureRecord({
    projectId: mission.PROJECT_ID,
    sourceKey: `MISSION:${mission.MISSION_ID}:${eligible.workId}:ENVIRONMENT_RECOVERY:${eligible.recoveriesUsed + 1}`,
    code: eligible.code,
    summary: `${eligible.workId} verification of ${eligible.patchId} did not execute (${eligible.code}); the environment interrupted it, the change did not fail. The same patch is re-verified with no model call${eligible.priorIncidentId ? `; ${eligible.priorIncidentId} stays historical evidence` : ""}.`,
    evidence: [`artifacts/self-dev/${eligible.workId}/ledger.jsonl`, ...(eligible.remediationId ? [HARNESS_REMEDIATIONS_PATH] : [])],
    missionId: mission.MISSION_ID,
    workId: eligible.workId,
    rootCauseStatus: "PROVEN",
    relatedFailures: prior,
    ...(eligible.remediationId ? { remediationId: eligible.remediationId } : {}),
    nextAction: `Re-verify ${eligible.patchId} of ${eligible.workId} (ENVIRONMENT_RECOVERY by ${actor.actor}); no model call unless the verified result proves a repairable defect.`,
  });
  registry.record(incidentEntry(record, record.SUMMARY));
  const recovery: EnvironmentRecovery = {
    WORK_ID: eligible.workId,
    PATCH_ID: eligible.patchId,
    CODE: eligible.code,
    INCIDENT_ID: record.INCIDENT_ID,
    ...(eligible.priorIncidentId ? { PRIOR_INCIDENT_ID: eligible.priorIncidentId } : {}),
    ...(eligible.remediationId ? { REMEDIATION_ID: eligible.remediationId } : {}),
    RECOVERED_BY: actor.actor as BuntyId<"USR">,
    DECISION: "DEC-036",
  };
  const nextAction = `Re-verify the preserved candidate ${eligible.patchId} of ${eligible.workId} (no model call): ${humanCommand("AUTOPILOT", { as: "USR-<HUMAN>", project: mission.PROJECT_ID })}`;
  let resumed: Mission;
  try {
    resumed = resumeAfterEnvironmentInterruption(mission, recovery, { actor: actor.actor, anySliceAccepted: eligible.anySliceAccepted, nextAction });
  } catch (error) {
    return refuse(context, "MISSION_STATE_MISMATCH", (error as Error).message, { missionId: mission.MISSION_ID });
  }
  const issues = validateMission(resumed);
  if (issues.length > 0) return refuse(context, "MISSION_STATE_MISMATCH", `ENVIRONMENT_RECOVERY refused by the mission contract: ${issues.join(" ")}`, { missionId: mission.MISSION_ID });
  const next = store.commit(
    "ENVIRONMENT_RECOVERY_RECORDED",
    { ...state, CURRENT_MISSION: resumed, PENDING_APPROVAL: { GATE: "WORK_ORDER_RUN", REF: eligible.workId, ACTION: nextAction }, BLOCKERS: [] },
    { WORK_ID: eligible.workId },
    { decision: "DEC-036", humanDecision: "ENVIRONMENT_RECOVERY", decidedBy: actor.actor, recovery, approvalKept: mission.APPROVED_BY, scopeHash: mission.SCOPE_HASH, modelCalls: 0 },
  );
  return { kind: "RESUMED", mission: resumed, state: next };
}

export function missionStatus(context: ControllerContext): ControllerOutcome {
  const opened = openStore(context);
  if ("refused" in opened) return opened.refused;
  if (opened.state.CURRENT_MISSION) return { kind: "RESUMED", mission: opened.state.CURRENT_MISSION, state: opened.state };
  return { kind: "NONE", state: opened.state, selection: null, message: "No current mission. Run: node scripts/bunty.mjs continue" };
}

/** The mission card shown before any execution. Always ends with APPROVAL_REQUIRED: YES. */
export function formatMissionCard(mission: Mission, capability: { readonly STATUS: string; readonly VERIFICATION_LEVEL: string } | undefined): string[] {
  return [
    `MISSION_ID: ${mission.MISSION_ID}`,
    `STATUS: ${mission.STATUS}`,
    `PROJECT_ID: ${mission.PROJECT_ID} (runtime ${mission.RUNTIME_PROJECT_ID})`,
    `CAPABILITY_ID: ${mission.CAPABILITY_ID} (backlog ${mission.BACKLOG_ID})`,
    `CAPABILITY_STATE: ${capability ? capabilityDoneLabel(capability) : "UNKNOWN (not in registry)"}`,
    `GOAL: ${mission.GOAL}`,
    `WHY_SELECTED: ${mission.WHY}`,
    `PRIORITY: ${mission.PRIORITY}`,
    `DEPENDENCIES: ${mission.DEPENDENCIES.length > 0 ? mission.DEPENDENCIES.join(", ") : "none"}`,
    `RISK: ${mission.RISK.LEVEL}${mission.RISK.RISK_REFS.length > 0 ? ` (${mission.RISK.RISK_REFS.join(", ")})` : ""}`,
    `MODEL_POLICY: ${mission.MODEL_POLICY.route}, max ${mission.MODEL_POLICY.maxModelCalls} model calls per work order; no model call is made by CONTINUE`,
    `EXPECTED_SCOPE: ${mission.EXPECTED_SCOPE.join(", ") || "none mapped"}`,
    `ESTIMATED_COST: ceiling $${mission.COST_BUDGET.maxCostUsd.toFixed(2)} and ${mission.MODEL_POLICY.maxModelCalls} model calls per work order (budget ceiling, not a forecast)`,
    `EXECUTION_PATH: ${mission.EXECUTION_PATH === "SELF_DEV_ENGINE" ? "SELF_DEV_ENGINE (scripts/self-dev.mjs plan -> run -> decide)" : "NEEDS_APPROVED_SCOPE_CHANGE (the certified engine may not change these paths today; see P5-011)"}`,
    `WORK_IDS: ${mission.WORK_IDS.join(", ") || "none"}`,
    ...(mission.SLICE_PLAN
      ? [
          `SLICE_PLAN: ${mission.SLICE_PLAN.SLICES.length} slices (DEC-033); parent verification ${mission.SLICE_PLAN.PARENT_VERIFICATION?.STATUS ?? "PENDING"}`,
          ...mission.SLICE_PLAN.SLICES.map((slice) => `  ${sliceLabel(slice.INDEX)}: ${slice.ACCEPTANCE_IDS[0]}..${slice.ACCEPTANCE_IDS.at(-1)} ${slice.WORK_ID ?? "not linked"}${slice.DEPENDS_ON ? ` (after ${sliceLabel(slice.INDEX - 1)} ACCEPTED)` : ""}`),
          ...mission.SLICE_PLAN.SUPERSEDED_WORK.map((item) => `  SUPERSEDED: ${item.WORK_ID} ${item.STATUS} ${item.HALT} (${item.MODEL_CALLS} model calls) - historical, never retried`),
        ]
      : []),
    `NEXT_ACTION: ${mission.NEXT_ACTION}`,
    "APPROVAL_REQUIRED: YES",
  ];
}

export function formatFailure(failure: FailureReport): string[] {
  return [
    `ERROR_ID: ${failure.ERROR_ID}`,
    `INCIDENT_ID: ${failure.INCIDENT_ID}`,
    `MISSION_ID: ${failure.MISSION_ID ?? "none"}`,
    `WORK_ID: ${failure.WORK_ID ?? "none"}`,
    `PROJECT_ID: ${failure.PROJECT_ID}`,
    `CLASS: ${failure.CLASS}`,
    `EVIDENCE: ${failure.EVIDENCE.join(", ")}`,
    `RETRY_SAFE: ${failure.RETRY_SAFE ? "YES" : "NO"}`,
    `HUMAN_REQUIRED: ${failure.HUMAN_REQUIRED ? "YES" : "NO"}`,
    `NEXT_ACTION: ${failure.NEXT_ACTION}`,
  ];
}
