import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createBuntyId, type BuntyId } from "../../../../../packages/contracts/src/ids.js";
import { ledgerPath, onTornTailRecovered, readLedger } from "../../audit-ledger.js";
import { workOrderRunFacts } from "../../run-facts.js";
import type { SelfDevInput } from "../../cli-input.js";
import type { AttemptDisposition } from "../../repair-gate.js";
import { recordInterruptedRun, runInterruption } from "../../run-state.js";
import type { WorkOrder, WorkOrderStatus } from "../../work-order.js";
import {
  continueMission,
  environmentRecoveryEligibility,
  findMissionWorkOrders,
  linkMissionWork,
  pendingEnvironmentRecovery,
  recordEnvironmentRecovery,
  refuse,
  retryBlockedSlice,
  sliceRetryEligibility,
  syncMission,
  verifyParentMission,
  workStateOf,
  type ControllerContext,
  type ControllerOutcome,
  type HumanActor,
  type ParentVerificationProbe,
} from "../continue-controller.js";
import { activeWorkIds, parentVerified, type Mission } from "../mission-contract.js";
import { explainInvalidNextAction, missionCompletionAction } from "../next-action-validator.js";
import { HUMAN_PLACEHOLDER, docsDecision, humanCommand } from "../human-actions.js";
import { blockedMissionAction } from "../mission-replan.js";
import { refuseProposalAtGate, type ProposalGateResult } from "../proposal-gate.js";
import type { ProcessProbe } from "../../process-identity.js";
import { acquireProjectLease, type LeaseRecord, type ProjectLease } from "./project-lease.js";
import { sliceLabel, sliceProgress, type SliceProgress } from "../mission-slicer.js";
import type { MissionState } from "../mission-store.js";
import { prepareMissionWorkOrder } from "../work-order-compiler.js";
import { CheckpointError, CheckpointStore, type AutopilotCheckpoint, type AutopilotIncidentRef, type AutopilotStage } from "./checkpoint.js";
import { assessFeasibility, candidateFromInput, gatherFeasibilityFacts, type AttestationFact, type FeasibilityCandidate, type FeasibilityResult, type ResourceFact } from "./feasibility.js";
import { operatorMessages as say } from "./operator-messages.js";
import { derivedStaleness, stateDivergences } from "./state-consistency.js";
import { DEFAULT_RETRY_BUDGET, codeForError, decideRetry, knownIdenticalFailure, recordAutopilotFailure, recoveryFor, type RetryBudget } from "./recovery.js";
import { verificationExtensionFor } from "../../verification-extension.js";

const mergeAction = (workId: string) => `Merge the accepted ${workId} with ${humanCommand("MERGE", { as: HUMAN_PLACEHOLDER, work: workId })}, then ${humanCommand("AUTOPILOT", { as: HUMAN_PLACEHOLDER })}`;

/**
 * Autonomous run controller (CAP-OPS-AUTO-001, DEC-034). One command drives the certified Phase 4/5 components:
 * resume or select the mission, slice it, preflight it, refresh the baseline attestation, plan, link and run each slice
 * through the certified self-development engine, synchronise, move to the next slice and run parent verification.
 * It stops only at a human gate or an unsafe failure. It never approves, decides, merges or completes anything, and it
 * never calls a model itself: engine operations arrive through AutopilotOps.
 */
export const AUTOPILOT_PROJECT = "PRJ-BUNTY";
export const AUTOPILOT_RUN_COMMAND = "node scripts/bunty.mjs autopilot --as USR-<YOU> --project PRJ-BUNTY";

export interface AttestResult {
  readonly status: "PASS" | "FAIL" | "ENVIRONMENT_RESOURCE_BLOCKED";
  readonly attestationId?: string;
  readonly failures: readonly string[];
}

export interface PlanResult {
  readonly workId: string;
  readonly valid: boolean;
  readonly issues: readonly string[];
}

export interface RunResult {
  readonly status: WorkOrderStatus;
  readonly stopReason: string;
  readonly modelCalls: number;
  readonly environmentBlocked: boolean;
  /** DEC-035 classification of the attempt that stopped the run without a proposal. */
  readonly disposition?: AttemptDisposition;
}

/** The engine boundary: the only side effects beyond the mission store. Real implementation: services/self-development/src/engine-ops.ts. */
export interface AutopilotOps {
  revision(): Promise<string>;
  closure(): Promise<ReadonlyMap<string, string> | undefined>;
  isIntegrated(): Promise<(commit: string) => boolean>;
  resources(stage: string): Promise<ResourceFact>;
  attestation(): Promise<AttestationFact>;
  attest(): Promise<AttestResult>;
  plan(input: SelfDevInput): Promise<PlanResult>;
  run(workId: string): Promise<RunResult>;
  /** DEC-036: verifies the preserved candidate of an environment-interrupted work order again; no new patch, no model call. */
  reverify(workId: string): Promise<RunResult>;
  /** DEC-037: replays the PROPOSED candidate onto the current HEAD and verifies it again; same patch, no model call. */
  replay(workId: string): Promise<RunResult>;
  probeParent(mission: Mission): Promise<ParentVerificationProbe>;
  /** DEC-038: whether an accepted commit exists in the runtime repository (STATE_CONSISTENCY). */
  commitExists?(commit: string): Promise<boolean>;
  /** DEC-041: validates a PROPOSED candidate against its ledger, HEAD and scope before a human sees it. */
  validateProposal?(workId: string, head: string): Promise<ProposalGateResult>;
  /** DEC-041: removes orphaned worktrees, run branches and temp files while the lease is held; returns a one-line summary. */
  sweep?(): Promise<string>;
  /** DEC-041 STATE_CONSISTENCY: the commit a local branch points at (null when absent), in the runtime repository. */
  branchHead?(branch: string): Promise<string | null>;
  /** DEC-041 STATE_CONSISTENCY: whether a commit is in the history of the runtime repository's HEAD. */
  inHistory?(commit: string): Promise<boolean>;
}

export interface AutopilotContext {
  readonly root: string;
  readonly projectId?: string;
  readonly now?: () => string;
  /** Logical environment ID (BUNTY_ENVIRONMENT_ID); never a host name. */
  readonly environmentId?: string;
}

export interface AutopilotOptions {
  readonly actor: HumanActor;
  readonly maxSteps?: number;
  readonly budget?: RetryBudget;
  /** Process identity used for the project lease (tests inject one); defaults to the operating system. */
  readonly leaseProbe?: ProcessProbe;
}

export type AutopilotOutcome = "HUMAN_GATE" | "WAITING" | "BLOCKED" | "ENVIRONMENT_BLOCKED" | "IDLE";
export type AutopilotGate = "MISSION_APPROVAL" | "WORK_ORDER_RUN" | "WORK_ORDER_DECISION" | "MERGE" | "MISSION_COMPLETION" | "HUMAN_DECISION" | "PROTECTED_SCOPE" | "POLICY" | "FAILURE_REVIEW" | "SECURITY_REVIEW";

export interface AutopilotResult {
  readonly outcome: AutopilotOutcome;
  readonly gate: AutopilotGate | null;
  /** Human-readable narration, in order. */
  readonly messages: readonly string[];
  /** Technical evidence: IDs and references, for logs. */
  readonly evidence: readonly string[];
  /** Internal operation trace (PREPARE, ATTEST, PLAN, LINK, RUN, SYNC, PARENT_VERIFY). */
  readonly actions: readonly string[];
  readonly checkpoint: AutopilotCheckpoint | null;
  readonly incident: AutopilotIncidentRef | null;
  readonly nextAction: string;
  readonly modelCalls: number;
  /** 0: a gate, wait or idle; 2: a human is required to resolve a failure; 3: environment blocked. */
  readonly exitCode: 0 | 2 | 3;
}

interface Stop {
  readonly outcome: AutopilotOutcome;
  readonly gate: AutopilotGate | null;
  readonly stage: AutopilotStage;
  readonly nextAction: string;
  readonly incident?: AutopilotIncidentRef;
}

type StepResult = Stop | "CONTINUE";

/** Attestation issues a fresh attestation repairs without changing code; anything else stops for a human. */
const REFRESHABLE_ATTESTATION_CODES: readonly string[] = ["ATTESTATION_MISSING", "REVISION_MISMATCH", "TREE_MISMATCH", "MANIFEST_MISMATCH", "PACKAGE_JSON_MISMATCH", "PACKAGE_LOCK_MISMATCH", "ISOLATION_MISMATCH", "IMAGE_MISMATCH", "NODE_VERSION_MISMATCH"];
const LIVE_WORK: readonly WorkOrderStatus[] = ["DRAFT", "READY", "RUNNING", "PROPOSED", "ACCEPTED"];
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** A run that reached the executor but never recorded a result (read-only; see recordInterruptedRun). */
export function interruptedRun(root: string, workId: string): boolean {
  if (!/^WORK-[A-Z0-9]{10,}$/.test(workId)) return false;
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  if (!existsSync(file)) return false;
  const status = (JSON.parse(readFileSync(file, "utf8")) as WorkOrder).STATUS;
  return runInterruption(status, readLedger(ledgerPath(root, workId as BuntyId<"WORK">))).kind !== "NONE";
}

