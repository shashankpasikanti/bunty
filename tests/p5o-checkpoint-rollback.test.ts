import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DevelopmentCheckpointError,
  DevelopmentCheckpointStore,
  STABLE_TAGS,
  SelfHealStore,
  buildDevelopmentCheckpoint,
  knownGoodStable,
  promotionIssues,
  reconcileCheckpoint,
  runSelfHeal,
  stateHashes,
  type CheckpointInput,
  type RepoFacts,
  type StateHashes,
} from "../services/self-development/src/phase5/index.js";
import { HEAD, MSN, PRJ, SLC1, V1, V2, autopilotResult, scriptedEnv, tempRoot } from "./self-heal-scripted.js";

const W1 = "WORK-BBBBBBBBBBBBBBBBB1";
const W2 = "WORK-BBBBBBBBBBBBBBBBB2";
const V3 = "f".repeat(40);
const ACCEPTED = "a".repeat(40);
const tags = { [STABLE_TAGS.V1]: V1, [STABLE_TAGS.V2]: V2, [STABLE_TAGS.V3]: null };
const noHashes: StateHashes = { AUTOPILOT_CHECKPOINT: null, MISSION_STATE: null, INCIDENT_LEDGER: null, SELF_HEAL_LEDGER: null };

function facts(overrides: Partial<Omit<RepoFacts, "inHead" | "commitExists">> & { ancestors?: string[]; missing?: string[] } = {}): RepoFacts {
  const ancestors = new Set([V1, V2, HEAD, ...(overrides.ancestors ?? [])]);
  const missing = new Set(overrides.missing ?? []);
  return { head: overrides.head ?? HEAD, branch: overrides.branch === undefined ? "candidate/dec-043" : overrides.branch, dirtyTracked: overrides.dirtyTracked ?? [], tags: overrides.tags ?? tags, inHead: (commit) => ancestors.has(commit), commitExists: (commit) => !missing.has(commit) };
}

function input(overrides: Partial<CheckpointInput> = {}): CheckpointInput {
  return { projectId: PRJ, reason: "FREEZE_BEFORE_CHANGE", facts: facts(), hashes: noHashes, missionId: MSN, sliceId: SLC1, workId: W1, stage: "RUN", lastSafeStage: "PLAN", acceptedCommits: [], modelState: { MODEL_CALLS: 2, COST_USD: 0.27 }, ...overrides };
}

const clock = () => {
  let at = Date.parse("2026-10-09T00:00:00.000Z");
  return () => new Date((at += 1000)).toISOString();
};

