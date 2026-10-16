import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { stableEvidenceHash } from "../../../packages/evidence/src/index.js";
import { AuthorizationEngine } from "../../../packages/security/src/auth.js";
import {
  detectTestSandbox,
  engineeringProjects,
  ensureProjectRepository,
  runEngineeringMission,
  canonicalAcceptanceIssues,
  classifyEngineeringMission,
  type BudgetSnapshot,
  type CandidateRepair,
  type EngineeringProject,
  type ExecutorDeps,
  type StagedValidation,
  type TestSandbox,
  worktreePathFor,
} from "../../engineering-executor/src/index.js";
import { sandboxIdentity, verifyAttestation } from "./baseline-attestation.js";
import { systemResourceProbe, type ResourcePreflight, type ResourceProbe } from "./resource-preflight.js";
import { createSelector, securityShardsFor, stage1Files } from "./validation-plan.js";
import { assessNextAttempt, changedLinesOf, createAttemptLedger, executorBudgetFor, modelCallsUsed, recordAttempt, repairsUsed, signaturesOf, type AttemptLedger } from "./anti-thrashing.js";
import { classifyNoCandidate, classifyPathRejection, classifyReviewedCandidate, repairEvidenceIssues, type AttemptClassification, type AttemptDisposition } from "./repair-gate.js";
import { decideChangePackage, implementerPrincipal, type ApprovalRecord } from "./approval-gate.js";
import { AuditLedger, readLedger } from "./audit-ledger.js";
import { environmentRecoveryCountFor, MAX_ENVIRONMENT_RECOVERIES, preservedCandidateFor, workOrderCounters, type PreservedCandidate } from "./environment-recovery.js";
import { loadHarnessRemediations, reverifyRemediations, type HarnessRemediation } from "./phase5/harness-remediations.js";
import { buildChangePackage, verifyPatchIntegrity, type ChangePackage } from "./change-package.js";
import { reviewChange, type ChangeReview } from "./change-review.js";
import { buildContextRecord, executorGoalFor, type ContextRecord } from "./context-builder.js";
import { CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY } from "./dependency-context.js";
import { persistCandidateEvidence } from "./candidate-evidence.js";
import { evaluateRootCause } from "./root-cause.js";
import { recordModelUsage, routeTask, type ModelUsageRecord, type RouteDecision } from "./model-router.js";
import { LedgerMarkedModelAdapter } from "./model-call-ledger.js";
import { PathEnforcingModelAdapter, checkApprovedChangeSet, type PathViolation, type RejectedProposal } from "./path-enforcement.js";
import { checkChangeBoundary, collectWorktreeChanges, protectedDependencyClosure, protectedMatch, type BoundaryResult } from "./protected-boundary.js";
import { buildRepositoryIndex, readRevisionFiles, writeRepositoryIndex } from "./repo-index.js";
import { sliceRunIssues } from "./phase5/work-order-compiler.js";
import { ScopeAuthorizationError, resolveScopeGrant, type ScopeGrant } from "./scope-authorization.js";
import { verifyChangePackage, type StagedVerification, type VerificationResult } from "./verification.js";
import { inScope, readyWorkOrder, reopenForStaleBaseReplay, transitionWorkOrder, validateWorkOrder, type WorkOrder } from "./work-order.js";
import { MAX_STALE_BASE_REPLAYS, analyzeStaleBase, replayCandidate, type StaleBaseAnalysis } from "./stale-base.js";
import { writeFileAtomicSync } from "./atomic-file.js";
import { verificationExtensionLimit } from "./verification-extension.js";

export interface RunWorkOrderOptions {
  readonly root: string;
  readonly order: WorkOrder;
  /** The human who submits the work order; must hold RUN_WRITE on the project. */
  readonly requester: AuthenticatedPrincipal;
  readonly executorDeps?: Omit<ExecutorDeps, "budgetLimits" | "baseCommit">;
  readonly verificationSandbox?: TestSandbox;
  readonly now?: () => string;
  /** Staged validation is always on for BUNTY's own repository; other projects may opt in. */
  readonly stagedValidation?: boolean;
  /** Resource check before the run and before the full regression; BUNTY defaults to measuring this machine. */
  readonly resourceProbe?: ResourceProbe;
  /**
   * ENVIRONMENT_RECOVERY (DEC-036): verify the preserved candidate of a work order whose verification was interrupted,
   * at its original base revision, with no new patch and no coding-model call unless the result proves a repairable defect.
   */
  readonly reverify?: boolean;
  /**
   * STALE_BASE_RECOVERY (DEC-037): replay the PROPOSED candidate onto the current HEAD and verify it again, with the same
   * patch and no coding-model call. Any conflict stops for a human.
   */
  readonly replayStaleBase?: boolean;
}

export interface WorkOrderProposal {
  readonly order: WorkOrder;
  readonly projectRepository: string;
  readonly worktree: string;
  readonly implementer: AuthenticatedPrincipal;
  readonly tenantId: BuntyId<"ORG">;
  readonly changePackage: ChangePackage;
  readonly review: ChangeReview;
  readonly verification: VerificationResult;
  readonly patchPath: string;
}

export interface WorkOrderRun {
  readonly order: WorkOrder;
  readonly ledgerPath: string;
  readonly revision?: string;
  readonly context?: ContextRecord;
  readonly attempts: AttemptLedger;
  readonly runs: readonly { readonly runId: BuntyId<"RUN">; readonly planId?: BuntyId<"PLAN">; readonly outcome: string; readonly worktree?: string }[];
  readonly boundary?: BoundaryResult;
  readonly changePackage?: ChangePackage;
  readonly verification?: VerificationResult;
  readonly review?: ChangeReview;
  readonly usage: ModelUsageRecord;
  readonly proposalPath?: string;
  readonly stopReason: string;
  readonly attestationId?: string;
  readonly resourcePreflights?: readonly ResourcePreflight[];
  /** Validation was refused for lack of resources: neither a pass nor a failure of the change. */
  readonly environmentBlocked?: boolean;
  /** How the last attempt was classified when the run stopped without a proposal (DEC-035). */
  readonly disposition?: AttemptDisposition;
}

const classified = (item: AttemptClassification) => ({ disposition: item.disposition, dispositionCode: item.code, ...(item.evidence ? { repairEvidence: item.evidence } : {}) });

function candidateFiles(worktree: string, changePackage: ChangePackage): CandidateRepair["files"] {
  return changePackage.FILES_CHANGED.filter((file) => file.status !== "D").map((file) => ({ path: file.path, content: readFileSync(join(worktree, file.path), "utf8") }));
}

export const ENVIRONMENT_RESOURCE_BLOCKED = "ENVIRONMENT_RESOURCE_BLOCKED";