class AutopilotRun {
  readonly messages: string[] = [];
  readonly evidence: string[] = [];
  readonly actions: string[] = [];
  modelCalls = 0;
  /** Set by a SLICE_RETRY: the replacement work order is planned and linked, then the run stops before executing it. */
  private stopBeforeRun = false;
  /** Set once this run re-verified a preserved candidate; a second interruption in the same run stops instead of looping. */
  private environmentRecovered = false;
  /** Set once this run replayed a stale proposal (DEC-037); a proposal still stale afterwards stops for a human. */
  private staleReplayed = false;
  private lastIncident: AutopilotIncidentRef | undefined;

  constructor(
    private readonly root: string,
    private readonly projectId: BuntyId<"PRJ">,
    private readonly ops: AutopilotOps,
    private readonly actor: HumanActor,
    private readonly store: CheckpointStore,
    public checkpoint: AutopilotCheckpoint,
    private readonly budget: RetryBudget,
    private readonly now: () => string,
  ) {}

  private get mctx(): ControllerContext {
    return { root: this.root, projectId: this.projectId, now: this.now };
  }

  say(message: string): void {
    if (this.messages.at(-1) !== message) this.messages.push(message);
  }

  stage(stage: AutopilotStage, patch: Partial<AutopilotCheckpoint> = {}, event = `STAGE_${stage}`): void {
    const previous = this.checkpoint.CURRENT_STAGE;
    this.checkpoint = this.store.commit(event, { ...this.checkpoint, ...patch, CURRENT_STAGE: stage, LAST_SUCCESSFUL_STAGE: previous === stage ? this.checkpoint.LAST_SUCCESSFUL_STAGE : previous });
  }

  private syncFromState(state: MissionState | undefined): Partial<AutopilotCheckpoint> {
    if (!state) return {};
    return {
      PENDING_APPROVAL: state.PENDING_APPROVAL ? { GATE: state.PENDING_APPROVAL.GATE, REF: state.PENDING_APPROVAL.REF, ACTION: state.PENDING_APPROVAL.ACTION } : null,
      LAST_ACCEPTED_COMMIT: state.LAST_ACCEPTED_COMMIT?.COMMIT_ID ?? this.checkpoint.LAST_ACCEPTED_COMMIT,
      BLOCKERS: [...state.BLOCKERS],
    };
  }

  private stop(outcome: AutopilotOutcome, gate: AutopilotGate | null, nextAction: string, message: string, stage: AutopilotStage = outcome === "HUMAN_GATE" ? "HUMAN_GATE" : outcome === "WAITING" ? "WAITING" : outcome === "IDLE" ? "IDLE" : outcome === "ENVIRONMENT_BLOCKED" ? "ENVIRONMENT_BLOCKED" : "BLOCKED"): Stop {
    this.say(message);
    return { outcome, gate, stage, nextAction, ...(this.lastIncident ? { incident: this.lastIncident } : {}) };
  }

  /** Records a classified failure and stops for a human. Repeats of the identical failure are called out as such. */
  fail(input: { readonly stage: AutopilotStage; readonly code: string; readonly detail: string; readonly evidenceKey: string; readonly gate?: AutopilotGate; readonly sliceId?: string | null; readonly workId?: string | null; readonly evidence?: readonly string[]; readonly repeated?: boolean; readonly retryCount?: number }): Stop {
    const known = knownIdenticalFailure(this.root, this.projectId, input.stage, input.code, input.detail, input.evidenceKey);
    const recorded = recordAutopilotFailure({
      root: this.root,
      projectId: this.projectId,
      stage: input.stage,
      code: input.code,
      detail: input.detail,
      evidenceKey: input.evidenceKey,
      missionId: this.checkpoint.CURRENT_MISSION,
      sliceId: input.sliceId ?? this.checkpoint.CURRENT_SLICE,
      workId: input.workId ?? this.checkpoint.CURRENT_WORK_ID,
      runId: this.checkpoint.RUN_ID,
      retryCount: input.retryCount ?? 0,
      humanRequired: true,
      nextAction: input.repeated || known
        ? `NO_MORE_BLIND_RETRY: a human must diagnose the root cause (${humanCommand("INCIDENTS")}) before the autopilot continues; then ${humanCommand("AUTOPILOT", { as: HUMAN_PLACEHOLDER })}, or ${humanCommand("CANCEL", { as: HUMAN_PLACEHOLDER, mission: this.checkpoint.CURRENT_MISSION ?? "MSN-<ID>", reason: "..." })}.`
        : `Human review required: inspect the evidence (${humanCommand("INCIDENTS")}), resolve the cause, then ${humanCommand("AUTOPILOT", { as: HUMAN_PLACEHOLDER })}.`,
      ...(input.evidence ? { evidence: input.evidence } : {}),
      now: this.now,
    });
    this.lastIncident = recorded.ref;
    this.evidence.push(`ERROR_ID: ${recorded.ref.ERROR_ID}`, `INCIDENT_ID: ${recorded.ref.INCIDENT_ID}`, `ERROR_CLASS: ${recorded.ref.CLASS}`, `ROOT_CAUSE_STATUS: ${recorded.record.ROOT_CAUSE_STATUS}`, `KNOWN_PATTERN: ${recorded.record.KNOWN_PATTERN ?? "none"}`, `RETRY_SAFE: NO`, `RETRY_COUNT: ${recorded.ref.RETRY_COUNT}`, `ROLLBACK_REQUIRED: ${recorded.record.ROLLBACK_REQUIRED ? "YES" : "NO"}`, `HUMAN_REQUIRED: YES`, `FAILURE_CODE: ${input.code}`);
    this.checkpoint = { ...this.checkpoint, INCIDENTS: [...this.checkpoint.INCIDENTS, recorded.ref] };
    const securityClass = recorded.ref.CLASS === "SECURITY_EVENT";
    const policyClass = recorded.ref.CLASS === "POLICY_DENIAL";
    const message = securityClass
      ? say.securityStop(input.detail)
      : input.repeated || known
        ? say.repeatedFailure(recorded.ref.CLASS)
        : policyClass
          ? say.policyStop(input.detail)
          : input.gate === "HUMAN_DECISION"
            ? say.humanDecision(input.detail)
            : say.failure(recorded.ref.CLASS, input.detail);
    return this.stop("BLOCKED", securityClass ? "SECURITY_REVIEW" : input.gate ?? (policyClass ? "POLICY" : "FAILURE_REVIEW"), recorded.ref.NEXT_ACTION, message);
  }

  private refused(outcome: ControllerOutcome & { kind: "REFUSED" }, stage: AutopilotStage): Stop {
    this.evidence.push(`ERROR_ID: ${outcome.failure.ERROR_ID}`, `INCIDENT_ID: ${outcome.failure.INCIDENT_ID}`, `ERROR_CLASS: ${outcome.failure.CLASS}`);
    const security = outcome.failure.CLASS === "SECURITY_EVENT";
    return this.stop("BLOCKED", security ? "SECURITY_REVIEW" : outcome.failure.CLASS === "POLICY_DENIAL" ? "POLICY" : "FAILURE_REVIEW", outcome.failure.NEXT_ACTION, security ? say.securityStop(outcome.message) : say.failure(outcome.failure.CLASS, outcome.message), stage);
  }

