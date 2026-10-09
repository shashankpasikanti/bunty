import { runGit } from "../../engineering-executor/src/index.js";

/**
 * Exact-HEAD certification identity (DEC-039, DEC-041). A certification claim belongs to exactly one commit: the one its
 * annotated tag points at. No later commit inherits it, a tag that already points elsewhere is never moved, and a frozen
 * core file whose blob differs from the baseline makes the baseline stale for that revision.
 */
export type TagState = { readonly state: "ABSENT" } | { readonly state: "AT_HEAD"; readonly commit: string } | { readonly state: "ELSEWHERE"; readonly commit: string };

export async function certificationTagState(repository: string, tag: string, head: string): Promise<TagState> {
  const resolved = await runGit(["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], repository, 60_000);
  if (resolved.exitCode !== 0) return { state: "ABSENT" };
  const commit = resolved.stdout.trim();
  return commit === head ? { state: "AT_HEAD", commit } : { state: "ELSEWHERE", commit };
}

/** CERTIFIED only for the tagged commit itself; every other revision, including descendants, is UNCERTIFIED. */
export async function certificationClaimFor(repository: string, tag: string, revision: string): Promise<"CERTIFIED" | "UNCERTIFIED"> {
  return (await certificationTagState(repository, tag, revision)).state === "AT_HEAD" ? "CERTIFIED" : "UNCERTIFIED";
}

export interface FrozenBlobDrift {
  readonly path: string;
  readonly expected: string;
  /** The blob at the revision, or null when the file does not exist there. */
  readonly actual: string | null;
}

/** Frozen core files whose blob at `revision` differs from the baseline. Empty means the baseline describes that revision. */
export async function frozenCoreDrift(repository: string, revision: string, blobs: Readonly<Record<string, string>>): Promise<readonly FrozenBlobDrift[]> {
  const drift: FrozenBlobDrift[] = [];
  for (const [path, expected] of Object.entries(blobs)) {
    const resolved = await runGit(["rev-parse", "--verify", "--quiet", `${revision}:${path}`], repository, 60_000);
    const actual = resolved.exitCode === 0 ? resolved.stdout.trim() : null;
    if (actual !== expected) drift.push({ path, expected, actual });
  }
  return drift;
}
