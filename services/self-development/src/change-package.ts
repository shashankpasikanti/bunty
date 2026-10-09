import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { sanitizeEvidenceContent, stableEvidenceHash } from "../../../packages/evidence/src/index.js";
import { runGit } from "../../engineering-executor/src/index.js";
import { normalizeRepoPath } from "./protected-boundary.js";
import { writeFileAtomicSync } from "./atomic-file.js";

export interface ChangedFileStat {
  readonly path: string;
  readonly status: "A" | "M" | "D" | "R";
  readonly from?: string;
  readonly added: number;
  readonly removed: number;
}

export interface ChangePackage {
  readonly PATCH_ID: BuntyId<"PATCH">;
  readonly WORK_ID: BuntyId<"WORK">;
  readonly BASE_REVISION: string;
  readonly BRANCH: string;
  readonly FILES_CHANGED: readonly ChangedFileStat[];
  readonly LINES_ADDED: number;
  readonly LINES_REMOVED: number;
  readonly patchSha256: string;
  readonly patchPath?: string;
}

export type ChangePackageResult =
  | { readonly status: "PACKAGED"; readonly changePackage: ChangePackage; readonly patch: string }
  | { readonly status: "EMPTY" | "REJECTED_SECRET_CONTENT"; readonly reason: string; readonly redactions: readonly string[] };

async function git(worktree: string, args: readonly string[]): Promise<string> {
  const result = await runGit(args, worktree, 60_000);
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed in the change worktree: ${result.stderr.trim().slice(0, 200)}`);
  return result.stdout;
}

function newFilePatch(path: string, content: string): string {
  const lines = content.length === 0 ? [] : content.replace(/\r?\n$/, "").split(/\r?\n/);
  const header = [`diff --git a/${path} b/${path}`, "new file mode 100644", "--- /dev/null", `+++ b/${path}`];
  return [...header, ...(lines.length ? [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)] : []), ""].join("\n");
}

/**
 * Packages the uncommitted change in an isolated worktree relative to its base revision.
 * The worktree and the baseline are only read. A patch that would need secret redaction is rejected, never silently altered.
 */
export async function buildChangePackage(input: { readonly worktree: string; readonly baseRevision: string; readonly branch: string; readonly workId: BuntyId<"WORK">; readonly artifactDir?: string }): Promise<ChangePackageResult> {
  const { worktree, baseRevision } = input;
  const numstat = await git(worktree, ["diff", "--numstat", "-M", baseRevision]);
  const nameStatus = await git(worktree, ["diff", "--name-status", "-M", baseRevision]);
  const untracked = (await git(worktree, ["ls-files", "--others", "--exclude-standard"])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).sort();
  const statuses = nameStatus.split(/\r?\n/).filter(Boolean).map((line) => line.split("\t"));
  const files: ChangedFileStat[] = numstat
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line, position) => {
      const [added = "0", removed = "0"] = line.split("\t");
      const [code = "M", first = "", second] = statuses[position] ?? [];
      const status = code.startsWith("R") ? "R" : code.startsWith("A") ? "A" : code.startsWith("D") ? "D" : "M";
      const path = normalizeRepoPath(status === "R" ? (second ?? first) : first);
      return { path, status, ...(status === "R" ? { from: normalizeRepoPath(first) } : {}), added: Number(added) || 0, removed: Number(removed) || 0 };
    });
  let patch = await git(worktree, ["diff", "--no-color", "--full-index", "-M", baseRevision]);
  for (const path of untracked) {
    const content = readFileSync(join(worktree, path), "utf8");
    const patchPart = newFilePatch(normalizeRepoPath(path), content);
    patch += patchPart;
    files.push({ path: normalizeRepoPath(path), status: "A", added: patchPart.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).length, removed: 0 });
  }
  if (files.length === 0) return { status: "EMPTY", reason: "The worktree has no changes relative to the base revision.", redactions: [] };
  const sanitized = sanitizeEvidenceContent(patch);
  if (sanitized.content !== patch) {
    return { status: "REJECTED_SECRET_CONTENT", reason: "The patch contains secret-like content; it is rejected rather than redacted.", redactions: sanitized.sanitization.redactions ?? [] };
  }
  const patchSha256 = stableEvidenceHash(patch);
  const changePackage: ChangePackage = {
    PATCH_ID: createBuntyId("PATCH", patchSha256),
    WORK_ID: input.workId,
    BASE_REVISION: baseRevision,
    BRANCH: input.branch,
    FILES_CHANGED: files,
    LINES_ADDED: files.reduce((sum, file) => sum + file.added, 0),
    LINES_REMOVED: files.reduce((sum, file) => sum + file.removed, 0),
    patchSha256,
  };
  if (!input.artifactDir) return { status: "PACKAGED", changePackage, patch };
  const patchPath = join(input.artifactDir, `${changePackage.PATCH_ID}.patch`);
  mkdirSync(dirname(patchPath), { recursive: true });
  writeFileAtomicSync(patchPath, patch);
  writeFileAtomicSync(join(input.artifactDir, `${changePackage.PATCH_ID}.json`), `${JSON.stringify({ ...changePackage, patchPath }, null, 2)}\n`);
  return { status: "PACKAGED", changePackage: { ...changePackage, patchPath }, patch };
}

export function verifyPatchIntegrity(changePackage: ChangePackage, patch: string): boolean {
  return stableEvidenceHash(patch) === changePackage.patchSha256 && createBuntyId("PATCH", changePackage.patchSha256) === changePackage.PATCH_ID;
}
