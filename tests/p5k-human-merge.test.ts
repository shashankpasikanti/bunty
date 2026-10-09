import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { runGit } from "../services/engineering-executor/src/index.js";
import { AuditLedger, ledgerPath, readLedger } from "../services/self-development/src/audit-ledger.js";
import { draftFromInput, parseSelfDevInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { createWorkOrder, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import {
  IncidentRegistry,
  MissionStore,
  createMission,
  emptyMissionState,
  humanMergeAcceptedWork,
  linkMissionWork,
  prepareMissionWorkOrder,
  transitionMission,
  type Mission,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5KMERGEHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const AT = "2026-10-09T00:00:00.000Z";
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
type LedgerEvent = readonly [string, Record<string, string>, unknown];

let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());

async function g(repo: string, ...args: string[]): Promise<string> {
  const result = await runGit(args, repo, 60_000);
  assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const acceptedBy = (order: WorkOrder, commit: string): LedgerEvent => ["DECISION_APPROVED", { WORK_ID: order.WORK_ID, COMMIT_ID: commit }, { COMMIT_ID: commit, acceptedBranch: `bunty/accepted/${order.WORK_ID}`, approverUserId: "USR-P5KREVIEWER01", outcome: "APPROVED" }];
const events = (root: string, workId: string) => readLedger(ledgerPath(root, workId as BuntyId<"WORK">)).map((entry) => entry.event);
const missionEvents = (root: string) => readLedger(join(root, "artifacts", "phase5", "PRJ-BUNTY", "missions.jsonl")).map((entry) => entry.event);
const current = (root: string): Mission => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;

/** A real Git repository on `main` with one base commit (README.md, shared.txt and a tracked .bunty/ file). */
async function gitRepo(): Promise<{ repo: string; base: string }> {
  const repo = mkdtempSync(join(tmpdir(), "bunty-p5k-merge-repo-"));
  await g(repo, "init", "-q", "-b", "main");
  await g(repo, "config", "user.email", "p5k@example.invalid");
  await g(repo, "config", "user.name", "P5K Test");
  await g(repo, "config", "commit.gpgsign", "false");
  mkdirSync(join(repo, ".bunty"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "base\n");
  writeFileSync(join(repo, "shared.txt"), "line one\n");
  writeFileSync(join(repo, ".bunty", "CURRENT_STATE.json"), "{}\n");
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", "base");
  return { repo, base: await g(repo, "rev-parse", "HEAD") };
}

/** An accepted commit on bunty/accepted/<WORK> whose parent is `parent`; HEAD and the current branch never move. */
async function acceptedCommit(repo: string, workId: string, parent: string, file: string, content: string): Promise<string> {
  const branch = `bunty/accepted/${workId}`;
  await g(repo, "branch", branch, parent);
  await g(repo, "switch", "-q", branch);
  writeFileSync(join(repo, file), content);
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", `accepted ${workId}\n\nWORK_ID: ${workId}`);
  const commit = await g(repo, "rev-parse", "HEAD");
  await g(repo, "switch", "-q", "main");
  return commit;
}

async function commitOnMain(repo: string, file: string, content: string): Promise<string> {
  writeFileSync(join(repo, file), content);
  await g(repo, "add", "-A");
  await g(repo, "commit", "-q", "-m", `main change to ${file}`);
  return g(repo, "rev-parse", "HEAD");
}

/** SLICE-01 of CAP-MSN-002 prepared and linked; its work order is written ACCEPTED with `commit` once known. */
async function sliceOne() {
  const mission = transitionMission(
    createMission({ projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for the governed human merge.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: "a".repeat(64), createdAt: AT }),
    "APPROVED",
    { actor: HUMAN, nextAction: "prepare the work order" },
  );
  const root = mkdtempSync(join(tmpdir(), "bunty-p5k-merge-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  const closure = await committedClosure();
  const prepared = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure);
  assert.equal(prepared.compiled.status, "SLICED", prepared.compiled.missing.join(" | "));
  const input1 = parseSelfDevInput(readFileSync(prepared.path!, "utf8"));
  const order1 = createWorkOrder(draftFromInput(input1, HUMAN, AT));
  writeOrder(root, order1, "READY");
  const linked = linkMissionWork({ root }, mission.MISSION_ID, order1.WORK_ID);
  assert.equal(linked.kind, "RESUMED", linked.kind === "REFUSED" ? linked.message : "");
  return { root, mission, closure, order1 };
}

async function acceptedSliceOne() {
  const fixture = await sliceOne();
  const { repo, base } = await gitRepo();
  const c1 = await acceptedCommit(repo, fixture.order1.WORK_ID, base, "slice1.txt", "slice one\n");
  writeOrder(fixture.root, fixture.order1, "ACCEPTED", [acceptedBy(fixture.order1, c1)]);
  return { ...fixture, repo, base, c1 };
}

describe("P5K governed human merge (DEC-041)", () => {
  it("1. fast-forward when HEAD is an ancestor; HUMAN_MERGED, SLICE_MERGED and sync are recorded; a repeat is ALREADY_MERGED", async () => {
    const { root, repo, base, c1, order1 } = await acceptedSliceOne();
    const merged = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(merged.status, "MERGED", merged.message);
    assert.equal(merged.strategy, "FAST_FORWARD");
    assert.equal(merged.before, base);
    assert.equal(merged.after, c1);
    assert.equal(await g(repo, "rev-parse", "HEAD"), c1);
    assert.equal(await g(repo, "symbolic-ref", "HEAD"), "refs/heads/main");
    assert.ok(events(root, order1.WORK_ID).includes("HUMAN_MERGED"));
    assert.ok(missionEvents(root).includes("SLICE_MERGED"));
    assert.equal(merged.sync?.kind, "RESUMED");
    assert.doesNotMatch(current(root).NEXT_ACTION, /bunty\.mjs merge/, "the merged slice no longer waits for a merge");
    assert.match(merged.nextAction, /node scripts\/bunty\.mjs autopilot --as USR-P5KMERGEHUMAN1/);

    const again = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(again.status, "ALREADY_MERGED");
    assert.equal(await g(repo, "rev-parse", "HEAD"), c1, "an idempotent repeat changes nothing");
    const ledgerLength = events(root, order1.WORK_ID).length;
    await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(events(root, order1.WORK_ID).length, ledgerLength, "a repeated ALREADY_MERGED is recorded once");
  });

  it("2. HEAD advanced on unrelated files: one --no-ff merge commit with WORK_ID and Merged-by trailers", async () => {
    const { root, repo, c1, order1 } = await acceptedSliceOne();
    const advanced = await commitOnMain(repo, "README.md", "base\nunrelated\n");
    const merged = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(merged.status, "MERGED", merged.message);
    assert.equal(merged.strategy, "MERGE_COMMIT");
    assert.equal(merged.before, advanced);
    const parents = (await g(repo, "rev-list", "--parents", "-n", "1", "HEAD")).split(" ");
    assert.deepEqual(parents.slice(1), [advanced, c1]);
    const body = await g(repo, "log", "-1", "--format=%B");
    assert.match(body, new RegExp(`WORK_ID: ${order1.WORK_ID}`));
    assert.match(body, /Merged-by: USR-P5KMERGEHUMAN1/);
  });

  it("3. a conflict is aborted: HEAD unchanged, no MERGE_HEAD, MERGE_CONFLICT incident, no model call", async () => {
    const { root, repo, base, order1 } = await acceptedSliceOne();
    await g(repo, "branch", "-D", `bunty/accepted/${order1.WORK_ID}`);
    const conflicting = await acceptedCommit(repo, order1.WORK_ID, base, "shared.txt", "slice version\n");
    writeOrder(root, order1, "ACCEPTED", [acceptedBy(order1, conflicting)]);
    const mainHead = await commitOnMain(repo, "shared.txt", "main version\n");
    const result = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(result.status, "MERGE_CONFLICT", result.message);
    assert.equal(await g(repo, "rev-parse", "HEAD"), mainHead);
    assert.equal((await runGit(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], repo)).exitCode, 1);
    assert.equal(await g(repo, "status", "--porcelain=v1", "--untracked-files=no"), "");
    assert.ok(events(root, order1.WORK_ID).includes("MERGE_CONFLICT"));
    assert.ok(!events(root, order1.WORK_ID).includes("HUMAN_MERGED"));
    assert.ok(new IncidentRegistry(root, "PRJ-BUNTY").failures().some((failure) => failure.SOURCE_KEY.startsWith(`MERGE:${order1.WORK_ID}:`) && failure.WORK_ID === order1.WORK_ID));
    assert.match(result.nextAction, /node scripts\/bunty\.mjs (replan|cancel)/);
  });

  it("4. a dirty tree is refused; BUNTY's own .bunty/ state and untracked files are not dirt", async () => {
    const { root, repo, base, order1 } = await acceptedSliceOne();
    writeFileSync(join(repo, "README.md"), "uncommitted\n");
    const dirty = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(dirty.status, "REFUSED");
    assert.equal(dirty.code, "DIRTY_WORKTREE");
    assert.equal(await g(repo, "rev-parse", "HEAD"), base);
    await g(repo, "checkout", "--", "README.md");
    writeFileSync(join(repo, ".bunty", "CURRENT_STATE.json"), "{\"derived\":true}\n");
    writeFileSync(join(repo, "untracked.txt"), "owner's scratch\n");
    const merged = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(merged.status, "MERGED", merged.message);
    assert.ok(existsSync(join(repo, "untracked.txt")), "untracked files are never touched");
  });

  it("5. a detached HEAD or a bunty/ branch is refused", async () => {
    const { root, repo, base, order1 } = await acceptedSliceOne();
    await g(repo, "switch", "-q", "--detach", base);
    const detached = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(detached.code, "DETACHED_HEAD");
    await g(repo, "switch", "-q", `bunty/accepted/${order1.WORK_ID}`);
    const onBunty = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(onBunty.code, "NOT_MAIN_BRANCH");
  });

  it("6. a missing or moved accepted branch is refused as stale or tampered", async () => {
    const { root, repo, base, order1 } = await acceptedSliceOne();
    const branch = `bunty/accepted/${order1.WORK_ID}`;
    await g(repo, "branch", "-f", branch, base);
    const moved = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(moved.code, "ACCEPTED_BRANCH_MOVED");
    await g(repo, "branch", "-D", branch);
    const missing = await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo });
    assert.equal(missing.code, "ACCEPTED_BRANCH_MISSING");
    assert.equal(await g(repo, "rev-parse", "HEAD"), base);
  });

  it("7. only a human merges, only an ACCEPTED work order of the current mission", async () => {
    const { root, repo, order1 } = await acceptedSliceOne();
    for (const actor of [{ actor: HUMAN, authMode: undefined }, { actor: "SVC-P5KAUTOMATION1", authMode: "development" }, { actor: undefined, authMode: "development" }]) {
      const refused = await humanMergeAcceptedWork({ root }, order1.WORK_ID, actor, { repository: repo });
      assert.equal(refused.code, "APPROVER_NOT_HUMAN");
    }
    const malformed = await humanMergeAcceptedWork({ root }, "WORK-x", human, { repository: repo });
    assert.equal(malformed.code, "WORK_ID_INVALID");
    const { root: proposedRoot, order1: proposed } = await sliceOne();
    writeOrder(proposedRoot, proposed, "PROPOSED");
    const notAccepted = await humanMergeAcceptedWork({ root: proposedRoot }, proposed.WORK_ID, human, { repository: repo });
    assert.equal(notAccepted.code, "WORK_NOT_ACCEPTED");
  });

  it("8. slices merge in order: SLICE-02 is refused until SLICE-01 is merged", async () => {
    const { root, mission, closure, repo, base, c1, order1 } = await acceptedSliceOne();
    mkdirSync(join(root, CAPABILITIES), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, IMPLEMENTATION), "export const lifecycle = 1;\n");
    writeFileSync(join(root, TEST_FILE), "import { it } from \"node:test\";\n");
    const gate = { isIntegrated: (commit: string) => commit === c1 };
    const prepared2 = prepareMissionWorkOrder({ root }, mission.MISSION_ID, closure, gate);
    assert.equal(prepared2.compiled.slices[1]?.status, "READY", prepared2.compiled.missing.join(" | "));
    const order2 = createWorkOrder(draftFromInput(parseSelfDevInput(readFileSync(prepared2.path!, "utf8")) as SelfDevInput, HUMAN, "2026-10-09T00:00:01.000Z"));
    writeOrder(root, order2, "READY");
    assert.equal(linkMissionWork({ root }, mission.MISSION_ID, order2.WORK_ID, gate).kind, "RESUMED");
    const c2 = await acceptedCommit(repo, order2.WORK_ID, c1, "slice2.txt", "slice two\n");
    writeOrder(root, order2, "ACCEPTED", [acceptedBy(order2, c2)]);

    const outOfOrder = await humanMergeAcceptedWork({ root }, order2.WORK_ID, human, { repository: repo });
    assert.equal(outOfOrder.code, "SLICE_ORDER_VIOLATION");
    assert.match(outOfOrder.nextAction, new RegExp(`node scripts/bunty\\.mjs merge --as USR-P5KMERGEHUMAN1 --work ${order1.WORK_ID}`));
    assert.equal(await g(repo, "rev-parse", "HEAD"), base);
    assert.equal((await humanMergeAcceptedWork({ root }, order1.WORK_ID, human, { repository: repo })).status, "MERGED");
    const second = await humanMergeAcceptedWork({ root }, order2.WORK_ID, human, { repository: repo });
    assert.equal(second.status, "MERGED", second.message);
    assert.equal(second.strategy, "FAST_FORWARD");
    assert.equal(await g(repo, "rev-parse", "HEAD"), c2);
  });

  it("9. the test file is protected under GATE-SECURITY-TESTS-P5K", () => {
    assert.equal(protectedMatch("tests/p5k-human-merge.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
    assert.equal(protectedMatch("services/self-development/src/phase5/human-merge.ts")?.ruleId, "SELF-DEV");
  });
});