describe("p5o DEC-043 freeze record and candidate identity", () => {
  it("records HEAD, branch, tags, accepted commits, state hashes and model state before any change", () => {
    const checkpoint = buildDevelopmentCheckpoint(input({ acceptedCommits: [ACCEPTED], facts: facts({ dirtyTracked: ["README.md"] }) }), null, "2026-10-09T00:00:01.000Z");
    assert.match(checkpoint.CHECKPOINT_ID, /^DCP-[A-F0-9]{16}$/);
    assert.equal(checkpoint.HEAD, HEAD);
    assert.equal(checkpoint.BRANCH, "candidate/dec-043");
    assert.deepEqual(checkpoint.DIRTY_TRACKED, ["README.md"]);
    assert.deepEqual(checkpoint.STABLE_TAGS, tags);
    assert.deepEqual(checkpoint.ACCEPTED_COMMITS, [ACCEPTED]);
    assert.deepEqual(checkpoint.MODEL_STATE, { MODEL_CALLS: 2, COST_USD: 0.27 });
    assert.deepEqual(checkpoint.STATE_HASHES, noHashes);
    const candidate = checkpoint.GENERATIONS.CURRENT_CANDIDATE!;
    assert.deepEqual(
      { ...candidate },
      { MISSION_ID: MSN, SLICE_ID: SLC1, WORK_ID: W1, BASE_HEAD: HEAD, CANDIDATE_HEAD: null, CHECKPOINT_ID: checkpoint.CHECKPOINT_ID, CREATED_AT: "2026-10-09T00:00:01.000Z", LAST_SAFE_STAGE: "PLAN", STATUS: "ACTIVE" },
    );
  });

  it("keeps bounded generations: known-good stable, last accepted, current and previous candidate", () => {
    const first = buildDevelopmentCheckpoint(input(), null, "2026-10-09T00:00:01.000Z");
    assert.deepEqual(first.GENERATIONS.KNOWN_GOOD_STABLE, { TAG: STABLE_TAGS.V2, COMMIT: V2 }, "V2 is the known-good fallback until V3 exists");
    const same = buildDevelopmentCheckpoint(input({ lastSafeStage: "RUN", candidateStatus: "ACCEPTED", acceptedCommits: [ACCEPTED] }), first, "2026-10-09T00:00:02.000Z");
    assert.equal(same.GENERATIONS.CURRENT_CANDIDATE?.CREATED_AT, first.GENERATIONS.CURRENT_CANDIDATE?.CREATED_AT, "the same candidate keeps its identity");
    assert.equal(same.GENERATIONS.CURRENT_CANDIDATE?.STATUS, "ACCEPTED");
    assert.equal(same.GENERATIONS.LAST_ACCEPTED, ACCEPTED);
    const next = buildDevelopmentCheckpoint(input({ workId: W2 }), same, "2026-10-09T00:00:03.000Z");
    assert.equal(next.GENERATIONS.CURRENT_CANDIDATE?.WORK_ID, W2);
    assert.equal(next.GENERATIONS.PREVIOUS_CANDIDATE?.WORK_ID, W1);
    assert.equal(next.GENERATIONS.PREVIOUS_CANDIDATE?.STATUS, "ACCEPTED");
    assert.equal(next.GENERATIONS.LAST_ACCEPTED, ACCEPTED, "the last accepted commit survives a new candidate");
    const third = buildDevelopmentCheckpoint(input({ workId: "WORK-BBBBBBBBBBBBBBBBB3" }), next, "2026-10-09T00:00:04.000Z");
    assert.equal(third.GENERATIONS.PREVIOUS_CANDIDATE?.WORK_ID, W2);
    assert.equal(third.GENERATIONS.PREVIOUS_CANDIDATE?.STATUS, "SUPERSEDED");
    assert.deepEqual(knownGoodStable({ ...tags, [STABLE_TAGS.V3]: V3 }), { TAG: STABLE_TAGS.V3, COMMIT: V3 });
    assert.equal(knownGoodStable({}), null);
  });
});

describe("p5o DEC-043 durable checkpoint store", () => {
  it("treats the hash-chained ledger as truth and rewrites a damaged view from it", () => {
    const root = tempRoot("p5o-store");
    const store = new DevelopmentCheckpointStore(root, PRJ, clock());
    assert.equal(store.latest(), null);
    const written = store.write(input());
    writeFileSync(store.latestPath, "{ not json");
    assert.deepEqual(store.latest(), written);
    assert.deepEqual(JSON.parse(readFileSync(store.latestPath, "utf8")), written);
    rmSync(store.latestPath);
    assert.deepEqual(new DevelopmentCheckpointStore(root, PRJ).latest(), written);
  });

  it("fails closed when the checkpoint ledger is tampered with", () => {
    const root = tempRoot("p5o-tamper");
    const store = new DevelopmentCheckpointStore(root, PRJ, clock());
    store.write(input());
    const path = store.ledger.path;
    writeFileSync(path, readFileSync(path, "utf8").replace(W1, W2));
    assert.throws(() => store.latest(), (error: unknown) => error instanceof DevelopmentCheckpointError && error.code === "CHECKPOINT_TAMPERED");
  });

  it("hashes the recorded state it is compared with after a crash", () => {
    const root = tempRoot("p5o-hashes");
    const empty = stateHashes(root, PRJ);
    assert.deepEqual(empty, noHashes);
    mkdirSync(join(root, "artifacts", "phase5", PRJ), { recursive: true });
    writeFileSync(join(root, "artifacts", "phase5", PRJ, "mission-state.json"), "{}");
    const after = stateHashes(root, PRJ);
    assert.match(after.MISSION_STATE ?? "", /^[0-9a-f]{64}$/);
    assert.equal(after.INCIDENT_LEDGER, null);
  });
});

