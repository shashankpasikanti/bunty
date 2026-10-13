import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AcceptanceContractError, LocalProcessTestSandbox, canonicalAcceptanceCriteria, canonicalAcceptanceIssues, classifyEngineeringMission, deriveAcceptanceCriteria, engineeringProjects, mergeShardRecords, regressionCriterionId, runEngineeringMission, runGit, testRunPassed, type CanonicalAcceptanceContract, type CanonicalAcceptanceCriterion, type SandboxRunResult, type TestSandbox } from "../services/engineering-executor/src/index.js";
import { canonicalAcceptanceFor, executorGoalFor } from "../services/self-development/src/context-builder.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { TestManifestError, fileListManifest, parseBuntyTestManifest, runShardedSuite, unregisteredTests } from "../services/self-development/src/test-manifest.js";
import { DEFAULT_RESOURCE_THRESHOLDS, evaluateResources, memoryMb, resourceThresholds, type ResourceReadings } from "../services/self-development/src/resource-preflight.js";
import { PHASE3_SECURITY_SHARDS, ValidationPlanError, securityShardsFor, selectValidation, stage1Files } from "../services/self-development/src/validation-plan.js";
import { attestationBodyHash, attestationLedger, attestationPath, createAttestation, sandboxIdentity, verifyAttestation, type BaselineAttestation } from "../services/self-development/src/baseline-attestation.js";
import { ENVIRONMENT_RESOURCE_BLOCKED, runWorkOrder } from "../services/self-development/src/orchestrator.js";
import { createWorkOrder, validateWorkOrder, type WorkOrderDraft } from "../services/self-development/src/work-order.js";
import { acceptanceIdTokens, describeUnmatched, matchTestRequirements, requirementIdIssues, requirementIdentity, testIdOf, titleIdentity, type TestRunNames } from "../services/self-development/src/test-identity.js";
import { verifyChangePackage } from "../services/self-development/src/verification.js";
import { acceptanceContractIssues, acceptanceMode, classifyCriterion, collectAcceptanceEvidence, describeAcceptanceFailures, extractTestCases, scopeEvidence } from "../services/self-development/src/acceptance-evidence.js";
import { readLedger } from "../services/self-development/src/audit-ledger.js";
import { reviewChange } from "../services/self-development/src/change-review.js";
import { approvedPathViolations } from "../services/self-development/src/path-enforcement.js";
import { removeRunWorktree } from "../services/engineering-executor/src/index.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import type { ResourcePreflight } from "../services/self-development/src/resource-preflight.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { spawnSync } from "node:child_process";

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
    const bunty = projects.find((item) => item.id === "PRJ-PHASE1000")!;
    assert.equal(bunty.profile.sandbox.memory, "4g");
    assert.equal(resourceThresholds({}, bunty.profile.sandbox.memory).minDockerMemoryMb, 4608);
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

