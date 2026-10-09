import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { runGit } from "../services/engineering-executor/src/index.js";
import { AuditLedger } from "../services/self-development/src/audit-ledger.js";
import { certificationClaimFor, certificationTagState, frozenCoreDrift } from "../services/self-development/src/certification.js";
import type { ChangePackage } from "../services/self-development/src/change-package.js";
import { draftFromInput, parseSelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { analyzeStaleBase } from "../services/self-development/src/stale-base.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import { MissionStore, createMission, emptyMissionState, humanMergeAcceptedWork, linkMissionWork, prepareMissionWorkOrder, transitionMission } from "../services/self-development/src/phase5/index.js";
import { stateDivergences, type StateDivergence } from "../services/self-development/src/phase5/autopilot/state-consistency.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5KGITHUMAN0001" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-09T00:00:00.000Z";
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
type LedgerEvent = readonly [string, Record<string, string>, unknown];
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());

async function g(repo: string, ...args: string[]): Promise<string> {
  const result = await runGit(args, repo, 60_000);
  assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

async function gitRepo(): Promise<{ repo: string; base: string }> {
  const repo = mkdtempSync(join(tmpdir(), "bunty-p5k-git-repo-"));
  await g(repo, "init", "-q", "-b", "main");
  await g(repo, "config", "user.email", "p5k@example.invalid");
  await g(repo, "config", "user.name", "P5K Test");
  await g(repo, "config", "commit.gpgsign", "false");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "base\n");
  writeFileSync(join(repo, "src", "candidate.ts"), "export const a = 1;\n");
  writeFileSync(join(repo, "src", "frozen.ts"), "export const frozen = true;\n");
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", "base");
  return { repo, base: await g(repo, "rev-parse", "HEAD") };
}

async function commitFile(repo: string, file: string, content: string, message = `change ${file}`): Promise<string> {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), content);
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", message);
  return g(repo, "rev-parse", "HEAD");
}

const candidate = (base: string, paths: readonly string[]) => ({ PATCH_ID: "PATCH-P5KGITCANDIDATE1", BASE_REVISION: base, FILES_CHANGED: paths.map((path) => ({ path, status: "MODIFIED" })) }) as unknown as ChangePackage;

describe("P5K git matrix: HEAD movement against a verified candidate (DEC-037, DEC-041)", () => {
  it("1. HEAD unchanged is CURRENT; HEAD advanced on unrelated files is REPLAYABLE; on candidate files it is CONFLICT", async () => {
    const { repo, base } = await gitRepo();
    const change = candidate(base, ["src/candidate.ts"]);
    assert.equal((await analyzeStaleBase({ repository: repo, head: base, changePackage: change, missionRefs: [] })).status, "CURRENT");
    const unrelated = await commitFile(repo, "docs/notes.md", "notes\n");
    const replayable = await analyzeStaleBase({ repository: repo, head: unrelated, changePackage: change, missionRefs: ["WORK-P5KGITWORK00001"] });
    assert.equal(replayable.status, "REPLAYABLE");
    assert.deepEqual(replayable.changedFiles, ["docs/notes.md"]);
    const overlapping = await commitFile(repo, "src/candidate.ts", "export const a = 2;\n");
    const conflict = await analyzeStaleBase({ repository: repo, head: overlapping, changePackage: change, missionRefs: [] });
    assert.equal(conflict.status, "CONFLICT");
    assert.deepEqual(conflict.overlap, ["src/candidate.ts"]);
  });

  it("2. a commit of the same work on HEAD, or rewritten history, is CONFLICT; a mere mention of the ID is not", async () => {
    const { repo, base } = await gitRepo();
    const change = candidate(base, ["src/candidate.ts"]);
    const mention = await commitFile(repo, "docs/log.md", "log\n", "notes about WORK-P5KGITWORK00001 (a mention, not a trailer)");
    assert.equal((await analyzeStaleBase({ repository: repo, head: mention, changePackage: change, missionRefs: ["WORK-P5KGITWORK00001"] })).status, "REPLAYABLE");
    const trailer = await commitFile(repo, "docs/other.md", "other\n", "implementation\n\nWORK_ID: WORK-P5KGITWORK00001");
    const related = await analyzeStaleBase({ repository: repo, head: trailer, changePackage: change, missionRefs: ["WORK-P5KGITWORK00001"] });
    assert.equal(related.status, "CONFLICT");
    assert.deepEqual(related.relatedCommits, [trailer]);
    await g(repo, "checkout", "-q", "--orphan", "rewritten");
    const rewritten = await commitFile(repo, "README.md", "rewritten\n");
    assert.equal((await analyzeStaleBase({ repository: repo, head: rewritten, changePackage: change, missionRefs: [] })).status, "CONFLICT");
  });
});

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}

