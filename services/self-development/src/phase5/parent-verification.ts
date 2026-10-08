import { createBuntyId } from "../../../../packages/contracts/src/ids.js";
import { createRunWorktree, removeRunWorktree, runGit, type EngineeringProject, type TestSandbox } from "../../../engineering-executor/src/index.js";
import { sandboxIdentity, verifyAttestation } from "../baseline-attestation.js";
import { runShardedSuite, sha256 } from "../test-manifest.js";
import { parentDeliverableTest, workStateOf, type ParentVerificationProbe } from "./continue-controller.js";
import type { Mission } from "./mission-contract.js";
import { integratedCommits } from "./mission-slicer.js";

export interface ParentProbeOptions {
  readonly root: string;
  readonly project: EngineeringProject;
  readonly sandbox: TestSandbox;
  readonly mission: Mission;
  readonly clock?: () => string;
}

/**
 * Gathers parent-verification facts for a sliced mission at the repository HEAD: which accepted slice commits HEAD contains,
 * whether HEAD carries a valid PASS attestation (full regression and security), and the deliverable test file run in a fresh
 * sandboxed worktree of HEAD. Read-only for the repository; makes no model call.
 */
export async function probeParentVerification(options: ParentProbeOptions): Promise<ParentVerificationProbe> {
  const { root, project, sandbox, mission } = options;
  const head = await runGit(["rev-parse", "--verify", "HEAD^{commit}"], project.repository);
  if (head.exitCode !== 0) throw new Error(`HEAD of ${project.id} cannot be resolved.`);
  const revision = head.stdout.trim();
  const stateOf = workStateOf(root);
  const commits = (mission.SLICE_PLAN?.SLICES ?? []).flatMap((slice) => (slice.WORK_ID ? stateOf(slice.WORK_ID)?.commit ?? [] : []));
  const integrated = await integratedCommits(project.repository, commits);

  const check = await verifyAttestation({ root, project, revision, identity: await sandboxIdentity(project, sandbox) });
  const security = (check.attestation?.commands ?? []).some((command) => command.name === "SECURITY" && command.exitCode === 0 && !command.timedOut);
  const attestation = {
    valid: check.valid,
    fullRegression: check.valid,
    security: check.valid && security,
    detail: check.valid ? `${check.attestation?.attestationId ?? "attestation"} (${check.attestation?.totals.tests ?? 0} tests)` : check.issues.map((issue) => `${issue.code}: ${issue.detail}`).join("; "),
  };

  const test = parentDeliverableTest(mission);
  if (test === undefined) return { revision, isIntegrated: (commit) => integrated.has(commit), attestation, deliverable: { passing: [], failing: ["the slice plan names no deliverable test file"], detail: "no deliverable test" } };
  const startedAt = (options.clock ?? (() => new Date().toISOString()))();
  const runId = createBuntyId("RUN", `PAR${revision.slice(0, 8)}${sha256(startedAt).slice(0, 7)}`);
  const workspace = await createRunWorktree(project, runId, root, revision);
  try {
    const run = await runShardedSuite({ project, sandbox, worktree: workspace.internalPath, sources: [test] });
    const failing = [
      ...(run.refused ? [run.refused] : []),
      ...run.prepare.filter((command) => command.exitCode !== 0 || command.timedOut).map((command) => `${command.command} failed`),
      ...run.shards.flatMap((shard) => [...shard.failingTests, ...(shard.exitCode !== 0 || shard.timedOut ? [`${shard.source} exited ${shard.exitCode ?? "?"}${shard.timedOut ? " (timed out)" : ""}`] : [])]),
    ];
    return { revision, isIntegrated: (commit) => integrated.has(commit), attestation, deliverable: { passing: run.shards.flatMap((shard) => shard.passingTests), failing, detail: `${test} at ${revision.slice(0, 12)}: ${run.totals.pass}/${run.totals.tests} passing` } };
  } finally {
    await removeRunWorktree(project, runId, root);
  }
}
