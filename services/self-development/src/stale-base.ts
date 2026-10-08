import { existsSync } from "node:fs";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { stableEvidenceHash } from "../../../packages/evidence/src/index.js";
import { createRunWorktree, runGit, worktreePathFor, type EngineeringProject } from "../../engineering-executor/src/index.js";
import { buildChangePackage, type ChangePackage } from "./change-package.js";
import { normalizeRepoPath } from "./protected-boundary.js";

/**
 * STALE_BASE_RECOVERY (DEC-037). A verified proposal whose BASE_REVISION is no longer HEAD is never put in front of a
 * human. When HEAD moved without touching the candidate's files, the SAME patch is replayed onto HEAD and verified again
 * with no coding-model call; any overlap, apply failure or commit of the same mission is a STALE_BASE_CONFLICT.
 */
export const MAX_STALE_BASE_REPLAYS = 2;

export interface StaleBaseAnalysis {
  readonly status: "CURRENT" | "REPLAYABLE" | "CONFLICT";
  readonly base: string;
  readonly head: string;
  readonly changedFiles: readonly string[];
  readonly overlap: readonly string[];
  readonly relatedCommits: readonly string[];
  readonly reason: string;
}

async function gitOut(cwd: string, args: readonly string[]): Promise<string> {
  const result = await runGit(args, cwd, 60_000);
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().slice(0, 200)}`);
  return result.stdout;
}

const candidatePaths = (changePackage: ChangePackage): string[] => [...new Set(changePackage.FILES_CHANGED.flatMap((file) => [file.path, ...(file.from ? [file.from] : [])]).map(normalizeRepoPath))].sort();

/** Compares the proposal's base with HEAD. Read-only. */
export async function analyzeStaleBase(input: { readonly repository: string; readonly head: string; readonly changePackage: ChangePackage; readonly missionRefs: readonly string[] }): Promise<StaleBaseAnalysis> {
  const { repository, head, changePackage } = input;
  const base = changePackage.BASE_REVISION;
  if (base === head) return { status: "CURRENT", base, head, changedFiles: [], overlap: [], relatedCommits: [], reason: "the proposal is based on HEAD" };
  const ancestor = await runGit(["merge-base", "--is-ancestor", base, head], repository, 60_000);
  if (ancestor.exitCode !== 0) return { status: "CONFLICT", base, head, changedFiles: [], overlap: [], relatedCommits: [], reason: `${base.slice(0, 12)} is not an ancestor of HEAD ${head.slice(0, 12)}; history was rewritten` };
  const changedFiles = [...new Set((await gitOut(repository, ["diff", "--name-status", "-M", base, head])).split(/\r?\n/).filter(Boolean).flatMap((line) => line.split("\t").slice(1)).map(normalizeRepoPath))].sort();
  const candidate = candidatePaths(changePackage);
  const overlap = candidate.filter((path) => changedFiles.includes(path));
  const refs = input.missionRefs.filter((ref) => ref.length > 0);
  // Only a governed trailer line (`WORK_ID: WORK-...` as written by an accepted commit) ties a commit to this work; a
  // decision record or commit message that merely mentions the ID is not an implementation of it.
  const trailers = new Set(refs.flatMap((ref) => ["WORK_ID", "MISSION_ID", "SLICE_ID"].map((key) => `${key}: ${ref}`)));
  const relatedCommits = refs.length === 0 ? [] : (await gitOut(repository, ["log", "--format=%H%x1f%B%x1e", `${base}..${head}`])).split("\x1e").map((record) => record.trim()).filter(Boolean).flatMap((record) => {
    const [sha = "", body = ""] = record.split("\x1f");
    return body.split(/\r?\n/).some((line) => trailers.has(line.trim())) ? [sha.trim()] : [];
  });
  if (overlap.length > 0) return { status: "CONFLICT", base, head, changedFiles, overlap, relatedCommits, reason: `HEAD changed candidate file(s): ${overlap.join(", ")}` };
  if (relatedCommits.length > 0) return { status: "CONFLICT", base, head, changedFiles, overlap, relatedCommits, reason: `HEAD contains commit(s) of the same mission: ${relatedCommits.map((sha) => sha.slice(0, 12)).join(", ")}` };
  return { status: "REPLAYABLE", base, head, changedFiles, overlap, relatedCommits, reason: `${changedFiles.length} file(s) changed between ${base.slice(0, 10)} and ${head.slice(0, 10)}; none belongs to the candidate` };
}

export function replayRunId(workId: string, head: string): BuntyId<"RUN"> {
  return createBuntyId("RUN", `SR${stableEvidenceHash(`${workId}:${head}`)}`);
}

export type ReplayResult =
  | { readonly status: "REPLAYED"; readonly changePackage: ChangePackage; readonly patch: string; readonly runId: BuntyId<"RUN">; readonly worktree: string; readonly reused: boolean }
  | { readonly status: "CONFLICT"; readonly reason: string; readonly runId: BuntyId<"RUN"> };

/**
 * Applies the stored patch of the candidate to a fresh worktree at HEAD. The replay is the same candidate only if the
 * repackaged patch is byte-identical (same patchSha256, same PATCH_ID). Idempotent: a worktree from an interrupted
 * replay is reused only when it already holds exactly that patch.
 */
export async function replayCandidate(input: { readonly project: EngineeringProject; readonly root: string; readonly workId: BuntyId<"WORK">; readonly head: string; readonly changePackage: ChangePackage; readonly patchPath: string; readonly artifactDir?: string }): Promise<ReplayResult> {
  const { project, root, workId, head, changePackage } = input;
  const runId = replayRunId(workId, head);
  const path = worktreePathFor(root, runId);
  const branch = `bunty/${runId.toLowerCase()}`;
  const conflict = (reason: string): ReplayResult => ({ status: "CONFLICT", reason, runId });
  let reused = false;
  if (existsSync(path)) {
    const at = (await gitOut(path, ["rev-parse", "HEAD"])).trim();
    if (at !== head) return conflict(`the replay worktree ${runId} is at ${at.slice(0, 12)}, not HEAD ${head.slice(0, 12)}`);
    reused = true;
  } else {
    await createRunWorktree(project, runId, root, head);
    const check = await runGit(["apply", "--check", "--whitespace=nowarn", input.patchPath], path, 60_000);
    if (check.exitCode !== 0) return conflict(`the patch does not apply to HEAD: ${check.stderr.trim().slice(0, 300)}`);
    await gitOut(path, ["apply", "--whitespace=nowarn", input.patchPath]);
  }
  const packaged = await buildChangePackage({ worktree: path, baseRevision: head, branch, workId, ...(input.artifactDir ? { artifactDir: input.artifactDir } : {}) });
  if (packaged.status !== "PACKAGED") return conflict(`the replayed worktree did not package: ${packaged.reason}`);
  if (packaged.changePackage.patchSha256 !== changePackage.patchSha256) return conflict(`the replayed patch differs from ${changePackage.PATCH_ID} (${packaged.changePackage.PATCH_ID}); it is not the same candidate`);
  return { status: "REPLAYED", changePackage: packaged.changePackage, patch: packaged.patch, runId, worktree: path, reused };
}
