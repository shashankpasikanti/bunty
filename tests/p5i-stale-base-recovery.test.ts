import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import { LocalProcessTestSandbox, engineeringProjects, removeRunWorktree, runGit, type TestSandbox } from "../services/engineering-executor/src/index.js";
import { AuditLedger, ledgerPath, readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import type { ChangePackage } from "../services/self-development/src/change-package.js";
import { draftFromInput, type SelfDevInput } from "../services/self-development/src/cli-input.js";
import { workOrderCounters } from "../services/self-development/src/environment-recovery.js";
import { decideWorkOrder, loadProposal, runWorkOrder, type WorkOrderRun } from "../services/self-development/src/orchestrator.js";
import { protectedDependencyClosure, protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { MAX_STALE_BASE_REPLAYS, analyzeStaleBase } from "../services/self-development/src/stale-base.js";
import { createWorkOrder, reopenForStaleBaseReplay, type WorkOrder, type WorkOrderStatus } from "../services/self-development/src/work-order.js";
import { readWorkOrderEvidence, staleBaseHaltCode } from "../services/self-development/src/phase5/continue-controller.js";
import {
  MissionStore,
  SAFE_RECOVERY_POLICY,
  classifyAutopilotFailure,
  classifyControllerFailure,
  compileWorkOrderDraft,
  createMission,
  emptyMissionState,
  linkMissionWork,
  operatorMessages,
  runAutopilot,
  transitionMission,
  validateMission,
  type AttestationFact,
  type AutopilotOps,
  type Mission,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const AT = "2026-10-08T00:00:00.000Z";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

// ---------------------------------------------------------------------------------------------------------------------
// The engine: a real PROPOSED candidate on the clean fixture project, then the fixture HEAD moves (scripted model).
// ---------------------------------------------------------------------------------------------------------------------
const cleanProject = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
const tenantId = "ORG-SELFDEVTENANT" as BuntyId<"ORG">;
const principal = (userId: string, roles: AuthenticatedPrincipal["roles"]): AuthenticatedPrincipal => ({ userId: userId as BuntyId<"USR">, sessionId: `SES-${userId.slice(4)}` as BuntyId<"SES">, roles, scope: { tenantId, projectIds: [cleanProject] } });
const requester = principal("USR-HUMANREQUESTER", ["DEVELOPER"]);
const reviewer = principal("USR-HUMANREVIEWER0", ["REVIEWER"]);
const project = engineeringProjects(repoRoot).find((item) => item.id === cleanProject)!;
const realSandbox = new LocalProcessTestSandbox();
const cleanups: (() => Promise<void>)[] = [];
let seedHead: string | undefined;

const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=BUNTY p5i", "-c", "user.email=p5i@bunty.local", "-c", "core.autocrlf=false", ...args], { cwd: project.repository, encoding: "utf8" }).trim();
const head = () => git("rev-parse", "HEAD");
/**
 * Moves the fixture HEAD with a commit that never names the work order. The message carries the seed hash, otherwise the
 * fixture loader re-seeds the repository and silently reverts the change.
 */
function commitToFixture(path: string, content: string, message: string): string {
  seedHead ??= head();
  const seed = git("log", "-1", "--grep=^Seed ", "--format=%s").split(" ").at(-1)!;
  writeFileSync(join(project.repository, path), content);
  git("add", "--", path);
  git("commit", "-q", "-m", `${message} (fixture ${seed})`);
  return head();
}

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
  if (seedHead) git("reset", "-q", "--hard", seedHead);
});

const formatAnchor = 'export function formatPrice(amount, currency = "USD") {';
const percentTest = ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatPercent } from "../src/format.js";', "", 'test("AC-01 formats a ratio as a percentage string", () => {', '  assert.equal(formatPercent(0.125), "13%");', "});", "", 'test("AC-02 formatPercent of one half returns 50%", () => {', '  assert.equal(formatPercent(0.5), "50%");', "});", ""].join("\n");
const proposal = () =>
  JSON.stringify({
    plan: { summary: "Add formatPercent next to formatPrice with focused tests.", currentBehavior: "src/format.js only exports formatPrice.", gap: "No helper turns a ratio into a percentage string.", gapKnown: true, tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: ["test/format-percent.test.js"] }], expectedFiles: 2, expectedChangedLines: 16, criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }] },
    edits: [{ file: "src/format.js", search: formatAnchor, replace: `export function formatPercent(ratio) {\n  return \`\${Math.round(ratio * 100)}%\`;\n}\n\n${formatAnchor}`, reason: "Scripted edit." }],
    newFiles: [{ path: "test/format-percent.test.js", content: percentTest, reason: "Scripted test." }],
  });
const fixtureOrder = () =>
  createWorkOrder({ goal: "Add a formatPercent helper to the format module that formats a ratio as a percentage string.", requester: "USR-HUMANREQUESTER", projectId: cleanProject, acceptanceCriteria: ["formatPercent of one half returns 50%"], allowedScope: ["src/format.js", "test/format-percent.test.js"], maxFiles: 2, testRequirements: ["formats a ratio as a percentage string", "returns 50%"], createdAt: new Date(Date.parse(AT) + Math.floor(Math.random() * 1e9)).toISOString() });
