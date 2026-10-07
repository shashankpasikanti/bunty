import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LocalProcessTestSandbox, engineeringProjects, mergeShardRecords, runGit, testRunPassed, type SandboxRunResult, type TestSandbox } from "../services/engineering-executor/src/index.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { TestManifestError, fileListManifest, parseBuntyTestManifest, runShardedSuite, unregisteredTests } from "../services/self-development/src/test-manifest.js";
import { DEFAULT_RESOURCE_THRESHOLDS, evaluateResources, memoryMb, resourceThresholds, type ResourceReadings } from "../services/self-development/src/resource-preflight.js";
import { PHASE3_SECURITY_SHARDS, ValidationPlanError, securityShardsFor, selectValidation, stage1Files } from "../services/self-development/src/validation-plan.js";
import { attestationBodyHash, attestationLedger, attestationPath, createAttestation, sandboxIdentity, verifyAttestation, type BaselineAttestation } from "../services/self-development/src/baseline-attestation.js";

const repoRoot = process.cwd();
const projects = engineeringProjects(repoRoot);
const fixture = () => {
  const project = projects.find((item) => item.id === "PRJ-FIXTURECLEAN0");
  assert.ok(project);
  return project;
};

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(args, cwd);
  assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

async function tempRepo(files: Readonly<Record<string, string>>): Promise<{ root: string; base: string; cleanup: () => void }> {
  const root = mkdtempSync(join(tmpdir(), "bunty-h2c-"));
  await git(root, "init", "-q", "-b", "main");
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content, "utf8");
  }
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "base");
  return { root, base: await git(root, "rev-parse", "HEAD"), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const packageJson = (test: string) => JSON.stringify({ name: "x", scripts: { test } });

describe("h2c REM-005 test manifest", () => {
  it("derives one shard per test file from BUNTY's real npm test script, build first", () => {
    const text = readFileSync(join(repoRoot, "package.json"), "utf8");
    const manifest = parseBuntyTestManifest(text);
    const script = (JSON.parse(text) as { scripts: { test: string } }).scripts.test;
    assert.deepEqual(manifest.prepare, [["npm", "run", "build"]]);
    assert.equal(manifest.shards.length, script.split("&&").length - 1);
    for (const shard of manifest.shards) {
      assert.match(shard.runnable, /^dist\/tests\/[a-z0-9._-]+\.test\.js$/);
      assert.ok(existsSync(join(repoRoot, shard.source)), `${shard.source} exists`);
    }
    assert.equal(parseBuntyTestManifest(text).sha256, manifest.sha256);
    assert.notEqual(parseBuntyTestManifest(packageJson("npm run build && node dist/tests/a.test.js")).sha256, manifest.sha256);
  });

  it("refuses any test script it cannot map exactly to shards", () => {
    const refused = [
      "not json",
      JSON.stringify({ scripts: {} }),
      packageJson("node dist/tests/a.test.js"),
      packageJson("npm run build && node --test dist/tests/a.test.js"),
      packageJson("npm run build && node dist/tests/a.test.js && node dist/tests/a.test.js"),
      packageJson("npm run build && node dist/tests/a.test.js; rm -rf /"),
      packageJson("npm run build"),
    ];
    for (const text of refused) assert.throws(() => parseBuntyTestManifest(text), (error: unknown) => error instanceof TestManifestError && error.code === "MANIFEST_UNPARSEABLE", text);
  });

  it("lists every committed test file as a shard for single-command projects and reports unregistered tests", () => {
    const manifest = fileListManifest(fixture(), ["test/b.test.js", "test/a.test.js", "src/a.js"]);
    assert.deepEqual(manifest.shards.map((shard) => shard.source), ["test/a.test.js", "test/b.test.js"]);
    assert.deepEqual(unregisteredTests(parseBuntyTestManifest(packageJson("npm run build && node dist/tests/a.test.js")), ["tests/a.test.ts", "tests/b.test.ts", "src/x.ts"], /^tests\/.*\.test\.ts$/), ["tests/b.test.ts"]);
  });

  it("runs each shard as its own allow-listed sandbox command with its own timeout and merges counts", async () => {
    const calls: { command: readonly string[]; timeoutMs: number }[] = [];
    const sandbox: TestSandbox = {
      isolation: "LOCAL_PROCESS",
      run: async (_workspace, command, timeoutMs): Promise<SandboxRunResult> => {
        calls.push({ command, timeoutMs });
        const failing = command.includes("test/b.test.js");
        return { exitCode: failing ? 1 : 0, timedOut: false, stdout: failing ? "not ok 1 - breaks\n# tests 1\n# pass 0\n# fail 1\n" : "ok 1 - works\n# tests 2\n# pass 2\n# fail 0\n", stderr: "", durationMs: 5, isolation: "LOCAL_PROCESS" };
      },
    };
    const project = fixture();
    const result = await runShardedSuite({ project, sandbox, worktree: repoRoot, sources: ["test/a.test.js", "test/b.test.js"] });
    assert.deepEqual(calls.map((call) => call.command.at(-1)), ["test/a.test.js", "test/b.test.js"]);
    assert.ok(calls.every((call) => call.timeoutMs === project.profile.commandTimeoutMs));
    assert.deepEqual(result.totals, { tests: 3, pass: 2, fail: 1 });
    assert.equal(result.passed, false);
    assert.match(result.shards[0]?.outputSha256 ?? "", /^[0-9a-f]{64}$/);
    const refused = await runShardedSuite({ project, sandbox, worktree: repoRoot, sources: ["../outside.test.js"] });
    assert.equal(refused.passed, false);
    assert.match(refused.refused ?? "", /refused/);
    assert.equal((await runShardedSuite({ project, sandbox, worktree: repoRoot, sources: [] })).passed, false);
  });
});

describe("h2c REM-005 executor shard merge", () => {
  const result = (exitCode: number | null, stdout: string, timedOut = false): SandboxRunResult => ({ exitCode, timedOut, stdout, stderr: "", durationMs: 10, isolation: "LOCAL_PROCESS" });
  const ok = (tests: number) => result(0, `ok 1 - fine\n# tests ${tests}\n# pass ${tests}\n# fail 0\n`);
  const run = (shards: readonly [string, SandboxRunResult][], prepare: readonly SandboxRunResult[] = [result(0, "")]) => ({
    prepare: prepare.map((item) => ({ command: ["npm", "run", "build"], result: item })),
    shards: shards.map(([file, item]) => ({ file, command: ["node", "--test", file], result: item })),
  });

  it("sums shard counts, keeps per-file counts and only passes when every shard passed", () => {
    const merged = mergeShardRecords("RUN-H2CMERGE0001", "REG", "merged", run([["a.js", ok(2)], ["b.js", ok(3)]]), repoRoot);
    assert.equal(merged.exitCode, 0);
    assert.equal(merged.tests, 5);
    assert.equal(testRunPassed(merged), true);
    assert.deepEqual(merged.shards?.map((shard) => [shard.file, shard.tests]), [["a.js", 2], ["b.js", 3]]);
    assert.match(merged.command, /npm run build && node --test a\.js && node --test b\.js/);
  });

  it("fails the merged run for a failed prepare, a timed-out shard, a zero-test shard or no shards", () => {
    assert.equal(mergeShardRecords("RUN-H2CMERGE0001", "REG", "m", run([], [result(2, "build failed")]), repoRoot).exitCode, 2);
    const timedOut = mergeShardRecords("RUN-H2CMERGE0001", "REG", "m", run([["a.js", ok(2)], ["b.js", result(null, "", true)]]), repoRoot);
    assert.equal(timedOut.exitCode, null);
    assert.equal(timedOut.timedOut, true);
    assert.equal(testRunPassed(timedOut), false);
    const empty = mergeShardRecords("RUN-H2CMERGE0001", "REG", "m", run([["a.js", ok(2)], ["b.js", result(0, "# tests 0\n")]]), repoRoot);
    assert.ok(empty.failingTests.includes("b.js reported no tests"));
    assert.equal(mergeShardRecords("RUN-H2CMERGE0001", "REG", "m", run([]), repoRoot).exitCode, null);
  });
});

describe("h2c REM-005 resource preflight", () => {
  const plenty: ResourceReadings = { freePhysicalMb: 8000, totalPhysicalMb: 16000, commitAvailableMb: 12000, dockerReachable: true, dockerMemoryMb: 8000, diskFreeMb: 50000 };

  it("allows heavy validation only when every resource is measured and above its threshold", () => {
    assert.equal(evaluateResources(plenty, DEFAULT_RESOURCE_THRESHOLDS, "TEST").status, "OK");
    const blocked: ResourceReadings[] = [
      { ...plenty, freePhysicalMb: 700 },
      { ...plenty, commitAvailableMb: 3000 },
      { ...plenty, dockerMemoryMb: 2000 },
      { ...plenty, dockerReachable: false },
      { ...plenty, diskFreeMb: 1000 },
      { freePhysicalMb: 8000, totalPhysicalMb: 16000, dockerReachable: true, dockerMemoryMb: 8000, diskFreeMb: 50000 },
    ];
    for (const readings of blocked) {
      const result = evaluateResources(readings, DEFAULT_RESOURCE_THRESHOLDS, "TEST");
      assert.equal(result.status, "ENVIRONMENT_RESOURCE_BLOCKED");
      assert.ok(result.issues.length > 0);
    }
  });

  it("lets configuration raise thresholds but never lower them, and sizes Docker to the sandbox", () => {
    assert.deepEqual(resourceThresholds({ BUNTY_PREFLIGHT_MIN_FREE_MB: "100", BUNTY_PREFLIGHT_MIN_DISK_MB: "abc" }), DEFAULT_RESOURCE_THRESHOLDS);
    assert.equal(resourceThresholds({ BUNTY_PREFLIGHT_MIN_FREE_MB: "4096" }).minFreePhysicalMb, 4096);
    assert.equal(resourceThresholds({}, "4g").minDockerMemoryMb, 4608);
    assert.equal(memoryMb("2g"), 2048);
    assert.equal(memoryMb("512m"), 512);
    assert.ok(Number.isNaN(memoryMb("lots")));
  });
});

describe("h2c REM-005 validation plan", () => {
  const files = {
    "package.json": packageJson("npm run build && node dist/tests/a.test.js && node dist/tests/b.test.js && node dist/tests/sec.test.js"),
    "src/a.ts": "export const a = 1;\n",
    "src/b.ts": "import { a } from \"./a.js\";\nexport const b = a + 1;\n",
    "src/index.ts": "export * from \"./a.js\";\n",
    "tests/a.test.ts": "import { a } from \"../src/a.js\";\nexport const t = a;\n",
    "tests/b.test.ts": "import { b } from \"../src/b.js\";\nexport const t = b;\n",
    "tests/sec.test.ts": "export const s = 1;\n",
  };
  const pattern = /^tests\/[a-z0-9._-]+\.test\.ts$/;

  async function selector(extra: Readonly<Record<string, string>> = {}) {
    const repo = await tempRepo(files);
    const index = await buildRepositoryIndex(repo.root, repo.base);
    const manifest = parseBuntyTestManifest(files["package.json"]);
    const content: Record<string, string> = { ...files, ...extra };
    const select = (changedPaths: readonly string[], options: { maxClosure?: number; baseRevision?: string } = {}) =>
      selectValidation({ index, manifest, baseRevision: options.baseRevision ?? repo.base, testPattern: pattern, security: ["tests/sec.test.ts"], changedPaths, read: (path) => content[path], ...(options.maxClosure ? { maxClosure: options.maxClosure } : {}) });
    return { select, repo, index, manifest };
  }

  it("selects only tests that reach the changed source through reverse imports, plus security shards", async () => {
    const { select, repo } = await selector();
    try {
      const leaf = select(["src/b.ts"]);
      assert.equal(leaf.mode, "TARGETED");
      assert.deepEqual(leaf.files, ["tests/b.test.ts", "tests/sec.test.ts"]);
      const root = select(["src/a.ts"]);
      assert.equal(root.mode, "TARGETED");
      assert.deepEqual(root.files, ["tests/a.test.ts", "tests/b.test.ts", "tests/sec.test.ts"]);
      assert.match(leaf.selectionSha256, /^[0-9a-f]{64}$/);
      assert.equal(select(["src/b.ts"]).selectionSha256, leaf.selectionSha256);
    } finally {
      repo.cleanup();
    }
  });

  it("falls back to the full suite whenever selection could be unsound", async () => {
    const { select, repo, manifest } = await selector({ "src/b.ts": "export const b = await import(\"./a.js\");\n", "src/new.ts": "export const n = 1;\n", "src/data.json": "{}" });
    try {
      const all = [...manifest.shards.map((shard) => shard.source)].sort();
      for (const changed of [["src/index.ts"], ["package.json"], ["src/data.json"], ["src/b.ts"], ["src/new.ts"], ["tests/fixtures/x.ts"]]) {
        const result = select(changed);
        assert.equal(result.mode, "FULL", `${changed.join(",")} should select FULL`);
        assert.deepEqual(result.files, all);
        assert.ok(result.reasons.length > 0);
      }
      assert.equal(select(["src/a.ts"], { maxClosure: 1 }).mode, "FULL");
      assert.equal(select(["src/a.ts"], { baseRevision: "0".repeat(40) }).mode, "FULL");
    } finally {
      repo.cleanup();
    }
  });

  it("accepts a new source only together with a new test that imports it, and runs that new test", async () => {
    const { select, repo } = await selector({ "src/c.ts": "export const c = 3;\n", "tests/c.test.ts": "import { c } from \"../src/c.js\";\nexport const t = c;\n" });
    try {
      const result = select(["src/c.ts", "tests/c.test.ts"]);
      assert.equal(result.mode, "TARGETED", result.reasons.join("; "));
      assert.deepEqual(result.files, ["tests/c.test.ts", "tests/sec.test.ts"]);
    } finally {
      repo.cleanup();
    }
  });

  it("always includes every Phase 3 security suite for BUNTY and fails closed if one leaves the manifest", async () => {
    const manifest = parseBuntyTestManifest(readFileSync(join(repoRoot, "package.json"), "utf8"));
    assert.deepEqual(securityShardsFor("PRJ-PHASE1000", manifest), PHASE3_SECURITY_SHARDS);
    assert.equal(PHASE3_SECURITY_SHARDS.length, 9);
    const reduced = parseBuntyTestManifest(packageJson("npm run build && node dist/tests/h1a-auth-rbac.test.js"));
    assert.throws(() => securityShardsFor("PRJ-PHASE1000", reduced), (error: unknown) => error instanceof ValidationPlanError && error.code === "SECURITY_SHARD_MISSING");
    assert.deepEqual(securityShardsFor("PRJ-FIXTURECLEAN0", reduced), []);
    const { repo, index, manifest: small } = await selector();
    try {
      assert.deepEqual(stage1Files(index, small, ["src/b.ts"], ["tests/sec.test.ts"]), ["tests/b.test.ts", "tests/sec.test.ts"]);
      assert.deepEqual(stage1Files(index, small, ["src/b.ts"], []), ["tests/a.test.ts", "tests/b.test.ts", "tests/sec.test.ts"]);
    } finally {
      repo.cleanup();
    }
  });
});

describe("h2c REM-005 baseline attestation", () => {
  const passing: TestSandbox = {
    isolation: "LOCAL_PROCESS",
    run: async (): Promise<SandboxRunResult> => ({ exitCode: 0, timedOut: false, stdout: "ok 1 - works\n# tests 1\n# pass 1\n# fail 0\n", stderr: "", durationMs: 1, isolation: "LOCAL_PROCESS" }),
  };

  async function attested(sandbox: TestSandbox = passing) {
    const root = mkdtempSync(join(tmpdir(), "bunty-h2c-att-"));
    const project = fixture();
    const { attestation, path } = await createAttestation({ root, project, sandbox, operator: "USR-HUMANREQUESTER" });
    const identity = await sandboxIdentity(project, sandbox);
    return { root, project, attestation, path, identity, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  }

  const rewrite = (path: string, change: (attestation: BaselineAttestation) => Omit<BaselineAttestation, "bodySha256">, rehash = true) => {
    const original = JSON.parse(readFileSync(path, "utf8")) as BaselineAttestation;
    const { bodySha256, ...body } = { ...original, ...change(original) } as BaselineAttestation;
    writeFileSync(path, JSON.stringify({ ...body, bodySha256: rehash ? attestationBodyHash(body) : bodySha256 }), "utf8");
  };
  const codes = (check: { issues: readonly { code: string }[] }) => check.issues.map((issue) => issue.code);

  it("attests a fresh worktree of the revision, ledgers it and verifies it for the same environment", async () => {
    const run = await attested(new LocalProcessTestSandbox());
    try {
      assert.equal(run.attestation.status, "PASS", run.attestation.failures.join("; "));
      assert.equal(run.attestation.totals.shards, run.attestation.shards.length);
      assert.ok(run.attestation.totals.tests > 0);
      assert.equal(run.path, attestationPath(run.root, run.project.id, run.attestation.revision));
      assert.equal(verifyLedger(attestationLedger(run.root).entries()).valid, true);
      const check = await verifyAttestation({ root: run.root, project: run.project, revision: "HEAD", identity: run.identity });
      assert.equal(check.valid, true, JSON.stringify(check.issues));
      const worktrees = await runGit(["worktree", "list"], run.project.repository);
      assert.doesNotMatch(worktrees.stdout, /RUN-ATT/i, "the attestation worktree is removed");
    } finally {
      run.cleanup();
    }
  });

  it("fails closed for a missing, tampered, failed, stale, unledgered or environment-mismatched attestation", async () => {
    const run = await attested();
    try {
      const verify = (identity = run.identity, root = run.root) => verifyAttestation({ root, project: run.project, revision: "HEAD", identity });
      assert.deepEqual(codes(await verify(run.identity, mkdtempSync(join(tmpdir(), "bunty-h2c-empty-")))), ["ATTESTATION_MISSING"]);
      assert.ok(codes(await verify({ isolation: "DOCKER_SANDBOX", imageId: "sha256:other", nodeVersion: run.identity.nodeVersion })).includes("ISOLATION_MISMATCH"));
      assert.ok(codes(await verify({ ...run.identity, nodeVersion: "v0.0.1" })).includes("NODE_VERSION_MISMATCH"));
      const saved = readFileSync(run.path, "utf8");
      const restore = () => writeFileSync(run.path, saved, "utf8");

      rewrite(run.path, (item) => ({ ...item, totals: { ...item.totals, tests: 999 } }), false);
      assert.ok(codes(await verify()).includes("BODY_HASH_MISMATCH"));
      restore();
      rewrite(run.path, (item) => ({ ...item, status: "FAIL" }));
      assert.ok(codes(await verify()).includes("NOT_PASSED"));
      assert.ok(codes(await verify()).includes("NOT_LEDGERED"));
      restore();
      for (const [field, code] of [["treeSha", "TREE_MISMATCH"], ["revision", "REVISION_MISMATCH"], ["manifestSha256", "MANIFEST_MISMATCH"], ["packageJsonSha256", "PACKAGE_JSON_MISMATCH"], ["packageLockSha256", "PACKAGE_LOCK_MISMATCH"]] as const) {
        rewrite(run.path, (item) => ({ ...item, [field]: "f".repeat(40) }));
        assert.ok(codes(await verify()).includes(code), `${field} -> ${code}`);
        restore();
      }
      rewrite(run.path, (item) => ({ ...item, shards: item.shards.slice(1) }));
      assert.ok(codes(await verify()).includes("SHARDS_INCOMPLETE"));
      restore();
      rewrite(run.path, (item) => ({ ...item, shards: item.shards.map((shard) => ({ ...shard, timedOut: true })) }));
      assert.ok(codes(await verify()).includes("SHARD_FAILED"));
      restore();
      rewrite(run.path, (item) => ({ ...item, schema: 2 as never }));
      assert.ok(codes(await verify()).includes("UNKNOWN_SCHEMA"));
      restore();
      assert.equal((await verify()).valid, true);

      const ledgerFile = attestationLedger(run.root).path;
      const lines = readFileSync(ledgerFile, "utf8");
      writeFileSync(ledgerFile, lines.replace(/"status":"PASS"/, "\"status\":\"FAIL\""), "utf8");
      assert.ok(codes(await verify()).includes("LEDGER_INVALID"));
    } finally {
      run.cleanup();
    }
  });

  it("records a failing or timed-out baseline as FAIL, which never verifies", async () => {
    const timingOut: TestSandbox = { isolation: "LOCAL_PROCESS", run: async () => ({ exitCode: null, timedOut: true, stdout: "", stderr: "", durationMs: 1, isolation: "LOCAL_PROCESS" }) };
    const run = await attested(timingOut);
    try {
      assert.equal(run.attestation.status, "FAIL");
      const check = await verifyAttestation({ root: run.root, project: run.project, revision: "HEAD", identity: run.identity });
      assert.equal(check.valid, false);
      assert.ok(codes(check).includes("NOT_PASSED"));
      assert.ok(codes(check).includes("SHARD_FAILED"));
    } finally {
      run.cleanup();
    }
  });
});