export function proposalPath(root: string, workId: BuntyId<"WORK">): string {
  return join(root, "artifacts", "self-dev", workId, "proposal.json");
}

function rejectedUsageSnapshot(rejected: RejectedProposal, limits: BudgetSnapshot["limits"]): BudgetSnapshot {
  // The executor already counted the call; only the tokens and cost of the rejected completion are added here.
  return { modelCalls: 0, inputTokens: rejected.inputTokens, outputTokens: rejected.outputTokens, costUsd: rejected.costUsd, elapsedMs: 0, retries: 0, limits };
}

function pathFeedback(attempt: number, order: WorkOrder, violations: readonly PathViolation[]): string {
  return `Attempt ${attempt} was rejected before acceptance: ${violations.map((item) => `${item.path} (${item.code})`).join(", ")}. Create or change exactly these paths and no others: ${order.ALLOWED_SCOPE.join(", ")}.`;
}

const crossesBoundary = (violations: readonly PathViolation[]): boolean => violations.some((item) => item.code === "PROTECTED_PATH" || item.code === "PATH_TRAVERSAL");

function projectFor(order: WorkOrder, root: string): EngineeringProject {
  const project = engineeringProjects(root).find((item) => item.id === order.PROJECT_ID);
  if (!project) throw new Error(`${order.PROJECT_ID} is not a registered engineering project.`);
  return project;
}

/**
 * Runs one work order through BASELINE, ISOLATED CHANGE, DIFF, VALIDATION and REVIEW, then stops at PROPOSED for a human decision
 * or at HUMAN_REVIEW_REQUIRED. Every step is written to the work order's hash-chained ledger. Nothing is committed or deployed.
 */