  /** One controller step: derive the next action from the mission store and the engine's evidence, then perform it. */
  async step(): Promise<StepResult> {
    this.stage("SELECT");
    const outcome = continueMission(this.mctx);
    if (outcome.kind === "REFUSED") return this.refused(outcome, "SELECT");
    if (!("mission" in outcome)) {
      if (outcome.kind === "NONE") {
        this.stage("SELECT", { ...this.syncFromState(outcome.state), CURRENT_MISSION: null, CURRENT_CAPABILITY: null, CURRENT_SLICE: null, CURRENT_WORK_ID: null });
        return this.stop("IDLE", null, docsDecision("REGISTRY_UPDATE", "nothing is eligible; record the next capability or backlog item"), say.idle(outcome.message));
      }
      this.stage("SELECT", this.syncFromState(outcome.state));
      return this.stop("HUMAN_GATE", "HUMAN_DECISION", outcome.message, say.humanDecision(outcome.message));
    }
    const mission = outcome.mission;
    const divergences = await stateDivergences({
      root: this.root,
      projectId: this.projectId,
      state: outcome.state,
      checkpoint: this.checkpoint,
      ...(this.ops.commitExists ? { commitExists: (commit: string) => this.ops.commitExists!(commit) } : {}),
      ...(this.ops.branchHead ? { branchHead: (branch: string) => this.ops.branchHead!(branch) } : {}),
      ...(this.ops.inHistory ? { inHistory: (commit: string) => this.ops.inHistory!(commit) } : {}),
    });
    if (divergences.length > 0) {
      for (const item of divergences) this.evidence.push(`STATE_DIVERGENCE: ${item.CODE} ${item.DETAIL}`);
      return this.fail({ stage: "SELECT", code: "STATE_DIVERGENCE", detail: `The governed records disagree; nothing is guessed. ${divergences.map((item) => item.DETAIL).join(" ")}`, evidenceKey: sha(divergences), gate: "HUMAN_DECISION" });
    }
    for (const note of derivedStaleness({ root: this.root, projectRoot: this.root, projectId: this.projectId, state: outcome.state })) this.evidence.push(`DERIVED_STATE_STALE: ${note}; the ledgers win and the view is rewritten when this run ends`);
    const firstSight = this.checkpoint.CURRENT_MISSION !== mission.MISSION_ID;
    this.stage("SELECT", { ...this.syncFromState(outcome.state), CURRENT_MISSION: mission.MISSION_ID, CURRENT_CAPABILITY: mission.CAPABILITY_ID, ...(firstSight ? { CURRENT_SLICE: null, CURRENT_WORK_ID: null } : {}) });
    this.evidence.push(`MISSION_ID: ${mission.MISSION_ID}`);
    if (outcome.kind === "PLANNED") {
      this.say(say.newMission(mission.CAPABILITY_ID));
      return this.stop("HUMAN_GATE", "MISSION_APPROVAL", say.approvalGate(mission.MISSION_ID), say.approvalGate(mission.MISSION_ID));
    }
    this.say(say.continuing(mission.CAPABILITY_ID, mission.BACKLOG_ID));
    switch (mission.STATUS) {
      case "DRAFT":
      case "PLANNED":
        if (mission.EXECUTION_PATH !== "SELF_DEV_ENGINE") return this.stop("HUMAN_GATE", "PROTECTED_SCOPE", mission.NEXT_ACTION, say.policyStop(`${mission.CAPABILITY_ID} targets paths the certified engine may not change (${mission.EXPECTED_SCOPE.join(", ")}).`));
        return this.stop("HUMAN_GATE", "MISSION_APPROVAL", say.approvalGate(mission.MISSION_ID), say.approvalGate(mission.MISSION_ID));
      case "BLOCKED": {
        const extended = await this.reverifyAuthorizedExtension(mission);
        if (extended) return extended;
        const recovered = this.recoverEnvironment(mission);
        if (recovered) return recovered;
        if (mission.SLICE_PLAN) {
          const retried = this.retryHarnessBlockedSlice(mission);
          if (retried) return retried;
        }
        const action = blockedMissionAction(this.root, mission);
        return this.stop("BLOCKED", "FAILURE_REVIEW", action, say.blockedMission(action), "BLOCKED");
      }
      case "CHECKPOINTED":
        return mission.SLICE_PLAN ? this.executeSliced(mission) : this.executeUnsliced(mission);
      case "HUMAN_APPROVAL":
        return this.completionGate(mission);
      case "REVIEW":
        if (outcome.state.PENDING_APPROVAL?.GATE === "WORK_ORDER_DECISION") return this.workOrderDecisionGate(outcome.state.PENDING_APPROVAL.REF, null);
        return this.syncThenContinue(mission.STATUS);
      case "VERIFYING":
        return mission.SLICE_PLAN ? this.verifyParent(mission) : this.unslicedVerifying(mission, outcome.state);
      case "APPROVED":
      case "RUNNING":
      case "PARTIALLY_VERIFIED":
        return mission.SLICE_PLAN ? this.executeSliced(mission) : this.executeUnsliced(mission);
      default:
        return this.stop("IDLE", null, mission.NEXT_ACTION, say.idle(`Mission ${mission.MISSION_ID} is ${mission.STATUS}.`));
    }
  }

  /**
   * DEC-035: a slice stopped by a registered, remediated harness defect is replaced once, under the autopilot's human
   * identity, as a recorded SLICE_RETRY decision. The replacement is planned and linked in this run but never executed in it.
   * Every other blocked mission stops for a human.
   */
  private retryHarnessBlockedSlice(mission: Mission): StepResult | undefined {
    const eligible = sliceRetryEligibility(this.root, mission);
    if ("reason" in eligible) {
      this.evidence.push(`SLICE_RETRY: not eligible: ${eligible.reason}`);
      return undefined;
    }
    this.stage("RECOVERY", {}, "SLICE_RETRY");
    this.actions.push("SLICE_RETRY");
    const retried = retryBlockedSlice(this.mctx, mission.MISSION_ID, this.actor);
    if (retried.kind === "REFUSED") return this.refused(retried, "RECOVERY");
    this.stopBeforeRun = true;
    this.stage("RECOVERY", { ...this.syncFromState("state" in retried ? retried.state : undefined), CURRENT_SLICE: eligible.sliceId, CURRENT_WORK_ID: null }, "SLICE_RETRY_RECORDED");
    this.evidence.push(`SLICE_RETRY: ${eligible.workId} superseded (${eligible.haltCode}, ${eligible.remediation.REMEDIATION_ID}, ${eligible.modelCalls} model calls, $${eligible.costUsd.toFixed(4)})`, `SUPERSEDED_WORK: ${eligible.workId}`);
    this.say(say.sliceRetried(eligible.modelCalls));
    return "CONTINUE";
  }

  /**
   * DEC-036: a mission blocked because the environment interrupted verification (not because the change failed) resumes
   * with the same work order and preserved patch, under the autopilot's human identity, as a recorded ENVIRONMENT_RECOVERY.
   * Bounded per work order; a repeat inside one run stops with the work saved.
   */
  private recoverEnvironment(mission: Mission): StepResult | undefined {
    const eligible = environmentRecoveryEligibility(this.root, mission);
    if ("reason" in eligible) {
      if (eligible.exhausted) {
        this.say(say.environmentRepeated());
        return this.fail({ stage: "RECOVERY", code: "ENVIRONMENT_RECOVERY_EXHAUSTED", detail: eligible.reason, evidenceKey: sha([mission.MISSION_ID, "ENVIRONMENT_RECOVERY_EXHAUSTED", eligible.reason]), gate: "HUMAN_DECISION" });
      }
      this.evidence.push(`ENVIRONMENT_RECOVERY: not eligible: ${eligible.reason}`);
      return undefined;
    }
    if (this.environmentRecovered) {
      this.evidence.push(`ENVIRONMENT_RECOVERY: ${eligible.workId} was interrupted again in this run (${eligible.code})`);
      return this.stop("ENVIRONMENT_BLOCKED", null, AUTOPILOT_RUN_COMMAND, say.environmentRepeated());
    }
    this.stage("RECOVERY", {}, "ENVIRONMENT_RECOVERY");
    this.actions.push("ENVIRONMENT_RECOVERY");
    const recorded = recordEnvironmentRecovery(this.mctx, mission.MISSION_ID, this.actor);
    if (recorded.kind === "REFUSED") return this.refused(recorded, "RECOVERY");
    this.stage("RECOVERY", { ...this.syncFromState("state" in recorded ? recorded.state : undefined), CURRENT_SLICE: eligible.sliceId ?? this.checkpoint.CURRENT_SLICE, CURRENT_WORK_ID: eligible.workId }, "ENVIRONMENT_RECOVERY_RECORDED");
    this.evidence.push(`ENVIRONMENT_RECOVERY: ${eligible.workId} ${eligible.patchId} (${eligible.code}${eligible.remediationId ? `, ${eligible.remediationId}` : ""}; recovery ${eligible.recoveriesUsed + 1})`, `PRESERVED_PATCH: ${eligible.patchId}`);
    return "CONTINUE";
  }

  /** Re-verifies the preserved candidate after a resource preflight. The engine refuses anything but the same patch. */
  private async reverify(workId: string, patchId: string, code: string): Promise<StepResult> {
    if (this.environmentRecovered) return this.stop("ENVIRONMENT_BLOCKED", null, AUTOPILOT_RUN_COMMAND, say.environmentRepeated());
    this.stage("PREFLIGHT");
    const resources = await this.ops.resources("AUTOPILOT");
    if (resources.status !== "OK") {
      this.evidence.push(`ENVIRONMENT_RESOURCE_BLOCKED: ${resources.issues.join(" ")}`);
      return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
    }
    this.say(say.reverifyingAfter(code));
    this.environmentRecovered = true;
    this.stage("RUN", { CURRENT_WORK_ID: workId }, "REVERIFY_STARTED");
    this.actions.push("REVERIFY");
    const run = await this.ops.reverify(workId);
    this.modelCalls += run.modelCalls;
    this.stage("RUN", {}, "REVERIFY_FINISHED");
    this.evidence.push(`REVERIFY: ${workId} ${patchId} -> ${run.status} (${run.modelCalls} model calls)`);
    if (run.stopReason.startsWith("REVERIFY_REFUSED")) return this.fail({ stage: "RUN", code: "ENVIRONMENT_RECOVERY_REFUSED", detail: run.stopReason, evidenceKey: sha([workId, patchId, run.stopReason]), gate: "HUMAN_DECISION", workId });
    if (run.environmentBlocked) return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
    this.say(say.runFinished(run.status, run.modelCalls));
    if (run.disposition) {
      this.evidence.push(`DISPOSITION: ${run.disposition}`);
      const facts = workOrderRunFacts(this.root, workId);
      this.evidence.push(`RUN_FACTS: ${workId} candidates ${facts.CANDIDATES_PRODUCED} produced / ${facts.CANDIDATES_REVERTED} reverted, surviving patch ${facts.SURVIVING_PATCH ? "YES" : "NO"}, model repair ${facts.MODEL_REPAIR_ATTEMPTED ? "YES" : "NO"} (${facts.SOURCE})`);
      this.say(say.disposition(run.disposition, facts));
    }
    const synced = await this.syncNow();
    return "outcome" in synced ? synced : "CONTINUE";
  }