describe("h2c REM-005 staged self-development run", () => {
  const tenantId = "ORG-SELFDEVTENANT" as BuntyId<"ORG">;
  const requester: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER" as BuntyId<"USR">, sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId, projectIds: ["PRJ-FIXTURECLEAN0"] } };
  const anchor = 'export function formatPrice(amount, currency = "USD") {';
  const helper = "export function formatPercent(ratio) {\n  return `${Math.round(ratio * 100)}%`;\n}\n\n";
  const testFile = [
    'import assert from "node:assert/strict";',
    'import { test } from "node:test";',
    'import { formatPercent } from "../src/format.js";',
    "",
    'test("AC-01 formats a ratio as a percentage string", () => {',
    '  assert.equal(formatPercent(0.125), "13%");',
    "});",
    "",
    'test("AC-02 formatPercent of one half returns 50%", () => {',
    '  assert.equal(formatPercent(0.5), "50%");',
    "});",
    "",
  ].join("\n");
  const scripted = () =>
    JSON.stringify({
      plan: {
        summary: "Add formatPercent next to formatPrice with focused tests.",
        currentBehavior: "src/format.js only exports formatPrice.",
        gap: "No helper turns a ratio into a percentage string.",
        gapKnown: true,
        tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: ["test/format-percent.test.js"] }],
        expectedFiles: 2,
        expectedChangedLines: 16,
        criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }],
      },
      edits: [{ file: "src/format.js", search: anchor, replace: `${helper}${anchor}`, reason: "Scripted edit." }],
      newFiles: [{ path: "test/format-percent.test.js", content: testFile, reason: "Scripted test." }],
    });
  const order = (overrides: Partial<WorkOrderDraft> = {}) =>
    createWorkOrder({
      goal: "Add a formatPercent helper to the format module that formats a ratio as a percentage string.",
      requester: "USR-HUMANREQUESTER",
      projectId: "PRJ-FIXTURECLEAN0",
      acceptanceCriteria: ["formatPercent of one half returns 50%"],
      allowedScope: ["src/format.js", "test/format-percent.test.js"],
      maxFiles: 2,
      testRequirements: ["formats a ratio as a percentage string", "returns 50%"],
      createdAt: new Date().toISOString(),
      ...overrides,
    });
  const probe = (blockedAt: readonly string[] = []) => {
    const stages: string[] = [];
    const run = async (stage: string): Promise<ResourcePreflight> => {
      stages.push(stage);
      return evaluateResources(blockedAt.includes(stage) ? { freePhysicalMb: 500, totalPhysicalMb: 8000, commitAvailableMb: 9000, dockerReachable: true, dockerMemoryMb: 4000, diskFreeMb: 50000 } : { freePhysicalMb: 8000, totalPhysicalMb: 16000, commitAvailableMb: 12000, dockerReachable: true, dockerMemoryMb: 8000, diskFreeMb: 50000 }, DEFAULT_RESOURCE_THRESHOLDS, stage);
    };
    return { run, stages };
  };
  const staged = (responses: number, resourceProbe = probe().run) => ({
    root: repoRoot,
    requester,
    stagedValidation: true,
    resourceProbe,
    executorDeps: { model: new ScriptedModelAdapter(Array.from({ length: responses }, scripted)), sandbox: new LocalProcessTestSandbox(), writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const },
    verificationSandbox: new LocalProcessTestSandbox(),
  });
  async function cleanup(result: { order: { WORK_ID: BuntyId<"WORK"> }; runs: readonly { runId: BuntyId<"RUN"> }[] }) {
    for (const run of result.runs) await removeRunWorktree(fixture(), run.runId, repoRoot);
    rmSync(join(repoRoot, "artifacts", "self-dev", result.order.WORK_ID), { recursive: true, force: true });
  }
  const head = async () => git(fixture().repository, "rev-parse", "HEAD");

  it("refuses to start without a valid attestation for the base revision: no model call, order not run", async () => {
    rmSync(attestationPath(repoRoot, "PRJ-FIXTURECLEAN0", await head()), { force: true });
    const result = await runWorkOrder({ ...staged(1), order: order() });
    try {
      assert.match(result.stopReason, /^BASELINE_ATTESTATION_INVALID: ATTESTATION_MISSING/);
      assert.equal(result.order.STATUS, "READY");
      assert.equal(result.runs.length, 0);
      assert.equal(result.usage.modelCalls, 0);
      assert.ok(readLedger(result.ledgerPath).some((entry) => entry.event === "ATTESTATION_CHECKED" && (entry.data as { valid: boolean }).valid === false));
    } finally {
      await cleanup(result);
    }
  });

  it("returns ENVIRONMENT_RESOURCE_BLOCKED before the run without touching the order, the repository or a model", async () => {
    const resources = probe(["RUN"]);
    const draft = order();
    const result = await runWorkOrder({ ...staged(1, resources.run), order: draft });
    try {
      assert.equal(result.environmentBlocked, true);
      assert.match(result.stopReason, new RegExp(`^${ENVIRONMENT_RESOURCE_BLOCKED}: free physical memory`));
      assert.equal(result.order.STATUS, draft.STATUS);
      assert.equal(result.runs.length, 0);
      assert.equal(result.usage.modelCalls, 0);
      assert.deepEqual(resources.stages, ["RUN"]);
      const events = readLedger(result.ledgerPath).map((entry) => entry.event);
      assert.ok(events.includes("RESOURCE_PREFLIGHT"));
      assert.ok(events.includes(ENVIRONMENT_RESOURCE_BLOCKED));
      assert.ok(!events.includes("BASELINE"));
    } finally {
      await cleanup(result);
    }
  });

  it("attests, runs Stage 1 and targeted shards in the executor, then the complete sharded regression before proposing", async () => {
    const attested = await createAttestation({ root: repoRoot, project: fixture(), sandbox: new LocalProcessTestSandbox(), operator: "USR-HUMANREQUESTER" });
    assert.equal(attested.attestation.status, "PASS");
    const resources = probe();
    const local = new LocalProcessTestSandbox();
    const commands: (readonly string[])[] = [];
    const recording: TestSandbox = { isolation: "LOCAL_PROCESS", run: (workspace, command, timeoutMs, env) => (commands.push(command), local.run(workspace, command, timeoutMs, env)) };
    const options = staged(3, resources.run);
    const result = await runWorkOrder({ ...options, executorDeps: { ...options.executorDeps, sandbox: recording }, verificationSandbox: recording, order: order() });
    try {
      assert.equal(result.order.STATUS, "PROPOSED", `${result.stopReason} ${JSON.stringify(result.review?.checks.filter((check) => !check.passed))}`);
      assert.equal(result.attestationId, attested.attestation.attestationId);
      const fullSuite = fixture().profile.fullSuite.join(" ");
      assert.ok(commands.length > 0);
      assert.ok(commands.every((command) => command.join(" ") !== fullSuite && /\.test\.js$/.test(command.at(-1) ?? "")), "every command runs named test files, never the single full-suite command");
      assert.deepEqual(resources.stages, ["RUN", "STAGE_4"]);
      const status = Object.fromEntries(result.verification?.checks.map((check) => [check.name, check.status]) ?? []);
      assert.equal(status.FULL_REGRESSION, "PASS");
      assert.equal(status.TEST, undefined, "the single full-suite command is replaced, not run twice");
      const evidence = result.verification?.fullRegression;
      assert.ok(evidence);
      assert.equal(evidence.PATCH_ID, result.changePackage?.PATCH_ID);
      assert.equal(evidence.attestationBodySha256, attested.attestation.bodySha256);
      assert.deepEqual(evidence.newTests, ["test/format-percent.test.js"]);
      assert.equal(evidence.shards.length, attested.attestation.shards.length + 1);
      assert.ok(evidence.totals.tests >= attested.attestation.totals.tests + 2);
      assert.ok(result.review?.checks.some((check) => check.id === "FULL_REGRESSION" && check.passed));
      const events = readLedger(result.ledgerPath).map((entry) => entry.event);
      for (const event of ["RESOURCE_PREFLIGHT", "ATTESTATION_CHECKED", "VALIDATION_PLANNED", "EXECUTOR_RUN", "VERIFIED", "REVIEWED", "PROPOSED"]) assert.ok(events.includes(event), event);
      assert.ok(events.indexOf("VALIDATION_PLANNED") < events.indexOf("EXECUTOR_RUN"));

      const verification = result.verification;
      const input = { order: result.order, project: fixture(), changePackage: result.changePackage!, patch: readFileSync(result.changePackage!.patchPath!, "utf8"), boundary: result.boundary!, verification, index: await buildRepositoryIndex(fixture().repository, await head()) };
      const verdictOf = (check: string, changes: object) => reviewChange({ ...input, verification: { ...verification, ...changes } as never }).checks.find((item) => item.id === check);
      assert.equal(verdictOf("FULL_REGRESSION", { fullRegression: undefined })?.onFail, "REJECT");
      assert.equal(verdictOf("FULL_REGRESSION", { fullRegression: undefined })?.passed, false);
      assert.equal(verdictOf("FULL_REGRESSION", { fullRegression: { ...evidence, PATCH_ID: "PATCH-OTHERPATCH00" } })?.passed, false);
      assert.equal(verdictOf("FULL_REGRESSION", { fullRegression: { ...evidence, attestationBodySha256: "" } })?.passed, false);
      const failed = verdictOf("FULL_REGRESSION", { fullRegression: { ...evidence, passed: false, issues: ["test/format.test.js failed"] } });
      assert.equal(failed?.passed, false);
      assert.equal(failed?.onFail, "CHANGES_REQUIRED");
      const bunty = projects.find((item) => item.id === "PRJ-PHASE1000");
      assert.ok(bunty);
      const withoutRegression = { ...verification, checks: verification!.checks.filter((check) => check.name !== "FULL_REGRESSION"), fullRegression: undefined };
      assert.equal(reviewChange({ ...input, project: bunty, verification: withoutRegression as never }).checks.find((item) => item.id === "FULL_REGRESSION")?.passed, false);
    } finally {
      await cleanup(result);
    }
  });

  it("stops at HUMAN_REVIEW_REQUIRED, neither passed nor failed, when resources drop before the full regression", async () => {
    const resources = probe(["STAGE_4"]);
    const result = await runWorkOrder({ ...staged(3, resources.run), order: order() });
    try {
      assert.equal(result.environmentBlocked, true);
      assert.equal(result.order.STATUS, "HUMAN_REVIEW_REQUIRED");
      assert.equal(result.verification, undefined);
      assert.equal(result.review, undefined);
      assert.deepEqual(resources.stages, ["RUN", "STAGE_4"]);
      assert.match(result.stopReason, new RegExp(`^${ENVIRONMENT_RESOURCE_BLOCKED}`));
    } finally {
      await cleanup(result);
    }
  });

  it("protects the h2c governance tests and refuses CLI attestation when resources are inadequate", () => {
    const protectedOrder = order({ allowedScope: ["tests/"] });
    assert.deepEqual(approvedPathViolations(protectedOrder, ["tests/h2c-staged-validation.test.ts"]).map((item) => item.code), ["PROTECTED_PATH"]);
    const cli = join(repoRoot, "scripts", "self-dev.mjs");
    const env = { ...process.env, BUNTY_AUTH_MODE: "development", BUNTY_PREFLIGHT_MIN_FREE_MB: "99999999" };
    const preflight = spawnSync(process.execPath, [cli, "preflight", "--project", "PRJ-FIXTURECLEAN0"], { cwd: repoRoot, env, encoding: "utf8" });
    assert.equal(preflight.status, 3, preflight.stderr);
    assert.match(preflight.stdout, /ENVIRONMENT_RESOURCE_BLOCKED/);
    const before = attestationLedger(repoRoot).entries().length;
    const attest = spawnSync(process.execPath, [cli, "attest", "--as", "USR-HUMANREQUESTER", "--project", "PRJ-FIXTURECLEAN0"], { cwd: repoRoot, env, encoding: "utf8" });
    assert.equal(attest.status, 3, attest.stderr);
    assert.match(attest.stdout, /attestation not started \(neither PASS nor FAIL\)/);
    const added = attestationLedger(repoRoot).entries().slice(before).map((entry) => entry.event);
    assert.deepEqual(added, ["RESOURCE_PREFLIGHT", "ENVIRONMENT_RESOURCE_BLOCKED"]);
  });

  it("matches a reworded AC-01 test by its ID end to end, and fails NAMED_TESTS for an ID no test carries", async () => {
    const reworded = testFile.replace("AC-01 formats a ratio as a percentage string", "AC-01 formatPercent is a deterministic function returning identical output for identical input");
    const script = () => JSON.parse(scripted()) as { newFiles: { content: string }[] };
    const withTests = (content: string) => () => JSON.stringify({ ...script(), newFiles: [{ ...script().newFiles[0], content }] });
    const plain = (requirements: string[], responses: number) => ({
      root: repoRoot,
      requester,
      executorDeps: { model: new ScriptedModelAdapter(Array.from({ length: responses }, withTests(reworded))), sandbox: new LocalProcessTestSandbox(), writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const },
      verificationSandbox: new LocalProcessTestSandbox(),
      order: order({ acceptanceCriteria: requirements, testRequirements: requirements }),
    });
    const ok = await runWorkOrder(plain(["AC-01 formatPercent is a deterministic helper returning the same output for the same input", "AC-02 formatPercent of one half returns 50%"], 3));
    try {
      assert.equal(ok.order.STATUS, "PROPOSED", `${ok.stopReason} ${JSON.stringify(ok.verification?.checks.filter((check) => check.status === "FAIL"))}`);
      assert.deepEqual(ok.verification?.namedTests.missing, []);
      assert.deepEqual(ok.verification?.namedTests.matches?.map((match) => [match.id, match.code, match.test]), [
        ["AC-01", "MATCHED", "AC-01 formatPercent is a deterministic function returning identical output for identical input"],
        ["AC-02", "MATCHED", "AC-02 formatPercent of one half returns 50%"],
      ]);
    } finally {
      await cleanup(ok);
    }
    const absent = await runWorkOrder(plain(["AC-01 formatPercent is a deterministic helper", "AC-03 formatPercent of zero returns 0%"], 3));
    try {
      assert.notEqual(absent.order.STATUS, "PROPOSED");
      assert.deepEqual(absent.verification?.namedTests.missing, ["AC-03 formatPercent of zero returns 0%"]);
      const named = absent.verification?.checks.find((check) => check.name === "NAMED_TESTS");
      assert.equal(named?.status, "FAIL");
      assert.match(named?.detail ?? "", /AC-03 formatPercent of zero returns 0% \[MISSING_ID/);
      if (absent.review) assert.ok(absent.review.checks.some((check) => check.id === "CRITERIA_COVERAGE" && !check.passed && /required test not passing: AC-03/.test(check.detail)));
    } finally {
      await cleanup(absent);
    }
  });

  it("REM-008: proposes aligned structured evidence end to end and stops a Run 5 shaped test file", async () => {
    const behavioural = ['AC-01 formatPercent(0.125) returns "13%"', 'AC-02 formatPercent(0.5) returns "50%"'];
    const criteria = [...behavioural, "Modify src/format.js", "Create test/format-percent.test.js", "Do not modify existing test files"];
    const source = (cases: readonly [string, string][]) => ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatPercent } from "../src/format.js";', "", ...cases.flatMap(([title, body]) => [`test(${JSON.stringify(title)}, () => {`, `  ${body}`, "});", ""])].join("\n");
    const alignedFile = source([[behavioural[0]!, 'assert.equal(formatPercent(0.125), "13%");'], [behavioural[1]!, 'assert.equal(formatPercent(0.5), "50%");']]);
    const shiftedFile = source([["AC-01 formatPercent is exported", 'assert.equal(typeof formatPercent, "function");'], [`AC-02 ${behavioural[0]!}`, 'assert.equal(formatPercent(0.125), "13%");'], [`AC-03 ${behavioural[1]!}`, 'assert.equal(formatPercent(0.5), "50%");']]);
    const script = () => JSON.parse(scripted()) as { newFiles: { content: string }[] };
    const runWith = (content: string) =>
      runWorkOrder({
        root: repoRoot,
        requester,
        executorDeps: { model: new ScriptedModelAdapter(Array.from({ length: 3 }, () => JSON.stringify({ ...script(), newFiles: [{ ...script().newFiles[0], content }] }))), sandbox: new LocalProcessTestSandbox(), writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const },
        verificationSandbox: new LocalProcessTestSandbox(),
        order: order({ acceptanceCriteria: criteria, testRequirements: behavioural }),
      });
    const ok = await runWith(alignedFile);
    try {
      assert.equal(ok.order.STATUS, "PROPOSED", `${ok.stopReason} ${JSON.stringify(ok.verification?.checks.filter((check) => check.status === "FAIL"))} ${JSON.stringify(ok.review?.checks.filter((check) => !check.passed))}`);
      assert.equal(ok.verification?.checks.find((check) => check.name === "ACCEPTANCE_EVIDENCE")?.status, "PASS");
      assert.deepEqual(ok.verification?.acceptance?.behavioral.map((item) => [item.id, item.code, item.evidenceType, item.testFile]), [["AC-01", "BOUND", "OBSERVABLE_ASSERTION", "test/format-percent.test.js"], ["AC-02", "BOUND", "OBSERVABLE_ASSERTION", "test/format-percent.test.js"]]);
      assert.deepEqual(ok.verification?.acceptance?.scope.map((item) => [item.rule.type, item.met]), [["MODIFY", true], ["CREATE", true], ["KEEP_EXISTING", true]]);
      assert.ok(ok.review?.checks.some((check) => check.id === "ACCEPTANCE_EVIDENCE" && check.passed));
      const verification = ok.verification!;
      const input = { order: ok.order, project: fixture(), changePackage: ok.changePackage!, patch: readFileSync(ok.changePackage!.patchPath!, "utf8"), boundary: ok.boundary!, verification, index: await buildRepositoryIndex(fixture().repository, await head()) };
      const verdictOf = (changes: object) => reviewChange({ ...input, verification: { ...verification, ...changes } as never }).checks.find((item) => item.id === "ACCEPTANCE_EVIDENCE");
      assert.equal(verdictOf({ acceptance: undefined })?.onFail, "REJECT", "a structured order without acceptance evidence is rejected");
      assert.equal(verdictOf({ acceptance: { ...verification.acceptance, behavioral: verification.acceptance!.behavioral.slice(1) } })?.passed, false);
      assert.equal(reviewChange({ ...input, changePackage: { ...input.changePackage, FILES_CHANGED: input.changePackage.FILES_CHANGED.map((file) => ({ ...file, status: "M" as const })) } }).checks.find((item) => item.id === "ACCEPTANCE_EVIDENCE")?.passed, false, "the review recomputes scope evidence from the diff itself");
    } finally {
      await cleanup(ok);
    }
    const shifted = await runWith(shiftedFile);
    try {
      assert.notEqual(shifted.order.STATUS, "PROPOSED");
      assert.equal(shifted.verification?.checks.find((check) => check.name === "ACCEPTANCE_EVIDENCE")?.status, "FAIL");
      assert.equal(shifted.verification?.checks.find((check) => check.name === "NAMED_TESTS")?.status, "FAIL");
      assert.deepEqual(shifted.verification?.namedTests.matches?.map((match) => match.code), ["MULTIPLE_TEST_IDS", "MULTIPLE_TEST_IDS"]);
      assert.ok(shifted.review?.checks.some((check) => check.id === "ACCEPTANCE_EVIDENCE" && !check.passed));
    } finally {
      await cleanup(shifted);
    }
  });

  it("REM-009: hands the Work Order criteria to the executor verbatim, lists them once, and refuses a reordered contract before any model call", async () => {
    const behavioural = ['AC-01 formatPercent(0.125) returns "13%"', 'AC-02 formatPercent(0.5) returns "50%"'];
    const criteria = [...behavioural, "Modify src/format.js", "Create test/format-percent.test.js", "Do not modify existing test files"];
    const source = ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatPercent } from "../src/format.js";', "", `test(${JSON.stringify(behavioural[0])}, () => {`, '  assert.equal(formatPercent(0.125), "13%");', "});", "", `test(${JSON.stringify(behavioural[1])}, () => {`, '  assert.equal(formatPercent(0.5), "50%");', "});", ""].join("\n");
    const script = () => JSON.parse(scripted()) as { newFiles: { content: string }[] };
    const model = new ScriptedModelAdapter(Array.from({ length: 3 }, () => JSON.stringify({ ...script(), newFiles: [{ ...script().newFiles[0], content: source }] })));
    const run = (acceptanceCriteria: string[], adapter: ScriptedModelAdapter) =>
      runWorkOrder({
        root: repoRoot,
        requester,
        executorDeps: { model: adapter, sandbox: new LocalProcessTestSandbox(), writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const },
        verificationSandbox: new LocalProcessTestSandbox(),
        order: order({ acceptanceCriteria, testRequirements: behavioural }),
      });
    const ok = await run(criteria, model);
    try {
      assert.equal(ok.order.STATUS, "PROPOSED", `${ok.stopReason} ${JSON.stringify(ok.verification?.checks.filter((check) => check.status === "FAIL"))}`);
      const prompt = model.requests[0]?.messages.find((message) => message.role === "user")?.content ?? "";
      const outsideFiles = prompt.replace(/<<<FILE[\s\S]*?<<<END FILE>>>/g, "");
      assert.deepEqual([...outsideFiles.matchAll(/^- (\S+) \[(\w+)\]/gm)].map((match) => [match[1], match[2]]), [["AC-01", "NAMED_TEST"], ["AC-02", "NAMED_TEST"], ["REGRESSION", "FULL_REGRESSION"]]);
      for (const id of ["AC-01", "AC-02"]) assert.equal(outsideFiles.split(id).length - 1, 1, `${id} appears exactly once`);
      assert.equal((outsideFiles.match(/Acceptance criteria/g) ?? []).length, 1, "the criteria list appears once");
      assert.doesNotMatch(outsideFiles, /AC-03|AC-00/);
      assert.match(outsideFiles, /canonical IDs from the BUNTY Work Order/);
      assert.match(outsideFiles, /Scope criteria \(proven by the diff; do not write tests for them\):\n- Modify src\/format\.js\n- Create test\/format-percent\.test\.js\n- Do not modify existing test files/);
      assert.ok(!/^- \S+ \[NAMED_TEST\] Add a formatPercent helper/m.test(outsideFiles), "the goal is never a criterion");
      assert.equal(ok.verification?.checks.find((check) => check.name === "ACCEPTANCE_EVIDENCE")?.status, "PASS");
    } finally {
      await cleanup(ok);
    }
    const idle = new ScriptedModelAdapter([scripted()]);
    const reordered = await run([behavioural[1]!, behavioural[0]!, ...criteria.slice(2)], idle);
    try {
      assert.match(reordered.stopReason, /^ACCEPTANCE_CONTRACT_INVALID: .*strictly ascending/);
      assert.equal(reordered.order.STATUS, "HUMAN_REVIEW_REQUIRED");
      assert.equal(reordered.runs.length, 0);
      assert.equal(idle.requests.length, 0);
      assert.ok(readLedger(reordered.ledgerPath).some((entry) => entry.event === "ACCEPTANCE_CONTRACT_REFUSED"));
    } finally {
      await cleanup(reordered);
    }
  });

  it("REM-010A: a fresh structured order runs the whole acceptance path, staged, to PROPOSED with describe/it quoted titles", async () => {
    const behavioural = ['AC-01 formatFileCount(0) returns "0 files"', 'AC-02 formatFileCount(1) returns "1 file"', 'AC-03 formatFileCount(2) returns "2 files"'];
    const testPath = "test/file-count-format.test.js";
    const criteria = [...behavioural, "Modify src/format.js", `Create ${testPath}`, "Do not modify existing test files"];
    const expected = ["0 files", "1 file", "2 files"];
    const helperSource = 'export function formatFileCount(count) {\n  return `${count} ${count === 1 ? "file" : "files"}`;\n}\n\n';
    const content = ['import { describe, it } from "node:test";', 'import assert from "node:assert/strict";', 'import { formatFileCount } from "../src/format.js";', "", 'describe("formatFileCount", () => {', ...behavioural.flatMap((title, index) => [`  it(${JSON.stringify(title)}, () => {`, `    assert.equal(formatFileCount(${index}), ${JSON.stringify(expected[index])});`, "  });"]), "});", ""].join("\n");
    const response = () =>
      JSON.stringify({
        plan: {
          summary: "Add formatFileCount next to formatPrice with one test per acceptance criterion.",
          currentBehavior: "src/format.js only exports formatPrice.",
          gap: "No helper formats a file count with the right plural.",
          gapKnown: true,
          tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: [testPath] }],
          expectedFiles: 2,
          expectedChangedLines: 20,
          criteriaCoverage: behavioural.map((title) => ({ id: title.slice(0, 5), test: title })),
        },
        edits: [{ file: "src/format.js", search: anchor, replace: `${helperSource}${anchor}`, reason: "Scripted edit." }],
        newFiles: [{ path: testPath, content, reason: "Scripted test." }],
      });
    const attested = await createAttestation({ root: repoRoot, project: fixture(), sandbox: new LocalProcessTestSandbox(), operator: "USR-HUMANREQUESTER" });
    assert.equal(attested.attestation.status, "PASS");
    const options = staged(3);
    const draft = order({ goal: "Add a formatFileCount helper to the format module that formats a file count with the correct plural.", acceptanceCriteria: criteria, allowedScope: ["src/format.js", testPath], testRequirements: behavioural });
    const result = await runWorkOrder({ ...options, executorDeps: { ...options.executorDeps, model: new ScriptedModelAdapter(Array.from({ length: 3 }, response)) }, order: draft });
    try {
      assert.equal(result.order.STATUS, "PROPOSED", `${result.stopReason} ${JSON.stringify(result.verification?.checks.filter((check) => check.status === "FAIL"))} ${JSON.stringify(result.review?.checks.filter((check) => !check.passed))}`);
      const status = Object.fromEntries(result.verification?.checks.map((check) => [check.name, check.status]) ?? []);
      assert.equal(status.FULL_REGRESSION, "PASS");
      assert.equal(status.NAMED_TESTS, "PASS");
      assert.equal(status.ACCEPTANCE_EVIDENCE, "PASS");
      assert.deepEqual(result.verification?.fullRegression?.newTests, [testPath]);
      assert.equal(result.verification?.fullRegression?.shards.length, attested.attestation.shards.length + 1);
      assert.deepEqual(result.verification?.namedTests.acceptanceScope, { mode: "PATCH_TEST_FILES", files: [testPath] });
      assert.deepEqual(result.verification?.namedTests.matches?.map((match) => [match.id, match.code, match.test]), behavioural.map((title) => [title.slice(0, 5), "MATCHED", title]));
      assert.deepEqual(result.verification?.acceptance?.behavioral.map((item) => [item.id, item.code, item.evidenceType, item.testFile, item.testTitle]), behavioural.map((title) => [title.slice(0, 5), "BOUND", "OBSERVABLE_ASSERTION", testPath, title]));
      assert.deepEqual(result.verification?.acceptance?.scope.map((item) => [item.rule.type, item.met]), [["MODIFY", true], ["CREATE", true], ["KEEP_EXISTING", true]]);
      for (const id of ["ACCEPTANCE_EVIDENCE", "FULL_REGRESSION", "CRITERIA_COVERAGE"]) assert.ok(result.review?.checks.some((check) => check.id === id && check.passed), id);
    } finally {
      await cleanup(result);
    }
  });
});