const deps = (model: ScriptedModelAdapter) => ({ model, sandbox: realSandbox, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const });

function track(workId: BuntyId<"WORK">): void {
  cleanups.push(async () => {
    const entries = readLedger(ledgerPath(repoRoot, workId));
    const runIds = new Set(entries.filter((entry) => entry.event === "EXECUTOR_RUN" || entry.event === "CANDIDATE_REPLAYED").map((entry) => (entry.data as { runId?: string }).runId).filter((id): id is string => typeof id === "string"));
    for (const runId of runIds) await removeRunWorktree(project, runId as BuntyId<"RUN">, repoRoot);
    try {
      execFileSync("git", ["branch", "-D", `bunty/accepted/${workId}`], { cwd: project.repository, stdio: "ignore" });
    } catch {
      // only the approved work order has an accepted branch
    }
    rmSync(join(repoRoot, "artifacts", "self-dev", workId), { recursive: true, force: true });
  });
}

async function proposed(): Promise<WorkOrderRun> {
  const model = new ScriptedModelAdapter([proposal()]);
  const first = await runWorkOrder({ root: repoRoot, order: fixtureOrder(), requester, executorDeps: deps(model), verificationSandbox: realSandbox });
  track(first.order.WORK_ID);
  assert.equal(first.order.STATUS, "PROPOSED", `${first.stopReason} ${JSON.stringify(first.review?.checks.filter((item) => !item.passed))}`);
  return first;
}

const replay = (order: WorkOrder, model = new ScriptedModelAdapter([]), sandbox: TestSandbox = realSandbox) => ({ model, run: runWorkOrder({ root: repoRoot, order, requester, executorDeps: deps(model), verificationSandbox: sandbox, replayStaleBase: true }) });
const events = (workId: BuntyId<"WORK">) => readLedger(ledgerPath(repoRoot, workId));
const last = (workId: BuntyId<"WORK">, event: string) => events(workId).filter((entry) => entry.event === event).at(-1)?.data as Record<string, unknown> | undefined;