  /** DEC-044: a recorded human extension is a one-run gate for the same preserved candidate, not a new recovery. */
  private async reverifyAuthorizedExtension(mission: Mission): Promise<StepResult | undefined> {
    const workId = activeWorkIds(mission).at(-1) ?? mission.SLICE_PLAN?.SLICES.find((slice) => slice.WORK_ID)?.WORK_ID;
    if (!workId) return undefined;
    const order = this.readOrder(workId);
    if (!order) return undefined;
    const extension = verificationExtensionFor(readLedger(ledgerPath(this.root, workId as BuntyId<"WORK">)), workId, await this.ops.revision(), order.TOOL_BUDGET.maxVerificationRuns);
    return extension ? this.reverify(workId, extension.PATCH_ID, "HUMAN_VERIFICATION_EXTENSION") : undefined;
  }

  /** The base revision of the work order's current proposal, or null when there is no readable proposal. */
  private proposalBase(workId: string): string | null {
    try {
      const base = (JSON.parse(readFileSync(join(this.root, "artifacts", "self-dev", workId, "proposal.json"), "utf8")) as { changePackage?: { BASE_REVISION?: string } }).changePackage?.BASE_REVISION;
      return typeof base === "string" && /^[0-9a-f]{40}$/.test(base) ? base : null;
    } catch {
      return null;
    }
  }

  /**
   * DEC-037: a human is never asked to approve a proposal built on an older HEAD. Before the WORK_ORDER_DECISION gate the
   * proposal's base is compared with HEAD; a stale proposal is replayed onto HEAD (same patch, no model call) and
   * verified again. Returns undefined when the proposal is current and the human gate may follow.
   */
  private async recoverStaleBase(workId: string, sliceId: string | null): Promise<StepResult | undefined> {
    const base = this.proposalBase(workId);
    if (!base) return undefined;
    const head = await this.ops.revision();
    if (base === head) return undefined;
    const ids = { sliceId, workId };
    const evidenceKey = sha([workId, base, head]);
    this.evidence.push(`STALE_BASE: ${workId} proposal at ${base.slice(0, 12)}, HEAD ${head.slice(0, 12)}`);
    if (this.staleReplayed) return this.fail({ stage: "RUN", code: "STALE_BASE_REFUSED", detail: `${workId} is still based on ${base.slice(0, 12)} after a replay in this run; HEAD is ${head.slice(0, 12)}.`, evidenceKey, gate: "HUMAN_DECISION", ...ids });
    const attestation = await this.ops.attestation();
    if (!attestation.valid) {
      const codes = attestation.issues.map((issue) => issue.code);
      const detail = attestation.issues.map((issue) => `${issue.code}: ${issue.detail}`).join(" ");
      if (codes.every((code) => REFRESHABLE_ATTESTATION_CODES.includes(code))) return this.refreshAttestation(codes.includes("ATTESTATION_MISSING") ? "ATTESTATION_MISSING" : "STALE_ATTESTATION", detail, sha([head, attestation.attestationId ?? null, codes, "STALE_BASE"]), ids);
      return this.fail({ stage: "RUN", code: "ATTESTATION_FAILED", detail, evidenceKey, gate: "HUMAN_DECISION", ...ids });
    }
    this.stage("PREFLIGHT");
    const resources = await this.ops.resources("AUTOPILOT");
    if (resources.status !== "OK") {
      this.evidence.push(`ENVIRONMENT_RESOURCE_BLOCKED: ${resources.issues.join(" ")}`);
      return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
    }
    this.say(say.staleBaseReplay());
    this.staleReplayed = true;
    this.stage("RUN", { CURRENT_WORK_ID: workId }, "STALE_BASE_REPLAY_STARTED");
    this.actions.push("REPLAY");
    const run = await this.ops.replay(workId);
    this.modelCalls += run.modelCalls;
    this.stage("RUN", {}, "STALE_BASE_REPLAY_FINISHED");
    this.evidence.push(`STALE_BASE_REPLAY: ${workId} -> ${run.status} (${run.modelCalls} model calls): ${run.stopReason}`);
    if (run.environmentBlocked) return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
    const code = ["STALE_BASE_REFUSED", "STALE_BASE_CONFLICT", "STALE_BASE_REPLAY_FAILED"].find((prefix) => run.stopReason.startsWith(prefix));
    if (code) {
      if (code !== "STALE_BASE_REFUSED") {
        const synced = await this.syncNow();
        if ("outcome" in synced) return synced;
        this.say(say.staleBaseConflict(run.stopReason));
      }
      return this.fail({ stage: "RUN", code, detail: run.stopReason, evidenceKey: sha([workId, head, run.stopReason]), gate: "HUMAN_DECISION", ...ids });
    }
    const synced = await this.syncNow();
    return "outcome" in synced ? synced : "CONTINUE";
  }

  /**
   * DEC-041: a human is asked to decide only on a proposal that is exactly what the governed run verified and reviewed.
   * An invalid proposal stops the work order (HUMAN_REVIEW_REQUIRED, replan-eligible); corrupt evidence stops for review.
   */
  private async proposalGate(workId: string, sliceId: string | null): Promise<StepResult | undefined> {
    if (!this.ops.validateProposal) return undefined;
    const head = await this.ops.revision();
    const checked = await this.ops.validateProposal(workId, head);
    if (checked.valid) {
      this.evidence.push(`PROPOSAL_GATE: ${workId} ${checked.patchId} valid at ${head.slice(0, 12)}`);
      return undefined;
    }
    const detail = `${workId}: ${checked.issues.join(" ")}`;
    this.evidence.push(`PROPOSAL_GATE: ${checked.kind} ${detail}`);
    if (checked.kind === "PROPOSAL_INVALID") {
      refuseProposalAtGate(this.root, workId, checked.issues, this.now);
      const synced = await this.syncNow();
      if ("outcome" in synced) return synced;
    }
    const code = checked.kind === "STALE" ? "STALE_BASE_REFUSED" : checked.kind;
    return this.fail({ stage: "RUN", code, detail, evidenceKey: sha([workId, head, checked.kind, checked.issues]), gate: "HUMAN_DECISION", workId, sliceId });
  }

  private async unslicedVerifying(mission: Mission, state: MissionState): Promise<StepResult> {
    if (state.PENDING_APPROVAL?.GATE === "WORK_ORDER_DECISION") return this.workOrderDecisionGate(state.PENDING_APPROVAL.REF, null);
    return this.syncThenContinue(mission.STATUS);
  }

  private async workOrderDecisionGate(workId: string, sliceId: string | null): Promise<StepResult> {
    const stale = await this.recoverStaleBase(workId, sliceId);
    if (stale) return stale;
    const invalid = await this.proposalGate(workId, sliceId);
    if (invalid) return invalid;
    return this.stop("HUMAN_GATE", "WORK_ORDER_DECISION", say.decisionGate(), say.decisionGate());
  }

  /** Synchronises; continues only if the mission moved, so an unchanged mission cannot loop. */
  private async syncThenContinue(before: Mission["STATUS"]): Promise<StepResult> {
    const synced = await this.syncNow();
    if ("outcome" in synced) return synced;
    if (synced.kind === "RESUMED" && synced.mission.STATUS !== before) return "CONTINUE";
    return this.fail({ stage: "SYNC", code: "STALE_PROJECT_STATE", detail: `Synchronisation left the mission at ${before}; the evidence does not allow it to move on.`, evidenceKey: sha([before, this.checkpoint.CURRENT_MISSION, this.checkpoint.CURRENT_WORK_ID]) });
  }

  private async syncNow(): Promise<Stop | ControllerOutcome> {
    this.stage("SYNC");
    this.actions.push("SYNC");
    const result = syncMission(this.mctx, { isIntegrated: await this.ops.isIntegrated() });
    if (result.kind === "REFUSED") return this.refused(result, "SYNC");
    this.stage("SYNC", this.syncFromState(result.state));
    return result;
  }