describe("h2c REM-008 acceptance evidence alignment (BSD-012 Run 5)", () => {
  const run5Criteria = [
    "AC-01 formatDuration is deterministic for identical input",
    'AC-02 formatDuration(950) returns "950ms"',
    'AC-03 formatDuration(65000) returns "1m 05s"',
    "Create packages/ui/src/duration-format.ts",
    "Create tests/duration-format.test.ts",
    "Do not modify existing implementation files",
  ];
  const run5Requirements = ["AC-01 deterministic duration formatting", 'AC-02 formatDuration(950) returns "950ms"', 'AC-03 formatDuration(65000) returns "1m 05s"'];
  const run5Order = createWorkOrder({
    goal: "Create a deterministic formatDuration(ms) helper for BUNTY.",
    requester: "USR-SHASHANK001" as BuntyId<"USR">,
    projectId: "PRJ-PHASE1000" as BuntyId<"PRJ">,
    acceptanceCriteria: run5Criteria,
    allowedScope: ["packages/ui/src/duration-format.ts", "tests/duration-format.test.ts"],
    prohibitedScope: [".env", "package.json"],
    maxFiles: 2,
    maxRepairAttempts: 1,
    testRequirements: run5Requirements,
    modelBudget: { maxModelCalls: 1 },
    createdAt: "2026-10-08T00:22:55.272Z",
  });
  const testHeader = ['import { describe, it } from "node:test";', 'import assert from "node:assert/strict";', 'import { formatDuration } from "../packages/ui/src/duration-format.js";', "", 'describe("formatDuration", () => {'];
  /** The test file of PATCH-D3DF45F853EB40E4B0, byte for byte. */
  const run5Source = [
    ...testHeader,
    '  it("AC-01 formatDuration helper is exported and deterministic", () => {',
    '    assert.equal(typeof formatDuration, "function");',
    "    assert.equal(formatDuration(1500), formatDuration(1500));",
    '    assert.equal(formatDuration(1500), "1s");',
    "  });",
    "",
    '  it("AC-02 AC-01 formatDuration is deterministic for identical input", () => {',
    "    const first = formatDuration(65000);",
    "    for (let i = 0; i < 10; i += 1) {",
    "      assert.equal(formatDuration(65000), first);",
    "    }",
    "    assert.equal(formatDuration(950), formatDuration(950));",
    "  });",
    "",
    '  it("AC-03 AC-02 formatDuration(950) returns \\"950ms\\"", () => {',
    '    assert.equal(formatDuration(950), "950ms");',
    "  });",
    "",
    '  it("AC-04 AC-03 formatDuration(65000) returns \\"1m 05s\\"", () => {',
    '    assert.equal(formatDuration(65000), "1m 05s");',
    "  });",
    "});",
    "",
  ].join("\n");
  const run5Passing = ["AC-01 formatDuration helper is exported and deterministic", "AC-02 AC-01 formatDuration is deterministic for identical input", 'AC-03 AC-02 formatDuration(950) returns "950ms"', 'AC-04 AC-03 formatDuration(65000) returns "1m 05s"', "formatDuration"];
  const created: { path: string; status: "A" | "M" | "D" | "R"; added: number; removed: number }[] = [
    { path: "packages/ui/src/duration-format.ts", status: "A", added: 29, removed: 0 },
    { path: "tests/duration-format.test.ts", status: "A", added: 27, removed: 0 },
  ];
  const isTest = (path: string) => /(^|\/)tests?\/.+\.test\.[cm]?[jt]s$/.test(path);
  const evidenceFor = (source: string | undefined, passing: readonly string[], order = run5Order, files: typeof created = created) =>
    collectAcceptanceEvidence({ order, changePackage: { FILES_CHANGED: files }, matching: matchTestRequirements(order.TEST_REQUIREMENTS, [{ passing, failing: [] }]), isTest, readFile: (path) => (path === "tests/duration-format.test.ts" ? source : "") });
  const titled = (cases: readonly [string, string][]) => [...testHeader, ...cases.flatMap(([title, body]) => [`  it(${JSON.stringify(title)}, () => {`, `    ${body}`, "  });", ""]), "});", ""].join("\n");
  const aligned = titled([
    ["AC-01 formatDuration is deterministic for identical input", "assert.equal(formatDuration(65000), formatDuration(65000));"],
    ['AC-02 formatDuration(950) returns "950ms"', 'assert.equal(formatDuration(950), "950ms");'],
    ['AC-03 formatDuration(65000) returns "1m 05s"', 'assert.equal(formatDuration(65000), "1m 05s");'],
  ]);
  const alignedPassing = ["AC-01 formatDuration is deterministic for identical input", 'AC-02 formatDuration(950) returns "950ms"', 'AC-03 formatDuration(65000) returns "1m 05s"'];

  it("rebuilds the exact Run 5 order and test file from the preserved evidence", () => {
    assert.equal(run5Order.WORK_ID, "WORK-19817FDC23BEE0A168");
    assert.deepEqual(validateWorkOrder(run5Order).issues, [], "the Run 5 order itself satisfies the structured acceptance contract");
    const patch = join(repoRoot, "artifacts", "self-dev", "WORK-19817FDC23BEE0A168", "PATCH-D3DF45F853EB40E4B0.patch");
    if (existsSync(patch)) {
      const added = readFileSync(patch, "utf8").split("diff --git a/tests/duration-format.test.ts")[1]?.split(/\r?\n/).filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
      assert.deepEqual(added, run5Source.trimEnd().split("\n"));
    }
  });

  it("reproduces Run 5: the leading-ID rule bound AC-02 to the determinism test, and the corrected verifier rejects every shifted title", () => {
    const leading = run5Passing.map((title) => /^(AC-\d{2,3})(?=\s|$)/.exec(title)?.[1]);
    assert.deepEqual(leading, ["AC-01", "AC-02", "AC-03", "AC-04", undefined]);
    assert.match(run5Passing[1]!, /deterministic/, "under REM-007 alone AC-02 (950ms) was satisfied by a determinism test");
    const matching = matchTestRequirements(run5Requirements, [{ passing: run5Passing, failing: [] }]);
    assert.deepEqual(matching.matches.map((match) => match.code), ["MULTIPLE_TEST_IDS", "MULTIPLE_TEST_IDS", "MULTIPLE_TEST_IDS"]);
    assert.deepEqual(matching.satisfied, []);
    const evidence = evidenceFor(run5Source, run5Passing);
    assert.equal(evidence.mode, "STRUCTURED");
    assert.equal(evidence.passed, false);
    assert.deepEqual(evidence.behavioral.map((item) => item.code), ["NAMED_TEST_UNMATCHED", "NAMED_TEST_UNMATCHED", "NAMED_TEST_UNMATCHED"]);
    assert.equal(evidence.issues.filter((issue) => /carries more than one acceptance ID/.test(issue)).length, 3);
    assert.deepEqual(evidence.scope.map((item) => [item.rule.type, item.met]), [["CREATE", true], ["CREATE", true], ["KEEP_EXISTING", true]]);
  });

  it("rejects the shifted numbering even with one ID per title, because each AC is bound to its own expected observable", () => {
    const shifted = titled([
      ["AC-01 formatDuration helper is exported and deterministic", 'assert.equal(formatDuration(1500), "1s");'],
      ["AC-02 formatDuration is deterministic for identical input", "assert.equal(formatDuration(950), formatDuration(950));"],
      ['AC-03 formatDuration(950) returns "950ms"', 'assert.equal(formatDuration(950), "950ms");'],
      ['AC-04 formatDuration(65000) returns "1m 05s"', 'assert.equal(formatDuration(65000), "1m 05s");'],
    ]);
    const passing = ["AC-01 formatDuration helper is exported and deterministic", "AC-02 formatDuration is deterministic for identical input", 'AC-03 formatDuration(950) returns "950ms"', 'AC-04 formatDuration(65000) returns "1m 05s"'];
    assert.deepEqual(matchTestRequirements(run5Requirements, [{ passing, failing: [] }]).missing, [], "single-ID titles match by ID");
    const evidence = evidenceFor(shifted, passing);
    assert.equal(evidence.passed, false);
    assert.deepEqual(evidence.behavioral.map((item) => [item.id, item.code]), [["AC-01", "BOUND"], ["AC-02", "OBSERVABLE_NOT_ASSERTED"], ["AC-03", "OBSERVABLE_CALL_ABSENT"]]);
    assert.ok(evidence.issues.some((issue) => /AC-04, which is not a behavioural criterion/.test(issue)));
  });

  it("accepts correctly aligned AC-01/02/03 tests and records structured evidence for each", () => {
    const evidence = evidenceFor(aligned, alignedPassing);
    assert.equal(evidence.passed, true, describeAcceptanceFailures(evidence));
    assert.deepEqual(evidence.behavioral.map((item) => [item.id, item.code, item.evidenceType, item.testFile, item.testTitle]), [
      ["AC-01", "BOUND", "ASSERTION", "tests/duration-format.test.ts", alignedPassing[0]],
      ["AC-02", "BOUND", "OBSERVABLE_ASSERTION", "tests/duration-format.test.ts", alignedPassing[1]],
      ["AC-03", "BOUND", "OBSERVABLE_ASSERTION", "tests/duration-format.test.ts", alignedPassing[2]],
    ]);
    assert.deepEqual(evidence.behavioral[1]?.observable, { call: "formatDuration(950)", expected: { kind: "string", value: "950ms" } });
    assert.deepEqual(evidence.behavioral[2]?.observable, { call: "formatDuration(65000)", expected: { kind: "string", value: "1m 05s" } });
    assert.deepEqual(evidence.behavioral.map((item) => item.assertionMethods), [["equal"], ["equal"], ["equal"]]);
  });

  it("separates behavioural from scope criteria and proves scope only from the diff", () => {
    assert.deepEqual(run5Criteria.map((text) => classifyCriterion(text).kind), ["BEHAVIORAL", "BEHAVIORAL", "BEHAVIORAL", "SCOPE", "SCOPE", "SCOPE"]);
    const modifiedExisting = [...created, { path: "packages/ui/src/index.ts", status: "M" as const, added: 1, removed: 0 }];
    const scope = scopeEvidence(run5Order, { FILES_CHANGED: modifiedExisting }, isTest);
    assert.deepEqual(scope.map((item) => item.met), [true, true, false]);
    assert.match(scope[2]!.detail, /packages\/ui\/src\/index\.ts \(M\)/);
    assert.deepEqual(scopeEvidence(run5Order, { FILES_CHANGED: created.slice(1) }, isTest).map((item) => item.met), [false, true, true]);
    assert.equal(evidenceFor(aligned, alignedPassing, run5Order, modifiedExisting).passed, false);
    const issuesOf = (criteria: string[], requirements: string[], scopeEntries = ["packages/ui/src/duration-format.ts", "tests/duration-format.test.ts"]) => acceptanceContractIssues({ ACCEPTANCE_CRITERIA: criteria, TEST_REQUIREMENTS: requirements, ALLOWED_SCOPE: scopeEntries }, isTest);
    assert.ok(issuesOf(run5Criteria, [...run5Requirements, "Create tests/duration-format.test.ts"]).some((issue) => /scope criteria are proven by the diff, not by tests/.test(issue)), "a scope criterion cannot be a fake unit test");
    assert.ok(issuesOf([...run5Criteria, "Make it nice"], run5Requirements).some((issue) => /"Make it nice" is neither/.test(issue)));
    assert.ok(issuesOf(run5Criteria, run5Requirements.slice(0, 2)).some((issue) => /AC-03 has no TEST_REQUIREMENTS entry/.test(issue)));
    assert.ok(issuesOf(run5Criteria.slice(1), run5Requirements).some((issue) => /AC-01 has no behavioural ACCEPTANCE_CRITERIA entry/.test(issue)));
    assert.ok(issuesOf(["AC-01 AC-02 formatDuration works", ...run5Criteria.slice(1)], run5Requirements).some((issue) => /more than one acceptance ID/.test(issue)));
    assert.ok(issuesOf([...run5Criteria, "Create packages/ui/src/other.ts"], run5Requirements).some((issue) => /not in ALLOWED_SCOPE/.test(issue)));
    assert.ok(issuesOf([...run5Criteria, "Modify packages/ui/src/duration-format.ts"], run5Requirements).some((issue) => /Scope criteria conflict/.test(issue)));
    assert.deepEqual(issuesOf(run5Criteria, run5Requirements), []);
    assert.deepEqual(acceptanceContractIssues({ ACCEPTANCE_CRITERIA: ["formats a ratio as a percentage string"], TEST_REQUIREMENTS: ["returns 50%"], ALLOWED_SCOPE: [] }, isTest), [], "work orders without IDs stay LEGACY");
    assert.equal(acceptanceMode({ ACCEPTANCE_CRITERIA: ["formats a ratio"], TEST_REQUIREMENTS: ["returns 50%"] }), "LEGACY");
  });

  it("fails closed on missing, duplicate, conflicting, malformed or misaligned evidence", () => {
    const one = (title: string, body: string) => titled([[title, body], ['AC-02 formatDuration(950) returns "950ms"', 'assert.equal(formatDuration(950), "950ms");'], ['AC-03 formatDuration(65000) returns "1m 05s"', 'assert.equal(formatDuration(65000), "1m 05s");']]);
    const codeOf = (source: string | undefined, passing = alignedPassing) => evidenceFor(source, passing).behavioral[0]?.code;
    assert.equal(evidenceFor(undefined, alignedPassing).passed, false, "an unreadable changed test file fails");
    assert.equal(codeOf(one(alignedPassing[0]!, "const value = formatDuration(65000);")), "NO_ASSERTION");
    assert.equal(codeOf(aligned.replace(alignedPassing[0]!, "AC-01 another determinism test")), "TITLE_MISMATCH");
    const duplicated = titled([[alignedPassing[0]!, "assert.ok(true);"], [alignedPassing[0]!, "assert.ok(true);"], ['AC-02 formatDuration(950) returns "950ms"', 'assert.equal(formatDuration(950), "950ms");'], ['AC-03 formatDuration(65000) returns "1m 05s"', 'assert.equal(formatDuration(65000), "1m 05s");']]);
    assert.equal(codeOf(duplicated), "DUPLICATE_SOURCE_TEST");
    assert.equal(codeOf(aligned, ["AC-01 formatDuration is deterministic", "AC-01 again", ...alignedPassing.slice(1)]), "NAMED_TEST_UNMATCHED");
    assert.equal(evidenceFor(aligned, alignedPassing.map((title) => title.replace("AC-01 ", "formatDuration AC-01 "))).passed, false);
    assert.deepEqual(matchTestRequirements(["AC-01 x"], [{ passing: ["formatDuration AC-01 x"], failing: [] }]).matches.map((match) => match.code), ["MISPLACED_TEST_ID"]);
    assert.deepEqual(matchTestRequirements(["AC-01 x"], [{ passing: ["AC-01 x ac-02"], failing: [] }]).matches.map((match) => match.code), ["MULTIPLE_TEST_IDS"]);
    assert.deepEqual(matchTestRequirements(["AC-01 x"], [{ passing: ["AC-01 x"], failing: ["AC-02 AC-01 y"] }]).matches.map((match) => match.code), ["FAILING"]);
    assert.equal(titleIdentity("AC-01 AC-010 x").kind, "MULTIPLE");
    assert.equal(requirementIdentity("AC-01 AC-02 x").kind, "MALFORMED_ID");
    assert.equal(requirementIdentity("formats AC-01 x").kind, "MALFORMED_ID");
  });

  it("reads literal titles, bodies and assertions from test source, ignoring strings and comments", () => {
    const source = [
      "// it(\"AC-09 commented out\", () => { assert.ok(true); });",
      'const label = "it(\'AC-08 inside a string\', () => {})";',
      'test(\'AC-01 single quotes \\u0041 and \\"escapes\\"\', () => {',
      '  assert.deepEqual(parse("1m 05s"), { minutes: 1 }); // "ignored"',
      "  expect(value).toBe(42);",
      "});",
    ].join("\n");
    const cases = extractTestCases("tests/x.test.ts", source);
    assert.equal(cases.length, 1);
    assert.equal(cases[0]?.title, 'AC-01 single quotes A and "escapes"');
    assert.deepEqual(cases[0]?.assertions.map((item) => item.method), ["deepEqual", "expect"]);
    assert.ok(cases[0]?.assertions[0]?.literals.some((literal) => literal.kind === "string" && literal.value === "1m 05s"));
    assert.ok(cases[0]?.assertions[1]?.literals.some((literal) => literal.kind === "number" && literal.value === 42));
    assert.deepEqual(extractTestCases("tests/run5.test.ts", run5Source).map((item) => item.title), run5Passing.slice(0, 4));
  });
});

