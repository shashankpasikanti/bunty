import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { hostname as osHostname, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runGit } from "../services/engineering-executor/src/index.js";
import { AuditLedger } from "../services/self-development/src/audit-ledger.js";
import { ownProcessStart, type ProcessProbe } from "../services/self-development/src/process-identity.js";
import { protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { acquireRunLock, activeRunHolder, recordInterruptedRun } from "../services/self-development/src/run-state.js";
import { summarizeSweep, sweepWorkspace } from "../services/self-development/src/workspace-janitor.js";
import { acquireProjectLease, breakUnverifiableLease, leasePath, readLease } from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const PROJECT = "PRJ-P5KLEASE";
const AT = "2026-10-09T00:00:00.000Z";
const dist = (path: string) => pathToFileURL(join(repoRoot, "dist", path)).href;
const DEAD: ProcessProbe = { hostname: osHostname, alive: () => false, startedAt: () => null };
const tempRoot = (name: string) => mkdtempSync(join(tmpdir(), `bunty-p5k-${name}-`));

/** A real second process running `body` (an ES module) with its output collected; resolves once it prints `ready`. */
function child(body: string, ready: string): Promise<{ proc: ChildProcess; output: () => string; exited: Promise<number | null> }> {
  const proc = spawn(process.execPath, ["--input-type=module", "-e", body], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const exited = new Promise<number | null>((resolve) => proc.on("exit", (code) => resolve(code)));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`child did not print ${ready}: ${output}`)), 60_000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(ready)) {
        clearTimeout(timer);
        resolve({ proc, output: () => output, exited });
      }
    };
    proc.stdout!.on("data", onData);
    proc.stderr!.on("data", onData);
    proc.on("exit", () => {
      clearTimeout(timer);
      if (!output.includes(ready)) reject(new Error(`child exited before ${ready}: ${output}`));
    });
  });
}

/** The pid of a process that has exited. */
async function deadPid(): Promise<number> {
  const proc = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((resolve) => proc.on("exit", resolve));
  return proc.pid!;
}

