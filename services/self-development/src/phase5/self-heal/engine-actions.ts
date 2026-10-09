import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../../packages/contracts/src/ids.js";
import { engineeringProjects, runGit } from "../../../../engineering-executor/src/index.js";
import { ledgerPath, readLedger } from "../../audit-ledger.js";
import { createEngineOps, decidePendingWorkOrder, humanPrincipalFor } from "../../engine-ops.js";
import { pendingModelCalls } from "../../model-call-ledger.js";
import { evaluateResources, readResources, resourceThresholds } from "../../resource-preflight.js";
import { runAutopilot } from "../autopilot/autopilot.js";
import { recordProjectRun } from "../autopilot/portfolio.js";
import { acquireProjectLease } from "../autopilot/project-lease.js";
import { completeMission, missionStatus, readWorkOrderEvidence, syncMission, type ControllerContext, type HumanActor } from "../continue-controller.js";
import { humanMergeAcceptedWork } from "../human-merge.js";
import { IncidentRegistry } from "../incident-registry.js";
import { replanEligibility, replanMission, stoppedWorkOf } from "../mission-replan.js";
import { validateProposalAtHead } from "../proposal-gate.js";
import { sliceIntegration } from "../work-order-compiler.js";
import { STABLE_TAGS, type RepoFacts } from "./dev-checkpoint.js";
import type { FocusedFailure } from "./diagnosis.js";
import { PerformanceRecorder, timedOps, workLedgerMetrics, type ResourceSample } from "./performance.js";
import type { ActionOutcome, GatheredEvidence, SelfHealEnvironment } from "./supervisor.js";

/**
 * Production wiring of the self-heal supervisor: the same certified functions `scripts/bunty.mjs` calls for autopilot,
 * decide, merge, replan and complete, each mutating call inside the project lease. Not exported from phase5/index so the
 * pure self-heal modules never pull the engine into their import graph.
 */
export interface SelfHealEnvironmentOptions {
  readonly root: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly owner: string;
  readonly environmentId?: string;
  readonly log?: (line: string) => void;
}

const V3_BASELINE = "docs/self-improvement/AUTOPILOT_V3_BASELINE.json";
const V2_BASELINE = "docs/self-improvement/AUTOPILOT_V2_BASELINE.json";

function git(cwd: string, args: readonly string[]): { readonly ok: boolean; readonly out: string } {
  try {
    return { ok: true, out: execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }) };
  } catch {
    return { ok: false, out: "" };
  }
}

function frozenCorePaths(root: string): string[] {
  for (const path of [V3_BASELINE, V2_BASELINE]) {
    const file = join(root, path);
    if (existsSync(file)) return Object.keys((JSON.parse(readFileSync(file, "utf8")) as { FROZEN_CORE_BLOBS?: Record<string, string> }).FROZEN_CORE_BLOBS ?? {});
  }
  return [];
}