  private completionGate(mission: Mission): Stop {
    const statuses: Record<string, WorkOrderStatus> = {};
    for (const workId of activeWorkIds(mission)) {
      const state = workStateOf(this.root)(workId);
      if (state) statuses[workId] = state.status;
    }
    const action = missionCompletionAction(mission.MISSION_ID);
    const invalid = explainInvalidNextAction({ mission, nextAction: action, workOrderStatuses: statuses });
    if (invalid) return this.stop("BLOCKED", "HUMAN_DECISION", `${invalid} Run ${humanCommand("SYNC")} to refresh the governed state before completing.`, say.humanDecision(invalid), "BLOCKED");
    return this.stop("HUMAN_GATE", "MISSION_COMPLETION", action, action);
  }

  private async prepare(mission: Mission): Promise<ReturnType<typeof prepareMissionWorkOrder> | Stop> {
    this.stage("PREPARE");
    this.actions.push("PREPARE");
    const prepared = prepareMissionWorkOrder(this.mctx, mission.MISSION_ID, await this.ops.closure(), { isIntegrated: await this.ops.isIntegrated() });
    const status = prepared.compiled.status;
    if (status === "READY" || status === "SLICED") return prepared;
    const detail = prepared.compiled.missing.join(" ") || prepared.nextAction;
    const evidenceKey = sha([mission.MISSION_ID, status, prepared.compiled.missing]);
    if (status === "NEEDS_HUMAN_SCOPE_DECISION") return this.fail({ stage: "PREPARE", code: "NEEDS_APPROVED_SCOPE_CHANGE", detail, evidenceKey, gate: "PROTECTED_SCOPE" });
    if (status === "REFUSED") return this.fail({ stage: "PREPARE", code: "PREPARE_NEEDS_HUMAN", detail, evidenceKey });
    return this.fail({ stage: "PREPARE", code: "PREPARE_NEEDS_HUMAN", detail, evidenceKey, gate: "HUMAN_DECISION" });
  }

  private async executeUnsliced(mission: Mission): Promise<StepResult> {
    const active = activeWorkIds(mission);
    const latest = active.at(-1);
    const latestState = latest ? workStateOf(this.root)(latest) : undefined;
    if (latest && latestState && (LIVE_WORK.includes(latestState.status) || pendingEnvironmentRecovery(this.root, mission)?.WORK_ID === latest)) return this.handleWork(mission, latest, null);
    // A work order planned before a crash and never linked is linked again, never planned twice (DEC-038).
    const planned = findMissionWorkOrders(this.root, mission).filter((workId) => {
      const order = this.readOrder(workId);
      return order !== undefined && order.SLICE === undefined && (order.STATUS === "DRAFT" || order.STATUS === "READY");
    });
    if (planned.length > 1) return this.fail({ stage: "LINK", code: "LINK_REFUSED", detail: `Several planned work orders exist for ${mission.MISSION_ID}; a human chooses one with ${humanCommand("LINK", { mission: mission.MISSION_ID, work: "WORK-<ID>" })}.`, evidenceKey: sha(planned), gate: "HUMAN_DECISION" });
    if (planned.length === 1) return this.link(mission, planned[0]!, null, true);
    const prepared = await this.prepare(mission);
    if ("outcome" in prepared) return prepared;
    if (prepared.compiled.status === "SLICED") {
      const plan = prepared.compiled.plan!;
      this.say(say.sliced(plan.ACCEPTANCE_IDS.length, plan.SLICES.length));
      if (plan.SUPERSEDED_WORK.length > 0) this.say(say.supersededKept(plan.SUPERSEDED_WORK.length));
      for (const slice of plan.SLICES) this.evidence.push(`${sliceLabel(slice.INDEX)}: ${slice.SLICE_ID} ${slice.ACCEPTANCE_IDS[0]}..${slice.ACCEPTANCE_IDS.at(-1)}`);
      return "CONTINUE";
    }
    if (latest) return this.syncThenContinue(mission.STATUS);
    return this.planAndLink(mission, prepared.compiled.input!, null);
  }

  private async executeSliced(mission: Mission): Promise<StepResult> {
    const plan = mission.SLICE_PLAN!;
    let current = mission;
    if (activeWorkIds(mission).length > 0) {
      const synced = await this.syncNow();
      if ("outcome" in synced) return synced;
      if (synced.kind === "RESUMED") current = synced.mission;
      if (current.STATUS !== mission.STATUS) return "CONTINUE";
    }
    const integrated = await this.ops.isIntegrated();
    const progress = sliceProgress(current.SLICE_PLAN ?? plan, workStateOf(this.root), integrated);
    const next = progress.find((item) => item.status !== "ACCEPTED");
    if (!next) return this.syncThenContinue(current.STATUS);
    this.stage(this.checkpoint.CURRENT_STAGE, { CURRENT_SLICE: next.slice.SLICE_ID }, "SLICE_SELECTED");
    this.evidence.push(`SLICE_ID: ${next.slice.SLICE_ID} (${next.label})`);
    if (next.status === "IN_PROGRESS") return this.handleWork(current, next.slice.WORK_ID!, next);
    if (next.status === "WAITING_FOR_INTEGRATION") {
      const previous = progress[progress.indexOf(next) - 1]!;
      return this.stop("HUMAN_GATE", "MERGE", mergeAction(previous.slice.WORK_ID!), say.mergeGate(previous.label, `bunty/accepted/${previous.slice.WORK_ID}`, previous.slice.WORK_ID!));
    }
    if (next.status !== "READY") return this.stop("WAITING", null, current.NEXT_ACTION, say.waiting(`${next.label} waits for the previous slice.`));
    this.say(say.sliceReady(next.label, next.slice.ACCEPTANCE_IDS[0]!, next.slice.ACCEPTANCE_IDS.at(-1)!));
    const planned = findMissionWorkOrders(this.root, current).filter((workId) => this.sliceOf(workId) === next.slice.SLICE_ID);
    if (planned.length > 1) return this.fail({ stage: "LINK", code: "LINK_REFUSED", detail: `Several planned work orders exist for ${next.label}; a human chooses one with ${humanCommand("LINK", { mission: mission.MISSION_ID, work: "WORK-<ID>" })}.`, evidenceKey: sha(planned), gate: "HUMAN_DECISION", sliceId: next.slice.SLICE_ID });
    if (planned.length === 1) return this.link(current, planned[0]!, next, true);
    const prepared = await this.prepare(current);
    if ("outcome" in prepared) return prepared;
    const ready = prepared.compiled.slices.find((slice) => slice.input !== null);
    if (!ready || ready.sliceId !== next.slice.SLICE_ID || !prepared.compiled.input) return this.fail({ stage: "PREPARE", code: "PREPARE_NEEDS_HUMAN", detail: `bunty prepare produced no draft for ${next.label}: ${prepared.nextAction}`, evidenceKey: sha([next.slice.SLICE_ID, prepared.compiled.status]), sliceId: next.slice.SLICE_ID });
    return this.planAndLink(current, prepared.compiled.input, next);
  }