/** SLICE-01 of CAP-MSN-002 linked and ACCEPTED at a real commit on bunty/accepted/<WORK> in its own repository. */
async function acceptedFixture() {
  const mission = transitionMission(
    createMission({ projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the git matrix.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5k-git"), createdAt: AT }),
    "APPROVED",
    { actor: HUMAN, nextAction: "prepare the work order" },
  );
  const root = mkdtempSync(join(tmpdir(), "bunty-p5k-git-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, await committedClosure());
  assert.equal(prepared.compiled.status, "SLICED", prepared.compiled.missing.join(" | "));
  const order = createWorkOrder(draftFromInput(parseSelfDevInput(readFileSync(prepared.path!, "utf8")), HUMAN, AT));
  writeOrder(root, order, "READY");
  assert.equal(linkMissionWork({ root }, mission.MISSION_ID, order.WORK_ID).kind, "RESUMED");
  const { repo, base } = await gitRepo();
  const branch = `bunty/accepted/${order.WORK_ID}`;
  await g(repo, "branch", branch, base);
  await g(repo, "switch", "-q", branch);
  const commit = await commitFile(repo, "slice1.txt", "slice one\n", `accepted ${order.WORK_ID}\n\nWORK_ID: ${order.WORK_ID}`);
  await g(repo, "switch", "-q", "main");
  writeOrder(root, order, "ACCEPTED", [["DECISION_APPROVED", { WORK_ID: order.WORK_ID, COMMIT_ID: commit }, { COMMIT_ID: commit, acceptedBranch: branch, approverUserId: "USR-P5KREVIEWER01", outcome: "APPROVED" }]]);
  const gitOps = {
    commitExists: async (sha1: string) => (await runGit(["cat-file", "-e", `${sha1}^{commit}`], repo, 60_000)).exitCode === 0,
    branchHead: async (name: string) => {
      const resolved = await runGit(["rev-parse", "--verify", "--quiet", `refs/heads/${name}^{commit}`], repo, 60_000);
      return resolved.exitCode === 0 ? resolved.stdout.trim() : null;
    },
    inHistory: async (sha1: string) => (await runGit(["merge-base", "--is-ancestor", sha1, "HEAD"], repo, 60_000)).exitCode === 0,
  };
  const divergences = async () => (await stateDivergences({ root, projectId: "PRJ-BUNTY", state: new MissionStore(root, "PRJ-BUNTY").load(), checkpoint: null, ...gitOps })).map((item: StateDivergence) => item.CODE);
  return { root, repo, base, order, branch, commit, divergences };
}

describe("P5K git matrix: accepted candidates and merges (DEC-041)", () => {
  it("3. a consistent accepted candidate shows no divergence; a moved or missing branch and a missing commit do", async () => {
    const { repo, base, branch, divergences } = await acceptedFixture();
    assert.deepEqual(await divergences(), []);
    await g(repo, "branch", "-f", branch, base);
    assert.deepEqual(await divergences(), ["ACCEPTED_BRANCH_MOVED"]);
    await g(repo, "branch", "-D", branch);
    assert.deepEqual(await divergences(), ["ACCEPTED_BRANCH_MISSING"], "a candidate that is gone and unmerged is never guessed");
    await g(repo, "reflog", "expire", "--expire=now", "--all");
    await g(repo, "gc", "-q", "--prune=now");
    assert.deepEqual(await divergences(), ["ACCEPTED_COMMIT_MISSING"]);
  });

  it("4. an accepted commit already an ancestor of HEAD is consistent even without its branch; a merge record must stay in history", async () => {
    const { root, repo, base, order, branch, commit, divergences } = await acceptedFixture();
    const merged = await humanMergeAcceptedWork({ root }, order.WORK_ID, human, { repository: repo });
    assert.equal(merged.status, "MERGED", merged.message);
    await g(repo, "branch", "-D", branch);
    assert.deepEqual(await divergences(), [], "the commit is in history; the branch is no longer needed");
    const headAfterMerge = await g(repo, "rev-parse", "HEAD");
    const again = await humanMergeAcceptedWork({ root }, order.WORK_ID, human, { repository: repo });
    assert.equal(again.status, "ALREADY_MERGED", "the accepted commit is in history; nothing is merged twice");
    assert.equal(await g(repo, "rev-parse", "HEAD"), headAfterMerge, "a repeated merge request changes nothing");
    await g(repo, "branch", branch, commit);
    assert.equal((await humanMergeAcceptedWork({ root }, order.WORK_ID, human, { repository: repo })).status, "ALREADY_MERGED");
    await g(repo, "reset", "-q", "--hard", base);
    assert.ok((await divergences()).includes("MERGE_RECORD_NOT_IN_HISTORY"), "HEAD moved back behind a recorded merge");
  });

  it("5. untracked files: unrelated ones do not block the merge; one in the merge's way is refused by git with nothing changed", async () => {
    const blocked = await acceptedFixture();
    writeFileSync(join(blocked.repo, "slice1.txt"), "untracked local file\n");
    const refused = await humanMergeAcceptedWork({ root: blocked.root }, blocked.order.WORK_ID, human, { repository: blocked.repo });
    assert.equal(refused.status, "REFUSED");
    assert.equal(refused.code, "MERGE_REFUSED");
    assert.equal(await g(blocked.repo, "rev-parse", "HEAD"), blocked.base);
    assert.equal(readFileSync(join(blocked.repo, "slice1.txt"), "utf8"), "untracked local file\n", "the local file is untouched");
    assert.equal((await runGit(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], blocked.repo, 60_000)).exitCode, 1);

    const free = await acceptedFixture();
    writeFileSync(join(free.repo, "scratch.txt"), "untracked\n");
    assert.equal((await humanMergeAcceptedWork({ root: free.root }, free.order.WORK_ID, human, { repository: free.repo })).status, "MERGED");
    assert.ok(existsSync(join(free.repo, "scratch.txt")));
  });

  it("6. a conflict, a detached HEAD and a dirty tree change nothing", async () => {
    const conflict = await acceptedFixture();
    await commitFile(conflict.repo, "slice1.txt", "main's own version\n");
    const before = await g(conflict.repo, "rev-parse", "HEAD");
    assert.equal((await humanMergeAcceptedWork({ root: conflict.root }, conflict.order.WORK_ID, human, { repository: conflict.repo })).status, "MERGE_CONFLICT");
    assert.equal(await g(conflict.repo, "rev-parse", "HEAD"), before);
    const detached = await acceptedFixture();
    await g(detached.repo, "checkout", "-q", "--detach");
    assert.equal((await humanMergeAcceptedWork({ root: detached.root }, detached.order.WORK_ID, human, { repository: detached.repo })).status, "REFUSED");
    const dirty = await acceptedFixture();
    writeFileSync(join(dirty.repo, "README.md"), "edited\n");
    assert.equal((await humanMergeAcceptedWork({ root: dirty.root }, dirty.order.WORK_ID, human, { repository: dirty.repo })).status, "REFUSED");
    assert.equal(readFileSync(join(dirty.repo, "README.md"), "utf8"), "edited\n");
  });
});

describe("P5K git matrix: exact-HEAD certification identity (DEC-039, DEC-041)", () => {
  const TAG = "bunty-autopilot-v2-stable";

  it("7. the claim belongs to the tagged commit only: a descendant is UNCERTIFIED and the tag is reported ELSEWHERE", async () => {
    const { repo, base } = await gitRepo();
    assert.deepEqual(await certificationTagState(repo, TAG, base), { state: "ABSENT" });
    await g(repo, "tag", "-a", TAG, base, "-m", "certified");
    assert.deepEqual(await certificationTagState(repo, TAG, base), { state: "AT_HEAD", commit: base });
    assert.equal(await certificationClaimFor(repo, TAG, base), "CERTIFIED");
    const next = await commitFile(repo, "docs/notes.md", "a docs-only change\n");
    assert.equal(await certificationClaimFor(repo, TAG, next), "UNCERTIFIED", "no commit after the certified one inherits the claim");
    assert.deepEqual(await certificationTagState(repo, TAG, next), { state: "ELSEWHERE", commit: base });
    assert.equal(await certificationClaimFor(repo, "bunty-autopilot-v1-stable", base), "UNCERTIFIED", "one tag never certifies for another");
  });

  it("8. a frozen core change makes the baseline stale at that revision; a change elsewhere does not", async () => {
    const { repo, base } = await gitRepo();
    const blobs = { "src/frozen.ts": await g(repo, "rev-parse", `${base}:src/frozen.ts`), "README.md": await g(repo, "rev-parse", `${base}:README.md`) };
    assert.deepEqual(await frozenCoreDrift(repo, base, blobs), []);
    const docs = await commitFile(repo, "docs/notes.md", "notes\n");
    assert.deepEqual(await frozenCoreDrift(repo, docs, blobs), []);
    const core = await commitFile(repo, "src/frozen.ts", "export const frozen = false;\n");
    const drift = await frozenCoreDrift(repo, core, blobs);
    assert.deepEqual(drift.map((item) => item.path), ["src/frozen.ts"]);
    assert.notEqual(drift[0]!.actual, drift[0]!.expected);
    await g(repo, "rm", "-q", "README.md");
    await g(repo, "commit", "-q", "-m", "remove a frozen file");
    assert.deepEqual((await frozenCoreDrift(repo, "HEAD", blobs)).map((item) => [item.path, item.actual]).sort(), [["README.md", null], ["src/frozen.ts", (await g(repo, "rev-parse", "HEAD:src/frozen.ts"))]]);
  });

  it("9. the test file is protected under GATE-SECURITY-TESTS-P5K", () => {
    assert.equal(protectedMatch("tests/p5k-git-matrix.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
  });
});