describe("p5o DEC-043 crash reconciliation", () => {
  const previous = buildDevelopmentCheckpoint(input({ acceptedCommits: [ACCEPTED] }), null, "2026-10-09T00:00:01.000Z");

  it("accepts expected drift as notes and never trusts the checkpoint blindly", () => {
    const later = "9".repeat(40);
    const result = reconcileCheckpoint(previous, facts({ head: later, ancestors: [later] }), { ...noHashes, MISSION_STATE: "1".repeat(64) });
    assert.deepEqual(result.divergences, []);
    assert.ok(result.notes.some((note) => note.includes(`HEAD moved from ${HEAD} to ${later}`)));
    assert.ok(result.notes.includes("MISSION_STATE changed since the checkpoint."));
  });

  it("reports a moved or deleted stable tag, a lost accepted commit and rewritten history as divergence", () => {
    assert.match(reconcileCheckpoint(previous, facts({ tags: { ...tags, [STABLE_TAGS.V2]: "0".repeat(40) } }), noHashes).divergences.join(), /Stable tag bunty-autopilot-v2-stable moved/);
    assert.match(reconcileCheckpoint(previous, facts({ tags: { ...tags, [STABLE_TAGS.V1]: null } }), noHashes).divergences.join(), /bunty-autopilot-v1-stable .* no longer exists/);
    assert.match(reconcileCheckpoint(previous, facts({ missing: [ACCEPTED] }), noHashes).divergences.join(), /Accepted commit a{40} no longer exists/);
    const rewritten: RepoFacts = { ...facts({ head: "8".repeat(40) }), inHead: () => false };
    assert.match(reconcileCheckpoint(previous, rewritten, noHashes).divergences.join(), /history was rewritten/);
    const otherBranch: RepoFacts = { ...facts({ branch: "main" }), inHead: () => false };
    assert.deepEqual(reconcileCheckpoint(previous, otherBranch, noHashes).divergences, [], "a different branch is drift, not a rewrite");
  });
});

describe("p5o DEC-043 rollback and promotion", () => {
  it("rolls back only the current candidate and keeps the stable tags and history", () => {
    const root = tempRoot("p5o-rollback");
    const store = new DevelopmentCheckpointStore(root, PRJ, clock());
    store.write(input({ acceptedCommits: [ACCEPTED] }));
    const rolled = store.rollback("verification failed", facts(), noHashes);
    assert.equal(rolled.GENERATIONS.CURRENT_CANDIDATE, null);
    assert.equal(rolled.GENERATIONS.PREVIOUS_CANDIDATE?.WORK_ID, W1);
    assert.equal(rolled.GENERATIONS.PREVIOUS_CANDIDATE?.STATUS, "ROLLED_BACK");
    assert.equal(rolled.WORK_ID, null);
    assert.deepEqual(rolled.STABLE_TAGS, tags);
    assert.deepEqual(rolled.GENERATIONS.KNOWN_GOOD_STABLE, { TAG: STABLE_TAGS.V2, COMMIT: V2 });
    assert.deepEqual(rolled.ACCEPTED_COMMITS, [ACCEPTED], "accepted work is never discarded by a rollback");
    assert.deepEqual(store.latest(), rolled);
    assert.equal(store.ledger.entries().length, 2, "the rolled-back checkpoint is appended; nothing is rewritten");
  });

  it("refuses to roll back merged work, a missing candidate or a moved known-good tag", () => {
    const refused = (fn: () => unknown) => assert.throws(fn, (error: unknown) => error instanceof DevelopmentCheckpointError && error.code === "ROLLBACK_REFUSED");
    const empty = new DevelopmentCheckpointStore(tempRoot("p5o-empty"), PRJ, clock());
    refused(() => empty.rollback("x", facts(), noHashes));
    const merged = new DevelopmentCheckpointStore(tempRoot("p5o-merged"), PRJ, clock());
    merged.write(input({ candidateStatus: "MERGED" }));
    refused(() => merged.rollback("x", facts(), noHashes));
    const moved = new DevelopmentCheckpointStore(tempRoot("p5o-moved"), PRJ, clock());
    moved.write(input());
    refused(() => moved.rollback("x", facts({ tags: { ...tags, [STABLE_TAGS.V2]: "0".repeat(40) } }), noHashes));
  });

  it("promotes only the exact certified commit from a clean tree with every stable tag in place", () => {
    const expectedTags = { [STABLE_TAGS.V1]: V1, [STABLE_TAGS.V2]: V2 };
    assert.deepEqual(promotionIssues({ head: HEAD, certifiedHead: HEAD, dirtyTracked: [], tags, expectedTags }), []);
    assert.match(promotionIssues({ head: HEAD, certifiedHead: null, dirtyTracked: [], tags, expectedTags }).join(), /No exact-HEAD certification/);
    assert.match(promotionIssues({ head: "9".repeat(40), certifiedHead: HEAD, dirtyTracked: [], tags, expectedTags }).join(), /no later commit inherits the claim/);
    assert.match(promotionIssues({ head: HEAD, certifiedHead: HEAD, dirtyTracked: ["a.ts"], tags, expectedTags }).join(), /Tracked files are modified/);
    assert.match(promotionIssues({ head: HEAD, certifiedHead: HEAD, dirtyTracked: [], tags: { ...tags, [STABLE_TAGS.V1]: null }, expectedTags }).join(), /bunty-autopilot-v1-stable is missing/);
  });
});