describe("h2c REM-009 canonical acceptance contract", () => {
  const run5Criteria = [
    "AC-01 formatDuration is deterministic for identical input",
    'AC-02 formatDuration(950) returns "950ms"',
    'AC-03 formatDuration(65000) returns "1m 05s"',
    "Create packages/ui/src/duration-format.ts",
    "Create tests/duration-format.test.ts",
    "Do not modify existing implementation files",
  ];
  const run5Requirements = ["AC-01 deterministic duration formatting", 'AC-02 formatDuration(950) returns "950ms"', 'AC-03 formatDuration(65000) returns "1m 05s"'];
  const run5Draft: WorkOrderDraft = {
    goal: "Create a deterministic formatDuration(ms) helper for BUNTY.",
    requester: "USR-SHASHANK001" as BuntyId<"USR">,
    projectId: "PRJ-PHASE1000" as BuntyId<"PRJ">,
    acceptanceCriteria: run5Criteria,
    allowedScope: ["packages/ui/src/duration-format.ts", "tests/duration-format.test.ts"],
    prohibitedScope: [".env", "package.json"],
    maxFiles: 2,
    maxRepairAttempts: 1,
    testRequirements: run5Requirements,
    modelBudget: { maxModelCalls: 1 },
    createdAt: "2026-10-08T00:22:55.272Z",
  };
  const run5Order = createWorkOrder(run5Draft);
  const noContext = { FILES_SELECTED: [] } as unknown as Parameters<typeof executorGoalFor>[1];
  const classification = classifyEngineeringMission(run5Order.GOAL);
  const contract = canonicalAcceptanceFor(run5Order)!;
  const tenantId = "ORG-SELFDEVTENANT" as BuntyId<"ORG">;
  const principal: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER" as BuntyId<"USR">, sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId, projectIds: ["PRJ-FIXTURECLEAN0"] } };
  const executorInput = (goal: string, acceptance: CanonicalAcceptanceContract) => {
    const runId = "RUN-REM009CONTRACT0" as BuntyId<"RUN">;
    const projectId = "PRJ-FIXTURECLEAN0" as BuntyId<"PRJ">;
    return { principal, projectId, runId, traceId: "TRACE-REM009CONTRACT0" as BuntyId<"TRACE">, approval: { id: "APP-REM009CONTRACT0" as BuntyId<"APP">, state: "GRANTED" as const, actionClass: "REVERSIBLE_WRITE" as const, scope: projectId, projectId, runId }, goal, restrictions: [], root: repoRoot, acceptance };
  };

  it("keeps BUNTY AC-01/02/03 as executor AC-01/02/03 with exact descriptions and order, and never makes the goal a criterion", () => {
    assert.equal(run5Order.WORK_ID, "WORK-19817FDC23BEE0A168");
    assert.deepEqual(contract, {
      criteria: [
        { id: "AC-01", description: "formatDuration is deterministic for identical input", testRequirement: "AC-01 deterministic duration formatting" },
        { id: "AC-02", description: 'formatDuration(950) returns "950ms"', testRequirement: 'AC-02 formatDuration(950) returns "950ms"' },
        { id: "AC-03", description: 'formatDuration(65000) returns "1m 05s"', testRequirement: 'AC-03 formatDuration(65000) returns "1m 05s"' },
      ],
      scope: run5Criteria.slice(3),
    });
    assert.deepEqual(canonicalAcceptanceIssues(contract), []);
    const derived = canonicalAcceptanceCriteria(contract, classification).criteria;
    assert.deepEqual(derived.map((item) => [item.id, item.verification, item.description]), [
      ["AC-01", "NAMED_TEST", "formatDuration is deterministic for identical input"],
      ["AC-02", "NAMED_TEST", 'formatDuration(950) returns "950ms"'],
      ["AC-03", "NAMED_TEST", 'formatDuration(65000) returns "1m 05s"'],
      [regressionCriterionId, "FULL_REGRESSION", "No existing behaviour regresses: the full regression suite passes with no patch-induced failures."],
    ]);
    assert.ok(!derived.some((item) => item.id === "AC-04"), "no AC id is invented");
    assert.ok(!derived.some((item) => /formatDuration\(ms\) helper/.test(item.description)), "the goal sentence is never a criterion");
    assert.ok(!derived.some((item) => /^Create |^Do not modify/.test(item.description)), "scope criteria never become test requirements");
    assert.deepEqual(derived.filter((item) => item.verification === "NAMED_TEST").map((item) => item.id), run5Order.TEST_REQUIREMENTS.map((item) => item.split(" ")[0]), "behavioural criteria stay linked to their canonical test requirements");
  });

  it("makes Run 5's double numbering impossible: the handoff goal carries no criteria list, while the legacy derivation still shows the historical shift", () => {
    const handoff = executorGoalFor(run5Order, noContext);
    assert.equal(handoff.goal, run5Order.GOAL, "the goal stays descriptive context only");
    assert.deepEqual(handoff.acceptance, contract);
    assert.equal(classification.flow, "BOUNDED_CHANGE");
    assert.equal(classification.clarification, undefined);
    const run5Goal = [run5Order.GOAL, "", "Acceptance criteria:", ...run5Criteria.map((item, position) => `${position + 1}. ${item}`)].join("\n");
    const legacy = deriveAcceptanceCriteria(run5Goal, classifyEngineeringMission(run5Goal)).criteria;
    assert.equal(legacy[0]?.id, "AC-01");
    assert.match(legacy[0]?.description ?? "", /formatDuration\(ms\) helper/, "historical defect: the goal sentence became AC-01");
    assert.notEqual(legacy.find((item) => /AC-01 formatDuration is deterministic/.test(item.description))?.id, "AC-01", "historical defect: BUNTY AC-01 was renumbered");
  });

  it("refuses malformed, duplicate, reordered, aliased, unknown or out-of-bounds contracts", () => {
    const base = contract.criteria;
    const issuesFor = (criteria: readonly CanonicalAcceptanceCriterion[], scope: readonly string[] = contract.scope) => canonicalAcceptanceIssues({ criteria, scope });
    const refused = (criteria: readonly CanonicalAcceptanceCriterion[], pattern: RegExp, scope?: readonly string[]) => {
      const issues = issuesFor(criteria, scope);
      assert.ok(issues.some((issue) => pattern.test(issue)), `${JSON.stringify(criteria)} -> ${issues.join(" | ")}`);
      assert.throws(() => canonicalAcceptanceCriteria({ criteria, scope: scope ?? contract.scope }, classification), (error: unknown) => error instanceof AcceptanceContractError && error.code === "ACCEPTANCE_CONTRACT_INVALID");
    };
    refused([], /No canonical acceptance criterion/);
    for (const id of ["AC-1", "ac-01", "AC-01:", "AC_01", "AC-0001", " AC-01", ""]) refused([{ ...base[0]!, id }, ...base.slice(1)], /id must match AC-NN exactly/);
    refused([base[0]!, base[0]!, base[2]!], /duplicate id/);
    refused([base[1]!, base[0]!, base[2]!], /strictly ascending/);
    refused([base[0]!, { ...base[1]!, description: "AC-01 formatDuration(950) returns 950ms" }, base[2]!], /description carries an acceptance id/);
    refused([{ ...base[0]!, description: "  " }, ...base.slice(1)], /description is empty/);
    refused([{ ...base[0]!, testRequirement: "AC-02 deterministic duration formatting" }, ...base.slice(1)], /test requirement must start with "AC-01 "/);
    refused([{ ...base[0]!, testRequirement: "AC-01 AC-02 deterministic" }, ...base.slice(1)], /second acceptance id/);
    refused([{ ...base[0]!, testRequirement: "AC-01" }, ...base.slice(1)], /test requirement must start/);
    refused(Array.from({ length: 7 }, (_, index) => ({ id: `AC-0${index + 1}`, description: `behaviour number ${index + 1}` })), /exceed the bounded-mission limit/);
    refused(base, /carries an acceptance id; scope criteria are not test requirements/, ["Create AC-04 tests/x.test.ts"]);
    assert.deepEqual(issuesFor([base[0]!, base[2]!]), [], "gaps are allowed; only order and uniqueness are enforced");
  });

  it("fails closed in the executor before any workspace or model call, including on a bug-fix-classified goal", async () => {
    const cases: [string, CanonicalAcceptanceContract, RegExp][] = [
      [run5Order.GOAL, { criteria: [contract.criteria[1]!, contract.criteria[0]!], scope: [] }, /strictly ascending/],
      [run5Order.GOAL, { criteria: [contract.criteria[0]!, contract.criteria[0]!], scope: [] }, /duplicate id/],
      ["Fix the crash in formatDuration: it throws a TypeError when the input is negative.", contract, /apply only to bounded-change missions/],
    ];
    for (const [goal, acceptance, pattern] of cases) {
      const model = new ScriptedModelAdapter(["{}"]);
      await assert.rejects(runEngineeringMission(executorInput(goal, acceptance), { model, writeEvidenceFile: false, missionHistory: "RECORD_ONLY" }), (error: unknown) => error instanceof AcceptanceContractError && error.issues.some((issue) => pattern.test(issue)));
      assert.equal(model.requests.length, 0);
    }
    assert.equal(classifyEngineeringMission(cases[2]![0]).flow, "BUG_FIX");
  });

  it("leaves legacy Work Orders and callers unchanged", () => {
    const legacyOrder = createWorkOrder({ ...run5Draft, acceptanceCriteria: ["formatDuration is deterministic", "formats 950 as 950ms"], testRequirements: ["deterministic", "950ms"] });
    assert.equal(acceptanceMode(legacyOrder), "LEGACY");
    assert.equal(canonicalAcceptanceFor(legacyOrder), undefined);
    const handoff = executorGoalFor(legacyOrder, noContext);
    assert.equal(handoff.acceptance, undefined);
    assert.equal(handoff.goal, [legacyOrder.GOAL, "", "Acceptance criteria:", "1. formatDuration is deterministic", "2. formats 950 as 950ms"].join("\n"));
    assert.ok(handoff.restrictions.includes("Test names must include: deterministic; 950ms"));
    const legacy = deriveAcceptanceCriteria(handoff.goal, classifyEngineeringMission(handoff.goal)).criteria;
    assert.ok(legacy.every((item) => /^AC-\d{2}$/.test(item.id)), "legacy callers keep goal-derived AC-NN ids");
    assert.equal(legacy.at(-1)?.verification, "FULL_REGRESSION");
  });
});