describe("DEC-037 engine: a stale PROPOSED candidate is replayed onto HEAD with the same patch", () => {
  it("1, 2, 3, 5, 6, 7, 8, 9, 10, 11. unrelated HEAD: denied stale approval kept, same patch replayed and re-verified with 0 model calls, then only a human accepts", async () => {
    const first = await proposed();
    const workId = first.order.WORK_ID;
    const original = loadProposal(repoRoot, workId);
    const oldBase = original.changePackage.BASE_REVISION;

    const current = replay(first.order);
    const refused = await current.run;
    assert.match(refused.stopReason, /^STALE_BASE_REFUSED: .*already based on HEAD/, "1. a current proposal is not replayed; it goes to the normal gate");
    assert.equal(refused.order.STATUS, "PROPOSED");
    assert.equal(current.model.requests.length, 0);

    const newHead = commitToFixture("NOTES.md", "Unrelated maintenance note.\n", "Unrelated maintenance commit");
    assert.notEqual(newHead, oldBase);
    const denied = await decideWorkOrder({ root: repoRoot, workId, principal: reviewer, decision: "APPROVE" });
    assert.equal(denied.approval.outcome, "DENIED", "5. a stale proposal cannot be approved");
    assert.match(denied.approval.reason, /stale base: run the autopilot/);
    assert.equal(head(), newHead, "a denied approval moves nothing");
    const before = events(workId);
    const countersBefore = workOrderCounters(before);

    const idle = new ScriptedModelAdapter([]);
    const again = await replay(first.order, idle).run;
    assert.equal(again.order.STATUS, "PROPOSED", `${again.stopReason} ${JSON.stringify(again.review?.checks.filter((item) => !item.passed))}`);
    assert.equal(idle.requests.length, 0, "3. the replay makes no coding-model call");
    assert.equal(again.usage.modelCalls, 0);
    assert.equal(again.runs.length, 0, "no executor run");
    assert.equal(again.changePackage?.PATCH_ID, original.changePackage.PATCH_ID, "2. the same patch");
    assert.equal(again.changePackage?.patchSha256, original.changePackage.patchSha256);
    assert.equal(again.changePackage?.BASE_REVISION, newHead, "6. the replayed proposal records the current HEAD");

    const replayed = loadProposal(repoRoot, workId);
    assert.equal(replayed.changePackage.BASE_REVISION, newHead);
    assert.equal(replayed.order.WORK_ID, workId, "7. the same work order");
    assert.deepEqual(replayed.order.ACCEPTANCE_CRITERIA, original.order.ACCEPTANCE_CRITERIA, "7. the same acceptance criteria");
    assert.deepEqual(replayed.order.ALLOWED_SCOPE, original.order.ALLOWED_SCOPE, "8. the same scope");
    assert.equal(replayed.order.MISSION_ID, original.order.MISSION_ID);
    assert.notEqual(replayed.worktree, original.worktree, "the replay runs in its own worktree at HEAD");

    const entries = events(workId);
    assert.equal(verifyLedger(entries).valid, true);
    assert.deepEqual(entries.slice(0, before.length), before, "9. history, including the denied approval, is unchanged");
    const added = entries.slice(before.length).map((entry) => entry.event);
    for (const event of ["STALE_BASE_DETECTED", "STALE_BASE_REPLAY_STARTED", "CANDIDATE_REPLAYED", "VERIFIED", "REVIEWED", "PROPOSED"]) assert.ok(added.includes(event), `${event} in ${added.join(",")}`);
    for (const event of ["EXECUTOR_RUN", "PATCH_CREATED", "REPAIR_AUTHORIZED", "MODEL_CALL"]) assert.ok(!added.includes(event), `${event} must not appear: ${added.join(",")}`);
    const detected = last(workId, "STALE_BASE_DETECTED")!;
    assert.deepEqual([detected.status, detected.baseRevision, detected.head, detected.overlap, detected.deniedApprovalId, detected.modelCalls], ["REPLAYABLE", oldBase, newHead, [], denied.approval.APPROVAL_ID, 0], "the denied approval is recorded as stale-base evidence");
    const started = last(workId, "STALE_BASE_REPLAY_STARTED")!;
    assert.ok(existsSync(started.archivedProposal as string), "the stale proposal is archived, not lost");
    assert.equal((JSON.parse(readFileSync(started.archivedProposal as string, "utf8")) as { changePackage: ChangePackage }).changePackage.BASE_REVISION, oldBase);
    const counters = workOrderCounters(entries);
    assert.equal(counters.STALE_BASE_REPLAY_COUNT, 1);
    assert.equal(counters.VERIFICATION_RUN_COUNT, countersBefore.VERIFICATION_RUN_COUNT, "a replay is not charged to the verification budget");
    assert.equal(counters.REPAIR_COUNT, countersBefore.REPAIR_COUNT);
    assert.equal(counters.MODEL_CALLS, countersBefore.MODEL_CALLS);

    assert.equal(head(), newHead, "11. no auto-merge: the replay never moves HEAD");
    assert.equal(execFileSync("git", ["branch", "--list", `bunty/accepted/${workId}`], { cwd: project.repository, encoding: "utf8" }).trim(), "", "no accepted branch without a human");
    const accepted = await decideWorkOrder({ root: repoRoot, workId, principal: reviewer, decision: "APPROVE" });
    assert.equal(accepted.approval.outcome, "APPROVED", `10. the human gate decides the replayed proposal: ${accepted.approval.reason}`);
    assert.equal(head(), newHead, "approval creates only the accepted branch; HEAD stays");
    assert.equal((JSON.parse(readFileSync(join(repoRoot, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder).STATUS, "ACCEPTED", "the decision is written to work-order.json");
    const evidence = readWorkOrderEvidence(repoRoot, workId);
    assert.ok(!("error" in evidence));
    assert.deepEqual([evidence.order.STATUS, evidence.commit?.COMMIT_ID], ["ACCEPTED", accepted.approval.COMMIT_ID]);
  });

  it("a decision recorded in the ledger wins over a work-order.json left PROPOSED; a denied approval is not a decision", () => {
    const root = mkdtempSync(join(tmpdir(), "bunty-p5i-decision-"));
    const order = { ...fixtureOrder(), STATUS: "PROPOSED" as WorkOrderStatus };
    writeOrder(root, order, "PROPOSED", [["PROPOSED", { WORK_ID: order.WORK_ID }, {}], ["DECISION_DENIED", { WORK_ID: order.WORK_ID }, { outcome: "DENIED", reason: "stale base" }]]);
    const denied = readWorkOrderEvidence(root, order.WORK_ID);
    assert.ok(!("error" in denied) && denied.order.STATUS === "PROPOSED", "a denied approval leaves the proposal standing");
    writeOrder(root, order, "PROPOSED", [["DECISION_APPROVED", { WORK_ID: order.WORK_ID, COMMIT_ID: "c".repeat(40) }, { outcome: "APPROVED", COMMIT_ID: "c".repeat(40), acceptedBranch: `bunty/accepted/${order.WORK_ID}`, approverUserId: "USR-HUMANREVIEWER0" }]]);
    const approved = readWorkOrderEvidence(root, order.WORK_ID);
    assert.ok(!("error" in approved));
    assert.deepEqual([approved.order.STATUS, approved.commit?.COMMIT_ID, approved.approver], ["ACCEPTED", "c".repeat(40), "USR-HUMANREVIEWER0"]);
    const rejectedOrder = { ...fixtureOrder(), STATUS: "PROPOSED" as WorkOrderStatus };
    writeOrder(root, rejectedOrder, "PROPOSED", [["DECISION_REJECTED", { WORK_ID: rejectedOrder.WORK_ID }, { outcome: "REJECTED" }]]);
    const rejected = readWorkOrderEvidence(root, rejectedOrder.WORK_ID);
    assert.ok(!("error" in rejected) && rejected.order.STATUS === "REJECTED");
    rmSync(root, { recursive: true, force: true });
  });

  it("4. a HEAD change to a candidate file is STALE_BASE_CONFLICT: no replay, no model call, a human decides", async () => {
    const first = await proposed();
    const workId = first.order.WORK_ID;
    const source = readFileSync(join(project.repository, "src", "format.js"), "utf8");
    commitToFixture("src/format.js", `${source}\nexport const FORMAT_VERSION = 2;\n`, "Unrelated change to the format module");
    const idle = new ScriptedModelAdapter([]);
    const stopped = await replay(first.order, idle).run;
    assert.equal(stopped.order.STATUS, "HUMAN_REVIEW_REQUIRED");
    assert.match(stopped.stopReason, /^STALE_BASE_CONFLICT/);
    assert.equal(stopped.disposition, "HUMAN_DECISION");
    assert.equal(idle.requests.length, 0);
    assert.equal(stopped.usage.modelCalls, 0);
    const added = events(workId).map((entry) => entry.event);
    assert.ok(!added.includes("CANDIDATE_REPLAYED") && !added.includes("STALE_BASE_REPLAY_STARTED"), "no blind replay");
    assert.deepEqual(last(workId, "STALE_BASE_CONFLICT")!.overlap, ["src/format.js"]);
    assert.equal(staleBaseHaltCode(events(workId)), "STALE_BASE_CONFLICT");
    assert.notEqual(classifyControllerFailure("STALE_BASE_CONFLICT").CLASS, "TEST_DEFECT", "a conflict is not a defect of the candidate");
    assert.equal(loadProposal(repoRoot, workId).changePackage.BASE_REVISION, first.changePackage!.BASE_REVISION, "the stale proposal is left as evidence");
  });

  it("12. a replay killed mid-verification resumes on restart in the same worktree; at most two replays per work order", async () => {
    const first = await proposed();
    const workId = first.order.WORK_ID;
    commitToFixture("NOTES-2.md", "Another unrelated note.\n", "Second unrelated commit");
    const fullSuite = project.profile.fullSuite.join(" ");
    const killing: TestSandbox = {
      isolation: realSandbox.isolation,
      async run(workspace, command, timeoutMs, env) {
        if (command.join(" ") === fullSuite) throw new Error("process killed");
        return realSandbox.run(workspace, command, timeoutMs, env);
      },
    };
    await assert.rejects(replay(first.order, new ScriptedModelAdapter([]), killing).run, /process killed/);
    assert.equal(workOrderCounters(events(workId)).STALE_BASE_REPLAY_COUNT, 0, "a replay that never verified does not count");
    assert.equal(loadProposal(repoRoot, workId).order.STATUS, "PROPOSED", "the stale proposal stands after the crash");

    const resumed = await replay(first.order).run;
    assert.equal(resumed.order.STATUS, "PROPOSED", resumed.stopReason);
    assert.equal(last(workId, "CANDIDATE_REPLAYED")!.reusedWorktree, true, "the restart reuses the replay worktree");
    assert.equal(resumed.changePackage?.PATCH_ID, first.changePackage?.PATCH_ID);
    assert.equal(workOrderCounters(events(workId)).STALE_BASE_REPLAY_COUNT, 1);

    commitToFixture("NOTES-3.md", "Third unrelated note.\n", "Third unrelated commit");
    const second = await replay(resumed.order).run;
    assert.equal(second.order.STATUS, "PROPOSED", second.stopReason);
    assert.equal(workOrderCounters(events(workId)).STALE_BASE_REPLAY_COUNT, MAX_STALE_BASE_REPLAYS);

    commitToFixture("NOTES-4.md", "Fourth unrelated note.\n", "Fourth unrelated commit");
    const idle = new ScriptedModelAdapter([]);
    const exhausted = await replay(second.order, idle).run;
    assert.match(exhausted.stopReason, /^STALE_BASE_REFUSED: STALE_BASE_REPLAY_EXHAUSTED/);
    assert.equal(exhausted.order.STATUS, "PROPOSED");
    assert.equal(idle.requests.length, 0);
  });

  it("a commit of the same work order (governed trailer) is a conflict; a record that only mentions the ID is not", async () => {
    const workId = fixtureOrder().WORK_ID;
    const base = commitToFixture("NOTES-5.md", "base\n", "Base for the trailer check");
    const changePackage = { PATCH_ID: "PATCH-P5ITRAILER00001", BASE_REVISION: base, FILES_CHANGED: [{ path: "src/new-helper.js", status: "A" }] } as unknown as ChangePackage;
    const mentioned = commitToFixture("NOTES-6.md", "decision record\n", `Decision record: ${workId} was denied on a stale base`);
    const prose = await analyzeStaleBase({ repository: project.repository, head: mentioned, changePackage, missionRefs: [workId] });
    assert.deepEqual([prose.status, prose.relatedCommits], ["REPLAYABLE", []], prose.reason);
    const accepted = commitToFixture("NOTES-7.md", "accepted\n", `BUNTY self-development: fixture\n\nWORK_ID: ${workId}\nPATCH_ID: PATCH-P5ITRAILER00001`);
    const related = await analyzeStaleBase({ repository: project.repository, head: accepted, changePackage, missionRefs: [workId] });
    assert.equal(related.status, "CONFLICT");
    assert.deepEqual(related.relatedCommits, [accepted]);
  });

  it("the historical WORK-43ED shape is replayable, while the live HEAD is classified from real overlap", async () => {
    const work43ed = (base: string) => ({ PATCH_ID: "PATCH-6794E49DF8B685F027", BASE_REVISION: base, FILES_CHANGED: [{ path: "services/self-development/src/phase5/capabilities/mission-lifecycle.ts", status: "A" }, { path: "tests/p5-mission-lifecycle.test.ts", status: "A" }] }) as unknown as ChangePackage;
    // The attestation sandbox has no BUNTY Git metadata, so the same history shape is always replayed in its own repository.
    const replica = mkdtempSync(join(tmpdir(), "bunty-p5i-work43ed-"));
    const replicaGit = (...args: string[]) => execFileSync("git", ["-c", "user.name=BUNTY p5i", "-c", "user.email=p5i@bunty.local", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args], { cwd: replica, encoding: "utf8" }).trim();
    const commitFiles = (files: Record<string, string>, message: string) => {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(join(replica, path, ".."), { recursive: true });
        writeFileSync(join(replica, path), content);
      }
      replicaGit("add", "--", ...Object.keys(files));
      replicaGit("commit", "-q", "-m", message);
      return replicaGit("rev-parse", "HEAD");
    };
    try {
      replicaGit("init", "-q");
      const base = commitFiles({ "services/self-development/src/orchestrator.ts": "export const orchestrator = 1;\n", "services/self-development/src/phase5/capabilities/index.ts": "export {};\n" }, "DEC-035: executor retry-gate repair (P5-017)");
      commitFiles({ "services/self-development/src/environment-recovery.ts": "export const recovery = 1;\n", "tests/p5h-environment-recovery.test.ts": "export {};\n" }, "DEC-036: host suspend and environment recovery; WORK-43ED9B7229270BE4AA waits for it");
      const head = commitFiles({ "services/self-development/src/orchestrator.ts": "export const orchestrator = 2;\n", "services/self-development/src/stale-base.ts": "export const staleBase = 1;\n", "tests/p5i-stale-base-recovery.test.ts": "export {};\n" }, "DEC-037: stale base proposal recovery for WORK-43ED9B7229270BE4AA");
      const replayed = await analyzeStaleBase({ repository: replica, head, changePackage: work43ed(base), missionRefs: ["WORK-43ED9B7229270BE4AA"] });
      assert.equal(replayed.status, "REPLAYABLE", replayed.reason);
      assert.deepEqual(replayed.overlap, []);
      assert.deepEqual(replayed.relatedCommits, [], "commit messages that only mention the work order are not its implementation");
      assert.ok(replayed.changedFiles.length > 0);
    } finally {
      rmSync(replica, { recursive: true, force: true });
    }

    const live = await runGit(["rev-parse", "--verify", "HEAD^{commit}"], repoRoot);
    if (live.exitCode !== 0) return;
    const head = live.stdout.trim();
    const analysis = await analyzeStaleBase({ repository: repoRoot, head, changePackage: work43ed("10c9440f474a0c0ecf1ac5626e9dd1d392020e6f"), missionRefs: ["WORK-43ED9B7229270BE4AA"] });
    if (analysis.overlap.length > 0) {
      assert.equal(analysis.status, "CONFLICT", analysis.reason);
      assert.deepEqual([...analysis.overlap].sort(), ["services/self-development/src/phase5/capabilities/mission-lifecycle.ts", "tests/p5-mission-lifecycle.test.ts"]);
      assert.match(analysis.reason, /HEAD changed candidate file/);
      return;
    }
    assert.equal(analysis.status, "REPLAYABLE", analysis.reason);
    assert.ok(analysis.changedFiles.length > 0);
  });

  it("only a PROPOSED order is reopened for replay", () => {
    const order = fixtureOrder();
    assert.throws(() => reopenForStaleBaseReplay(order), /only a PROPOSED order/);
    assert.equal(reopenForStaleBaseReplay({ ...order, STATUS: "PROPOSED" }).STATUS, "READY");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The autopilot: the base is compared before the WORK_ORDER_DECISION gate (no model, scripted engine).
// ---------------------------------------------------------------------------------------------------------------------
const HUMAN = "USR-P5ITESTHUMAN1" as BuntyId<"USR">;
const human = { actor: HUMAN, authMode: "development" };
const OLD = "a".repeat(40);
const HEAD = "d".repeat(40);
const CAPABILITIES = "services/self-development/src/phase5/capabilities/";
const IMPLEMENTATION = `${CAPABILITIES}mission-lifecycle.ts`;
const TEST_FILE = "tests/p5-mission-lifecycle.test.ts";
let closurePromise: Promise<ReadonlyMap<string, string>> | undefined;
const committedClosure = () => (closurePromise ??= (async () => protectedDependencyClosure(await buildRepositoryIndex(repoRoot, "HEAD", { allowWorkingTreeFallback: true })))());
type LedgerEvent = readonly [string, Record<string, string>, unknown];

function writeOrder(root: string, order: WorkOrder, status: WorkOrderStatus, events: readonly LedgerEvent[] = []): void {
  const dir = join(root, "artifacts", "self-dev", order.WORK_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "work-order.json"), JSON.stringify({ ...order, STATUS: status }));
  const ledger = AuditLedger.forWorkOrder(root, order.WORK_ID, () => AT);
  for (const [event, ids, data] of events) ledger.append(event, ids, data);
}
const writeProposal = (root: string, workId: string, base: string) => writeFileSync(join(root, "artifacts", "self-dev", workId, "proposal.json"), JSON.stringify({ changePackage: { PATCH_ID: patchIdFor(workId), BASE_REVISION: base } }));
const readOrder = (root: string, workId: string) => JSON.parse(readFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), "utf8")) as WorkOrder;
const current = (root: string) => new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION!;
const patchIdFor = (workId: string) => `PATCH-${sha(workId).slice(0, 18).toUpperCase()}`;

async function liveLikeRoot() {
  const draft = { projectId: "PRJ-BUNTY", runtimeProjectId: "PRJ-PHASE1000", capabilityId: "CAP-MSN-002", backlogId: "P5-008", goal: "Mission lifecycle and checkpointing for Phase 5", why: "Fixture for stale-base recovery.", priority: "MEDIUM", risk: "MEDIUM", dependencies: ["CAP-MSN-001"], expectedScope: [CAPABILITIES], executionPath: "SELF_DEV_ENGINE", registryHash: sha("p5i"), createdAt: AT } as const;
  const mission = transitionMission(createMission({ ...draft, dependencies: [...draft.dependencies], expectedScope: [...draft.expectedScope] }), "APPROVED", { actor: HUMAN, nextAction: "prepare the work order" });
  const root = mkdtempSync(join(tmpdir(), "bunty-p5i-"));
  cpSync(join(repoRoot, "docs"), join(root, "docs"), { recursive: true });
  new MissionStore(root, "PRJ-BUNTY").commit("MISSION_APPROVED", { ...emptyMissionState("PRJ-BUNTY", AT), CURRENT_MISSION: mission });
  const closure = await committedClosure();
  const template = compileWorkOrderDraft(root, mission.MISSION_ID, { closure }).input!;
  const spec = (JSON.parse(readFileSync(join(repoRoot, "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json"), "utf8")).specs as { CAPABILITY_ID: string; CRITERIA: { CRITERION: string; TEST: string }[] }[]).find((item) => item.CAPABILITY_ID === "CAP-MSN-002")!;
  const { slice: _slice, ...single } = template;
  const refusedOrder = createWorkOrder(draftFromInput({ ...single, criteria: [...spec.CRITERIA.map((item) => item.CRITERION), `Create ${IMPLEMENTATION}`, `Create ${TEST_FILE}`], tests: spec.CRITERIA.map((item) => item.TEST) } as SelfDevInput, HUMAN, AT));
  writeOrder(root, refusedOrder, "READY");
  assert.equal(linkMissionWork({ root }, mission.MISSION_ID, refusedOrder.WORK_ID).kind, "RESUMED");
  writeOrder(root, refusedOrder, "HUMAN_REVIEW_REQUIRED", [
    ["WORK_PLANNED", { WORK_ID: refusedOrder.WORK_ID }, {}],
    ["USAGE_RECORDED", { WORK_ID: refusedOrder.WORK_ID }, { modelCalls: 0, costUsd: 0 }],
    ["ACCEPTANCE_CONTRACT_REFUSED", { WORK_ID: refusedOrder.WORK_ID }, { reason: "ACCEPTANCE_CONTRACT_INVALID", issues: ["10 canonical criteria exceed the bounded-mission limit of 6."] }],
  ]);
  return { root, closure };
}

const VALID: AttestationFact = { valid: true, issues: [], attestationId: "ATTEST-P5I-FIXTURE" };
const BLOCKED_RESOURCES = { status: "ENVIRONMENT_RESOURCE_BLOCKED" as const, issues: ["free memory 0.4 GB is below 2 GB"] };
type ReplayOutcome = "REPLAYED" | "CONFLICT" | "STILL_STALE" | "BLOCKED";

function fakeOps(root: string, closure: ReadonlyMap<string, string>, options: { readonly proposalBase: string; readonly replays?: readonly ReplayOutcome[]; readonly resourcesOk?: () => boolean }) {
  const calls: string[] = [];
  const outcomes = [...(options.replays ?? ["REPLAYED"])];
  let plans = 0;
  const proposedEvents = (workId: string): LedgerEvent[] => [
    ["VERIFIED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), checks: [], passed: true }],
    ["REVIEWED", { WORK_ID: workId }, { verdict: "PASS" }],
    ["PROPOSED", { WORK_ID: workId }, {}],
    ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0 }],
  ];
  const ops: AutopilotOps = {
    revision: async () => HEAD,
    closure: async () => closure,
    isIntegrated: async () => () => false,
    resources: async () => (options.resourcesOk && !options.resourcesOk() ? BLOCKED_RESOURCES : { status: "OK", issues: [] }),
    attestation: async () => VALID,
    attest: async () => ({ status: "PASS", attestationId: "ATTEST-P5I-FRESH", failures: [] }),
    plan: async (input) => {
      calls.push("plan");
      plans += 1;
      const order = createWorkOrder(draftFromInput(input, HUMAN, new Date(Date.parse(AT) + plans * 1000).toISOString()));
      writeOrder(root, order, "READY");
      return { workId: order.WORK_ID, valid: true, issues: [] };
    },
    run: async (workId) => {
      calls.push("run");
      writeOrder(root, readOrder(root, workId), "PROPOSED", [
        ["EXECUTOR_RUN", { WORK_ID: workId }, { runId: "RUN-P5IFAKERUN00001", attempt: 1, executorOutcome: "VERIFIED", budget: { retries: 0 } }],
        ["PATCH_CREATED", { WORK_ID: workId, PATCH_ID: patchIdFor(workId) }, { PATCH_ID: patchIdFor(workId), BASE_REVISION: options.proposalBase, FILES_CHANGED: [], patchSha256: sha(`patch:${workId}`) }],
        ...proposedEvents(workId).slice(0, 3),
        ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 2, costUsd: 0.1 }],
      ]);
      writeProposal(root, workId, options.proposalBase);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 2, environmentBlocked: false };
    },
    replay: async (workId) => {
      calls.push("replay");
      const outcome = outcomes.shift() ?? "REPLAYED";
      const started: LedgerEvent = ["STALE_BASE_REPLAY_STARTED", { WORK_ID: workId }, { baseRevision: options.proposalBase, head: HEAD, modelCalls: 0 }];
      if (outcome === "BLOCKED") return { status: "PROPOSED", stopReason: "ENVIRONMENT_RESOURCE_BLOCKED: free memory; the stale-base replay resumes later", modelCalls: 0, environmentBlocked: true };
      if (outcome === "CONFLICT") {
        writeOrder(root, readOrder(root, workId), "HUMAN_REVIEW_REQUIRED", [
          ["STALE_BASE_CONFLICT", { WORK_ID: workId }, { overlap: [IMPLEMENTATION], modelCalls: 0 }],
          ["HALTED", { WORK_ID: workId }, { reason: "STALE_BASE_CONFLICT: fixture", disposition: "HUMAN_DECISION", code: "STALE_BASE_CONFLICT", modelCalls: 0 }],
          ["USAGE_RECORDED", { WORK_ID: workId }, { modelCalls: 0, costUsd: 0 }],
        ]);
        return { status: "HUMAN_REVIEW_REQUIRED", stopReason: `STALE_BASE_CONFLICT: HEAD changed ${IMPLEMENTATION}`, modelCalls: 0, environmentBlocked: false, disposition: "HUMAN_DECISION" };
      }
      writeOrder(root, readOrder(root, workId), "PROPOSED", [started, ["CANDIDATE_REPLAYED", { WORK_ID: workId }, { PATCH_ID: patchIdFor(workId), modelCalls: 0 }], ...proposedEvents(workId)]);
      if (outcome === "REPLAYED") writeProposal(root, workId, HEAD);
      return { status: "PROPOSED", stopReason: "PROPOSED: awaiting a human decision", modelCalls: 0, environmentBlocked: false };
    },
    reverify: async () => {
      throw new Error("re-verification is not reached in these tests");
    },
    probeParent: async () => {
      throw new Error("parent verification is not reached in these tests");
    },
  };
  return { ops, calls };
}