  private sliceOf(workId: string): string | undefined {
    try {
      return (JSON.parse(readFileSync(join(this.root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder).SLICE?.SLICE_ID;
    } catch {
      return undefined;
    }
  }

  private async preflight(mission: Mission, candidate: FeasibilityCandidate, slice: SliceProgress | null): Promise<{ readonly result: FeasibilityResult; readonly evidenceKey: string; readonly attestation: AttestationFact }> {
    this.stage("PREFLIGHT");
    const [revision, resources, attestation, closure, isIntegrated] = await Promise.all([this.ops.revision(), this.ops.resources("AUTOPILOT"), this.ops.attestation(), this.ops.closure(), this.ops.isIntegrated()]);
    const facts = gatherFeasibilityFacts({ root: this.root, projectId: this.projectId, mission, candidate, ...(closure ? { closure } : {}), isIntegrated, resources, attestation });
    const result = assessFeasibility(facts);
    const evidenceKey = sha([revision, attestation.attestationId ?? null, attestation.issues.map((issue) => issue.code), candidate.order.ACCEPTANCE_CRITERIA, candidate.order.ALLOWED_SCOPE, resources.status, slice?.slice.SLICE_ID ?? null]);
    return { result, evidenceKey, attestation };
  }

  /** Acts on a non-ready preflight verdict. Returns "READY" only when the work may proceed now. */
  private async onFeasibility(mission: Mission, preflight: { readonly result: FeasibilityResult; readonly evidenceKey: string; readonly attestation: AttestationFact }, slice: SliceProgress | null, workId: string | null): Promise<"READY" | StepResult> {
    const { result, evidenceKey } = preflight;
    const ids = { sliceId: slice?.slice.SLICE_ID ?? null, workId };
    const detail = result.reasons.join(" ");
    switch (result.verdict) {
      case "READY_TO_EXECUTE":
        this.say(say.preflightPassed());
        this.checkpoint = { ...this.checkpoint, RETRY_STATE: { ...this.checkpoint.RETRY_STATE, ATTEMPTS: [] } };
        return "READY";
      case "POLICY_BLOCKED":
        return this.fail({ stage: "PREFLIGHT", code: result.checks.some((check) => check.NAME === "BASELINE_ATTESTATION" && !check.PASSED) && !result.checks.some((check) => ["PROJECT_ISOLATION", "EXECUTION_PATH", "SECURITY", "PROTECTED_PATHS", "SCOPE_AUTHORIZATION"].includes(check.NAME) && !check.PASSED) ? "ATTESTATION_TAMPERED" : "PREFLIGHT_POLICY_BLOCKED", detail, evidenceKey, gate: result.checks.some((check) => ["PROTECTED_PATHS", "SCOPE_AUTHORIZATION", "EXECUTION_PATH"].includes(check.NAME) && !check.PASSED) ? "PROTECTED_SCOPE" : "POLICY", ...ids });
      case "HUMAN_DECISION_REQUIRED":
        return this.fail({ stage: "PREFLIGHT", code: result.checks.some((check) => check.NAME === "BASELINE_ATTESTATION" && !check.PASSED) ? "ATTESTATION_FAILED" : "PREFLIGHT_HUMAN_DECISION", detail, evidenceKey, gate: "HUMAN_DECISION", ...ids });
      case "ENVIRONMENT_BLOCKED":
        this.evidence.push(`ENVIRONMENT_RESOURCE_BLOCKED: ${detail}`);
        return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
      case "AUTO_SPLIT_REQUIRED": {
        const allowed = this.allowRecovery("MISSION_TOO_LARGE", detail, evidenceKey, ids);
        if (allowed !== true) return allowed;
        const prepared = await this.prepare(mission);
        if ("outcome" in prepared) return prepared;
        return prepared.compiled.status === "SLICED" ? "CONTINUE" : this.fail({ stage: "RECOVERY", code: "MISSION_TOO_LARGE", detail: `${detail} The deterministic slicer could not cut it.`, evidenceKey, gate: "HUMAN_DECISION", ...ids });
      }
      case "SAFE_RECOVERY_REQUIRED": {
        if (result.recoveries.includes("WAITING_FOR_INTEGRATION")) return this.stop("HUMAN_GATE", "MERGE", mission.NEXT_ACTION, say.waiting(detail));
        if (result.recoveries.includes("DEPENDENCY_NOT_ACCEPTED")) return this.stop("WAITING", null, mission.NEXT_ACTION, say.waiting(detail));
        const code = result.recoveries.includes("ATTESTATION_MISSING") ? "ATTESTATION_MISSING" : "STALE_ATTESTATION";
        return this.refreshAttestation(code, detail, evidenceKey, ids);
      }
    }
  }

  private allowRecovery(code: string, detail: string, evidenceKey: string, ids: { readonly sliceId: string | null; readonly workId: string | null }): true | Stop {
    if (recoveryFor(code) === "HUMAN") return this.fail({ stage: "RECOVERY", code, detail, evidenceKey, ...ids });
    const signature = createHash("sha256").update(JSON.stringify(["RECOVERY", code])).digest("hex").slice(0, 16);
    const decision = decideRetry(this.checkpoint.RETRY_STATE, { signature, stage: "RECOVERY", code, evidenceKey }, this.budget, this.now());
    if (decision.verdict !== "RETRY") {
      this.evidence.push(`ANTI_THRASHING: ${decision.verdict} — ${decision.reason}`);
      return this.fail({ stage: "RECOVERY", code, detail: `${decision.verdict}: ${decision.reason} ${detail}`, evidenceKey, repeated: decision.verdict === "NO_MORE_BLIND_RETRY", retryCount: decision.retryCount, ...ids });
    }
    this.stage("RECOVERY", { RETRY_STATE: decision.state }, `RECOVERY_${code}`);
    return true;
  }

  private async refreshAttestation(code: "ATTESTATION_MISSING" | "STALE_ATTESTATION", detail: string, evidenceKey: string, ids: { readonly sliceId: string | null; readonly workId: string | null }): Promise<StepResult> {
    const allowed = this.allowRecovery(code, detail, evidenceKey, ids);
    if (allowed !== true) return allowed;
    this.actions.push("ATTEST");
    const attested = await this.ops.attest();
    if (attested.status === "ENVIRONMENT_RESOURCE_BLOCKED") return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
    if (attested.status !== "PASS") return this.fail({ stage: "RECOVERY", code: "ATTESTATION_FAILED", detail: `The baseline attestation did not pass: ${attested.failures.slice(0, 3).join("; ") || "see the attestation evidence"}.`, evidenceKey, ...ids });
    this.evidence.push(`ATTESTATION: ${attested.attestationId ?? "PASS"}`);
    this.say(say.baselineRefreshed(code === "ATTESTATION_MISSING"));
    return "CONTINUE";
  }

  private async planAndLink(mission: Mission, input: SelfDevInput, slice: SliceProgress | null): Promise<StepResult> {
    const candidate = candidateFromInput(input, this.actor.actor ?? "", this.now());
    const checked = await this.onFeasibility(mission, await this.preflight(mission, candidate, slice), slice, null);
    if (checked !== "READY") return checked;
    this.stage("PLAN");
    this.actions.push("PLAN");
    const planned = await this.ops.plan(input);
    if (!planned.valid) return this.fail({ stage: "PLAN", code: "PLAN_INVALID", detail: `The work order failed self-dev plan validation: ${planned.issues.slice(0, 4).join(" ")}`, evidenceKey: sha([input, planned.issues]), sliceId: slice?.slice.SLICE_ID ?? null, workId: planned.workId });
    this.stage("PLAN", { CURRENT_WORK_ID: planned.workId }, "WORK_ORDER_PLANNED");
    return this.link(mission, planned.workId, slice, false);
  }

  private async link(mission: Mission, workId: string, slice: SliceProgress | null, resumed: boolean): Promise<StepResult> {
    this.stage("LINK", { CURRENT_WORK_ID: workId });
    this.actions.push("LINK");
    const linked = linkMissionWork(this.mctx, mission.MISSION_ID, workId, { isIntegrated: await this.ops.isIntegrated() });
    if (linked.kind === "REFUSED") return this.fail({ stage: "LINK", code: "LINK_REFUSED", detail: linked.message, evidenceKey: sha([workId, linked.message]), sliceId: slice?.slice.SLICE_ID ?? null, workId });
    this.stage("LINK", this.syncFromState(linked.kind === "RESUMED" ? linked.state : undefined), "WORK_ORDER_LINKED");
    this.evidence.push(`WORK_ID: ${workId}`);
    this.say(resumed ? say.relinked() : say.plannedAndLinked());
    return "CONTINUE";
  }

  private readOrder(workId: string): WorkOrder | undefined {
    try {
      return JSON.parse(readFileSync(join(this.root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
    } catch {
      return undefined;
    }
  }

  /**
   * DEC-038: a run the process lost is turned into governed evidence before anything else happens to the work order.
   * A preserved candidate continues as an environment recovery (0 model calls); unknown model calls stop for a human.
   */
  recoverInterrupted(workId: string, sliceId: string | null): Stop | undefined {
    let recorded: ReturnType<typeof recordInterruptedRun>;
    try {
      recorded = recordInterruptedRun(this.root, workId, this.now);
    } catch (error) {
      return this.fail({ stage: "SYNC", code: "LEDGER_TAMPERED", detail: `The interrupted run of ${workId} cannot be recorded: ${(error as Error).message}`, evidenceKey: sha([workId, "INTERRUPTED_UNRECORDABLE"]), workId, sliceId });
    }
    if (recorded.kind === "NONE") return undefined;
    if (recorded.kind === "RUN_ACTIVE") return this.stop("WAITING", null, AUTOPILOT_RUN_COMMAND, say.waiting(`${workId} is running in another process (${recorded.pid}); it is not run twice. Run the autopilot again when it finishes.`));
    if (recorded.kind === "RECONCILED") {
      this.evidence.push(`RUN_RESULT_RECOVERED: ${workId} -> ${recorded.status}`);
      return undefined;
    }
    this.evidence.push(`RUN_INTERRUPTED: ${workId} ${recorded.kind}${recorded.kind === "CANDIDATE_PRESERVED" ? ` ${recorded.patchId}` : ""}`);
    if (recorded.kind === "MODEL_CALLS_UNKNOWN") return this.fail({ stage: "RUN", code: recorded.code, detail: `${workId}: ${recorded.reason}.`, evidenceKey: sha([workId, "INTERRUPTED"]), workId, sliceId });
    this.say(say.processInterrupted(recorded.patchId));
    return undefined;
  }

  private async handleWork(mission: Mission, workId: string, slice: SliceProgress | null): Promise<StepResult> {
    this.stage(this.checkpoint.CURRENT_STAGE, { CURRENT_WORK_ID: workId }, "WORK_SELECTED");
    this.evidence.push(`WORK_ID: ${workId}`);
    const interrupted = this.recoverInterrupted(workId, slice?.slice.SLICE_ID ?? null);
    if (interrupted) return interrupted;
    const state = workStateOf(this.root)(workId);
    const order = this.readOrder(workId);
    if (!state || !order) return this.fail({ stage: "SYNC", code: "LEDGER_TAMPERED", detail: `The evidence of ${workId} cannot be read or failed verification.`, evidenceKey: sha([workId]), workId, sliceId: slice?.slice.SLICE_ID ?? null });
    switch (state.status) {
      case "DRAFT":
      case "READY": {
        if (this.stopBeforeRun) return this.stop("HUMAN_GATE", "WORK_ORDER_RUN", AUTOPILOT_RUN_COMMAND, say.replacementPlanned(slice?.label ?? "The slice", workId));
        const checked = await this.onFeasibility(mission, await this.preflight(mission, { order, workId }, slice), slice, workId);
        if (checked !== "READY") return checked;
        this.say(say.startingRun());
        this.stage("RUN", { CURRENT_WORK_ID: workId }, "RUN_STARTED");
        this.actions.push("RUN");
        const run = await this.ops.run(workId);
        this.modelCalls += run.modelCalls;
        this.stage("RUN", {}, "RUN_FINISHED");
        if (run.environmentBlocked) return this.stop("ENVIRONMENT_BLOCKED", null, "Free memory, disk or Docker capacity, then run the autopilot again; it resumes from the checkpoint.", say.environmentBlocked());
        this.say(say.runFinished(run.status, run.modelCalls));
        if (run.disposition) {
          this.evidence.push(`DISPOSITION: ${run.disposition}`);
          const facts = workOrderRunFacts(this.root, workId);
          this.evidence.push(`RUN_FACTS: ${workId} candidates ${facts.CANDIDATES_PRODUCED} produced / ${facts.CANDIDATES_REVERTED} reverted, surviving patch ${facts.SURVIVING_PATCH ? "YES" : "NO"}, model repair ${facts.MODEL_REPAIR_ATTEMPTED ? "YES" : "NO"} (${facts.SOURCE})`);
          this.say(say.disposition(run.disposition, facts));
        }
        const synced = await this.syncNow();
        return "outcome" in synced ? synced : "CONTINUE";
      }
      case "RUNNING":
        return this.fail({ stage: "RUN", code: "RUN_INTERRUPTED", detail: `${workId} is recorded as RUNNING without a result; re-running it blindly could repeat model calls.`, evidenceKey: sha([workId, "RUNNING"]), workId, sliceId: slice?.slice.SLICE_ID ?? null });
      case "PROPOSED":
        return this.workOrderDecisionGate(workId, slice?.slice.SLICE_ID ?? null);
      case "HUMAN_REVIEW_REQUIRED": {
        const extension = verificationExtensionFor(readLedger(ledgerPath(this.root, workId as BuntyId<"WORK">)), workId, await this.ops.revision(), order.TOOL_BUDGET.maxVerificationRuns);
        if (extension) return this.reverify(workId, extension.PATCH_ID, "HUMAN_VERIFICATION_EXTENSION");
        const pending = pendingEnvironmentRecovery(this.root, mission);
        if (pending?.WORK_ID === workId) return this.reverify(workId, pending.PATCH_ID, pending.CODE);
        return this.syncThenContinue(mission.STATUS);
      }
      default:
        return this.syncThenContinue(mission.STATUS);
    }
  }

  private async verifyParent(mission: Mission): Promise<StepResult> {
    if (parentVerified(mission)) return this.completionGate(mission);
    const integrated = await this.ops.isIntegrated();
    const progress = sliceProgress(mission.SLICE_PLAN!, workStateOf(this.root), integrated);
    const unmerged = progress.find((item) => item.status === "ACCEPTED" && !item.integrated);
    if (unmerged) return this.stop("HUMAN_GATE", "MERGE", mergeAction(unmerged.slice.WORK_ID!), say.mergeGate(unmerged.label, `bunty/accepted/${unmerged.slice.WORK_ID}`, unmerged.slice.WORK_ID!));
    this.stage("PARENT_VERIFICATION", { CURRENT_SLICE: null });
    const [revision, attestation] = await Promise.all([this.ops.revision(), this.ops.attestation()]);
    if (!attestation.valid) {
      const codes = attestation.issues.map((issue) => issue.code);
      const evidenceKey = sha([revision, attestation.attestationId ?? null, codes, "PARENT"]);
      const detail = attestation.issues.map((issue) => `${issue.code}: ${issue.detail}`).join(" ");
      if (codes.every((code) => REFRESHABLE_ATTESTATION_CODES.includes(code))) return this.refreshAttestation(codes.includes("ATTESTATION_MISSING") ? "ATTESTATION_MISSING" : "STALE_ATTESTATION", detail, evidenceKey, { sliceId: null, workId: null });
      return this.fail({ stage: "PARENT_VERIFICATION", code: "ATTESTATION_FAILED", detail, evidenceKey, gate: "HUMAN_DECISION" });
    }
    this.actions.push("PARENT_VERIFY");
    const verified = verifyParentMission(this.mctx, mission.MISSION_ID, await this.ops.probeParent(mission));
    if (verified.kind === "REFUSED") return this.refused(verified, "PARENT_VERIFICATION");
    if (verified.kind === "RESUMED") this.stage("PARENT_VERIFICATION", this.syncFromState(verified.state), "PARENT_VERIFIED");
    if (verified.kind === "RESUMED" && verified.mission.STATUS === "HUMAN_APPROVAL") this.say(say.parentPassed());
    return "CONTINUE";
  }

  finish(stop: Stop): AutopilotResult {
    const final = this.store.commit(`AUTOPILOT_${stop.outcome}`, { ...this.checkpoint, CURRENT_STAGE: stop.stage, NEXT_ACTION: stop.nextAction });
    this.checkpoint = final;
    const evidence = [
      `PROJECT_ID: ${this.projectId}`,
      `RUN_ID: ${final.RUN_ID ?? "none"}`,
      `CURRENT_MISSION: ${final.CURRENT_MISSION ?? "none"}`,
      `CURRENT_SLICE: ${final.CURRENT_SLICE ?? "none"}`,
      `CURRENT_WORK_ID: ${final.CURRENT_WORK_ID ?? "none"}`,
      `CURRENT_STAGE: ${final.CURRENT_STAGE}`,
      `PENDING_APPROVAL: ${final.PENDING_APPROVAL ? `${final.PENDING_APPROVAL.GATE} ${final.PENDING_APPROVAL.REF}` : "none"}`,
      `LAST_ACCEPTED_COMMIT: ${final.LAST_ACCEPTED_COMMIT ?? "none"}`,
      `MODEL_CALLS: ${this.modelCalls}`,
      ...new Set(this.evidence),
    ];
    return {
      outcome: stop.outcome,
      gate: stop.gate,
      messages: [...this.messages],
      evidence,
      actions: [...this.actions],
      checkpoint: final,
      incident: stop.incident ?? null,
      nextAction: stop.nextAction,
      modelCalls: this.modelCalls,
      exitCode: stop.outcome === "ENVIRONMENT_BLOCKED" ? 3 : stop.outcome === "BLOCKED" ? 2 : 0,
    };
  }
}

const isStop = (value: StepResult): value is Stop => value !== "CONTINUE";

function bareResult(outcome: AutopilotOutcome, gate: AutopilotGate | null, message: string, nextAction: string, evidence: readonly string[] = []): AutopilotResult {
  return { outcome, gate, messages: [message], evidence: [...evidence], actions: [], checkpoint: null, incident: null, nextAction, modelCalls: 0, exitCode: outcome === "BLOCKED" ? 2 : outcome === "ENVIRONMENT_BLOCKED" ? 3 : 0 };
}

/** `bunty autopilot`: runs the governed loop until a human gate, a wait, or an unsafe failure. */
export async function runAutopilot(context: AutopilotContext, ops: AutopilotOps, options: AutopilotOptions): Promise<AutopilotResult> {
  const projectId = (context.projectId ?? AUTOPILOT_PROJECT) as BuntyId<"PRJ">;
  const now = context.now ?? (() => new Date().toISOString());
  if (projectId !== AUTOPILOT_PROJECT) return bareResult("BLOCKED", "POLICY", say.policyStop(`The governed engine runs for ${AUTOPILOT_PROJECT} only; ${projectId} was refused. Use: node scripts/bunty.mjs project continue --project ${projectId}`), "Use project continue for other projects.");
  const { actor } = options;
  if (actor.authMode !== "development" || typeof actor.actor !== "string" || !/^USR-[A-Z0-9]{10,}$/.test(actor.actor)) {
    const refused = refuse({ root: context.root, projectId, now }, "APPROVER_NOT_HUMAN", "The autopilot runs only for a named human: set BUNTY_AUTH_MODE=development and pass --as USR-<ID>. Production identity is fail-closed.");
    return bareResult("BLOCKED", "POLICY", say.policyStop("The autopilot runs only for a named human (BUNTY_AUTH_MODE=development and --as USR-<ID>)."), "Set BUNTY_AUTH_MODE=development and pass --as USR-<ID>.", refused.kind === "REFUSED" ? [`ERROR_ID: ${refused.failure.ERROR_ID}`, `INCIDENT_ID: ${refused.failure.INCIDENT_ID}`] : []);
  }
  const acquired = acquireProjectLease(context.root, projectId, { command: "autopilot", now, ...(options.leaseProbe ? { probe: options.leaseProbe } : {}) });
  if (acquired.kind === "WAITING") return bareResult("WAITING", null, say.waiting(acquired.message), `Another controller is running; run ${humanCommand("STATUS")} to watch it, and ${humanCommand("AUTOPILOT", { as: actor.actor })} again after it stops.`, [`LEASE_HELD: ${acquired.message}`]);
  if (acquired.kind === "LEASE_UNVERIFIABLE") return bareResult("BLOCKED", "HUMAN_DECISION", say.humanDecision(acquired.message), `Human decision: confirm that no BUNTY process holds ${acquired.path}, then ${humanCommand("MAINTENANCE", { apply: "", "break-lease": "", as: actor.actor })}.`, [`LEASE_UNVERIFIABLE: ${acquired.message}`]);
  const lease = acquired.lease;
  const recovered: string[] = [];
  const unsubscribe = onTornTailRecovered((recovery) => recovered.push(recovery.quarantinedTo));
  try {
    const before = recordTornTails(context.root, projectId, now, quarantinedTails(context.root, projectId));
    const result = await runAutopilotHeld(context, ops, options, projectId, now, lease, acquired.tookOver);
    const during = recordTornTails(context.root, projectId, now, recovered);
    return before.length + during.length === 0 ? result : { ...result, evidence: [...before, ...result.evidence, ...during] };
  } finally {
    unsubscribe();
    lease.release();
  }
}

/** Torn ledger tails quarantined by any process (`<ledger>.torn-<seq>`) for this project's governed ledgers. */
function quarantinedTails(root: string, projectId: string): string[] {
  const found: string[] = [];
  const scan = (dir: string, depth: number) => {
    if (!existsSync(dir) || depth < 0) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) scan(full, depth - 1);
      else if (/\.jsonl\.torn-\d+(?:-\d+)?$/.test(entry.name)) found.push(full);
    }
  };
  scan(join(root, "artifacts", "self-dev"), 1);
  scan(join(root, "artifacts", "phase5", projectId), 2);
  return found;
}

/** One STATE_CORRUPTION_RECOVERED incident per quarantined tail (idempotent: the quarantine path is the evidence key). */
function recordTornTails(root: string, projectId: BuntyId<"PRJ">, now: () => string, paths: readonly string[]): string[] {
  const lines: string[] = [];
  for (const path of [...new Set(paths)]) {
    const relativePath = relative(root, path).replace(/\\/g, "/");
    const recorded = recordAutopilotFailure({
      root,
      projectId,
      stage: "IDLE",
      code: "STATE_CORRUPTION_RECOVERED",
      detail: `A write that never finished left a torn final line; it was moved to ${relativePath} and every earlier entry verified, so nothing was lost or guessed.`,
      evidenceKey: relativePath,
      evidence: [relativePath],
      humanRequired: false,
      now,
      nextAction: `No action is needed; the quarantined bytes stay as evidence. Review with ${humanCommand("INCIDENTS")}.`,
    });
    if (!recorded.known) lines.push(`STATE_CORRUPTION_RECOVERED: ${relativePath} (INCIDENT_ID ${recorded.ref.INCIDENT_ID})`);
  }
  return lines;
}

async function runAutopilotHeld(context: AutopilotContext, ops: AutopilotOps, options: AutopilotOptions, projectId: BuntyId<"PRJ">, now: () => string, lease: ProjectLease, tookOver: LeaseRecord | null): Promise<AutopilotResult> {
  const { actor } = options;
  const store = new CheckpointStore(context.root, projectId, context.environmentId ?? "ENV-LOCAL", now);
  let checkpoint: AutopilotCheckpoint;
  try {
    checkpoint = store.load();
  } catch (error) {
    if (!(error instanceof CheckpointError)) throw error;
    const recorded = recordAutopilotFailure({ root: context.root, projectId, stage: "IDLE", code: error.code, detail: error.message, evidenceKey: error.message, humanRequired: true, now, nextAction: `Human review required: the autopilot checkpoint cannot be trusted (${error.code}); nothing was guessed. Inspect it with ${humanCommand("STATUS")} and ${humanCommand("INCIDENTS")}; the recovery source order is in docs/agents/BUNTY_MISSION_CONTRACT.md.` });
    const security = recorded.ref.CLASS === "SECURITY_EVENT";
    return { ...bareResult("BLOCKED", security ? "SECURITY_REVIEW" : "FAILURE_REVIEW", security ? say.securityStop(error.message) : say.failure(recorded.ref.CLASS, error.message), recorded.ref.NEXT_ACTION, [`ERROR_ID: ${recorded.ref.ERROR_ID}`, `INCIDENT_ID: ${recorded.ref.INCIDENT_ID}`, `ERROR_CLASS: ${recorded.ref.CLASS}`]), incident: recorded.ref };
  }
  const resumedFrom = checkpoint.CURRENT_STAGE;
  const runId = createBuntyId("RUN", sha(["AUTOPILOT", projectId, now(), checkpoint.UPDATED_AT, checkpoint.RUN_ID]));
  checkpoint = store.commit("AUTOPILOT_STARTED", { ...checkpoint, RUN_ID: runId, ENVIRONMENT_ID: context.environmentId ?? checkpoint.ENVIRONMENT_ID, RETRY_STATE: { ...checkpoint.RETRY_STATE, RUN_RECOVERIES: 0 } });
  const run = new AutopilotRun(context.root, projectId, ops, actor, store, checkpoint, options.budget ?? DEFAULT_RETRY_BUDGET, now);
  if (tookOver) run.evidence.push(`LEASE_TAKEOVER: the lease of dead controller pid ${tookOver.pid} (${tookOver.command}, ${tookOver.acquiredAt}) was moved aside`);
  if (ops.sweep) {
    try {
      run.evidence.push(await ops.sweep());
    } catch (error) {
      run.evidence.push(`JANITOR_FAILED: ${error instanceof Error ? error.message : String(error)} (nothing else depends on it; the run continues)`);
    }
  }
  if (!["IDLE", "HUMAN_GATE", "WAITING", "BLOCKED", "ENVIRONMENT_BLOCKED", "SELECT"].includes(resumedFrom)) run.say(say.resumedFrom(resumedFrom));
  if (checkpoint.CURRENT_WORK_ID) {
    const interrupted = run.recoverInterrupted(checkpoint.CURRENT_WORK_ID, checkpoint.CURRENT_SLICE);
    if (interrupted) return run.finish(interrupted);
  }
  const maxSteps = options.maxSteps ?? 40;
  for (let step = 0; step < maxSteps; step += 1) {
    let result: StepResult;
    if (!lease.held()) return run.finish(run.fail({ stage: run.checkpoint.CURRENT_STAGE, code: "LEASE_LOST", detail: "The controller lease was taken from this process; it stops without changing anything further.", evidenceKey: sha([lease.record.nonce, step]) }));
    lease.heartbeat();
    try {
      result = await run.step();
    } catch (error) {
      if (error instanceof CheckpointError) return run.finish(run.fail({ stage: run.checkpoint.CURRENT_STAGE, code: error.code, detail: error.message, evidenceKey: error.message }));
      const code = codeForError(error);
      const detail = error instanceof Error ? error.message : String(error);
      const stage = run.checkpoint.CURRENT_STAGE;
      const evidenceKey = sha([stage, code, detail, await ops.revision().catch(() => "unknown")]);
      if (["TIMEOUT", "NETWORK_FAILURE"].includes(code)) {
        const signature = createHash("sha256").update(JSON.stringify(["TRANSIENT", stage, code])).digest("hex").slice(0, 16);
        const decision = decideRetry(run.checkpoint.RETRY_STATE, { signature, stage, code, evidenceKey: `${evidenceKey}:${step}` }, options.budget ?? DEFAULT_RETRY_BUDGET, now());
        if (decision.verdict === "RETRY") {
          run.stage(stage, { RETRY_STATE: decision.state }, `TRANSIENT_RETRY_${code}`);
          continue;
        }
        return run.finish(run.fail({ stage, code, detail: `${decision.verdict}: ${decision.reason} ${detail}`, evidenceKey, repeated: decision.verdict === "NO_MORE_BLIND_RETRY", retryCount: decision.retryCount }));
      }
      return run.finish(run.fail({ stage, code, detail: `Unexpected failure: ${detail}`, evidenceKey }));
    }
    if (isStop(result)) return run.finish(result);
  }
  return run.finish(run.fail({ stage: run.checkpoint.CURRENT_STAGE, code: "STEP_BUDGET_EXHAUSTED", detail: `The autopilot made ${maxSteps} steps without reaching a gate; it stops rather than loop.`, evidenceKey: sha([run.actions]) }));
}