async function g(repo: string, ...args: string[]): Promise<string> {
  const result = await runGit(args, repo, 60_000);
  assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

describe("P5K project lease (DEC-041)", () => {
  it("1. two controllers at once: the second gets WAITING and changes nothing; a killed holder is taken over once", async () => {
    const root = tempRoot("lease");
    const holder = await child(
      `const { acquireProjectLease } = await import(${JSON.stringify(dist("services/self-development/src/phase5/autopilot/project-lease.js"))});
       const got = acquireProjectLease(${JSON.stringify(root)}, ${JSON.stringify(PROJECT)}, { command: "autopilot" });
       console.log(got.kind === "ACQUIRED" ? "HELD" : "NOT_HELD " + got.kind);
       setTimeout(() => {}, 120000);`,
      "HELD",
    );
    try {
      const before = readFileSync(leasePath(root, PROJECT), "utf8");
      const second = acquireProjectLease(root, PROJECT, { command: "approve" });
      assert.equal(second.kind, "WAITING");
      assert.equal(second.kind === "WAITING" && second.holder.pid, holder.proc.pid);
      assert.match(second.kind === "WAITING" ? second.message : "", new RegExp(`controller pid ${holder.proc.pid} .*holds ${PROJECT}; nothing was changed`));
      assert.equal(readFileSync(leasePath(root, PROJECT), "utf8"), before, "the waiting process does not touch the lease");
      holder.proc.kill("SIGKILL");
      await holder.exited;
      const third = acquireProjectLease(root, PROJECT, { command: "autopilot" });
      assert.equal(third.kind, "ACQUIRED");
      assert.equal(third.kind === "ACQUIRED" && third.tookOver?.pid, holder.proc.pid);
      const stale = readdirSync(join(root, "artifacts", "phase5", PROJECT, "autopilot")).filter((name) => name.startsWith("controller.lease.stale-"));
      assert.equal(stale.length, 1, "the dead holder's lease is moved aside as evidence, not deleted");
      if (third.kind === "ACQUIRED") third.lease.release();
      assert.equal(readLease(root, PROJECT), null);
    } finally {
      holder.proc.kill("SIGKILL");
    }
  });

  it("2. a stale lease from a dead pid and a pid reused by another process are taken over; a live holder is not", () => {
    const root = tempRoot("lease-stale");
    const first = acquireProjectLease(root, PROJECT, { command: "autopilot" });
    assert.equal(first.kind, "ACQUIRED");
    assert.equal(acquireProjectLease(root, PROJECT, { command: "sync" }).kind, "WAITING", "this live process holds it");
    const dead = acquireProjectLease(root, PROJECT, { command: "autopilot", probe: DEAD });
    assert.equal(dead.kind, "ACQUIRED", "a holder whose pid is gone is taken over");
    const file = leasePath(root, PROJECT);
    const record = JSON.parse(readFileSync(file, "utf8")) as { processStart: number };
    writeFileSync(file, JSON.stringify({ ...record, nonce: "reusedpid0000001", processStart: ownProcessStart() - 3_600_000 }));
    const reused = acquireProjectLease(root, PROJECT, { command: "autopilot" });
    assert.equal(reused.kind, "ACQUIRED", "the same pid with another start time is a different process");
    assert.equal(reused.kind === "ACQUIRED" && reused.tookOver?.nonce, "reusedpid0000001");
  });

  it("3. an unreadable lease or one from another host is LEASE_UNVERIFIABLE until a human breaks it", () => {
    const root = tempRoot("lease-unverifiable");
    const file = leasePath(root, PROJECT);
    mkdirSync(join(root, "artifacts", "phase5", PROJECT, "autopilot"), { recursive: true });
    writeFileSync(file, "{ not json");
    const unreadable = acquireProjectLease(root, PROJECT, { command: "autopilot" });
    assert.equal(unreadable.kind, "LEASE_UNVERIFIABLE");
    assert.equal(readFileSync(file, "utf8"), "{ not json", "an unreadable lease is never overwritten");
    assert.equal(breakUnverifiableLease(root, PROJECT).broken, true);
    assert.ok(readdirSync(join(root, "artifacts", "phase5", PROJECT, "autopilot")).some((name) => name.startsWith("controller.lease.broken-")), "the broken lease is kept as evidence");

    writeFileSync(file, JSON.stringify({ pid: 4242, hostname: "another-host.invalid", processStart: 1, nonce: "otherhost0000001", command: "autopilot", acquiredAt: AT, heartbeatAt: AT }));
    const other = acquireProjectLease(root, PROJECT, { command: "autopilot", probe: DEAD });
    assert.equal(other.kind, "LEASE_UNVERIFIABLE", "even a probe that sees no such pid here cannot verify another host");
    assert.match(other.kind === "LEASE_UNVERIFIABLE" ? other.message : "", /another host/);
    assert.equal(breakUnverifiableLease(root, PROJECT).broken, true);
    const mine = acquireProjectLease(root, PROJECT, { command: "autopilot" });
    assert.equal(mine.kind, "ACQUIRED");
    assert.equal(breakUnverifiableLease(root, PROJECT).broken, false, "a lease held by a live process on this host is never broken");
  });

  it("4. a lease lost to a takeover is detected by held(); heartbeat and release never touch the new holder's lease", () => {
    const root = tempRoot("lease-lost");
    const got = acquireProjectLease(root, PROJECT, { command: "autopilot" });
    assert.ok(got.kind === "ACQUIRED");
    assert.equal(got.lease.held(), true);
    got.lease.heartbeat();
    const file = leasePath(root, PROJECT);
    const foreign = JSON.stringify({ ...got.lease.record, pid: 4243, nonce: "newholder0000001" });
    writeFileSync(file, foreign);
    assert.equal(got.lease.held(), false);
    got.lease.heartbeat();
    got.lease.release();
    assert.equal(readFileSync(file, "utf8"), foreign);
  });
});

describe("P5K run lock (DEC-041)", () => {
  it("5. the run.lock race: concurrent processes over a stale lock produce exactly one holder", async () => {
    const root = tempRoot("runlock");
    const workId = "WORK-P5KRACE00000001";
    mkdirSync(join(root, "artifacts", "self-dev", workId), { recursive: true });
    writeFileSync(join(root, "artifacts", "self-dev", workId, "run.lock"), JSON.stringify({ pid: await deadPid(), hostname: osHostname(), processStart: 1, nonce: "deadholder000001", startedAt: AT }));
    const body = `const { acquireRunLock } = await import(${JSON.stringify(dist("services/self-development/src/run-state.js"))});
      const gate = Date.now() + 1500; while (Date.now() < gate) {}
      try { acquireRunLock(${JSON.stringify(root)}, ${JSON.stringify(workId)}); console.log("RESULT ACQUIRED"); setTimeout(() => process.exit(0), 20000); }
      catch (error) { console.log("RESULT REFUSED " + error.message); process.exit(0); }`;
    const racers = await Promise.all([0, 1, 2, 3].map(() => child(body, "RESULT")));
    try {
      const results = racers.map((racer) => racer.output());
      assert.equal(results.filter((text) => text.includes("RESULT ACQUIRED")).length, 1, results.join("\n"));
      for (const text of results.filter((item) => item.includes("REFUSED"))) assert.match(text, /already running in process|claimed by another process at the same moment/);
      const winner = racers.find((racer) => racer.output().includes("ACQUIRED"))!;
      assert.equal(activeRunHolder(root, workId), winner.proc.pid);
      writeFileSync(join(root, "artifacts", "self-dev", workId, "work-order.json"), JSON.stringify({ WORK_ID: workId, STATUS: "RUNNING" }));
      assert.deepEqual(recordInterruptedRun(root, workId, () => AT), { kind: "RUN_ACTIVE", pid: winner.proc.pid }, "nothing is recorded against a live run");
      assert.ok(existsSync(join(root, "artifacts", "self-dev", workId, "run.lock.stale-deadholder000001")), "the stale lock is moved aside once");
    } finally {
      for (const racer of racers) racer.proc.kill("SIGKILL");
    }
  });

  it("6. a lock recorded with this process's own pid (a crashed earlier holder whose pid was reused) is taken over; release only removes its own lock", () => {
    const root = tempRoot("runlock-own");
    const workId = "WORK-P5KOWNLOCK00001";
    const file = join(root, "artifacts", "self-dev", workId, "run.lock");
    const stale = acquireRunLock(root, workId, () => AT);
    const current = acquireRunLock(root, workId, () => AT);
    const owner = readFileSync(file, "utf8");
    stale();
    assert.equal(readFileSync(file, "utf8"), owner, "the superseded holder's release leaves the current lock in place");
    current();
    assert.equal(existsSync(file), false);
  });
});

describe("P5K workspace janitor (DEC-041)", () => {
  const OLD = new Date(Date.now() - 6 * 60 * 60 * 1000);

  async function fixture() {
    const root = tempRoot("janitor");
    const repo = join(root, "repo");
    mkdirSync(repo, { recursive: true });
    await g(repo, "init", "-q", "-b", "main");
    await g(repo, "config", "user.email", "p5k@example.invalid");
    await g(repo, "config", "user.name", "P5K Test");
    await g(repo, "config", "commit.gpgsign", "false");
    writeFileSync(join(repo, "README.md"), "base\n");
    await g(repo, "add", "-A");
    await g(repo, "commit", "-q", "-m", "base");
    const worktrees = join(root, "artifacts", "executor", "worktrees");
    mkdirSync(worktrees, { recursive: true });
    const run = (suffix: string) => `RUN-P5K${suffix}000000000`;
    const addWorktree = async (runId: string) => {
      await g(repo, "worktree", "add", "-q", "-b", `bunty/run-${runId.slice(4).toLowerCase()}`, join(worktrees, runId), "HEAD");
      utimesSync(join(worktrees, runId), OLD, OLD);
    };
    const order = (workId: string, status: string, runId: string, extra: readonly [string, Record<string, string>, unknown][] = []) => {
      const dir = join(root, "artifacts", "self-dev", workId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "work-order.json"), JSON.stringify({ WORK_ID: workId, STATUS: status }));
      const ledger = AuditLedger.forWorkOrder(root, workId as never, () => AT);
      ledger.append("EXECUTOR_STARTED", { WORK_ID: workId }, { runId });
      for (const [event, ids, data] of extra) ledger.append(event, ids, data);
    };
    const runs = { preserved: run("PRES"), finished: run("DONE"), unreferenced: run("LOST"), fresh: run("NEWW"), live: run("LIVE"), accepted: run("ACPT") };
    for (const runId of [runs.preserved, runs.finished, runs.live, runs.accepted]) await addWorktree(runId);
    mkdirSync(join(worktrees, runs.unreferenced));
    utimesSync(join(worktrees, runs.unreferenced), OLD, OLD);
    mkdirSync(join(worktrees, runs.fresh));
    order("WORK-P5KJANPRES00001", "READY", runs.preserved);
    order("WORK-P5KJANDONE00001", "REJECTED", runs.finished);
    order("WORK-P5KJANLIVE00001", "RUNNING", runs.live);
    await g(repo, "branch", "bunty/accepted/WORK-P5KJANACPT00001", "HEAD");
    writeFileSync(join(worktrees, runs.accepted, "accepted.txt"), "accepted\n");
    await g(join(worktrees, runs.accepted), "add", "-A");
    await g(join(worktrees, runs.accepted), "commit", "-q", "-m", "accepted candidate");
    const acceptedCommit = await g(join(worktrees, runs.accepted), "rev-parse", "HEAD");
    order("WORK-P5KJANACPT00001", "ACCEPTED", runs.accepted, [["DECISION_APPROVED", { WORK_ID: "WORK-P5KJANACPT00001", COMMIT_ID: acceptedCommit }, { COMMIT_ID: acceptedCommit }]]);
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    writeFileSync(join(root, "artifacts", "self-dev", "WORK-P5KJANLIVE00001", "run.lock"), JSON.stringify({ pid: holder.pid, hostname: osHostname(), nonce: "liveholder000001", startedAt: AT }));
    const phase5 = join(root, "artifacts", "phase5", PROJECT);
    mkdirSync(phase5, { recursive: true });
    const temps = {
      dead: join(phase5, `mission-state.json.${await deadPid()}.0123456789abcdef.tmp`),
      live: join(phase5, `mission-state.json.${process.pid}.fedcba9876543210.tmp`),
      legacy: join(phase5, "checkpoint.json.tmp"),
    };
    for (const file of Object.values(temps)) writeFileSync(file, "partial");
    utimesSync(temps.legacy, OLD, OLD);
    return { root, repo, worktrees, runs, temps, holder, acceptedCommit };
  }

  it("7. classification: only ORPHANED items are removed, only with --apply; accepted branches, ledgers and live work are kept; a repeat is idempotent", async () => {
    const { root, repo, worktrees, runs, temps, holder, acceptedCommit } = await fixture();
    try {
      const options = { root, projectId: PROJECT, repositories: [repo] };
      const dry = await sweepWorkspace({ ...options, apply: false });
      const classOf = (id: string, kind = "WORKTREE") => dry.items.find((item) => item.id === id && item.kind === kind)?.class;
      assert.equal(classOf(runs.preserved), "PRESERVED", "a READY work order keeps its run");
      assert.equal(classOf(runs.accepted), "PRESERVED", "an ACCEPTED, unmerged commit keeps its run");
      assert.equal(classOf(runs.live), "ACTIVE", "a live run lock keeps its run");
      assert.equal(classOf(runs.fresh), "ACTIVE", "a recent unreferenced directory may still be in creation");
      assert.equal(classOf(runs.finished), "ORPHANED");
      assert.equal(classOf(runs.unreferenced), "ORPHANED");
      assert.equal(classOf(`bunty/run-${runs.finished.slice(4).toLowerCase()}`, "BRANCH"), "ORPHANED");
      assert.equal(classOf(`bunty/run-${runs.preserved.slice(4).toLowerCase()}`, "BRANCH"), "PRESERVED");
      assert.ok(!dry.items.some((item) => item.id.startsWith("bunty/accepted/")), "accepted branches are never candidates");
      const tempClass = (path: string) => dry.items.find((item) => item.kind === "TEMP_FILE" && item.path === path)?.class;
      assert.equal(tempClass(temps.dead), "ORPHANED");
      assert.equal(tempClass(temps.live), "ACTIVE");
      assert.equal(tempClass(temps.legacy), "ORPHANED");
      assert.ok(dry.items.every((item) => item.action === "KEPT" || item.action === "WOULD_REMOVE"));
      assert.ok(existsSync(join(worktrees, runs.finished)) && existsSync(temps.dead), "a dry run removes nothing");
      assert.equal(existsSync(join(root, "artifacts", "phase5", PROJECT, "janitor.jsonl")), false, "a dry run is not recorded");

      const applied = await sweepWorkspace({ ...options, apply: true });
      assert.equal(applied.counts.FAILED, 0, JSON.stringify(applied.items.filter((item) => item.action === "FAILED")));
      assert.match(summarizeSweep(applied), /JANITOR APPLY: removed 2 worktree\(s\), 1 run branch\(es\), 2 temp file\(s\)/);
      for (const gone of [join(worktrees, runs.finished), join(worktrees, runs.unreferenced), temps.dead, temps.legacy]) assert.equal(existsSync(gone), false, gone);
      for (const kept of [join(worktrees, runs.preserved), join(worktrees, runs.live), join(worktrees, runs.accepted), join(worktrees, runs.fresh), temps.live]) assert.ok(existsSync(kept), kept);
      const branches = await g(repo, "branch", "--list", "bunty/*");
      assert.doesNotMatch(branches, new RegExp(runs.finished.slice(4).toLowerCase()));
      assert.match(branches, /bunty\/accepted\/WORK-P5KJANACPT00001/);
      assert.equal(await g(repo, "rev-parse", `bunty/run-${runs.accepted.slice(4).toLowerCase()}`), acceptedCommit, "the accepted candidate's run branch stays while it is unmerged");
      assert.doesNotMatch(await g(repo, "worktree", "list", "--porcelain"), new RegExp(runs.finished), "the registration is pruned");
      for (const workId of ["WORK-P5KJANDONE00001", "WORK-P5KJANPRES00001"]) assert.ok(existsSync(join(root, "artifacts", "self-dev", workId, "ledger.jsonl")), "ledgers are never touched");
      const log = readFileSync(join(root, "artifacts", "phase5", PROJECT, "janitor.jsonl"), "utf8").trim().split("\n");
      assert.equal(log.length, 1);
      assert.equal((JSON.parse(log[0]!) as { modelCalls: number }).modelCalls, 0);

      const repeat = await sweepWorkspace({ ...options, apply: true });
      assert.equal(repeat.counts.REMOVED, 0, "a second sweep finds nothing new to remove");
      assert.equal(repeat.counts.FAILED, 0);
      assert.deepEqual(repeat.items.map((item) => `${item.kind}:${item.id}:${item.class}`).sort(), applied.items.filter((item) => item.action === "KEPT").map((item) => `${item.kind}:${item.id}:${item.class}`).sort());
    } finally {
      holder.kill("SIGKILL");
    }
  });

  it("8. a run referenced by an unreadable work order is kept, never removed", async () => {
    const { root, repo, worktrees, runs, holder } = await fixture();
    try {
      writeFileSync(join(root, "artifacts", "self-dev", "WORK-P5KJANDONE00001", "work-order.json"), "{ torn");
      const report = await sweepWorkspace({ root, projectId: PROJECT, repositories: [repo], apply: true });
      const item = report.items.find((entry) => entry.kind === "WORKTREE" && entry.id === runs.finished);
      assert.equal(item?.class, "PRESERVED");
      assert.match(item?.reason ?? "", /cannot be read/);
      assert.ok(existsSync(join(worktrees, runs.finished)));
    } finally {
      holder.kill("SIGKILL");
    }
  });

  it("9. the test file is protected under GATE-SECURITY-TESTS-P5K", () => {
    assert.equal(protectedMatch("tests/p5k-concurrency-cleanup.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
  });
});