export async function runWorkOrder(options: RunWorkOrderOptions): Promise<WorkOrderRun> {
  const { root, requester } = options;
  let order = options.order;
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, options.now);
  const project = projectFor(order, root);
  const routes: RouteDecision[] = (["INDEX", "CONTEXT", "BOUNDARY", "PLANNING", "PATCHING", "VERIFICATION", "REVIEW"] as const).map((task) => routeTask(task));
  const snapshots: BudgetSnapshot[] = [];
  let attempts = createAttemptLedger(order);
  const runs: { runId: BuntyId<"RUN">; planId?: BuntyId<"PLAN">; outcome: string; worktree?: string }[] = [];
  const preflights: ResourcePreflight[] = [];
  let attestationId: string | undefined;
  let stale: { readonly proposal: WorkOrderProposal; readonly analysis: StaleBaseAnalysis; readonly patchPath: string } | undefined;
  const finish = (extra: Partial<WorkOrderRun> & { stopReason: string }): WorkOrderRun => {
    // A replay that stopped before its own verdict leaves the stale proposal standing; it must never become runnable.
    if (stale && (order.STATUS === "READY" || order.STATUS === "RUNNING")) order = { ...order, STATUS: "PROPOSED" };
    const usage = recordModelUsage(order, snapshots, routes);
    const overBudget = usage.status === "HUMAN_REVIEW_REQUIRED" && order.STATUS === "PROPOSED";
    if (overBudget) order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
    // RUN_RESULT is the governed end of the run: work-order.json is written later and may be lost to a crash.
    ledger.append("RUN_RESULT", { WORK_ID: order.WORK_ID }, { order, stopReason: extra.stopReason, runs: runs.map((run) => run.runId) });
    ledger.append("USAGE_RECORDED", { WORK_ID: order.WORK_ID }, usage);
    if (overBudget) ledger.append("HALTED", { WORK_ID: order.WORK_ID }, { reason: `over budget: ${usage.overBudget.join("; ")}` });
    return { order, ledgerPath: ledger.path, attempts, runs, usage, ...(attestationId ? { attestationId } : {}), ...(preflights.length ? { resourcePreflights: [...preflights] } : {}), ...extra };
  };

  const tenantId = requester.scope.tenantId;
  const requesterDecision = new AuthorizationEngine().evaluate(requester, {
    action: "RUN_WRITE",
    resource: { kind: "RUN", resourceId: order.WORK_ID, tenantId, projectId: order.PROJECT_ID, sensitivity: "INTERNAL" },
  });
  if (requesterDecision.decision !== "ALLOW" || requester.serviceId !== undefined || requester.userId !== order.REQUESTER) {
    ledger.append("WORK_REFUSED", { WORK_ID: order.WORK_ID }, { reason: requesterDecision.decision !== "ALLOW" ? requesterDecision.reason : "the requester must be the human named in the work order" });
    if (order.STATUS === "DRAFT" || order.STATUS === "READY") order = transitionWorkOrder(order, "REJECTED");
    return finish({ stopReason: "requester not authorized" });
  }

  let preserved: PreservedCandidate | undefined;
  const counters = workOrderCounters(options.reverify || options.replayStaleBase ? readLedger(ledger.path) : []);
  if (options.reverify) {
    let remediations: readonly HarnessRemediation[];
    try {
      remediations = reverifyRemediations(loadHarnessRemediations(root), root);
    } catch (error) {
      ledger.append("REVERIFY_REFUSED", { WORK_ID: order.WORK_ID }, { reason: `remediation registry unreadable: ${(error as Error).message}`, modelCalls: 0 });
      return finish({ stopReason: `REVERIFY_REFUSED: remediation registry unreadable` });
    }
    const found = preservedCandidateFor({ workId: order.WORK_ID, status: order.STATUS, entries: readLedger(ledger.path), remediations, commandTimeoutMs: project.profile.commandTimeoutMs });
    if ("reason" in found) {
      ledger.append("REVERIFY_REFUSED", { WORK_ID: order.WORK_ID }, { reason: found.reason, modelCalls: 0 });
      return finish({ stopReason: `REVERIFY_REFUSED: ${found.reason}` });
    }
    const sameRecoveryCount = environmentRecoveryCountFor(readLedger(ledger.path), found.code, found.remediationId);
    const currentHead = (await ensureProjectRepository(project)).headCommit;
    const effectiveVerificationLimit = verificationExtensionLimit(readLedger(ledger.path), order.WORK_ID, currentHead, order.TOOL_BUDGET.maxVerificationRuns);
    const extensionAuthorized = effectiveVerificationLimit > order.TOOL_BUDGET.maxVerificationRuns;
    const limit =
      sameRecoveryCount >= MAX_ENVIRONMENT_RECOVERIES && !extensionAuthorized
        ? { code: "ENVIRONMENT_RECOVERY_EXHAUSTED", reason: `ENVIRONMENT_RECOVERY_EXHAUSTED: ${sameRecoveryCount} of ${MAX_ENVIRONMENT_RECOVERIES} environment recoveries used for ${found.remediationId ?? found.code}` }
        : counters.VERIFICATION_RUN_COUNT >= effectiveVerificationLimit
          ? { code: "VERIFICATION_RUN_LIMIT", reason: `VERIFICATION_RUN_LIMIT: ${counters.VERIFICATION_RUN_COUNT} of ${effectiveVerificationLimit} verification runs used` }
          : undefined;
    if (limit) {
      ledger.append("HALTED", { WORK_ID: order.WORK_ID, PATCH_ID: found.changePackage.PATCH_ID }, { reason: limit.reason, disposition: "HUMAN_DECISION", code: limit.code, counters, modelCalls: 0 });
      return finish({ stopReason: limit.reason, disposition: "HUMAN_DECISION" });
    }
    if (!existsSync(worktreePathFor(root, found.runId))) {
      const reason = `the worktree of ${found.changePackage.PATCH_ID} no longer exists; the candidate cannot be re-verified in place.`;
      ledger.append("REVERIFY_REFUSED", { WORK_ID: order.WORK_ID }, { reason, modelCalls: 0 });
      return finish({ stopReason: `REVERIFY_REFUSED: ${reason}` });
    }
    preserved = found;
    attempts = createAttemptLedger(order, { repairs: counters.REPAIR_COUNT, modelCalls: counters.MODEL_CALLS });
  }

  if (options.replayStaleBase) {
    const refuse = (reason: string) => {
      ledger.append("STALE_BASE_REFUSED", { WORK_ID: order.WORK_ID }, { reason, counters, modelCalls: 0 });
      return finish({ stopReason: `STALE_BASE_REFUSED: ${reason}` });
    };
    if (order.STATUS !== "PROPOSED") return refuse(`${order.WORK_ID} is ${order.STATUS}; only a PROPOSED candidate is replayed.`);
    let proposal: WorkOrderProposal;
    let patch: string;
    try {
      proposal = loadProposal(root, order.WORK_ID);
      patch = readFileSync(proposal.patchPath, "utf8");
    } catch (error) {
      return refuse(`the proposal of ${order.WORK_ID} cannot be read: ${(error as Error).message}`);
    }
    const { changePackage, review } = proposal;
    if (review.verdict !== "PASS" || review.PATCH_ID !== changePackage.PATCH_ID) return refuse(`the proposal review is ${review.verdict} for ${review.PATCH_ID}; only a PASS review of ${changePackage.PATCH_ID} is replayed.`);
    if (!verifyPatchIntegrity(changePackage, patch)) return refuse(`the stored patch no longer matches ${changePackage.PATCH_ID}.`);
    if (counters.STALE_BASE_REPLAY_COUNT >= MAX_STALE_BASE_REPLAYS) return refuse(`STALE_BASE_REPLAY_EXHAUSTED: ${counters.STALE_BASE_REPLAY_COUNT} of ${MAX_STALE_BASE_REPLAYS} stale-base replays used.`);
    const head = (await ensureProjectRepository(project)).headCommit;
    const analysis = await analyzeStaleBase({ repository: project.repository, head, changePackage, missionRefs: [order.WORK_ID, order.MISSION_ID ?? "", order.SLICE?.SLICE_ID ?? ""] });
    if (analysis.status === "CURRENT") return refuse(`${changePackage.PATCH_ID} is already based on HEAD ${head.slice(0, 12)}; nothing to replay.`);
    const denied = readLedger(ledger.path).filter((entry) => entry.event === "DECISION_DENIED" && (entry.data as { PATCH_ID?: string }).PATCH_ID === changePackage.PATCH_ID).at(-1)?.data as { APPROVAL_ID?: string; reason?: string } | undefined;
    ledger.append("STALE_BASE_DETECTED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { status: analysis.status, baseRevision: analysis.base, head: analysis.head, changedFiles: analysis.changedFiles.length, changedSample: analysis.changedFiles.slice(0, 50), overlap: analysis.overlap, relatedCommits: analysis.relatedCommits, reason: analysis.reason, deniedApprovalId: denied?.APPROVAL_ID ?? null, deniedReason: denied?.reason ?? null, modelCalls: 0 });
    if (analysis.status === "CONFLICT") {
      order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
      ledger.append("STALE_BASE_CONFLICT", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { overlap: analysis.overlap, relatedCommits: analysis.relatedCommits, reason: analysis.reason, repairRequired: analysis.overlap.length > 0, modelCalls: 0 });
      ledger.append("HALTED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { reason: `STALE_BASE_CONFLICT: ${analysis.reason}`, disposition: "HUMAN_DECISION", code: "STALE_BASE_CONFLICT", modelCalls: 0 });
      return finish({ stopReason: `STALE_BASE_CONFLICT: ${analysis.reason}`, disposition: "HUMAN_DECISION" });
    }
    stale = { proposal, analysis, patchPath: proposal.patchPath };
  }

  const staged = project.id === "PRJ-PHASE1000" || options.stagedValidation === true;
  const probe = options.resourceProbe ?? (project.id === "PRJ-PHASE1000" ? systemResourceProbe(root, project.profile.sandbox.memory) : undefined);
  const resourcesBlocked = async (stage: string): Promise<ResourcePreflight | undefined> => {
    if (!staged || !probe) return undefined;
    const result = await probe(stage);
    preflights.push(result);
    ledger.append("RESOURCE_PREFLIGHT", { WORK_ID: order.WORK_ID }, result);
    if (result.status === "OK") return undefined;
    ledger.append(ENVIRONMENT_RESOURCE_BLOCKED, { WORK_ID: order.WORK_ID }, { stage, issues: result.issues });
    return result;
  };
  const blockedBeforeRun = await resourcesBlocked("RUN");
  if (blockedBeforeRun) return finish({ stopReason: `${ENVIRONMENT_RESOURCE_BLOCKED}: ${blockedBeforeRun.issues.join("; ")}`, environmentBlocked: true });

  const baseline = await ensureProjectRepository(project);
  const index = await buildRepositoryIndex(project.repository, preserved?.changePackage.BASE_REVISION ?? baseline.headCommit);
  writeRepositoryIndex(root, index);
  const closure = protectedDependencyClosure(index);
  let grant: ScopeGrant | undefined;
  try {
    grant = resolveScopeGrant(root, order, closure);
  } catch (error) {
    if (!(error instanceof ScopeAuthorizationError)) throw error;
    ledger.append("WORK_REJECTED", { WORK_ID: order.WORK_ID }, { issues: error.reasons, scopeAuthorization: "REFUSED" });
    if (order.STATUS === "DRAFT" || order.STATUS === "READY") order = transitionWorkOrder(order, "REJECTED");
    return finish({ revision: index.revision, stopReason: `invalid work order: ${error.message}` });
  }
  const validation = validateWorkOrder(order, closure, grant);
  if (!validation.valid) {
    ledger.append("WORK_REJECTED", { WORK_ID: order.WORK_ID }, { issues: validation.issues });
    if (order.STATUS === "DRAFT" || order.STATUS === "READY") order = transitionWorkOrder(order, "REJECTED");
    return finish({ revision: index.revision, stopReason: `invalid work order: ${validation.issues.join(" ")}` });
  }
  const sliceIssues = await sliceRunIssues(root, project.repository, order);
  if (sliceIssues.length > 0) {
    ledger.append("WORK_REFUSED", { WORK_ID: order.WORK_ID }, { reason: "SLICE_DEPENDENCY_UNMET", issues: sliceIssues });
    return finish({ revision: index.revision, stopReason: `SLICE_DEPENDENCY_UNMET: ${sliceIssues.join(" ")}` });
  }
  if (preserved) {
    ledger.append("ENVIRONMENT_RECOVERY_STARTED", { WORK_ID: order.WORK_ID, PATCH_ID: preserved.changePackage.PATCH_ID, ...(preserved.priorIncidentId ? { INCIDENT_ID: preserved.priorIncidentId as BuntyId<"INC"> } : {}) }, { code: preserved.code, PATCH_ID: preserved.changePackage.PATCH_ID, baseRevision: preserved.changePackage.BASE_REVISION, priorTestRunId: preserved.priorTestRunId ?? null, remediationId: preserved.remediationId ?? null, interruption: preserved.interruption ?? null, counters, modelCalls: 0 });
    order = transitionWorkOrder(order, "READY");
  }
  if (stale) {
    const archived = join(root, "artifacts", "self-dev", order.WORK_ID, `proposal.${stale.proposal.changePackage.PATCH_ID}.${stale.analysis.base.slice(0, 12)}.json`);
    if (!existsSync(archived)) writeFileAtomicSync(archived, readFileSync(proposalPath(root, order.WORK_ID), "utf8"));
    ledger.append("STALE_BASE_REPLAY_STARTED", { WORK_ID: order.WORK_ID, PATCH_ID: stale.proposal.changePackage.PATCH_ID }, { baseRevision: stale.analysis.base, head: stale.analysis.head, archivedProposal: archived, counters, modelCalls: 0 });
    order = reopenForStaleBaseReplay(order);
  }
  if (order.STATUS === "DRAFT") order = readyWorkOrder(order, closure, grant);
  if (order.STATUS !== "READY") throw new Error(`Work order ${order.WORK_ID} is ${order.STATUS}; only READY work orders run.`);
  ledger.append("BASELINE", { WORK_ID: order.WORK_ID }, { order, revision: index.revision, indexHash: index.indexHash, protectedDependencies: closure.size, routes, uncommittedChangesExcluded: baseline.uncommittedChanges, scopeGrant: grant ? { GRANT_ID: grant.GRANT_ID, MISSION_ID: grant.MISSION_ID, CAPABILITY_ID: grant.CAPABILITY_ID, PATHS: grant.PATHS, APPROVED_BY: grant.APPROVED_BY, DECISION: grant.DECISION } : null });

  let sharedSandbox: TestSandbox | undefined;
  let validationDeps: StagedValidation | undefined;
  let stagedVerification: StagedVerification | undefined;
  if (staged) {
    sharedSandbox = options.executorDeps?.sandbox ?? options.verificationSandbox ?? (await detectTestSandbox(root, project));
    const identity = await sandboxIdentity(project, sharedSandbox);
    const check = await verifyAttestation({ root, project, revision: index.revision, identity });
    ledger.append("ATTESTATION_CHECKED", { WORK_ID: order.WORK_ID }, { valid: check.valid, revision: index.revision, attestationId: check.attestation?.attestationId, bodySha256: check.attestation?.bodySha256, identity, issues: check.issues });
    if (!check.valid || !check.attestation || !check.facts) return finish({ revision: index.revision, stopReason: `BASELINE_ATTESTATION_INVALID: ${check.issues.map((issue) => `${issue.code} (${issue.detail})`).join("; ")}` });
    const { attestation, facts } = check;
    let security: readonly string[];
    let baselineFiles: readonly string[];
    try {
      security = securityShardsFor(project.id, facts.manifest);
      baselineFiles = stage1Files(index, facts.manifest, order.ALLOWED_SCOPE, security);
    } catch (error) {
      const reason = `${(error as { code?: string }).code ?? "VALIDATION_PLAN_INVALID"}: ${(error as Error).message}`;
      ledger.append("VALIDATION_REFUSED", { WORK_ID: order.WORK_ID }, { reason });
      return finish({ revision: index.revision, stopReason: reason });
    }
    attestationId = attestation.attestationId;
    validationDeps = { attestationId: attestation.attestationId, baselineFiles, select: createSelector({ index, manifest: facts.manifest, baseRevision: index.revision, testPattern: project.profile.featureScope.testFilePattern, security }) };
    stagedVerification = { attestation, manifest: facts.manifest };
    ledger.append("VALIDATION_PLANNED", { WORK_ID: order.WORK_ID }, { attestationId: attestation.attestationId, manifestSha256: facts.manifest.sha256, stage1: baselineFiles, security, fullRegressionShards: facts.manifest.shards.length, attestedTests: attestation.totals.tests });
  }

  const contents = await readRevisionFiles(project.repository, index.revision, index.files.filter((file) => file.kind !== "OTHER" && file.bytes <= 200_000).map((file) => file.path));
  const context = buildContextRecord(index, order, (path) => contents.get(path), undefined, closure, grant);
  ledger.append("CONTEXT_BUILT", { WORK_ID: order.WORK_ID, CONTEXT_ID: context.CONTEXT_ID }, context);
  order = transitionWorkOrder(order, "RUNNING");
  const missingDependencies = (context.REQUIRED_DEPENDENCIES ?? []).filter((item) => item.STATUS === "MISSING");
  if (missingDependencies.length > 0) {
    const reason = `${CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY}: ${missingDependencies.map((item) => `${item.PATH} (${item.REASON})`).join("; ")}; no model call is made`;
    ledger.append(CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY, { WORK_ID: order.WORK_ID, CONTEXT_ID: context.CONTEXT_ID }, { missing: missingDependencies, modelCalls: 0 });
    order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
    ledger.append("HALTED", { WORK_ID: order.WORK_ID }, { reason, disposition: "HUMAN_DECISION", code: CONTEXT_INCOMPLETE_REQUIRED_DEPENDENCY, modelCalls: 0 });
    return finish({ revision: index.revision, context, stopReason: reason, disposition: "HUMAN_DECISION" });
  }
  const readOnlyContext = context.FILES_SELECTED.filter((item) => item.REQUIRED).map((item) => ({ path: item.path, reason: item.why }));

  const implementer = implementerPrincipal(order, tenantId);
  const handoff = executorGoalFor(order, context);
  const contractIssues = handoff.acceptance ? canonicalAcceptanceIssues(handoff.acceptance) : [];
  const handoffFlow = classifyEngineeringMission(handoff.goal);
  if (handoff.acceptance && handoffFlow.flow !== "BOUNDED_CHANGE") contractIssues.push(`Canonical acceptance criteria apply only to bounded-change missions; the goal was classified as ${handoffFlow.type}.`);
  if (contractIssues.length > 0) {
    const reason = `ACCEPTANCE_CONTRACT_INVALID: ${contractIssues.join(" ")}`;
    ledger.append("ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: order.WORK_ID }, { reason, issues: contractIssues });
    order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
    return finish({ revision: index.revision, context, stopReason: reason });
  }
  const { model: suppliedModel, modelFactory, validation: _callerValidation, ...otherDeps } = options.executorDeps ?? {};
  let codingModel = suppliedModel;
  let modelBuilt = suppliedModel !== undefined;
  const modelForAttempt = () => {
    if (!modelBuilt) {
      codingModel = modelFactory?.();
      modelBuilt = true;
    }
    return codingModel;
  };
  let lastFeedback: string[] = [];
  let repairCandidate: CandidateRepair | undefined;
  let latest: { boundary?: BoundaryResult; changePackage?: ChangePackage; patch?: string; verification?: VerificationResult; review?: ChangeReview; worktree?: string } = {};
  let verificationRuns = counters.VERIFICATION_RUN_COUNT;

  type Reviewed = { readonly stop: WorkOrderRun } | { readonly stop?: undefined; readonly verification: VerificationResult; readonly review: ChangeReview };
  const verifyAndReview = async (worktree: string, changePackage: ChangePackage, patch: string, boundary: BoundaryResult, spent: { readonly modelCalls: number; readonly executorRetries: number }): Promise<Reviewed> => {
    const blockedBeforeRegression = await resourcesBlocked("STAGE_4");
    if (blockedBeforeRegression) {
      if (stale) return { stop: finish({ boundary, changePackage, revision: index.revision, context, stopReason: `${ENVIRONMENT_RESOURCE_BLOCKED}: ${blockedBeforeRegression.issues.join("; ")}; the stale-base replay resumes later`, environmentBlocked: true }) };
      order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
      ledger.append("HALTED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { reason: `${ENVIRONMENT_RESOURCE_BLOCKED} before the full regression; the patch is neither passed nor failed`, ...(preserved ? { disposition: "ENVIRONMENT_RECOVERY", code: preserved.code } : {}) });
      return { stop: finish({ boundary, changePackage, revision: index.revision, context, stopReason: `${ENVIRONMENT_RESOURCE_BLOCKED}: ${blockedBeforeRegression.issues.join("; ")}`, environmentBlocked: true, disposition: "ENVIRONMENT_RECOVERY" }) };
    }
    if (!stale && verificationRuns >= order.TOOL_BUDGET.maxVerificationRuns) {
      const reason = `VERIFICATION_RUN_LIMIT: ${verificationRuns} of ${order.TOOL_BUDGET.maxVerificationRuns} verification runs used`;
      order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
      ledger.append("HALTED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { reason, disposition: "HUMAN_DECISION", code: "VERIFICATION_RUN_LIMIT" });
      return { stop: finish({ boundary, changePackage, revision: index.revision, context, stopReason: reason, disposition: "HUMAN_DECISION" }) };
    }
    if (!stale) verificationRuns += 1;
    const verificationSandbox = options.verificationSandbox ?? sharedSandbox;
    const verification = await verifyChangePackage({ worktree, project, order, changePackage, root, ...(verificationSandbox ? { sandbox: verificationSandbox } : {}), ...(stagedVerification ? { staged: stagedVerification } : {}) });
    ledger.append("VERIFIED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID, TEST_RUN_ID: verification.TEST_RUN_ID }, verification);
    const review = reviewChange({ order, project, changePackage, patch, boundary, verification, index });
    ledger.append("REVIEWED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID, TEST_RUN_ID: verification.TEST_RUN_ID, REVIEW_ID: review.REVIEW_ID }, review);
    latest = { boundary, changePackage, patch, verification, review, worktree };
    if (review.verdict !== "PASS") return { verification, review };
    order = transitionWorkOrder(order, "PROPOSED");
    const proposal: WorkOrderProposal = { order, projectRepository: project.repository, worktree, implementer, tenantId, changePackage, review, verification, patchPath: changePackage.patchPath ?? "" };
    const path = proposalPath(root, order.WORK_ID);
    mkdirSync(join(root, "artifacts", "self-dev", order.WORK_ID), { recursive: true });
    const proposalJson = `${JSON.stringify(proposal, null, 2)}\n`;
    writeFileAtomicSync(path, proposalJson);
    ledger.append("PROPOSED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID, REVIEW_ID: review.REVIEW_ID }, { awaiting: "human APPROVE or REJECT", proposal: path, proposalSha256: createHash("sha256").update(proposalJson).digest("hex") });
    attempts = recordAttempt(attempts, { executorOutcome: "VERIFIED", patchSha256: changePackage.patchSha256, changedLines: changedLinesOf(patch), failureSignatures: [], rootCause: "review PASS", boundaryDenied: false, modelCalls: spent.modelCalls, executorRetries: spent.executorRetries });
    return { stop: finish({ ...latest, revision: index.revision, context, proposalPath: path, stopReason: "PROPOSED: awaiting a human decision" }) };
  };
  const failuresOf = (verification: VerificationResult, review: ChangeReview) => [
    ...verification.checks.flatMap((check) => (check.failingTests ?? []).map((name) => ({ name, file: check.name }))),
    ...review.checks.filter((check) => !check.passed).map((check) => ({ name: `${check.id}: ${check.detail}` })),
  ];
  const reviewFeedback = (attemptNumber: number, review: ChangeReview) => `Previous attempt ${attemptNumber} was not accepted by BUNTY's review: ${review.checks.filter((check) => !check.passed).map((check) => `${check.id} (${check.detail.slice(0, 200)})`).join("; ")}`;

  if (stale) {
    const original = stale.proposal.changePackage;
    const halt = (code: string, reason: string, disposition: AttemptDisposition, extra: Partial<WorkOrderRun> = {}) => {
      order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
      ledger.append("HALTED", { WORK_ID: order.WORK_ID, PATCH_ID: original.PATCH_ID }, { reason: `${code}: ${reason}`, disposition, code, modelCalls: 0 });
      return finish({ revision: index.revision, context, ...extra, stopReason: `${code}: ${reason}`, disposition });
    };
    const replayed = await replayCandidate({ project, root, workId: order.WORK_ID, head: index.revision, changePackage: original, patchPath: stale.patchPath });
    if (replayed.status === "CONFLICT") {
      ledger.append("STALE_BASE_CONFLICT", { WORK_ID: order.WORK_ID, PATCH_ID: original.PATCH_ID }, { overlap: [], relatedCommits: [], reason: replayed.reason, repairRequired: true, runId: replayed.runId, modelCalls: 0 });
      return halt("STALE_BASE_CONFLICT", replayed.reason, "HUMAN_DECISION");
    }
    const changes = await collectWorktreeChanges(replayed.worktree, index.revision);
    const boundary = checkChangeBoundary(changes.entries, changes.addedLines, closure, grant);
    ledger.append("BOUNDARY_CHECKED", { WORK_ID: order.WORK_ID }, boundary);
    const approvedPaths = checkApprovedChangeSet(order, changes.entries, closure, grant);
    ledger.append("APPROVED_PATHS_CHECKED", { WORK_ID: order.WORK_ID }, approvedPaths);
    if (boundary.decision === "DENY") return halt("PROTECTED_BOUNDARY", `the replayed ${original.PATCH_ID} crosses the protected boundary at HEAD`, "POLICY_BLOCK", { boundary });
    if (approvedPaths.decision === "DENY") return halt("UNAPPROVED_PATH", `the replayed ${original.PATCH_ID} changes paths outside the approved scope at HEAD`, "POLICY_BLOCK", { boundary });
    const changePackage: ChangePackage = { ...replayed.changePackage, ...(original.patchPath ? { patchPath: original.patchPath } : {}) };
    ledger.append("CANDIDATE_REPLAYED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { PATCH_ID: changePackage.PATCH_ID, patchSha256: changePackage.patchSha256, fromBaseRevision: original.BASE_REVISION, baseRevision: index.revision, branch: changePackage.BRANCH, runId: replayed.runId, reusedWorktree: replayed.reused, newPatch: false, modelCalls: 0 });
    const outcome = await verifyAndReview(replayed.worktree, changePackage, replayed.patch, boundary, { modelCalls: 0, executorRetries: 0 });
    if (outcome.stop) return outcome.stop;
    const gate = classifyReviewedCandidate({ verification: outcome.verification, review: outcome.review });
    return halt("STALE_BASE_REPLAY_FAILED", `the replayed ${changePackage.PATCH_ID} did not pass at HEAD ${index.revision.slice(0, 12)} (${gate.code}); no model call is made`, gate.disposition, { boundary, changePackage, verification: outcome.verification, review: outcome.review });
  }

  if (preserved) {
    const worktree = worktreePathFor(root, preserved.runId);
    const changes = await collectWorktreeChanges(worktree, index.revision);
    const boundary = checkChangeBoundary(changes.entries, changes.addedLines, closure, grant);
    ledger.append("BOUNDARY_CHECKED", { WORK_ID: order.WORK_ID }, boundary);
    const approvedPaths = checkApprovedChangeSet(order, changes.entries, closure, grant);
    ledger.append("APPROVED_PATHS_CHECKED", { WORK_ID: order.WORK_ID }, approvedPaths);
    const packaged = await buildChangePackage({ worktree, baseRevision: index.revision, branch: preserved.changePackage.BRANCH, workId: order.WORK_ID });
    const refusal =
      boundary.decision === "DENY" ? "PROTECTED_BOUNDARY"
      : approvedPaths.decision === "DENY" ? "UNAPPROVED_PATH"
      : packaged.status !== "PACKAGED" ? packaged.status
      : packaged.changePackage.patchSha256 !== preserved.changePackage.patchSha256 ? "CANDIDATE_CHANGED"
      : undefined;
    if (refusal || packaged.status !== "PACKAGED") {
      const reason = `${refusal ?? "CANDIDATE_CHANGED"}: the preserved candidate ${preserved.changePackage.PATCH_ID} is not the patch that was interrupted; it is not re-verified`;
      order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
      ledger.append("HALTED", { WORK_ID: order.WORK_ID, PATCH_ID: preserved.changePackage.PATCH_ID }, { reason, disposition: "POLICY_BLOCK", code: refusal ?? "CANDIDATE_CHANGED", modelCalls: 0 });
      return finish({ boundary, revision: index.revision, context, stopReason: reason, disposition: "POLICY_BLOCK" });
    }
    const changePackage: ChangePackage = { ...packaged.changePackage, ...(preserved.changePackage.patchPath ? { patchPath: preserved.changePackage.patchPath } : {}) };
    ledger.append("CANDIDATE_PRESERVED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, { PATCH_ID: changePackage.PATCH_ID, patchSha256: changePackage.patchSha256, baseRevision: index.revision, branch: changePackage.BRANCH, runId: preserved.runId, newPatch: false, modelCalls: 0 });
    const outcome = await verifyAndReview(worktree, changePackage, packaged.patch, boundary, { modelCalls: 0, executorRetries: 0 });
    if (outcome.stop) return outcome.stop;
    const { verification, review } = outcome;
    const gate = classifyReviewedCandidate({ verification, review });
    if (gate.evidence) repairCandidate = { files: candidateFiles(worktree, changePackage), evidence: [gate.evidence.REPAIR_REASON, ...gate.evidence.EVIDENCE] };
    lastFeedback = [reviewFeedback(attempts.attempts.length + 1, review)];
    attempts = recordAttempt(attempts, { executorOutcome: review.verdict === "REJECT" ? "REQUIRES_REVIEW" : "PARTIAL", patchSha256: changePackage.patchSha256, changedLines: changedLinesOf(packaged.patch), failureSignatures: signaturesOf(failuresOf(verification, review)), rootCause: review.checks.find((check) => !check.passed)?.detail ?? "review did not pass", boundaryDenied: false, modelCalls: 0, executorRetries: 0, ...classified(gate) });
  }

  for (;;) {
    const previous = attempts.attempts.at(-1);
    let decision = assessNextAttempt(attempts);
    const evidenceIssues = previous && decision.decision === "CONTINUE" ? repairEvidenceIssues(previous.repairEvidence) : [];
    if (evidenceIssues.length > 0) decision = { decision: "STOP", status: "HUMAN_REVIEW_REQUIRED", reason: `NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE: ${evidenceIssues.join("; ")}` };
    if (decision.decision === "STOP") {
      if (previous && decision.reason.startsWith("NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE")) {
        ledger.append("REPAIR_REFUSED", { WORK_ID: order.WORK_ID }, { rule: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", afterAttempt: previous.attempt, disposition: previous.disposition ?? null, code: previous.dispositionCode ?? null, reason: decision.reason, modelCalls: 0 });
      }
      order = transitionWorkOrder(order, "HUMAN_REVIEW_REQUIRED");
      ledger.append("HALTED", { WORK_ID: order.WORK_ID }, { reason: decision.reason, attempts: attempts.attempts.length, ...(previous?.disposition ? { disposition: previous.disposition, code: previous.dispositionCode } : {}) });
      return finish({ ...latest, revision: index.revision, context, stopReason: decision.reason, ...(previous?.disposition ? { disposition: previous.disposition } : {}) });
    }
    const attemptNumber = attempts.attempts.length + 1;
    const used = repairsUsed(attempts);
    if (previous?.repairEvidence) {
      ledger.append("REPAIR_AUTHORIZED", { WORK_ID: order.WORK_ID }, { rule: "NO_MODEL_CALL_WITHOUT_REPAIR_EVIDENCE", attempt: attemptNumber, afterAttempt: previous.attempt, ...previous.repairEvidence, incremental: repairCandidate !== undefined, repairsUsed: used, maxRepairAttempts: order.MAX_REPAIR_ATTEMPTS });
    }
    const seed = stableEvidenceHash(`${order.WORK_ID}:${attemptNumber}:${options.now?.() ?? new Date().toISOString()}`);
    const runId = createBuntyId("RUN", `SD${seed}`);
    const usedCalls = modelCallsUsed(attempts);
    const limits = executorBudgetFor(order, used + (previous ? 1 : 0));
    const repairOf = repairCandidate;
    repairCandidate = undefined;
    const model = modelForAttempt();
    const guard = model ? new PathEnforcingModelAdapter(new LedgerMarkedModelAdapter(model, ledger, { WORK_ID: order.WORK_ID }, { runId, attempt: attemptNumber }), order, closure, grant) : undefined;
    ledger.append("EXECUTOR_STARTED", { WORK_ID: order.WORK_ID }, { runId, attempt: attemptNumber, maxModelCalls: Math.max(1, limits.maxModelCalls - usedCalls) });
    const result = await runEngineeringMission(
      {
        principal: implementer,
        projectId: order.PROJECT_ID,
        runId,
        traceId: createBuntyId("TRACE", `SD${seed}`),
        approval: { id: createBuntyId("APP", `SD${order.WORK_ID}${attemptNumber}`), state: "GRANTED", actionClass: "REVERSIBLE_WRITE", scope: order.PROJECT_ID, projectId: order.PROJECT_ID, runId },
        goal: handoff.goal,
        restrictions: [...handoff.restrictions, ...lastFeedback],
        root,
        ...(handoff.acceptance ? { acceptance: handoff.acceptance } : {}),
        ...(repairOf ? { repairOf } : {}),
        ...(readOnlyContext.length > 0 ? { readOnlyContext } : {}),
      },
      { ...otherDeps, ...(sharedSandbox ? { sandbox: sharedSandbox } : {}), ...(validationDeps ? { validation: validationDeps } : {}), ...(guard ? { model: guard } : {}), budgetLimits: { ...limits, maxModelCalls: Math.max(1, limits.maxModelCalls - usedCalls) }, baseCommit: index.revision },
    );
    snapshots.push(result.budget, ...(guard?.rejected ?? []).map((item) => rejectedUsageSnapshot(item, result.budget.limits)));
    const planId = result.plan ? createBuntyId("PLAN", stableEvidenceHash(`${runId}:${result.plan.summary}`)) : undefined;
    const worktree = result.workspace?.internalPath;
    runs.push({ runId, ...(planId ? { planId } : {}), outcome: result.outcome, ...(worktree ? { worktree } : {}) });
    ledger.append("EXECUTOR_RUN", { WORK_ID: order.WORK_ID, ...(planId ? { PLAN_ID: planId } : {}) }, { runId, attempt: attemptNumber, executorOutcome: result.outcome, plan: result.plan, budget: result.budget, branch: result.workspace?.branch, promptContext: (result.promptContext ?? []).map((file) => ({ path: file.path, editable: file.editable, required: file.required, bytes: file.bytes })) });
    const priorCandidates = readLedger(ledger.path).filter((entry) => entry.event === "CANDIDATE_PRODUCED").length;
    const candidateFacts = persistCandidateEvidence(result, { root, workId: order.WORK_ID, ledger, runId, executorAttempt: attemptNumber, priorCandidates, requiredContextSha256: createHash("sha256").update(JSON.stringify(readOnlyContext)).digest("hex"), environment: { revision: index.revision, attestationId } });

    const rejectedProposals = guard?.rejected ?? [];
    if (rejectedProposals.length > 0) {
      const violations = rejectedProposals.flatMap((item) => item.violations);
      const proposedPaths = [...new Set(rejectedProposals.flatMap((item) => item.proposedPaths))].sort();
      ledger.append("PATH_REJECTED", { WORK_ID: order.WORK_ID, ...(planId ? { PLAN_ID: planId } : {}) }, { stage: "MODEL_PROPOSAL", runId, attempt: attemptNumber, approvedPaths: order.ALLOWED_SCOPE, proposedPaths, violations, appliedToWorktree: false });
      lastFeedback = [pathFeedback(attemptNumber, order, violations)];
      attempts = recordAttempt(attempts, { executorOutcome: "PATH_REJECTED", changedLines: proposedPaths.join("\n"), failureSignatures: signaturesOf(violations.map((item) => ({ name: `${item.code} ${item.path}` }))), rootCause: `proposed unapproved path(s): ${proposedPaths.join(", ")}`, boundaryDenied: crossesBoundary(violations), modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries, ...classified(classifyPathRejection(violations, order.ALLOWED_SCOPE, crossesBoundary(violations))) });
      continue;
    }

    const lastResponse = readLedger(ledger.path).filter((entry) => entry.event === "MODEL_RESPONSE_RECEIVED" && (entry.data as { runId?: string }).runId === runId).at(-1)?.data as { outcome?: string; error?: string } | undefined;
    const providerError = lastResponse?.outcome === "ERROR" ? (lastResponse.error ?? "") : undefined;
    const noCandidate = (packaged?: Parameters<typeof classifyNoCandidate>[1]) => {
      const rootCause = evaluateRootCause(candidateFacts.map((item) => item.record), { fileClass: (path) => (protectedMatch(path, closure, grant) ? "PROTECTED" : inScope(order, path) ? "IN_SCOPE" : "OUT_OF_SCOPE") });
      const item = classifyNoCandidate(result, packaged, providerError, rootCause);
      if (item.rootCause) ledger.append("ROOT_CAUSE_ASSESSED", { WORK_ID: order.WORK_ID }, { runId, attempt: attemptNumber, code: item.code, disposition: item.disposition, ...item.rootCause, candidates: candidateFacts.map((fact) => fact.number) });
      return item;
    };
    if (!worktree || !result.workspace || result.workspace.sourceCommit !== index.revision) {
      attempts = recordAttempt(attempts, { executorOutcome: "REQUIRES_REVIEW", changedLines: "", failureSignatures: signaturesOf([{ name: `no isolated change: ${result.outcome}` }]), rootCause: `${result.outcome}: ${result.problemFound}`, boundaryDenied: false, modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries, ...classified(noCandidate()) });
      continue;
    }

    const changes = await collectWorktreeChanges(worktree, index.revision);
    const boundary = checkChangeBoundary(changes.entries, changes.addedLines, closure, grant);
    ledger.append("BOUNDARY_CHECKED", { WORK_ID: order.WORK_ID }, boundary);
    latest = { boundary, worktree };
    if (boundary.decision === "DENY") {
      attempts = recordAttempt(attempts, { executorOutcome: result.outcome, changedLines: "", failureSignatures: [], rootCause: "protected boundary crossed", boundaryDenied: true, modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries, disposition: "POLICY_BLOCK", dispositionCode: "PROTECTED_BOUNDARY" });
      continue;
    }
    const approvedPaths = checkApprovedChangeSet(order, changes.entries, closure, grant);
    ledger.append("APPROVED_PATHS_CHECKED", { WORK_ID: order.WORK_ID }, approvedPaths);
    if (approvedPaths.decision === "DENY") {
      ledger.append("PATH_REJECTED", { WORK_ID: order.WORK_ID, ...(planId ? { PLAN_ID: planId } : {}) }, { stage: "WORKTREE_DIFF", runId, attempt: attemptNumber, approvedPaths: order.ALLOWED_SCOPE, changedPaths: approvedPaths.checkedPaths, violations: approvedPaths.violations, appliedToWorktree: true, acceptedForVerification: false });
      lastFeedback = [pathFeedback(attemptNumber, order, approvedPaths.violations)];
      attempts = recordAttempt(attempts, { executorOutcome: "PATH_REJECTED", changedLines: [...changes.addedLines.entries()].map(([path, lines]) => `${path}\n${lines.join("\n")}`).join("\n"), failureSignatures: signaturesOf(approvedPaths.violations.map((item) => ({ name: `${item.code} ${item.path}` }))), rootCause: `changed unapproved path(s): ${approvedPaths.violations.map((item) => item.path).join(", ")}`, boundaryDenied: crossesBoundary(approvedPaths.violations), modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries, ...classified(classifyPathRejection(approvedPaths.violations, order.ALLOWED_SCOPE, crossesBoundary(approvedPaths.violations))) });
      continue;
    }

    const packaged = await buildChangePackage({ worktree, baseRevision: index.revision, branch: result.workspace.branch, workId: order.WORK_ID, artifactDir: join(root, "artifacts", "self-dev", order.WORK_ID) });
    if (packaged.status !== "PACKAGED") {
      ledger.append("PATCH_REFUSED", { WORK_ID: order.WORK_ID }, { status: packaged.status, reason: packaged.reason, redactions: packaged.redactions });
      attempts = recordAttempt(attempts, { executorOutcome: packaged.status === "REJECTED_SECRET_CONTENT" ? "REQUIRES_REVIEW" : result.outcome, changedLines: "", failureSignatures: signaturesOf([{ name: packaged.status }]), rootCause: packaged.reason, boundaryDenied: false, modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries, ...classified(noCandidate(packaged)) });
      continue;
    }
    const { changePackage, patch } = packaged;
    ledger.append("PATCH_CREATED", { WORK_ID: order.WORK_ID, PATCH_ID: changePackage.PATCH_ID }, changePackage);

    const outcome = await verifyAndReview(worktree, changePackage, patch, boundary, { modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries });
    if (outcome.stop) return outcome.stop;
    const { verification, review } = outcome;
    const failures = failuresOf(verification, review);
    lastFeedback = [reviewFeedback(attemptNumber, review)];
    const reviewOutcome = review.verdict === "REJECT" ? "REQUIRES_REVIEW" : result.outcome === "VERIFIED" ? "PARTIAL" : result.outcome;
    const gate = classifyReviewedCandidate({ result, verification, review });
    if (gate.evidence) repairCandidate = { files: candidateFiles(worktree, changePackage), evidence: [gate.evidence.REPAIR_REASON, ...gate.evidence.EVIDENCE] };
    attempts = recordAttempt(attempts, { executorOutcome: reviewOutcome, patchSha256: changePackage.patchSha256, changedLines: changedLinesOf(patch), failureSignatures: signaturesOf(failures), rootCause: review.checks.find((check) => !check.passed)?.detail ?? "review did not pass", boundaryDenied: false, modelCalls: result.budget.modelCalls, executorRetries: result.budget.retries, ...classified(gate) });
  }
}

export function loadProposal(root: string, workId: BuntyId<"WORK">): WorkOrderProposal {
  const path = proposalPath(root, workId);
  if (!existsSync(path)) throw new Error(`No proposal exists for ${workId}.`);
  return JSON.parse(readFileSync(path, "utf8")) as WorkOrderProposal;
}

/** Records a human decision on a PROPOSED work order through the approval gate and the ledger. */
export async function decideWorkOrder(input: { readonly root: string; readonly workId: BuntyId<"WORK">; readonly principal: AuthenticatedPrincipal | undefined; readonly decision: "APPROVE" | "REJECT"; readonly reason?: string; readonly now?: () => string }): Promise<{ readonly approval: ApprovalRecord; readonly order: WorkOrder }> {
  const proposal = loadProposal(input.root, input.workId);
  const patch = readFileSync(proposal.patchPath, "utf8");
  const approval = await decideChangePackage({
    order: proposal.order,
    changePackage: proposal.changePackage,
    patch,
    review: proposal.review,
    decision: input.decision,
    principal: input.principal,
    implementer: proposal.implementer,
    tenantId: proposal.tenantId,
    repository: proposal.projectRepository,
    worktree: proposal.worktree,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.now ? { now: input.now } : {}),
  });
  const ledger = AuditLedger.forWorkOrder(input.root, input.workId, input.now);
  ledger.append(`DECISION_${approval.outcome}`, { WORK_ID: input.workId, PATCH_ID: approval.PATCH_ID, REVIEW_ID: approval.REVIEW_ID, APPROVAL_ID: approval.APPROVAL_ID, ...(approval.COMMIT_ID ? { COMMIT_ID: approval.COMMIT_ID } : {}) }, approval);
  if (approval.outcome === "DENIED") return { approval, order: proposal.order };
  const order = transitionWorkOrder(proposal.order, approval.outcome === "APPROVED" ? "ACCEPTED" : "REJECTED");
  writeFileAtomicSync(join(input.root, "artifacts", "self-dev", input.workId, "work-order.json"), `${JSON.stringify(order, null, 2)}\n`);
  writeFileAtomicSync(proposalPath(input.root, input.workId), `${JSON.stringify({ ...proposal, order, approval }, null, 2)}\n`);
  return { approval, order };
}