const autopilot = (root: string, ops: AutopilotOps) => runAutopilot({ root, projectId: "PRJ-BUNTY", now: () => AT }, ops, { actor: human });
const workOf = (mission: Mission) => mission.SLICE_PLAN!.SLICES[0]!.WORK_ID!;

describe("DEC-037 autopilot: the base is compared before the human gate", () => {
  it("1. a proposal on the current HEAD goes straight to the WORK_ORDER_DECISION gate", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { proposalBase: HEAD });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    assert.equal(result.gate, "WORK_ORDER_DECISION");
    assert.deepEqual(calls, ["plan", "run"]);
    assert.ok(!result.messages.includes(operatorMessages.staleBaseReplay()));
  });

  it("2, 3, 7, 10. a stale proposal is replayed once with 0 model calls, the mission and slice are kept, then the human gate", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { proposalBase: OLD });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    assert.equal(result.gate, "WORK_ORDER_DECISION", "10. the human gate stays mandatory");
    assert.deepEqual(calls, ["plan", "run", "replay"], "no re-plan, no new work order, no model run");
    assert.equal(result.modelCalls, 2, "only the original run's calls; the replay made none");
    assert.ok(result.messages.includes(operatorMessages.staleBaseReplay()), result.messages.join("\n"));
    assert.ok(result.evidence.some((line) => line.startsWith("STALE_BASE: ")), result.evidence.join("\n"));
    const mission = current(root);
    assert.deepEqual(validateMission(mission), []);
    assert.equal(mission.SLICE_PLAN!.SLICES.filter((slice) => slice.WORK_ID).length, 1, "no new slice work");
    assert.equal(readOrder(root, workOf(mission)).STATUS, "PROPOSED");
    assert.equal(mission.APPROVED_BY, HUMAN, "the mission approval is kept");
  });

  it("2b. REVIEW with a stale pending work-order decision replays before approval is offered", async () => {
    const { root, closure } = await liveLikeRoot();
    const setup = fakeOps(root, closure, { proposalBase: HEAD });
    const ready = await autopilot(root, setup.ops);
    assert.equal(ready.outcome, "HUMAN_GATE", ready.messages.join("\n"));
    assert.equal(ready.gate, "WORK_ORDER_DECISION");
    const workId = workOf(current(root));
    writeProposal(root, workId, OLD);

    const recovery = fakeOps(root, closure, { proposalBase: OLD });
    const result = await autopilot(root, recovery.ops);
    assert.equal(result.outcome, "HUMAN_GATE", result.messages.join("\n"));
    assert.equal(result.gate, "WORK_ORDER_DECISION", "approval is offered only after the replayed proposal is current");
    assert.deepEqual(recovery.calls, ["replay"], "the same pending work order is replayed; no plan, run or model call");
    assert.equal(result.modelCalls, 0);
    assert.equal(workOf(current(root)), workId, "the same work order remains linked");
    assert.equal(readOrder(root, workId).STATUS, "PROPOSED");
    assert.ok(result.messages.includes(operatorMessages.staleBaseReplay()), result.messages.join("\n"));
  });

  it("2c. REVIEW with a stale pending work-order decision does not emit approval when replay conflicts", async () => {
    const { root, closure } = await liveLikeRoot();
    const setup = fakeOps(root, closure, { proposalBase: HEAD });
    const ready = await autopilot(root, setup.ops);
    assert.equal(ready.outcome, "HUMAN_GATE", ready.messages.join("\n"));
    const workId = workOf(current(root));
    writeProposal(root, workId, OLD);

    const recovery = fakeOps(root, closure, { proposalBase: OLD, replays: ["CONFLICT"] });
    const result = await autopilot(root, recovery.ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.deepEqual(recovery.calls, ["replay"]);
    assert.notEqual(result.gate, "WORK_ORDER_DECISION");
    assert.doesNotMatch(result.nextAction, /decide .*APPROVE\|REJECT/);
    assert.ok(result.evidence.some((line) => line.includes("STALE_BASE_CONFLICT")), result.evidence.join("\n"));
  });

  it("4. a conflict found by the replay stops for a human, classified STALE_BASE_CONFLICT, never TEST_DEFECT", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { proposalBase: OLD, replays: ["CONFLICT"] });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run", "replay"]);
    assert.notEqual(result.outcome, "HUMAN_GATE");
    assert.ok(result.evidence.some((line) => line.includes("STALE_BASE_CONFLICT")), result.evidence.join("\n"));
    assert.ok(!result.evidence.some((line) => line.includes("TEST_FAILED")), result.evidence.join("\n"));
  });

  it("5. a proposal still stale after a replay is never put in front of the human", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { proposalBase: OLD, replays: ["STILL_STALE"] });
    const result = await autopilot(root, ops);
    assert.equal(result.outcome, "BLOCKED", result.messages.join("\n"));
    assert.equal(result.gate, "HUMAN_DECISION");
    assert.deepEqual(calls, ["plan", "run", "replay"], "one replay per run");
    assert.ok(result.evidence.includes("FAILURE_CODE: STALE_BASE_REFUSED"), result.evidence.join("\n"));
  });

  it("12. resources blocked during the replay: checkpoint, and the next run resumes the replay of the same work order", async () => {
    const { root, closure } = await liveLikeRoot();
    const { ops, calls } = fakeOps(root, closure, { proposalBase: OLD, replays: ["BLOCKED", "REPLAYED"] });
    const first = await autopilot(root, ops);
    assert.equal(first.outcome, "ENVIRONMENT_BLOCKED", first.messages.join("\n"));
    const workId = workOf(current(root));
    assert.equal(first.checkpoint?.CURRENT_WORK_ID, workId);
    assert.equal(readOrder(root, workId).STATUS, "PROPOSED");
    const second = await autopilot(root, ops);
    assert.equal(second.outcome, "HUMAN_GATE", second.messages.join("\n"));
    assert.deepEqual(calls, ["plan", "run", "replay", "replay"]);
    assert.equal(workOf(current(root)), workId, "the same work order");
  });

  it("recovery policy, failure classes and the protected p5i tests", () => {
    assert.equal(SAFE_RECOVERY_POLICY.STALE_BASE?.action, "REPLAY");
    for (const code of ["STALE_BASE_CONFLICT", "STALE_BASE_REFUSED", "STALE_BASE_REPLAY_FAILED"]) assert.notEqual(classifyAutopilotFailure(code).CLASS, "TEST_DEFECT", code);
    assert.equal(classifyControllerFailure("STALE_BASE_REPLAY_FAILED").CLASS, "CONTRACT_DEFECT");
    assert.ok(protectedMatch("tests/p5i-stale-base-recovery.test.ts"));
    assert.ok(protectedMatch("services/self-development/src/stale-base.ts"), "the replay engine is inside the protected closure");
  });
});