describe("p5o DEC-043 supervisor checkpoints are idempotent and never move tags", () => {
  it("checkpoints every step, keeps the candidate identity across runs and never touches the stable tags", async () => {
    const root = tempRoot("p5o-supervisor");
    const results = [autopilotResult({ outcome: "HUMAN_GATE", gate: "WORK_ORDER_DECISION", workId: W1, pending: W1 }), autopilotResult({ outcome: "HUMAN_GATE", gate: "MERGE", workId: W1, pending: W1 }), autopilotResult({ outcome: "IDLE", workId: W1 })];
    const first = scriptedEnv(root, { results });
    assert.equal((await runSelfHeal(first, { waitMs: 1 })).status, "IDLE");
    const store = new DevelopmentCheckpointStore(root, PRJ);
    const afterFirst = store.latest()!;
    assert.equal(afterFirst.GENERATIONS.CURRENT_CANDIDATE?.WORK_ID, W1);
    assert.equal(afterFirst.GENERATIONS.CURRENT_CANDIDATE?.STATUS, "MERGED");
    const reasons = store.ledger.entries().map((entry) => (entry.data as { checkpoint: { REASON: string } }).checkpoint.REASON);
    assert.equal(reasons[0], "FREEZE_BEFORE_CHANGE");
    assert.ok(reasons.includes(`MERGED ${W1}`));

    const second = scriptedEnv(root, { results: [autopilotResult({ outcome: "HUMAN_GATE", gate: "MERGE", workId: W1, pending: W1 }), autopilotResult({ outcome: "IDLE", workId: W1 })] });
    const again = await runSelfHeal(second, { waitMs: 1 });
    assert.equal(again.status, "IDLE");
    assert.ok(!second.calls.some((call) => call.startsWith("merge")), "a completed merge is never repeated");
    assert.equal(again.performance.RECOVERY.TESTS_AVOIDED_BY_SAFE_RESUME, 1);
    assert.equal(store.latest()!.GENERATIONS.CURRENT_CANDIDATE?.CREATED_AT, afterFirst.GENERATIONS.CURRENT_CANDIDATE?.CREATED_AT);
    for (const checkpoint of store.ledger.entries().map((entry) => (entry.data as { checkpoint: { STABLE_TAGS: unknown } }).checkpoint)) assert.deepEqual(checkpoint.STABLE_TAGS, tags);
    const merges = new SelfHealStore(root, PRJ).entries().filter((entry) => entry.event === "AUTO_MERGE").map((entry) => entry.data as { IDEMPOTENT: boolean; CODE: string });
    assert.deepEqual(merges, [merges[0], { ...merges[1]!, IDEMPOTENT: true, CODE: "ALREADY_DONE" }].slice(0, merges.length));
    assert.equal(merges.filter((merge) => !merge.IDEMPOTENT).length, 1, "exactly one real merge across both runs");
  });
});