export function repositoryFacts(repository: string): RepoFacts {
  const head = git(repository, ["rev-parse", "HEAD"]).out.trim();
  const branch = git(repository, ["branch", "--show-current"]).out.trim();
  const dirty = git(repository, ["status", "--porcelain", "--untracked-files=no"]).out.split(/\r?\n/).filter((line) => line.trim() !== "").map((line) => line.slice(3));
  const tags: Record<string, string | null> = {};
  for (const tag of Object.values(STABLE_TAGS)) {
    const resolved = git(repository, ["rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`]);
    tags[tag] = resolved.ok && resolved.out.trim() ? resolved.out.trim() : null;
  }
  const ancestry = new Map<string, boolean>();
  return {
    head,
    branch: branch === "" ? null : branch,
    dirtyTracked: dirty,
    tags,
    inHead: (commit) => {
      if (!ancestry.has(commit)) ancestry.set(commit, /^[0-9a-f]{7,40}$/.test(commit) && git(repository, ["merge-base", "--is-ancestor", commit, "HEAD"]).ok);
      return ancestry.get(commit)!;
    },
    commitExists: (commit) => /^[0-9a-f]{7,40}$/.test(commit) && git(repository, ["cat-file", "-e", `${commit}^{commit}`]).ok,
  };
}

function resourceSample(readings: Awaited<ReturnType<typeof readResources>>, ok: boolean, at: string): ResourceSample {
  return { AT: at, FREE_RAM_MB: readings.freePhysicalMb, COMMIT_AVAILABLE_MB: readings.commitAvailableMb ?? null, DISK_FREE_MB: readings.diskFreeMb ?? null, DOCKER_MEMORY_MB: readings.dockerMemoryMb ?? null, OK: ok };
}

export function createSelfHealEnvironment(options: SelfHealEnvironmentOptions): SelfHealEnvironment {
  const { root, projectId, owner } = options;
  const log = options.log ?? (() => undefined);
  const now = () => new Date().toISOString();
  const recorder = new PerformanceRecorder();
  const context: ControllerContext = { root, projectId };
  const actor: HumanActor = { actor: owner, authMode: process.env.BUNTY_AUTH_MODE };
  const environmentId = options.environmentId ? { environmentId: options.environmentId } : {};

  const runtimeRepository = (): string => {
    const status = missionStatus(context);
    const runtimeId = status.kind === "RESUMED" ? status.mission.RUNTIME_PROJECT_ID : undefined;
    return engineeringProjects(root).find((item) => item.id === runtimeId)?.repository ?? root;
  };

  const withLease = async (command: string, act: () => Promise<ActionOutcome>): Promise<ActionOutcome> => {
    const acquired = acquireProjectLease(root, projectId, { command });
    if (acquired.kind !== "ACQUIRED") return { ok: false, code: acquired.kind, detail: acquired.message };
    try {
      return await act();
    } finally {
      acquired.lease.release();
    }
  };

  const gather = async (result: Awaited<ReturnType<typeof runAutopilot>>): Promise<GatheredEvidence> => {
    const status = missionStatus(context);
    const mission = status.kind === "RESUMED" ? status.mission : undefined;
    const head = (await runGit(["rev-parse", "--verify", "HEAD^{commit}"], runtimeRepository())).stdout.trim();
    let incident: GatheredEvidence["incident"];
    if (result.incident) {
      const failures = new IncidentRegistry(root, projectId).failures();
      const record = failures.filter((item) => item.ERROR_ID === result.incident!.ERROR_ID).at(-1) ?? failures.filter((item) => item.INCIDENT_ID === result.incident!.INCIDENT_ID).at(-1);
      if (record) incident = { INCIDENT_ID: record.INCIDENT_ID, CLASS: record.CLASS, LAYER: record.LAYER, ROOT_CAUSE_STATUS: record.ROOT_CAUSE_STATUS, SUMMARY: record.SUMMARY, ...(record.FAILURE_CODE ? { FAILURE_CODE: record.FAILURE_CODE } : {}) };
    }
    const workId = result.checkpoint?.CURRENT_WORK_ID ?? (mission ? stoppedWorkOf(root, mission)?.workId : undefined) ?? null;
    let work: GatheredEvidence["work"];
    if (workId) {
      const evidence = readWorkOrderEvidence(root, workId);
      if (!("error" in evidence)) {
        const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">));
        const halted = entries.filter((entry) => entry.event === "HALTED").at(-1)?.data as { code?: string; disposition?: string; reason?: string } | undefined;
        const focused = entries.filter((entry) => entry.event === "FOCUSED_TEST_RUN").at(-1)?.data as { failures?: FocusedFailure[] } | undefined;
        const resourceBlock = entries.filter((entry) => entry.event === "ENVIRONMENT_RESOURCE_BLOCKED").at(-1)?.data as { stage?: unknown; issues?: unknown } | undefined;
        work = {
          workId,
          sliceId: evidence.order.SLICE?.SLICE_ID ?? null,
          status: evidence.order.STATUS,
          haltCode: halted?.code ?? evidence.haltCode,
          disposition: halted?.disposition ?? null,
          haltReason: halted?.reason ?? null,
          focusedFailures: (focused?.failures ?? []).map((item) => ({ kind: item.kind, title: item.title, ...(item.expected !== undefined ? { expected: item.expected } : {}), ...(item.actual !== undefined ? { actual: item.actual } : {}) })),
          scope: [...evidence.order.ALLOWED_SCOPE],
          pendingModelCalls: pendingModelCalls(entries).length,
          resourceBlock: typeof resourceBlock?.stage === "string" && Array.isArray(resourceBlock.issues) ? { stage: resourceBlock.stage, issues: resourceBlock.issues.map(String) } : null,
        };
      }
    }
    let replan: { eligible: boolean; reason: string | null } = { eligible: false, reason: "no current mission" };
    if (mission) {
      const eligible = replanEligibility(root, mission);
      replan = "reason" in eligible ? { eligible: false, reason: eligible.reason } : { eligible: true, reason: null };
    }
    let resources: GatheredEvidence["resources"];
    if (result.outcome === "ENVIRONMENT_BLOCKED" || work?.haltCode === "ENVIRONMENT_RESOURCE_BLOCKED") {
      const preflight = evaluateResources(await readResources(root), resourceThresholds(process.env), "SELF_HEAL");
      resources = { ok: preflight.status === "OK", issues: preflight.issues };
    }
    return {
      head,
      ...(incident ? { incident } : {}),
      ...(work ? { work } : {}),
      ...(mission ? { mission: { missionId: mission.MISSION_ID, status: mission.STATUS, replanEligible: replan.eligible, replanReason: replan.reason } } : {}),
      ...(resources ? { resources } : {}),
      parentVerificationPassed: mission?.SLICE_PLAN?.PARENT_VERIFICATION?.STATUS === "PASS",
      acceptedCommits: result.checkpoint?.LAST_ACCEPTED_COMMIT ? [result.checkpoint.LAST_ACCEPTED_COMMIT] : [],
    };
  };

  return {
    root,
    projectId,
    owner,
    now,
    environment: process.env.BUNTY_EXECUTOR_SANDBOX === "local" ? "LOCAL_PROCESS" : "DOCKER_SANDBOX",
    protectedPaths: frozenCorePaths(root),
    recorder,
    async runAutopilot() {
      const result = await runAutopilot({ root, projectId, ...environmentId }, timedOps(createEngineOps({ root, actor: owner, log }), recorder), { actor });
      for (const message of result.messages) log(message);
      if (result.checkpoint) {
        try {
          recordProjectRun({ buntyRoot: root, projectRoot: root, projectId, result, command: "autopilot --self-heal" });
        } catch (error) {
          log(`(project state not updated: ${(error as Error).message})`);
        }
      }
      return result;
    },
    gather,
    repoFacts: async () => repositoryFacts(root),
    validateProposal: async (workId) => {
      const gate = await validateProposalAtHead(root, workId);
      return gate.valid ? { valid: true, kind: "VALID", issues: [] } : { valid: false, kind: gate.kind, issues: gate.issues };
    },
    approveWork: (workId, reason) =>
      withLease("self-heal decide", async () => {
        const before = readWorkOrderEvidence(root, workId);
        if ("error" in before) return { ok: false, code: "STATE_CORRUPTION", detail: before.error };
        if (before.order.STATUS === "ACCEPTED") return { ok: true, code: "ALREADY_ACCEPTED", detail: `${workId} is already ACCEPTED.`, idempotent: true };
        const gate = await validateProposalAtHead(root, workId);
        if (!gate.valid) return { ok: false, code: `PROPOSAL_${gate.kind}`, detail: gate.issues.join(" ") };
        const { approval, order } = await decidePendingWorkOrder({ root, workId, principal: humanPrincipalFor(root, owner, ["REVIEWER"]), decision: "APPROVE", reason });
        syncMission(context, { isIntegrated: await sliceIntegration(root) });
        if (approval.outcome === "DENIED") return { ok: false, code: "DENIED", detail: approval.reason };
        return { ok: true, code: order.STATUS, detail: approval.reason, ...(approval.COMMIT_ID ? { commit: approval.COMMIT_ID } : {}) };
      }),
    merge: (workId) =>
      withLease("self-heal merge", async () => {
        const merged = await humanMergeAcceptedWork(context, workId, actor);
        const ok = merged.status === "MERGED" || merged.status === "ALREADY_MERGED";
        return { ok, code: ok ? merged.status : merged.status === "MERGE_CONFLICT" ? "MERGE_CONFLICT" : merged.code, detail: merged.message, idempotent: merged.status === "ALREADY_MERGED", ...(merged.after ? { commit: merged.after } : {}) };
      }),
    replan: (missionId, reason) =>
      withLease("self-heal replan", async () => {
        const head = await runGit(["rev-parse", "--verify", "HEAD^{commit}"], runtimeRepository());
        const outcome = replanMission(context, missionId, actor, reason, { head: head.exitCode === 0 ? head.stdout.trim() : "", ...environmentId });
        if (outcome.kind === "REFUSED") return { ok: false, code: outcome.failure.CLASS, detail: outcome.message };
        return { ok: true, code: outcome.kind, detail: "message" in outcome ? String(outcome.message) : "replanned" };
      }),
    complete: (missionId) =>
      withLease("self-heal complete", async () => {
        const outcome = completeMission(context, missionId, actor);
        if (outcome.kind === "REFUSED") return { ok: false, code: outcome.failure.CLASS, detail: outcome.message };
        return { ok: true, code: "COMPLETE", detail: `Mission ${missionId} completed.` };
      }),
    async resources() {
      const readings = await readResources(root);
      const preflight = evaluateResources(readings, resourceThresholds(process.env), "SELF_HEAL");
      return { ok: preflight.status === "OK", issues: preflight.issues, sample: resourceSample(readings, preflight.status === "OK", now()) };
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    workMetrics: (workId, since) => {
      try {
        return workLedgerMetrics(readLedger(ledgerPath(root, workId as BuntyId<"WORK">)), since);
      } catch {
        return undefined;
      }
    },
  };
}
