import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import { createCodingModelAdapter, loadModelEnv } from "../../../intelligence/models/src/index.js";
import { canonicalEngineeringProject, detectTestSandbox, engineeringProjects, ensureProjectRepository, runGit, runtimeEngineeringProject, type EngineeringProject } from "../../engineering-executor/src/index.js";
import { attestationLedger, createAttestation, sandboxIdentity, verifyAttestation } from "./baseline-attestation.js";
import { canonicalInputHash, draftFromInput, type SelfDevInput } from "./cli-input.js";
import { buildContextRecord } from "./context-builder.js";
import { decideWorkOrder, runWorkOrder } from "./orchestrator.js";
import { protectedDependencyClosure } from "./protected-boundary.js";
import { buildRepositoryIndex, readRevisionFiles, writeRepositoryIndex } from "./repo-index.js";
import { formatPreflight, systemResourceProbe } from "./resource-preflight.js";
import { acquireRunLock, recordInterruptedRun } from "./run-state.js";
import { resolveScopeGrant, ScopeAuthorizationError } from "./scope-authorization.js";
import { createWorkOrder, validateWorkOrder, type WorkOrder } from "./work-order.js";
import { summarizeSweep, sweepWorkspace } from "./workspace-janitor.js";
import type { AttestResult, AutopilotOps, PlanResult, RunResult } from "./phase5/autopilot/autopilot.js";
import { loadPolicyProject } from "./phase5/continue-controller.js";
import { MissionStore } from "./phase5/mission-store.js";
import { probeParentVerification } from "./phase5/parent-verification.js";
import { validateProposalForDecision } from "./phase5/proposal-gate.js";
import { draftProvenanceIssues, sliceIntegration } from "./phase5/work-order-compiler.js";
import { writeFileAtomicSync } from "./atomic-file.js";
import { AuditLedger, readLedger } from "./audit-ledger.js";
import { loadHarnessRemediations, reverifyRemediations } from "./phase5/harness-remediations.js";
import { validateVerificationExtension } from "./verification-extension.js";

/**
 * Engine composition shared by `self-dev` and the autopilot (DEC-034): the same certified plan, run, attest and decide
 * paths, with output delivered through `log` so each CLI keeps its own presentation. Nothing here widens authority:
 * every human action still needs a USR identity, and the implementer stays a separate service principal.
 */
export type Log = (line: string) => void;
const silent: Log = () => undefined;

export const workDir = (root: string, workId: string) => join(root, "artifacts", "self-dev", workId);

export function humanPrincipalFor(root: string, userId: string, roles: readonly string[]): AuthenticatedPrincipal {
  const projectIds = engineeringProjects(root).map((project) => project.id);
  try {
    const publicProject = canonicalEngineeringProject("PRJ-BUNTY", root);
    if (!projectIds.includes(publicProject.id)) projectIds.push(publicProject.id);
  } catch {
    // A missing or invalid canonical alias must not broaden the principal's scope.
  }
  return {
    userId,
    sessionId: `SES-${userId.slice(4)}`,
    roles,
    scope: { tenantId: "ORG-DEVELOPMENT", projectIds },
  } as unknown as AuthenticatedPrincipal;
}

export function engineeringProject(root: string, projectId: string): EngineeringProject {
  return runtimeEngineeringProject(projectId, root);
}

export interface PlannedWorkOrder extends PlanResult {
  readonly order: WorkOrder;
  readonly inputSha256: string;
}