describe("h2c BSD-012 Run 4 named-test identity", () => {
  const run4Required = [
    "AC-01 formatDuration is a deterministic helper returning the same output for the same input",
    'AC-02 formatDuration(950) returns "950ms"',
    'AC-03 formatDuration(65000) returns "1m 05s"',
  ];
  const run4Passing = [
    "AC-01 formatDuration is a deterministic function returning identical output for identical input",
    'AC-02 formatDuration(950) returns "950ms"',
    'AC-03 formatDuration(65000) returns "1m 05s"',
  ];
  const codes = (required: readonly string[], runs: readonly TestRunNames[]) => matchTestRequirements(required, runs).matches.map((match) => match.code);

  it("reproduces Run 4: the full-title rule missed the reworded AC-01, the ID rule matches it deterministically", () => {
    const fullTitleRule = run4Required.filter((name) => !run4Passing.some((passing) => passing.toLowerCase().includes(name.toLowerCase())));
    assert.deepEqual(fullTitleRule, [run4Required[0]], "Run 4 failed NAMED_TESTS on AC-01 only");
    const runs = [{ passing: run4Passing, failing: [] }, { passing: ["formatDuration", ...run4Passing], failing: [] }];
    const matching = matchTestRequirements(run4Required, runs);
    assert.deepEqual(matching.missing, []);
    assert.deepEqual(matching.satisfied, run4Required);
    assert.deepEqual(matching.matches.map((match) => [match.id, match.mode, match.test]), run4Passing.map((test, index) => [`AC-0${index + 1}`, "ID", test]));
    assert.deepEqual(matchTestRequirements(run4Required, runs), matching);
  });

  it("rejects a test that lacks the required ID, even with the exact English title", () => {
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: ["formatDuration is a deterministic helper returning the same output for the same input", "AC-1 formatDuration is a deterministic helper", "ac-01 formatDuration", "AC-01x formatDuration"], failing: [] }]), ["MISSING_ID"]);
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: ["AC-01: formatDuration"], failing: [] }]), ["MISPLACED_TEST_ID"]);
    assert.equal(testIdOf("AC-01: formatDuration"), undefined);
    assert.equal(testIdOf("x AC-01 formatDuration"), undefined);
  });

  it("rejects duplicate test IDs and duplicate requirement IDs, but counts one test seen by two runs once", () => {
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [run4Passing[0]!, "AC-01 another test"], failing: [] }]), ["DUPLICATE_TEST_ID"]);
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [run4Passing[0]!], failing: [] }, { passing: ["AC-01 another test"], failing: [] }]), ["DUPLICATE_TEST_ID"]);
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [run4Passing[0]!, run4Passing[0]!], failing: [] }]), ["DUPLICATE_TEST_ID"]);
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [run4Passing[0]!], failing: [] }, { passing: [run4Passing[0]!], failing: [] }]), ["MATCHED"]);
    assert.deepEqual(codes(["AC-01 first", "AC-01 second"], [{ passing: ["AC-01 first"], failing: [] }]), ["DUPLICATE_REQUIREMENT_ID", "DUPLICATE_REQUIREMENT_ID"]);
  });

  it("rejects malformed requirement IDs at match time and at work-order validation", () => {
    const malformed = ["AC-1 one digit", "ac-01 lower case", "AC01 no hyphen", "AC_01 underscore", "AC-0001 four digits", "AC-01x suffix", "AC-01: colon"];
    assert.deepEqual(codes(malformed, [{ passing: malformed, failing: [] }]), malformed.map(() => "MALFORMED_ID"));
    for (const entry of malformed) assert.equal(requirementIdentity(entry).kind, "MALFORMED_ID", entry);
    assert.deepEqual(requirementIdIssues(run4Required), []);
    assert.equal(requirementIdIssues(["AC-01 a", "AC-01 b", "AC-1 c"]).length, 2);
    const draft = (testRequirements: string[]): WorkOrderDraft => ({ goal: "Add a formatDuration helper that formats milliseconds as a duration string.", requester: "USR-HUMANREQUESTER", projectId: "PRJ-FIXTURECLEAN0", acceptanceCriteria: testRequirements, allowedScope: ["src/format.js", "test/format-percent.test.js"], maxFiles: 2, testRequirements, createdAt: new Date().toISOString() });
    const issuesOf = (testRequirements: string[]) => validateWorkOrder(createWorkOrder(draft(testRequirements))).issues;
    assert.ok(issuesOf(["AC-1 formatDuration"]).some((issue) => /malformed ID/.test(issue)));
    assert.ok(issuesOf(["AC-01 a", "AC-01 b"]).some((issue) => /AC-01 2 times/.test(issue)));
    assert.deepEqual(issuesOf(run4Required), []);
  });

  it("never lets a prefix collision such as AC-010 satisfy AC-01", () => {
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: ["AC-010 formatDuration is a deterministic helper returning the same output for the same input"], failing: [] }]), ["MISSING_ID"]);
    assert.deepEqual(codes(["AC-010 tenth"], [{ passing: ["AC-01 tenth"], failing: [] }]), ["MISSING_ID"]);
    assert.deepEqual(codes(["AC-01 first", "AC-010 tenth"], [{ passing: ["AC-01 first", "AC-010 tenth"], failing: [] }]), ["MATCHED", "MATCHED"]);
  });

  it("rejects a requirement when any test carrying its ID fails, even if another run passed it", () => {
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [], failing: [run4Passing[0]!] }]), ["FAILING"]);
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [run4Passing[0]!], failing: [] }, { passing: [], failing: [run4Passing[0]!] }]), ["FAILING"]);
    assert.deepEqual(codes(run4Required.slice(0, 1), [{ passing: [run4Passing[0]!], failing: ["AC-010 unrelated"] }]), ["MATCHED"]);
  });

  it("keeps the exact-string rule for requirements without an ID", () => {
    const matching = matchTestRequirements(["formats a ratio as a percentage string", "returns 50%", "not present"], [{ passing: ["AC-01 formats a ratio as a percentage string", "AC-02 formatPercent of one half returns 50%"], failing: [] }]);
    assert.deepEqual(matching.satisfied, ["formats a ratio as a percentage string", "returns 50%"]);
    assert.deepEqual(matching.matches.map((match) => [match.mode, match.code]), [["EXACT_STRING", "MATCHED"], ["EXACT_STRING", "MATCHED"], ["EXACT_STRING", "NOT_FOUND"]]);
    assert.match(describeUnmatched(matching), /^not present \[NOT_FOUND/);
  });
});

