import { existsSync } from "node:fs";
import { join } from "node:path";
import { isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { engineeringProjects } from "../../../engineering-executor/src/project-registry.js";
import { runGit } from "../../../engineering-executor/src/workspace.js";
import { AuditLedger, ledgerPath, readLedger } from "../audit-ledger.js";
import { acceptedBranchFor } from "../approval-gate.js";
import { activeRunHolder } from "../run-state.js";
import { loadPolicyProject, readWorkOrderEvidence, syncMission, workStateOf, type ControllerContext, type ControllerOutcome, type HumanActor } from "./continue-controller.js";
import { buildFailureRecord } from "./error-intelligence.js";
import { HUMAN_PLACEHOLDER, humanCommand } from "./human-actions.js";
import { IncidentRegistry, incidentEntry } from "./incident-registry.js";
import { activeWorkIds, type Mission } from "./mission-contract.js";
import { MissionStateError, MissionStore } from "./mission-store.js";
import { sliceIntegration } from "./work-order-compiler.js";

/**
 * DEC-041 governed human merge. BUNTY never merges on its own; a merge a human requests with
 * `node scripts/bunty.mjs merge --as USR-<ID> --work WORK-<ID>` is executed deterministically: fast-forward when HEAD is an
 * ancestor of the accepted commit, otherwise one `--no-ff` merge commit with WORK_ID/Merged-by trailers. A conflict is
 * aborted and handed back to the human; there is no model, no push, no reset and no conflict resolution here.
 */
export type HumanMergeStatus = "MERGED" | "ALREADY_MERGED" | "REFUSED" | "MERGE_CONFLICT";
export type MergeStrategy = "FAST_FORWARD" | "MERGE_COMMIT";

export interface HumanMergeResult {
  readonly status: HumanMergeStatus;
  readonly code: string;
  readonly message: string;
  readonly workId: string;
  readonly nextAction: string;
  readonly strategy?: MergeStrategy;
  readonly before?: string;
  readonly after?: string;
  readonly commit?: string;
  readonly sync?: ControllerOutcome;
}

export interface HumanMergeOptions {
  /** The repository to merge into; defaults to the registered repository of the work order's project. */
  readonly repository?: string;
  readonly now?: () => string;
}

/** Paths BUNTY itself rewrites from its ledgers (lowest source priority); they never make a tree "dirty" for a merge. */
const DERIVED_STATE_PREFIXES = [".bunty/"];

async function git(repository: string, args: readonly string[]) {
  return runGit(args, repository, 120_000);
}

async function isAncestor(repository: string, ancestor: string, descendant: string): Promise<boolean> {
  return (await git(repository, ["merge-base", "--is-ancestor", ancestor, descendant])).exitCode === 0;
}

/** Tracked changes outside BUNTY's derived state, from `git status --porcelain=v1 -z`. */
export async function trackedChanges(repository: string): Promise<readonly string[]> {
  const status = await git(repository, ["status", "--porcelain=v1", "-z", "--untracked-files=no"]);
  if (status.exitCode !== 0) throw new Error(`git status failed: ${status.stderr.trim().slice(0, 200)}`);
  const records = status.stdout.split("\0").filter(Boolean);
  const paths: string[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!;
    const code = record.slice(0, 2);
    paths.push(record.slice(3));
    if (code.includes("R") || code.includes("C")) index += 1;
  }
  return paths.filter((path) => !DERIVED_STATE_PREFIXES.some((prefix) => path.replaceAll("\\", "/").startsWith(prefix)));
}

function missionOf(root: string, context: ControllerContext): { readonly store: MissionStore; readonly mission: Mission | null } | { readonly error: string; readonly code: string } {
  const store = new MissionStore(root, loadPolicyProject(root), context.now);
  try {
    return { store, mission: store.load().CURRENT_MISSION };
  } catch (error) {
    if (error instanceof MissionStateError) return { error: error.message, code: error.code };
    throw error;
  }
}

export async function humanMergeAcceptedWork(context: ControllerContext, workId: string | undefined, actor: HumanActor, options: HumanMergeOptions = {}): Promise<HumanMergeResult> {
  const id = workId ?? "";
  const autopilot = humanCommand("AUTOPILOT", { as: actor.actor && /^USR-/.test(actor.actor) ? actor.actor : HUMAN_PLACEHOLDER });
  const status = humanCommand("STATUS");
  const refused = (code: string, message: string, nextAction = `Inspect the state with ${status}.`): HumanMergeResult => ({ status: "REFUSED", code, message, workId: id, nextAction });

  if (actor.authMode !== "development") return refused("APPROVER_NOT_HUMAN", "Refusing: set BUNTY_AUTH_MODE=development explicitly (production identity is fail-closed).");
  if (typeof actor.actor !== "string" || !/^USR-[A-Z0-9]{10,}$/.test(actor.actor) || !isBuntyId(actor.actor)) return refused("APPROVER_NOT_HUMAN", "A human USR-<ID> identity is required; BUNTY and service principals never merge.");
  if (!/^WORK-[A-Z0-9]{10,}$/.test(id) || !isBuntyId(id)) return refused("WORK_ID_INVALID", "--work WORK-<ID> must name an accepted work order.");

  const evidence = readWorkOrderEvidence(context.root, id);
  if ("error" in evidence) return refused("STATE_CORRUPTION", evidence.error);
  if (evidence.order.STATUS !== "ACCEPTED") return refused("WORK_NOT_ACCEPTED", `${id} is ${evidence.order.STATUS}; only an ACCEPTED work order is merged.`);
  if (!evidence.commit || !/^[0-9a-f]{40}$/.test(evidence.commit.COMMIT_ID)) return refused("STATE_CORRUPTION", `${id} is ACCEPTED but its approval recorded no commit.`);
  const commit = evidence.commit.COMMIT_ID;
  const branch = evidence.commit.BRANCH ?? acceptedBranchFor(id as BuntyId<"WORK">);
  if (branch !== acceptedBranchFor(id as BuntyId<"WORK">)) return refused("STATE_CORRUPTION", `${id} recorded the accepted branch ${branch}, not ${acceptedBranchFor(id as BuntyId<"WORK">)}.`);
  const holder = activeRunHolder(context.root, id);
  if (holder !== null) return refused("RUN_ACTIVE", `${id} is held by a live run in process ${holder}.`);

  const loaded = missionOf(context.root, context);
  if ("error" in loaded) return refused(loaded.code, loaded.error);
  const { store, mission } = loaded;
  if (!mission || !(activeWorkIds(mission).includes(id as BuntyId<"WORK">) || mission.SLICE_PLAN?.SLICES.some((slice) => slice.WORK_ID === id))) {
    return refused("WORK_NOT_LINKED", `${id} is not an active work order of the current mission (${mission?.MISSION_ID ?? "none"}); historical accepted branches are not merged through BUNTY.`);
  }
  if (mission.STATUS === "CANCELLED" || mission.STATUS === "COMPLETE") return refused("MISSION_CLOSED", `Mission ${mission.MISSION_ID} is ${mission.STATUS}; nothing is merged for a closed mission.`);

  const repository = options.repository ?? engineeringProjects(context.root).find((project) => project.id === evidence.order.PROJECT_ID)?.repository;
  if (!repository || !existsSync(join(repository, ".git"))) return refused("PROJECT_NOT_ALLOWED", `${evidence.order.PROJECT_ID} has no registered Git repository.`);

  const symbolic = await git(repository, ["symbolic-ref", "-q", "HEAD"]);
  if (symbolic.exitCode !== 0) return refused("DETACHED_HEAD", "The repository HEAD is detached; check out the main branch before merging.");
  const current = symbolic.stdout.trim().replace(/^refs\/heads\//, "");
  if (current.startsWith("bunty/")) return refused("NOT_MAIN_BRANCH", `The repository is on ${current}; merges go into the main branch, never into a bunty/ branch.`);
  const headResult = await git(repository, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (headResult.exitCode !== 0) return refused("STATE_CORRUPTION", "The repository HEAD cannot be resolved.");
  const before = headResult.stdout.trim();

  const commitKnown = (await git(repository, ["cat-file", "-e", `${commit}^{commit}`])).exitCode === 0;
  const branchTip = await git(repository, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
  const merged = commitKnown && (await isAncestor(repository, commit, before));
  if (!merged) {
    if (branchTip.exitCode !== 0) return refused("ACCEPTED_BRANCH_MISSING", `${branch} does not exist; the accepted commit ${commit.slice(0, 12)} cannot be merged. Nothing was changed.`);
    if (branchTip.stdout.trim() !== commit) return refused("ACCEPTED_BRANCH_MOVED", `${branch} points at ${branchTip.stdout.trim().slice(0, 12)}, not the approved commit ${commit.slice(0, 12)}; it is stale or tampered. Nothing was changed.`);
  }

  if (mission.SLICE_PLAN) {
    const slice = mission.SLICE_PLAN.SLICES.find((item) => item.WORK_ID === id);
    const stateOf = workStateOf(context.root);
    for (const earlier of mission.SLICE_PLAN.SLICES.filter((item) => slice !== undefined && item.INDEX < slice.INDEX)) {
      const earlierCommit = earlier.WORK_ID ? stateOf(earlier.WORK_ID)?.commit : null;
      if (!earlierCommit || !(await isAncestor(repository, earlierCommit, before))) {
        return refused("SLICE_ORDER_VIOLATION", `Slice ${earlier.INDEX} (${earlier.WORK_ID ?? "no work order"}) is not merged yet; slices are merged in order.`, earlier.WORK_ID ? `Merge it first: ${humanCommand("MERGE", { as: actor.actor, work: earlier.WORK_ID })}` : `Inspect the state with ${status}.`);
      }
    }
  }

  const ledger = AuditLedger.forWorkOrder(context.root, id as BuntyId<"WORK">, options.now);
  const integration = async () => syncMission(context, { isIntegrated: await sliceIntegration(context.root, repository) });

  if (merged) {
    const already = readLedger(ledgerPath(context.root, id as BuntyId<"WORK">)).some((entry) => entry.event === "HUMAN_MERGED" || entry.event === "ALREADY_MERGED");
    if (!already) ledger.append("ALREADY_MERGED", { WORK_ID: id, COMMIT_ID: commit }, { head: before, branch: current, requestedBy: actor.actor, modelCalls: 0 });
    return { status: "ALREADY_MERGED", code: "ALREADY_MERGED", message: `${id} (${commit.slice(0, 12)}) is already part of ${current} at ${before.slice(0, 12)}; nothing was changed.`, workId: id, nextAction: autopilot, commit, before, after: before, sync: await integration() };
  }

  const dirty = await trackedChanges(repository);
  if (dirty.length > 0) return refused("DIRTY_WORKTREE", `The repository has tracked changes (${dirty.slice(0, 5).join(", ")}${dirty.length > 5 ? ", ..." : ""}); a merge never mixes with uncommitted work. Commit or set them aside first. Nothing was changed.`);

  const fastForward = await isAncestor(repository, before, commit);
  const strategy: MergeStrategy = fastForward ? "FAST_FORWARD" : "MERGE_COMMIT";
  const message = [`Merge ${branch} (human-requested)`, "", `WORK_ID: ${id}`, `Merged-by: ${actor.actor}`].join("\n");
  const run = fastForward
    ? await git(repository, ["merge", "--ff-only", "--no-edit", commit])
    : await git(repository, ["merge", "--no-ff", "--no-edit", "--no-verify", "-m", message, commit]);
  if (run.exitCode !== 0) {
    const mergeHead = (await git(repository, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])).exitCode === 0;
    if (mergeHead) {
      const abort = await git(repository, ["merge", "--abort"]);
      const sourceKey = `MERGE:${id}:${before}:CONFLICT`;
      const record = buildFailureRecord({
        projectId: mission.PROJECT_ID,
        sourceKey,
        code: "MERGE_CONFLICT",
        summary: `The human-requested merge of ${id} (${commit.slice(0, 12)}) into ${current} at ${before.slice(0, 12)} conflicted and was aborted${abort.exitCode === 0 ? "" : " (abort FAILED: inspect the repository)"}.`,
        evidence: [`artifacts/self-dev/${id}/ledger.jsonl`],
        missionId: mission.MISSION_ID,
        workId: id as BuntyId<"WORK">,
        rootCauseStatus: "PROVEN",
        nextAction: `Human decision: resolve the overlap at HEAD, then plan a fresh work order with ${humanCommand("REPLAN", { as: actor.actor, mission: mission.MISSION_ID, reason: "..." })}, or ${humanCommand("CANCEL", { as: actor.actor, mission: mission.MISSION_ID, reason: "..." })}.`,
      });
      new IncidentRegistry(context.root, mission.PROJECT_ID, options.now ?? context.now).record(incidentEntry(record, sourceKey));
      ledger.append("MERGE_CONFLICT", { WORK_ID: id, COMMIT_ID: commit, INCIDENT_ID: record.INCIDENT_ID }, { head: before, branch: current, aborted: abort.exitCode === 0, requestedBy: actor.actor, modelCalls: 0 });
      return { status: "MERGE_CONFLICT", code: "MERGE_CONFLICT", message: record.SUMMARY, workId: id, nextAction: record.NEXT_ACTION, commit, before, after: (await git(repository, ["rev-parse", "HEAD"])).stdout.trim() };
    }
    return refused("MERGE_REFUSED", `git refused the merge and changed nothing: ${(run.stderr || run.stdout).trim().slice(0, 300)}`);
  }
  const after = (await git(repository, ["rev-parse", "HEAD"])).stdout.trim();
  if (!(await isAncestor(repository, commit, after))) return refused("STATE_CORRUPTION", `After the merge, ${commit.slice(0, 12)} is not an ancestor of HEAD ${after.slice(0, 12)}; inspect the repository.`);
  ledger.append("HUMAN_MERGED", { WORK_ID: id, COMMIT_ID: commit }, { strategy, before, after, commit, branch: current, mergedBy: actor.actor, decision: "DEC-041", modelCalls: 0 });
  const state = store.load();
  store.commit("SLICE_MERGED", { ...state, LAST_ACCEPTED_COMMIT: { COMMIT_ID: commit, WORK_ID: id as BuntyId<"WORK">, BRANCH: branch } }, { WORK_ID: id, COMMIT_ID: commit }, { strategy, before, after, mergedBy: actor.actor, decision: "DEC-041", modelCalls: 0 });
  return {
    status: "MERGED",
    code: strategy,
    message: `${id} merged into ${current} by ${strategy === "FAST_FORWARD" ? "fast-forward" : "a merge commit"}: ${before.slice(0, 12)} -> ${after.slice(0, 12)}.`,
    workId: id,
    nextAction: autopilot,
    strategy,
    before,
    after,
    commit,
    sync: await integration(),
  };
}