export async function planWorkOrderFromInput(options: { root: string; requester: AuthenticatedPrincipal; input: SelfDevInput; log?: Log }): Promise<PlannedWorkOrder> {
  const { root, requester, input } = options;
  const log = options.log ?? silent;
  const inputSha256 = canonicalInputHash(input);
  const order = createWorkOrder(draftFromInput(input, requester.userId as BuntyId<"USR">));
  const project = engineeringProject(root, order.PROJECT_ID);
  const baseline = await ensureProjectRepository(project);
  const index = await buildRepositoryIndex(project.repository, baseline.headCommit);
  const indexFile = writeRepositoryIndex(root, index);
  const closure = protectedDependencyClosure(index);
  let grant;
  const grantIssues: string[] = [];
  try {
    grant = resolveScopeGrant(root, order, closure);
  } catch (error) {
    if (!(error instanceof ScopeAuthorizationError)) throw error;
    grantIssues.push(...error.reasons.map((reason) => `Scope authorization refused: ${reason}`));
  }
  grantIssues.push(...draftProvenanceIssues(root, input, { isIntegrated: await sliceIntegration(root, project.repository) }).map((issue) => `Mission provenance refused: ${issue}`));
  const checked = validateWorkOrder(order, closure, grant, project);
  const issues = [...grantIssues, ...checked.issues];
  const valid = checked.valid && grantIssues.length === 0;
  const dir = workDir(root, order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileAtomicSync(join(dir, "work-order.json"), `${JSON.stringify(order, null, 2)}\n`);
  writeFileAtomicSync(join(dir, "input.json"), `${JSON.stringify({ INPUT_SHA256: inputSha256, input }, null, 2)}\n`);
  log(`WORK_ID: ${order.WORK_ID}`);
  log(`INPUT_SHA256: ${inputSha256} (exact input received; see input.json)`);
  log(`Revision: ${index.revision.slice(0, 10)} (${index.files.length} files indexed, ${closure.size} protected dependencies) -> ${indexFile}`);
  if (baseline.uncommittedChanges) log(`Note: ${baseline.uncommittedChanges} uncommitted change(s) are excluded; only the committed HEAD is used.`);
  if (grant) log(`Scope grant: ${grant.GRANT_ID} for ${grant.MISSION_ID} (${grant.CAPABILITY_ID}) covers ${grant.PATHS.join(", ")}; approved by ${grant.APPROVED_BY} under ${grant.DECISION}.`);
  if (!valid) {
    log("Work order is INVALID and will not run:");
    for (const issue of issues) log(`  - ${issue}`);
    return { workId: order.WORK_ID, valid, issues, order, inputSha256 };
  }
  const contents = await readRevisionFiles(project.repository, index.revision, index.files.filter((file) => file.kind !== "OTHER" && file.bytes <= 200_000).map((file) => file.path));
  const context = buildContextRecord(index, order, (path) => contents.get(path), undefined, closure, grant);
  writeFileAtomicSync(join(dir, "context.json"), `${JSON.stringify(context, null, 2)}\n`);
  log(`CONTEXT_ID: ${context.CONTEXT_ID} (~${context.TOKEN_ESTIMATE} tokens)`);
  for (const file of context.FILES_SELECTED) log(`  + ${file.role} ${file.path} — ${file.why}`);
  log(`  ${context.FILES_REJECTED.length} candidate file(s) rejected (see context.json for reasons).`);
  return { workId: order.WORK_ID, valid, issues, order, inputSha256 };
}

export interface RanWorkOrder extends RunResult {
  readonly order: WorkOrder;
}

export type CodingModelFactory = () => ReturnType<typeof createCodingModelAdapter>;

export async function runPlannedWorkOrder(options: { root: string; requester: AuthenticatedPrincipal; workId: string; log?: Log; reverify?: boolean; replayStaleBase?: boolean; modelFactory?: CodingModelFactory }): Promise<RanWorkOrder> {
  const { root, requester, workId } = options;
  const log = options.log ?? silent;
  const file = join(workDir(root, workId), "work-order.json");
  if (!/^WORK-[A-Z0-9]{10,}$/.test(workId) || !existsSync(file)) throw new Error("--work WORK-<ID> must name a planned work order.");
  const release = acquireRunLock(root, workId);
  try {
    return await runPlannedWorkOrderLocked(options, file, log);
  } finally {
    release();
  }
}

async function runPlannedWorkOrderLocked(options: { root: string; requester: AuthenticatedPrincipal; workId: string; reverify?: boolean; replayStaleBase?: boolean; modelFactory?: CodingModelFactory }, file: string, log: Log): Promise<RanWorkOrder> {
  const { root, requester, workId } = options;
  const interrupted = recordInterruptedRun(root, workId, undefined, { lockHeld: true });
  if (interrupted.kind !== "NONE") log(`Recovered the interrupted run of ${workId}: ${interrupted.kind}${"reason" in interrupted ? ` — ${interrupted.reason}` : ""}`);
  const order = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  const project = engineeringProject(root, order.PROJECT_ID);
  const sandbox = await detectTestSandbox(root, project);
  log(
    options.replayStaleBase ? `Replaying the proposed candidate of ${order.WORK_ID} onto the current HEAD of ${order.PROJECT_ID} (${sandbox.isolation}); same patch, no model call, stops at PROPOSED or HUMAN_REVIEW_REQUIRED.`
    : options.reverify ? `Re-verifying the preserved candidate of ${order.WORK_ID} on ${order.PROJECT_ID} (${sandbox.isolation}); no new patch, stops at PROPOSED or HUMAN_REVIEW_REQUIRED.`
    : `Running ${order.WORK_ID} on ${order.PROJECT_ID} (${sandbox.isolation}); stops at PROPOSED or HUMAN_REVIEW_REQUIRED.`,
  );
  const env = loadModelEnv(root);
  const result = await runWorkOrder({
    root,
    order,
    requester,
    executorDeps: {
      modelFactory: options.modelFactory ?? (() => createCodingModelAdapter(env)),
      sandbox,
      missionHistory: "RECORD_ONLY",
      onEvent: (event) => log(`  ${event.stage} ${event.state} — ${event.detail.slice(0, 140)}`),
    },
    verificationSandbox: sandbox,
    ...(options.reverify ? { reverify: true } : {}),
    ...(options.replayStaleBase ? { replayStaleBase: true } : {}),
  });
  writeFileAtomicSync(file, `${JSON.stringify(result.order, null, 2)}\n`);
  log(`STATUS: ${result.order.STATUS} — ${result.stopReason}`);
  if (result.changePackage) log(`PATCH_ID: ${result.changePackage.PATCH_ID} (${result.changePackage.FILES_CHANGED.length} files, +${result.changePackage.LINES_ADDED}/-${result.changePackage.LINES_REMOVED}) ${result.changePackage.patchPath ?? ""}`);
  if (result.verification) log(`TEST_RUN_ID: ${result.verification.TEST_RUN_ID} — ${result.verification.checks.map((check) => `${check.name}=${check.status}`).join(", ")}`);
  if (result.review) log(`REVIEW_ID: ${result.review.REVIEW_ID} — ${result.review.verdict}`);
  log(`Model usage: ${result.usage.modelCalls} call(s), ${result.usage.inputTokens} input / ${result.usage.outputTokens} output tokens, $${result.usage.costUsd} (${result.usage.status})`);
  log(`Ledger: ${result.ledgerPath}`);
  if (result.disposition) log(`DISPOSITION: ${result.disposition}`);
  return { order: result.order, status: result.order.STATUS, stopReason: result.stopReason, modelCalls: result.usage.modelCalls, environmentBlocked: result.environmentBlocked === true, ...(result.disposition ? { disposition: result.disposition } : {}) };
}

export async function attestRuntimeProject(options: { root: string; project: EngineeringProject; operator: string; revision?: string; log?: Log }): Promise<AttestResult & { readonly path?: string }> {
  const { root, project, operator } = options;
  const log = options.log ?? silent;
  const ledger = attestationLedger(root);
  const resources = await systemResourceProbe(root, project.profile.sandbox.memory)("ATTEST");
  ledger.append("RESOURCE_PREFLIGHT", {}, resources);
  log(formatPreflight(resources));
  if (resources.status !== "OK") {
    ledger.append("ENVIRONMENT_RESOURCE_BLOCKED", {}, { stage: "ATTEST", projectId: project.id, issues: resources.issues });
    log("ENVIRONMENT_RESOURCE_BLOCKED: attestation not started (neither PASS nor FAIL).");
    return { status: "ENVIRONMENT_RESOURCE_BLOCKED", failures: resources.issues };
  }
  const sandbox = await detectTestSandbox(root, project);
  if (project.id === "PRJ-PHASE1000" && sandbox.isolation !== "DOCKER_SANDBOX") throw new Error("BUNTY attestations require the Docker sandbox.");
  log(`Attesting ${project.id} at ${options.revision ?? "HEAD"} in ${sandbox.isolation}; every shard runs once with its own timeout.`);
  const { attestation, path } = await createAttestation({ root, project, sandbox, operator, preflight: resources, ...(options.revision ? { revision: options.revision } : {}) });
  log(`${attestation.attestationId}: ${attestation.status} — ${attestation.totals.shards} shard(s), ${attestation.totals.tests} tests, ${attestation.totals.fail} failing; revision ${attestation.revision.slice(0, 10)}`);
  for (const failure of attestation.failures) log(`  - ${failure}`);
  log(`Attestation: ${path}`);
  return { status: attestation.status === "PASS" ? "PASS" : "FAIL", attestationId: attestation.attestationId, failures: attestation.failures, path };
}

/** A human REVIEWER decision on the PROPOSED work order; the requester's automation can never call this for itself. */
export async function decidePendingWorkOrder(options: { root: string; principal: AuthenticatedPrincipal; workId: string; decision: "APPROVE" | "REJECT"; reason?: string }) {
  return decideWorkOrder({ root: options.root, workId: options.workId as BuntyId<"WORK">, principal: options.principal, decision: options.decision, ...(options.reason ? { reason: options.reason } : {}) });
}

export async function authorizeVerificationExtension(options: { root: string; workId: string; patchId: string; actor: string; reason: string; now?: () => string }) {
  const file = join(workDir(options.root, options.workId), "work-order.json");
  if (!/^WORK-[A-Z0-9]{10,}$/.test(options.workId) || !existsSync(file)) return { status: "REFUSED" as const, code: "WORK_NOT_FOUND", issues: [`${options.workId} is not a planned work order.`] };
  const order = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  const project = engineeringProject(options.root, order.PROJECT_ID);
  const entries = readLedger(join(workDir(options.root, options.workId), "ledger.jsonl"));
  const baseline = await ensureProjectRepository(project);
  const sandbox = await detectTestSandbox(options.root, project);
  const attestation = await verifyAttestation({ root: options.root, project, revision: baseline.headCommit, identity: await sandboxIdentity(project, sandbox) });
  let remediations;
  try {
    remediations = reverifyRemediations(loadHarnessRemediations(options.root), options.root);
  } catch (error) {
    return { status: "REFUSED" as const, code: "REMEDIATION_EVIDENCE_INVALID", issues: [(error as Error).message] };
  }
  const checked = validateVerificationExtension({
    entries,
    workId: options.workId,
    patchId: options.patchId,
    status: order.STATUS,
    actor: options.actor,
    reason: options.reason,
    head: baseline.headCommit,
    attestationValid: attestation.valid,
    ...(attestation.attestation?.attestationId ? { attestationId: attestation.attestation.attestationId } : {}),
    maxVerificationRuns: order.TOOL_BUDGET.maxVerificationRuns,
    provenHarnessRecovery: (code) => remediations.some((item) => item.CODE === code && item.ACTION === "REVERIFY_PRESERVED_CANDIDATE" && item.WORK_IDS.includes(options.workId) && item.PATCH_ID === options.patchId),
  });
  if (!checked.valid) return { status: "REFUSED" as const, code: "VERIFICATION_EXTENSION_REFUSED", issues: checked.issues };
  const timestamp = options.now?.() ?? new Date().toISOString();
  const ledger = AuditLedger.forWorkOrder(options.root, options.workId as BuntyId<"WORK">, options.now);
  const entry = ledger.append("VERIFICATION_EXTENSION_AUTHORIZED", { WORK_ID: options.workId, PATCH_ID: options.patchId }, {
    HUMAN_ACTOR: options.actor,
    REASON: options.reason.trim(),
    WORK_ID: options.workId,
    PATCH_ID: options.patchId,
    PRIOR_RUN_COUNT: checked.priorRunCount,
    ALLOWED_ADDITIONAL_RUNS: 1,
    HEAD: baseline.headCommit,
    ATTESTATION_ID: attestation.attestation!.attestationId,
    timestamp,
  });
  return { status: "AUTHORIZED" as const, workId: options.workId, patchId: options.patchId, entry, head: baseline.headCommit, attestationId: attestation.attestation!.attestationId, priorRunCount: checked.priorRunCount };
}

/** The runtime project the current PRJ-BUNTY mission executes against (PRJ-PHASE1000 is BUNTY's own repository). */
function runtimeProjectId(root: string): string {
  try {
    return new MissionStore(root, loadPolicyProject(root)).load().CURRENT_MISSION?.RUNTIME_PROJECT_ID ?? "PRJ-PHASE1000";
  } catch {
    return "PRJ-PHASE1000";
  }
}

/** Real engine operations for the autopilot. Model calls happen only inside runPlannedWorkOrder, through the certified orchestrator. */
export function createEngineOps(options: { root: string; actor: string; log?: Log; modelFactory?: CodingModelFactory }): AutopilotOps {
  const { root, actor } = options;
  const model = options.modelFactory ? { modelFactory: options.modelFactory } : {};
  const log = options.log ?? silent;
  const requester = humanPrincipalFor(root, actor, ["DEVELOPER"]);
  const project = () => engineeringProject(root, runtimeProjectId(root));
  let closureCache: { revision: string; closure: ReadonlyMap<string, string> } | undefined;
  const revision = async () => {
    const head = await runGit(["rev-parse", "--verify", "HEAD^{commit}"], project().repository);
    if (head.exitCode !== 0) throw new Error(`HEAD of ${project().id} cannot be resolved.`);
    return head.stdout.trim();
  };
  return {
    revision,
    async closure() {
      const runtime = project();
      const baseline = await ensureProjectRepository(runtime);
      if (closureCache?.revision !== baseline.headCommit) {
        const index = await buildRepositoryIndex(runtime.repository, baseline.headCommit);
        closureCache = { revision: baseline.headCommit, closure: protectedDependencyClosure(index) };
      }
      return closureCache.closure;
    },
    isIntegrated: () => sliceIntegration(root, project().repository),
    async resources(stage) {
      const result = await systemResourceProbe(root, project().profile.sandbox.memory)(stage);
      return { status: result.status === "OK" ? "OK" : "ENVIRONMENT_RESOURCE_BLOCKED", issues: result.issues };
    },
    async attestation() {
      const runtime = project();
      const sandbox = await detectTestSandbox(root, runtime);
      const check = await verifyAttestation({ root, project: runtime, revision: await revision(), identity: await sandboxIdentity(runtime, sandbox) });
      return { valid: check.valid, issues: check.issues, ...(check.attestation ? { attestationId: check.attestation.attestationId } : {}) };
    },
    attest: () => attestRuntimeProject({ root, project: project(), operator: actor, log }),
    plan: (input) => planWorkOrderFromInput({ root, requester, input, log }),
    run: (workId) => runPlannedWorkOrder({ root, requester, workId, log, ...model }),
    reverify: (workId) => runPlannedWorkOrder({ root, requester, workId, log, reverify: true, ...model }),
    replay: (workId) => runPlannedWorkOrder({ root, requester, workId, log, replayStaleBase: true, ...model }),
    async probeParent(mission) {
      const runtime = engineeringProject(root, mission.RUNTIME_PROJECT_ID);
      return probeParentVerification({ root, project: runtime, sandbox: await detectTestSandbox(root, runtime), mission });
    },
    async commitExists(commit) {
      if (!/^[0-9a-f]{40}$/.test(commit)) return false;
      return (await runGit(["cat-file", "-e", `${commit}^{commit}`], project().repository)).exitCode === 0;
    },
    async branchHead(branch) {
      if (!/^bunty\/accepted\/WORK-[A-Z0-9]{10,}$/.test(branch)) return null;
      const resolved = await runGit(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], project().repository);
      return resolved.exitCode === 0 ? resolved.stdout.trim() : null;
    },
    async inHistory(commit) {
      if (!/^[0-9a-f]{40}$/.test(commit)) return false;
      return (await runGit(["merge-base", "--is-ancestor", commit, "HEAD"], project().repository)).exitCode === 0;
    },
    validateProposal: async (workId, head) => validateProposalForDecision(root, workId, head),
    sweep: async () => summarizeSweep(await sweepWorkspace({ root, projectId: loadPolicyProject(root), apply: true })),
  };
}