describe("h2c REM-010A acceptance-test evidence scope (final certification attempt 1)", () => {
  const behavioural = ['AC-01 formatFileCount(0) returns "0 files"', 'AC-02 formatFileCount(1) returns "1 file"', 'AC-03 formatFileCount(2) returns "2 files"'];
  const acceptancePath = "test/file-count-format.test.js";
  const regressionPath = "test/regression-diagnostics.test.js";
  /** The exact h2c regression titles that contaminated WORK-179DFE6DBCC3695971. */
  const certificationContaminants = [
    "keeps BUNTY AC-01/02/03 as executor AC-01/02/03 with exact descriptions and order, and never makes the goal a criterion",
    "reproduces Run 5: the leading-ID rule bound AC-02 to the determinism test, and the corrected verifier rejects every shifted title",
  ];
  const contaminants = [
    ...certificationContaminants,
    "never lets a prefix collision such as AC-010 satisfy AC-01",
    "AC-02 AC-01 formatDuration is deterministic for identical input",
    "AC-01 formatPrice formats whole dollars",
    'AC-03 formatFileCount(2) returns "2 files"',
    "formatPrice formats whole dollars",
  ];
  const testSource = (cases: readonly [string, string][]) => ['import assert from "node:assert/strict";', 'import { test } from "node:test";', 'import { formatFileCount } from "../src/file-count.js";', "", ...cases.flatMap(([title, body]) => [`test(${JSON.stringify(title)}, () => {`, `  ${body}`, "});", ""])].join("\n");
  const alignedCases: [string, string][] = [
    [behavioural[0]!, 'assert.equal(formatFileCount(0), "0 files");'],
    [behavioural[1]!, 'assert.equal(formatFileCount(1), "1 file");'],
    [behavioural[2]!, 'assert.equal(formatFileCount(2), "2 files");'],
  ];
  const regressionSource = ['import assert from "node:assert/strict";', 'import { test } from "node:test";', "", ...contaminants.flatMap((title) => [`test(${JSON.stringify(title)}, () => {`, "  assert.ok(true);", "});", ""])].join("\n");
  const tap = (passing: readonly string[], failing: readonly string[] = []) => [...passing.map((title, index) => `ok ${index + 1} - ${title}`), ...failing.map((title, index) => `not ok ${passing.length + index + 1} - ${title}`), `# tests ${passing.length + failing.length}`, `# pass ${passing.length}`, `# fail ${failing.length}`, ""].join("\n");
  const structuredOrder = (requirements: readonly string[] = behavioural) =>
    createWorkOrder({
      goal: "Add a formatFileCount helper that pluralises a file count.",
      requester: "USR-HUMANREQUESTER",
      projectId: "PRJ-FIXTURECLEAN0",
      acceptanceCriteria: [...behavioural, `Create ${acceptancePath}`],
      allowedScope: ["src/file-count.js", acceptancePath],
      maxFiles: 2,
      testRequirements: [...requirements],
      createdAt: "2026-10-08T03:00:00.000Z",
    });

  interface Scenario {
    readonly acceptanceCases?: readonly [string, string][];
    readonly acceptanceTitles?: readonly string[];
    readonly acceptanceContent?: string;
    readonly regressionTitles?: readonly string[];
    readonly regressionFailing?: readonly string[];
    readonly includeAcceptanceFile?: boolean;
    readonly extraChanged?: readonly { path: string; status: "A" | "M"; content: string }[];
    readonly staged?: boolean;
    readonly order?: ReturnType<typeof structuredOrder>;
  }

  async function verify(scenario: Scenario = {}) {
    const repo = await tempRepo({ "package.json": JSON.stringify({ name: "x", type: "module" }), "src/format.js": "export const x = 1;\n", [regressionPath]: regressionSource });
    const includeAcceptance = scenario.includeAcceptanceFile ?? true;
    const cases = scenario.acceptanceCases ?? alignedCases;
    const acceptanceTitles = scenario.acceptanceTitles ?? cases.map(([title]) => title);
    writeFileSync(join(repo.root, "src", "file-count.js"), 'export function formatFileCount(count) {\n  return `${count} ${count === 1 ? "file" : "files"}`;\n}\n', "utf8");
    if (includeAcceptance) writeFileSync(join(repo.root, acceptancePath), scenario.acceptanceContent ?? testSource(cases), "utf8");
    for (const file of scenario.extraChanged ?? []) writeFileSync(join(repo.root, file.path), file.content, "utf8");
    const commands: string[][] = [];
    const extraTitles = (path: string) => {
      const extra = scenario.extraChanged?.find((file) => file.path === path);
      return extra ? extractTestCases(extra.path, extra.content).flatMap((item) => (item.title ? [item.title] : [])) : undefined;
    };
    const sandbox: TestSandbox = {
      isolation: "LOCAL_PROCESS",
      run: async (_workspace, command): Promise<SandboxRunResult> => {
        commands.push([...command]);
        const failing = scenario.regressionFailing ?? [];
        const regressionPassing = (scenario.regressionTitles ?? contaminants).filter((title) => !failing.includes(title));
        const targets = command.filter((part) => part.endsWith(".test.js"));
        const titlesFor = (target: string) => extraTitles(target) ?? (target === acceptancePath ? acceptanceTitles : regressionPassing);
        const stdout = targets.length > 0 ? tap(targets.flatMap(titlesFor), targets.includes(regressionPath) && !extraTitles(regressionPath) ? failing : []) : tap([...regressionPassing, ...(includeAcceptance ? acceptanceTitles : []), ...(scenario.extraChanged ?? []).flatMap((file) => (file.path === regressionPath ? [] : extraTitles(file.path) ?? []))], failing);
        return { exitCode: stdout.includes("not ok") ? 1 : 0, timedOut: false, stdout, stderr: "", durationMs: 1, isolation: "LOCAL_PROCESS" };
      },
    };
    const project = fixture();
    const filesChanged = [{ path: "src/file-count.js", status: "A" as const }, ...(includeAcceptance ? [{ path: acceptancePath, status: "A" as const }] : []), ...(scenario.extraChanged ?? []).map(({ path, status }) => ({ path, status }))].map((file) => ({ ...file, added: 5, removed: 0 }));
    const order = scenario.order ?? structuredOrder();
    const changePackage = { PATCH_ID: "PATCH-REM010ASCOPE0001" as BuntyId<"PATCH">, WORK_ID: order.WORK_ID, BASE_REVISION: repo.base, BRANCH: "test", FILES_CHANGED: filesChanged, LINES_ADDED: 10, LINES_REMOVED: 0, patchSha256: "0".repeat(64) };
    const manifest = fileListManifest(project, [regressionPath]);
    const attestation = { attestationId: "ATTEST-REM010ASCOPE", bodySha256: "a".repeat(64), revision: repo.base, manifestSha256: manifest.sha256, status: "PASS", shards: [{ source: regressionPath, tests: contaminants.length }], totals: { tests: contaminants.length, pass: contaminants.length, fail: 0 } } as unknown as BaselineAttestation;
    try {
      const result = await verifyChangePackage({ worktree: repo.root, project, order, changePackage, sandbox, ...(scenario.staged ? { staged: { attestation, manifest } } : {}) });
      const check = (name: string) => result.checks.find((item) => item.name === name);
      return { result, check, commands };
    } finally {
      repo.cleanup();
    }
  }

  it("reproduces attempt 1: matching against every run lets regression titles contaminate AC-01 and AC-02", () => {
    const acceptanceRun = { passing: behavioural, failing: [] };
    const regressionRun = { passing: certificationContaminants, failing: [] };
    assert.deepEqual(matchTestRequirements(behavioural, [acceptanceRun, regressionRun]).matches.map((match) => match.code), ["MULTIPLE_TEST_IDS", "MISPLACED_TEST_ID", "MATCHED"]);
    assert.deepEqual(matchTestRequirements(behavioural, [acceptanceRun]).matches.map((match) => match.code), ["MATCHED", "MATCHED", "MATCHED"]);
  });

  it("binds AC-01/02/03 only to the work order's own test file and ignores regression titles carrying AC IDs", async () => {
    const { result, check, commands } = await verify();
    assert.equal(check("TEST")?.status, "PASS");
    assert.ok(commands.some((command) => command.at(-1) === "--test-reporter=tap"), "the full suite still ran");
    assert.equal(check("NAMED_TESTS")?.status, "PASS", check("NAMED_TESTS")?.detail);
    assert.equal(check("ACCEPTANCE_EVIDENCE")?.status, "PASS", check("ACCEPTANCE_EVIDENCE")?.detail);
    assert.deepEqual(result.namedTests.acceptanceScope, { mode: "PATCH_TEST_FILES", files: [acceptancePath] });
    assert.deepEqual(result.namedTests.matches?.map((match) => [match.id, match.code, match.test]), behavioural.map((title) => [title.slice(0, 5), "MATCHED", title]));
    assert.deepEqual(result.acceptance?.behavioral.map((item) => [item.id, item.code, item.testFile]), [["AC-01", "BOUND", acceptancePath], ["AC-02", "BOUND", acceptancePath], ["AC-03", "BOUND", acceptancePath]]);
    assert.equal(result.testIntegrity.passed, true);
    assert.equal(result.passed, true);
  });

  it("keeps the staged FULL_REGRESSION complete and independent while AC binding ignores its shards", async () => {
    const { result, check, commands } = await verify({ staged: true });
    assert.equal(check("FULL_REGRESSION")?.status, "PASS", check("FULL_REGRESSION")?.detail);
    assert.deepEqual(result.fullRegression?.shards.map((shard) => shard.source), [regressionPath, acceptancePath]);
    assert.deepEqual(result.fullRegression?.totals, { tests: contaminants.length + behavioural.length, pass: contaminants.length + behavioural.length, fail: 0 });
    assert.deepEqual(commands.filter((command) => command.at(-1) === regressionPath).length, 1);
    assert.equal(check("NAMED_TESTS")?.status, "PASS", check("NAMED_TESTS")?.detail);
    assert.equal(check("ACCEPTANCE_EVIDENCE")?.status, "PASS", check("ACCEPTANCE_EVIDENCE")?.detail);
    assert.equal(result.passed, true);
  });

  it("still fails closed on duplicate, misplaced, missing and mis-asserted tests inside the acceptance scope", async () => {
    const duplicate = await verify({ acceptanceCases: [...alignedCases, ["AC-01 formatFileCount of zero is plural", 'assert.equal(formatFileCount(0), "0 files");']] });
    assert.equal(duplicate.check("NAMED_TESTS")?.status, "FAIL");
    assert.deepEqual(duplicate.result.namedTests.matches?.map((match) => match.code), ["DUPLICATE_TEST_ID", "MATCHED", "MATCHED"]);
    assert.equal(duplicate.check("ACCEPTANCE_EVIDENCE")?.status, "FAIL");

    const misplaced = await verify({ acceptanceCases: [alignedCases[0]!, alignedCases[1]!, ['formatFileCount AC-03 formatFileCount(2) returns "2 files"', 'assert.equal(formatFileCount(2), "2 files");']] });
    assert.deepEqual(misplaced.result.namedTests.matches?.map((match) => match.code), ["MATCHED", "MATCHED", "MISPLACED_TEST_ID"]);
    assert.equal(misplaced.check("ACCEPTANCE_EVIDENCE")?.status, "FAIL");

    const missing = await verify({ acceptanceCases: alignedCases.slice(0, 2) });
    assert.deepEqual(missing.result.namedTests.matches?.map((match) => match.code), ["MATCHED", "MATCHED", "MISSING_ID"], "a regression title starting with AC-03 does not stand in for the missing acceptance test");
    assert.equal(missing.check("NAMED_TESTS")?.status, "FAIL");
    assert.match(missing.check("NAMED_TESTS")?.detail ?? "", /acceptance scope: test\/file-count-format\.test\.js/);

    const wrongObservable = await verify({ acceptanceCases: [alignedCases[0]!, [behavioural[1]!, 'assert.equal(formatFileCount(1), "2 files");'], alignedCases[2]!] });
    assert.equal(wrongObservable.check("NAMED_TESTS")?.status, "PASS");
    assert.deepEqual(wrongObservable.result.acceptance?.behavioral.map((item) => item.code), ["BOUND", "OBSERVABLE_NOT_ASSERTED", "BOUND"]);
    assert.equal(wrongObservable.result.passed, false);

    const noTestFile = await verify({ includeAcceptanceFile: false });
    assert.deepEqual(noTestFile.result.namedTests.acceptanceScope, { mode: "PATCH_TEST_FILES", files: [] });
    assert.deepEqual(noTestFile.result.namedTests.matches?.map((match) => match.code), ["MISSING_ID", "MISSING_ID", "MISSING_ID"]);
    assert.equal(noTestFile.result.passed, false);

    assert.deepEqual(matchTestRequirements(["AC-1 formatFileCount(0)"], [{ passing: ["AC-1 formatFileCount(0)"], failing: [] }]).matches.map((match) => match.code), ["MALFORMED_ID"]);
    assert.deepEqual(matchTestRequirements([behavioural[0]!], [{ passing: ['AC-010 formatFileCount(0) returns "0 files"'], failing: [] }]).matches.map((match) => match.code), ["MISSING_ID"]);
  });

  it("still fails on a regression failure and on a weakened existing test, independently of acceptance", async () => {
    const failing = await verify({ regressionFailing: ["formatPrice formats whole dollars"] });
    assert.equal(failing.check("TEST")?.status, "FAIL");
    assert.equal(failing.check("ACCEPTANCE_EVIDENCE")?.status, "PASS");
    assert.equal(failing.result.passed, false);

    const weakened = await verify({ extraChanged: [{ path: regressionPath, status: "M", content: ['import { test } from "node:test";', 'test("formatPrice formats whole dollars", () => {});', ""].join("\n") }] });
    assert.equal(weakened.result.testIntegrity.passed, false);
    assert.equal(weakened.result.passed, false);
  });

  it("leaves legacy work orders on the previous all-runs exact-string rule", async () => {
    const legacy = createWorkOrder({ goal: "Add a formatFileCount helper.", requester: "USR-HUMANREQUESTER", projectId: "PRJ-FIXTURECLEAN0", acceptanceCriteria: ["formatFileCount pluralises counts"], allowedScope: ["src/file-count.js", acceptancePath], maxFiles: 2, testRequirements: ["formatPrice formats whole dollars"], createdAt: "2026-10-08T03:00:00.000Z" });
    const { result, check } = await verify({ order: legacy, acceptanceCases: [["formatFileCount pluralises counts", 'assert.equal(formatFileCount(2), "2 files");']] });
    assert.equal(acceptanceMode(legacy), "LEGACY");
    assert.deepEqual(result.namedTests.acceptanceScope, { mode: "ALL_TEST_RUNS", files: [] });
    assert.equal(check("NAMED_TESTS")?.status, "PASS", check("NAMED_TESTS")?.detail);
    assert.equal(result.acceptance, undefined);
  });

  it("classifies the executor's REGRESSION criterion as internal FULL_REGRESSION metadata, never a BUNTY acceptance ID", async () => {
    assert.equal(regressionCriterionId, "REGRESSION");
    assert.deepEqual(acceptanceIdTokens("REGRESSION No existing behaviour regresses"), []);
    assert.equal(titleIdentity("REGRESSION No existing behaviour regresses").kind, "NONE");
    const order = structuredOrder();
    const contract = canonicalAcceptanceFor(order)!;
    const derived = canonicalAcceptanceCriteria(contract, classifyEngineeringMission(order.GOAL));
    assert.deepEqual(derived.criteria.map((criterion) => [criterion.id, criterion.verification]), [["AC-01", "NAMED_TEST"], ["AC-02", "NAMED_TEST"], ["AC-03", "NAMED_TEST"], ["REGRESSION", "FULL_REGRESSION"]]);
    const { result } = await verify();
    assert.deepEqual(result.acceptance?.behavioral.map((item) => item.id), ["AC-01", "AC-02", "AC-03"]);
    assert.ok(!order.TEST_REQUIREMENTS.some((requirement) => requirement.includes("REGRESSION")));
  });

  it("replays attempt 1 exactly: the BUNTY order and patch, a staged regression of every real shard, describe/it quoted titles", async () => {
    const helperPath = "packages/ui/src/file-count-format.ts";
    const certSource = "tests/file-count-format.test.ts";
    const certRunnable = "dist/tests/file-count-format.test.js";
    const order = createWorkOrder({
      goal: "Create a deterministic formatFileCount(count) helper for BUNTY.",
      requester: "USR-SHASHANK001",
      projectId: "PRJ-PHASE1000",
      acceptanceCriteria: [...behavioural, `Create ${helperPath}`, `Create ${certSource}`, "Do not modify existing implementation files"],
      allowedScope: [helperPath, certSource],
      prohibitedScope: [".env", "package.json"],
      maxFiles: 2,
      maxRepairAttempts: 1,
      testRequirements: behavioural,
      createdAt: "2026-10-08T02:45:06.730Z",
    });
    assert.equal(order.WORK_ID, "WORK-179DFE6DBCC3695971");
    const expected = ["0 files", "1 file", "2 files"];
    const certTest = ['import { describe, it } from "node:test";', 'import assert from "node:assert/strict";', 'import { formatFileCount } from "../packages/ui/src/file-count-format.js";', "", 'describe("formatFileCount", () => {', ...behavioural.flatMap((title, index) => [`  it(${JSON.stringify(title)}, () => {`, `    assert.equal(formatFileCount(${index}), ${JSON.stringify(expected[index])});`, "  });", ...(index < 2 ? [""] : [])]), "});", ""].join("\n");
    const certHelper = 'export function formatFileCount(count: number): string {\n  return `${count} ${count === 1 ? "file" : "files"}`;\n}\n';

    const packageText = readFileSync(join(repoRoot, "package.json"), "utf8");
    const manifest = parseBuntyTestManifest(packageText);
    const titlesOf = (source: string, content = readFileSync(join(repoRoot, source), "utf8")) => extractTestCases(source, content).flatMap((item) => (item.title ? [item.title] : []));
    const shardTitles = new Map(manifest.shards.map((shard) => [shard.runnable, titlesOf(shard.source)]));
    const certTitles = titlesOf(certSource, certTest);
    assert.deepEqual(certTitles, behavioural);
    const escape = (title: string) => title.replace(/\\/g, "\\\\").replace(/#/g, "\\#");
    const nestedTap = (suite: string, titles: readonly string[]) => [`# Subtest: ${suite}`, ...titles.flatMap((title, index) => [`    # Subtest: ${escape(title)}`, `    ok ${index + 1} - ${escape(title)}`]), `    1..${titles.length}`, `ok 1 - ${suite}`, "1..1", `# tests ${titles.length}`, `# pass ${titles.length}`, "# fail 0", ""].join("\n");
    const regressionRuns = [...shardTitles.values()].map((titles) => ({ passing: titles, failing: [] }));
    assert.ok(regressionRuns.some((run) => certificationContaminants.every((title) => run.passing.includes(title))), "the real h2c shard still carries the titles that contaminated attempt 1");

    const acceptanceRun = { passing: ["formatFileCount", ...certTitles], failing: [] };
    const allRuns = matchTestRequirements(behavioural, [acceptanceRun, ...regressionRuns]);
    assert.equal(allRuns.matches[0]?.code, "MULTIPLE_TEST_IDS");
    assert.notEqual(allRuns.matches[1]?.code, "MATCHED");
    assert.equal(allRuns.matches[2]?.code, "MATCHED");
    assert.ok(allRuns.matches[0]!.detail.includes(certificationContaminants[0]!));
    const ledgerDetail = `required tests not found as passing: ${behavioural[0]} [MULTIPLE_TEST_IDS: test title(s) carry AC-01 together with another acceptance ID: ${certificationContaminants[0]}; never lets a prefix collision such as AC-010 satisfy AC-01]; ${behavioural[1]} [MISPLACED_TEST_ID: test title(s) carry AC-02 but do not begin with it: ${certificationContaminants[1]}]`;
    const attempt1Titles = [...certificationContaminants, "never lets a prefix collision such as AC-010 satisfy AC-01"];
    assert.ok(attempt1Titles.every((title) => regressionRuns.some((run) => run.passing.includes(title))));
    assert.equal(`required tests not found as passing: ${describeUnmatched(matchTestRequirements(behavioural, [acceptanceRun, { passing: attempt1Titles, failing: [] }]))}`, ledgerDetail, "the attempt-1 ledger detail, byte for byte");

    const repo = await tempRepo({ "package.json": packageText });
    mkdirSync(join(repo.root, "packages", "ui", "src"), { recursive: true });
    mkdirSync(join(repo.root, "tests"), { recursive: true });
    writeFileSync(join(repo.root, helperPath), certHelper, "utf8");
    writeFileSync(join(repo.root, certSource), certTest, "utf8");
    const commands: string[][] = [];
    const sandbox: TestSandbox = {
      isolation: "LOCAL_PROCESS",
      run: async (_workspace, command): Promise<SandboxRunResult> => {
        commands.push([...command]);
        const target = command.at(-1) ?? "";
        const stdout = target === certRunnable ? nestedTap("formatFileCount", certTitles) : shardTitles.has(target) ? nestedTap(target, shardTitles.get(target)!) : "";
        return { exitCode: 0, timedOut: false, stdout, stderr: "", durationMs: 1, isolation: "LOCAL_PROCESS" };
      },
    };
    const shards = manifest.shards.map((shard) => ({ source: shard.source, tests: shardTitles.get(shard.runnable)!.length }));
    const total = shards.reduce((sum, shard) => sum + shard.tests, 0);
    const attestation = { attestationId: "ATTEST-REPLAYCERT1", bodySha256: "a".repeat(64), revision: repo.base, manifestSha256: manifest.sha256, status: "PASS", shards, totals: { tests: total, pass: total, fail: 0 } } as unknown as BaselineAttestation;
    const bunty = projects.find((item) => item.id === "PRJ-PHASE1000");
    assert.ok(bunty);
    const changePackage = { PATCH_ID: "PATCH-A8117B83BB85DA37EE" as BuntyId<"PATCH">, WORK_ID: order.WORK_ID as BuntyId<"WORK">, BASE_REVISION: repo.base, BRANCH: "replay", FILES_CHANGED: [helperPath, certSource].map((path) => ({ path, status: "A" as const, added: 3, removed: 0 })), LINES_ADDED: 20, LINES_REMOVED: 0, patchSha256: "0".repeat(64) };
    try {
      const result = await verifyChangePackage({ worktree: repo.root, project: bunty, order, changePackage, sandbox, staged: { attestation, manifest } });
      const status = Object.fromEntries(result.checks.map((check) => [check.name, check.status]));
      assert.deepEqual(status, { TYPECHECK: "PASS", FULL_REGRESSION: "PASS", SECURITY: "PASS", WEB_BUILD: "SKIPPED_NOT_APPLICABLE", LINT: "NOT_CONFIGURED", NAMED_TESTS: "PASS", ACCEPTANCE_EVIDENCE: "PASS" });
      assert.deepEqual(result.fullRegression?.shards.map((shard) => shard.source), [...manifest.shards.map((shard) => shard.source), certSource], "every attested shard ran, plus the new test file");
      assert.deepEqual(result.fullRegression?.newTests, [certSource]);
      assert.ok(commands.some((command) => command.join(" ") === `node --test ${certRunnable}`), "NAMED_TESTS ran only the patch's own test file");
      assert.deepEqual(result.namedTests.acceptanceScope, { mode: "PATCH_TEST_FILES", files: [certRunnable] });
      assert.deepEqual(result.namedTests.matches?.map((match) => [match.id, match.code, match.test]), behavioural.map((title) => [title.slice(0, 5), "MATCHED", title]));
      assert.deepEqual(result.acceptance?.behavioral.map((item) => [item.id, item.code, item.testFile, item.testTitle]), behavioural.map((title) => [title.slice(0, 5), "BOUND", certSource, title]));
      assert.deepEqual(result.acceptance?.scope.map((item) => item.met), [true, true, true]);
      assert.equal(result.passed, true);
    } finally {
      repo.cleanup();
    }
  });

  it("fails closed when a second changed test file, another order's ID, a suite-level ID, a skipped or renamed test, or regression-only titles try to supply acceptance evidence", async () => {
    const extraPath = "test/file-count-extra.test.js";
    const secondFile = await verify({ extraChanged: [{ path: extraPath, status: "A", content: testSource([alignedCases[0]!]) }] });
    assert.deepEqual(secondFile.result.namedTests.acceptanceScope, { mode: "PATCH_TEST_FILES", files: [acceptancePath, extraPath] });
    assert.deepEqual(secondFile.result.namedTests.matches?.map((match) => match.code), ["DUPLICATE_TEST_ID", "MATCHED", "MATCHED"]);
    assert.equal(secondFile.check("NAMED_TESTS")?.status, "FAIL");
    assert.equal(secondFile.check("ACCEPTANCE_EVIDENCE")?.status, "FAIL");
    assert.equal(secondFile.result.passed, false);

    const otherOrderSameId = await verify({ extraChanged: [{ path: extraPath, status: "A", content: testSource([["AC-01 formatPrice formats whole dollars", 'assert.equal(1, 1);']]) }] });
    assert.deepEqual(otherOrderSameId.result.namedTests.matches?.map((match) => match.code), ["DUPLICATE_TEST_ID", "MATCHED", "MATCHED"]);
    assert.equal(otherOrderSameId.result.passed, false);

    const otherOrderId = await verify({ extraChanged: [{ path: extraPath, status: "A", content: testSource([["AC-04 formatPrice formats whole dollars", 'assert.equal(1, 1);']]) }] });
    assert.equal(otherOrderId.check("NAMED_TESTS")?.status, "PASS");
    assert.equal(otherOrderId.check("ACCEPTANCE_EVIDENCE")?.status, "FAIL");
    assert.match(otherOrderId.check("ACCEPTANCE_EVIDENCE")?.detail ?? "", /carries AC-04, which is not a behavioural criterion of this work order/);
    assert.equal(otherOrderId.result.passed, false);

    const suiteContent = ['import assert from "node:assert/strict";', 'import { describe, it } from "node:test";', 'import { formatFileCount } from "../src/file-count.js";', "", 'describe("AC-01 formatFileCount", () => {', '  it("returns \\"0 files\\" for zero", () => {', '    assert.equal(formatFileCount(0), "0 files");', "  });", "});", "", ...alignedCases.slice(1).flatMap(([title, body]) => [`it(${JSON.stringify(title)}, () => {`, `  ${body}`, "});", ""])].join("\n");
    const suiteLevel = await verify({ acceptanceContent: suiteContent, acceptanceTitles: ['returns "0 files" for zero', "AC-01 formatFileCount", behavioural[1]!, behavioural[2]!] });
    assert.equal(suiteLevel.check("NAMED_TESTS")?.status, "PASS", "the suite title passes in TAP and carries AC-01");
    assert.deepEqual(suiteLevel.result.acceptance?.behavioral.map((item) => item.code), ["SOURCE_NOT_FOUND", "BOUND", "BOUND"]);
    assert.equal(suiteLevel.result.passed, false);

    const skipped = await verify({ acceptanceTitles: [behavioural[0]!, `${behavioural[1]!} # SKIP`, behavioural[2]!] });
    assert.deepEqual(skipped.result.namedTests.matches?.map((match) => match.code), ["MATCHED", "MISSING_ID", "MATCHED"]);
    assert.equal(skipped.result.passed, false);

    const renamed = await verify({ acceptanceTitles: [behavioural[0]!, behavioural[1]!, `${behavioural[2]!} (renamed at runtime)`] });
    assert.equal(renamed.check("NAMED_TESTS")?.status, "PASS");
    assert.deepEqual(renamed.result.acceptance?.behavioral.map((item) => item.code), ["BOUND", "BOUND", "TITLE_MISMATCH"]);
    assert.equal(renamed.result.passed, false);

    const regressionOnly = await verify({ includeAcceptanceFile: false, regressionTitles: [...behavioural, ...contaminants] });
    assert.deepEqual(regressionOnly.result.namedTests.matches?.map((match) => match.code), ["MISSING_ID", "MISSING_ID", "MISSING_ID"], "exact acceptance titles in the regression suite are not evidence for this patch");
    assert.equal(regressionOnly.result.passed, false);
    const partial = await verify({ acceptanceCases: [alignedCases[0]!], regressionTitles: [...behavioural, ...contaminants] });
    assert.deepEqual(partial.result.namedTests.matches?.map((match) => match.code), ["MATCHED", "MISSING_ID", "MISSING_ID"]);
    assert.equal(partial.result.passed, false);
  });
});
