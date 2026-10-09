import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  MAX_INPUT_MODEL_CALLS,
  SelfDevInputError,
  canonicalInputHash,
  detectShellMutation,
  draftFromInput,
  inputFromFlags,
  parseFlags,
  parseSelfDevInput,
  type SelfDevInput,
} from "../services/self-development/src/cli-input.js";
import { createWorkOrder } from "../services/self-development/src/work-order.js";
import { buildRepositoryIndex, type RepositoryIndex } from "../services/self-development/src/repo-index.js";
import { LocalProcessTestSandbox, PolicyViolation, engineeringProjects, removeRunWorktree, runGit } from "../services/engineering-executor/src/index.js";
import { PathEnforcingModelAdapter, approvedPathViolations, checkApprovedChangeSet, proposedPathsOf } from "../services/self-development/src/path-enforcement.js";
import { runWorkOrder } from "../services/self-development/src/orchestrator.js";
import { DEFAULT_CONTEXT_LIMITS, buildContextRecord, executorGoalFor } from "../services/self-development/src/context-builder.js";
import { readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import type { WorkOrderDraft } from "../services/self-development/src/work-order.js";

const repoRoot = process.cwd();

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(args, cwd);
  assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function writeFiles(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content, "utf8");
  }
}

async function tempRepo(files: Readonly<Record<string, string>>): Promise<{ root: string; base: string; cleanup: () => void }> {
  const root = mkdtempSync(join(tmpdir(), "bunty-h2b-"));
  await git(root, "init", "-q", "-b", "main");
  writeFiles(root, files);
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "base");
  return { root, base: await git(root, "rev-parse", "HEAD"), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const indexRepo: Record<string, string> = {
  "packages/contracts/src/ids.ts": "export type BuntyId = string;\n",
  "packages/ui/src/mission-control.ts": "export function missionControl(): string { return \"frozen\"; }\n",
  "packages/ui/src/record-presentation.ts": "import type { BuntyId } from \"../../contracts/src/ids.js\";\nexport function present(id: BuntyId): string { return id; }\n",
  "packages/ui/src/index.ts": "export * from \"./record-presentation.js\";\n",
  "tests/record-presentation.test.ts": "import { present } from \"../packages/ui/src/index.js\";\npresent(\"x\");\n",
  "docs/project/ui.md": "# UI presentation\nRecord presentation conventions.\n",
};

const semantic = (index: RepositoryIndex) => ({ files: index.files, modules: index.modules, testsBySource: index.testsBySource, docs: index.docs });

/** The approved BSD-012 input, exactly as the human wrote it. */
const approvedInput: SelfDevInput = {
  goal: "Add a formatDuration helper that renders elapsed milliseconds as a short human-readable duration such as 1m 05s.",
  project: "PRJ-PHASE1000",
  criteria: ["formatDuration(65000) returns 1m 05s", "formatDuration(950) returns 950ms"],
  scope: ["packages/ui/src/duration-format.ts", "tests/duration-format.test.ts"],
  tests: ["formatDuration renders minutes and seconds", "formatDuration renders milliseconds"],
  maxFiles: 2,
  maxRepairs: 2,
  risk: "LOW",
};

/** Values recorded in BSD-012 Run 1 (WORK-0301332F717D5A109C) after cmd.exe transport. */
const run1Corrupted = {
  goal: "^Add^ a^ formatDuration^ helper^ that^ renders^ elapsed^ milliseconds^ as^ a^ short^ human-readable^ duration^ such^ as^ 1m^ 05s.^",
  criteria: "^formatDuration^(65000^)^ returns^ 1m^ 05s^",
  tests: "^formatDuration^ renders^ minutes^ and^ seconds^",
};

describe("h2b REM-001 Windows CLI argument integrity", () => {
  it("carries structured JSON input through unchanged, including shell metacharacters and unicode", () => {
    const tricky: SelfDevInput = {
      ...approvedInput,
      goal: `Render "quoted" 'text' with ^ & | % ! < > ( ) and unicode — durée 1m 05s.`,
      criteria: ["a ^ b", "100% & done | ok", "(65000) → \"1m 05s\""],
      tests: ["name with ^caret", "!bang %PATH%"],
    };
    const received = parseSelfDevInput(JSON.stringify(tricky));
    assert.deepEqual(received, tricky);
    assert.equal(canonicalInputHash(received), canonicalInputHash(tricky));
    const order = createWorkOrder(draftFromInput(received, "USR-HUMANREQUESTER", "2026-10-07T00:00:00.000Z"));
    assert.equal(order.GOAL, tricky.goal);
    assert.deepEqual(order.ACCEPTANCE_CRITERIA, tricky.criteria);
    assert.deepEqual(order.ALLOWED_SCOPE, tricky.scope);
    assert.deepEqual(order.TEST_REQUIREMENTS, tricky.tests);
    assert.equal(parseSelfDevInput(`\uFEFF${JSON.stringify(approvedInput)}`).goal, approvedInput.goal, "a UTF-8 BOM is an encoding artefact, not content");
  });

  it("rejects malformed input files instead of guessing", () => {
    for (const [json, pattern] of [
      ["not json", /not valid JSON/],
      ["[]", /JSON object/],
      [JSON.stringify({ ...approvedInput, extra: 1 }), /unknown field/],
      [JSON.stringify({ ...approvedInput, criteria: "a|b" }), /criteria must be an array/],
      [JSON.stringify({ ...approvedInput, maxFiles: "2" }), /maxFiles must be an integer/],
      [JSON.stringify({ ...approvedInput, risk: "NONE" }), /risk must be/],
    ] as const) {
      assert.throws(() => parseSelfDevInput(json), (error: unknown) => error instanceof SelfDevInputError && error.code === "INPUT_INVALID" && pattern.test(error.message), json);
    }
  });

  it("detects the exact Run 1 corruption and refuses it rather than stripping carets", () => {
    for (const [key, value] of Object.entries(run1Corrupted)) assert.equal(detectShellMutation({ [key]: value }).length, 1, key);
    assert.deepEqual(detectShellMutation({ goal: approvedInput.goal, criteria: approvedInput.criteria.join("|"), tests: approvedInput.tests.join("|") }), []);
    assert.deepEqual(detectShellMutation({ goal: "Raise 2^10 to the expected power of two" }), [], "a caret that is not an escape signature is content");
    assert.throws(
      () => inputFromFlags({ goal: run1Corrupted.goal, scope: "packages/ui/src/duration-format.ts", tests: run1Corrupted.tests }),
      (error: unknown) => error instanceof SelfDevInputError && error.code === "SHELL_ARGUMENT_MUTATION",
    );
    const flags = parseFlags(["plan", "--goal", approvedInput.goal, "--dry-run", "--tests", approvedInput.tests.join("|")]);
    assert.deepEqual(flags, { goal: approvedInput.goal, "dry-run": "true", tests: approvedInput.tests.join("|") });
    assert.deepEqual(inputFromFlags(flags).tests, approvedInput.tests);
  });

  it("keeps the npm self-dev script free of the cmd.exe chain that corrupted Run 1", () => {
    const scripts = (JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    assert.equal(scripts["self-dev"], "node scripts/self-dev.mjs");
  });

  const npmCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  it("proves input before transport equals input received through the real npm and cmd.exe transport", { skip: process.platform !== "win32" || !existsSync(npmCli) ? "Windows cmd.exe transport only" : false }, () => {
    const dir = mkdtempSync(join(tmpdir(), "bunty-h2b-cli-"));
    try {
      const cli = join(repoRoot, "scripts", "self-dev.mjs").replaceAll("\\", "/");
      // Same shape as the Run 1 script ("npm run build && node scripts/self-dev.mjs"): a .cmd program first in a cmd.exe chain.
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "h2b-probe", version: "0.0.0", private: true, scripts: { probe: `npm --version && node "${cli}"` } }), "utf8");
      const npm = (args: readonly string[]) =>
        spawnSync(process.execPath, [npmCli, "run", "--silent", "probe", "--", "plan", "--dry-run", "--as", "USR-HUMANREQUESTER", ...args], {
          cwd: dir,
          encoding: "utf8",
          timeout: 120_000,
          windowsHide: true,
          env: { ...process.env, BUNTY_AUTH_MODE: "development" },
        });

      const viaFlags = npm(["--goal", approvedInput.goal, "--criteria", approvedInput.criteria.join("|"), "--scope", approvedInput.scope.join(","), "--tests", approvedInput.tests.join("|")]);
      assert.notEqual(viaFlags.status, 0, "mutated text arguments must not be accepted");
      assert.match(viaFlags.stderr, /SHELL_ARGUMENT_MUTATION/);
      assert.doesNotMatch(viaFlags.stdout, /INPUT_SHA256/);

      const inputFile = join(dir, "input.json");
      writeFileSync(inputFile, JSON.stringify(approvedInput), "utf8");
      const viaFile = npm(["--input", inputFile]);
      assert.equal(viaFile.status, 0, viaFile.stderr);
      const line = viaFile.stdout.split(/\r?\n/).find((item) => item.startsWith("{\"INPUT_SHA256\""));
      assert.ok(line, viaFile.stdout);
      const received = JSON.parse(line) as { INPUT_SHA256: string; input: SelfDevInput };
      assert.deepEqual(received.input, approvedInput);
      assert.equal(received.INPUT_SHA256, canonicalInputHash(approvedInput));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("h2b self-dev input model-call budget", () => {
  it("lets structured input lower MODEL_BUDGET.maxModelCalls but never raise it", () => {
    const orderFor = (input: SelfDevInput) => createWorkOrder(draftFromInput(input, "USR-HUMANREQUESTER", "2026-10-07T00:00:00.000Z"));
    const capped = parseSelfDevInput(JSON.stringify({ ...approvedInput, maxModelCalls: 2 }));
    assert.equal(capped.maxModelCalls, 2);
    assert.equal(orderFor(capped).MODEL_BUDGET.maxModelCalls, 2);
    assert.equal(orderFor(approvedInput).MODEL_BUDGET.maxModelCalls, MAX_INPUT_MODEL_CALLS, "the input ceiling equals the work-order default");
    assert.notEqual(canonicalInputHash(capped), canonicalInputHash(approvedInput));
    for (const bad of [0, -1, 1.5, MAX_INPUT_MODEL_CALLS + 1, "2"]) {
      assert.throws(() => parseSelfDevInput(JSON.stringify({ ...approvedInput, maxModelCalls: bad })), (error: unknown) => error instanceof SelfDevInputError && error.code === "INPUT_INVALID", String(bad));
    }
    assert.throws(() => draftFromInput({ ...approvedInput, maxModelCalls: 12 }, "USR-HUMANREQUESTER"), SelfDevInputError);
    assert.equal(inputFromFlags(parseFlags(["--goal", "g", "--criteria", "c", "--scope", "tests/a.test.ts", "--tests", "t", "--max-model-calls", "2"])).maxModelCalls, 2);
    assert.throws(() => inputFromFlags(parseFlags(["--goal", "g", "--max-model-calls", "7"])), SelfDevInputError);
  });
});

describe("h2b REM-002 worktree-safe repository index", () => {
  it("NORMAL_REPOSITORY: indexes a committed revision from Git with frozen files and barrel-imported tests", async () => {
    const repo = await tempRepo(indexRepo);
    try {
      const index = await buildRepositoryIndex(repo.root, "HEAD");
      assert.equal(index.source, "GIT");
      assert.equal(index.revision, repo.base);
      assert.equal(index.files.find((file) => file.path === "packages/ui/src/mission-control.ts")?.frozen, true);
      assert.ok(index.testsBySource["packages/ui/src/record-presentation.ts"]?.includes("tests/record-presentation.test.ts"));
      assert.deepEqual(await buildRepositoryIndex(repo.root, "HEAD", { allowWorkingTreeFallback: true }), index, "the fallback is never used when Git resolves");
    } finally {
      repo.cleanup();
    }
  });

  it("ISOLATED_WORKTREE: fails closed when Git metadata is unreachable and, only when allowed, indexes the worktree with Git parity", async () => {
    const repo = await tempRepo(indexRepo);
    const worktree = mkdtempSync(join(tmpdir(), "bunty-h2b-wt-"));
    try {
      rmSync(worktree, { recursive: true, force: true });
      await git(repo.root, "worktree", "add", "-q", "-b", "bunty/run-h2b", worktree, "HEAD");
      const healthy = await buildRepositoryIndex(worktree, "HEAD");
      assert.equal(healthy.source, "GIT");
      assert.deepEqual(semantic(healthy), semantic(await buildRepositoryIndex(repo.root, "HEAD")));

      // As mounted in the executor container: .git names a host gitdir that does not exist there.
      rmSync(join(worktree, ".git"), { force: true });
      writeFileSync(join(worktree, ".git"), "gitdir: C:/host-only/Bunty AI/.git/worktrees/RUN-SDUNREACHABLE0\n", "utf8");
      await assert.rejects(buildRepositoryIndex(worktree, "HEAD"), /cannot be resolved/, "governance indexing stays fail-closed");
      await assert.rejects(buildRepositoryIndex(worktree, repo.base, { allowWorkingTreeFallback: true }), /cannot be resolved/, "a named revision is never substituted by the working tree");

      const isolated = await buildRepositoryIndex(worktree, "HEAD", { allowWorkingTreeFallback: true });
      assert.equal(isolated.source, "WORKING_TREE");
      assert.equal(isolated.revision, "WORKING_TREE");
      assert.deepEqual(semantic(isolated), semantic(healthy), "same paths, kinds, imports, exports, frozen/protected flags, tests and docs as Git");

      const fakeKey = `sk-${"h2b".repeat(10)}`;
      writeFiles(worktree, { ".env": `OPENROUTER_API_KEY=${fakeKey}\n` });
      const withSecret = await buildRepositoryIndex(worktree, "HEAD", { allowWorkingTreeFallback: true });
      const secret = withSecret.files.find((file) => file.path === ".env");
      assert.equal(secret?.securitySensitive, true);
      assert.ok(!JSON.stringify(withSecret).includes(fakeKey), "secret content is never read into the index");
    } finally {
      rmSync(worktree, { recursive: true, force: true });
      await runGit(["worktree", "prune"], repo.root);
      repo.cleanup();
    }
  });
});

describe("h2b REM-003 hard approved-path enforcement", () => {
  const durationOrder = (overrides: Partial<WorkOrderDraft> = {}) =>
    createWorkOrder({ ...draftFromInput(approvedInput, "USR-HUMANREQUESTER", "2026-10-07T00:00:00.000Z"), ...overrides });

  it("allows exactly the approved paths and rejects similar names, extra files, traversal, protected and prohibited paths", () => {
    const order = durationOrder();
    assert.deepEqual(approvedPathViolations(order, ["packages/ui/src/duration-format.ts", "tests/duration-format.test.ts", "./tests/duration-format.test.ts"]), []);
    const codes = (paths: readonly string[]) => approvedPathViolations(order, paths).map((item) => `${item.code} ${item.path}`);
    assert.deepEqual(codes(["packages/ui/src/format-duration.ts", "tests/format-duration.test.ts"]), ["UNAPPROVED_PATH packages/ui/src/format-duration.ts", "UNAPPROVED_PATH tests/format-duration.test.ts"], "the BSD-012 Run 1 names are not approved");
    assert.deepEqual(codes(["packages/ui/src/duration-helpers.ts"]), ["UNAPPROVED_PATH packages/ui/src/duration-helpers.ts"], "an unexpected new file is not approved");
    for (const traversal of ["../outside.ts", "packages/ui/../../x.ts", "/etc/passwd", "C:/Windows/x.ts", "packages\\ui\\..\\..\\x.ts", ""]) {
      assert.deepEqual(approvedPathViolations(order, [traversal]).map((item) => item.code), ["PATH_TRAVERSAL"], traversal);
    }
    for (const protectedPath of ["packages/ui/src/mission-http.ts", ".env", "packages/security/src/auth.ts", "services/self-development/src/path-enforcement.ts", "tests/h2b-self-development-remediation.test.ts"]) {
      assert.deepEqual(approvedPathViolations(order, [protectedPath]).map((item) => item.code), ["PROTECTED_PATH"], protectedPath);
    }
    const directoryOrder = durationOrder({ allowedScope: ["tests/"], prohibitedScope: ["tests/private/"] });
    assert.deepEqual(approvedPathViolations(directoryOrder, ["tests/anything.test.ts"]), [], "a scope entry ending in / approves its directory");
    assert.deepEqual(approvedPathViolations(directoryOrder, ["tests/private/a.test.ts"]).map((item) => item.code), ["PROHIBITED_PATH"]);
  });

  it("rejects unapproved, renamed and deleted paths in a worktree change set", () => {
    const order = durationOrder();
    assert.equal(checkApprovedChangeSet(order, [{ status: "A", path: "packages/ui/src/duration-format.ts" }, { status: "M", path: "tests/duration-format.test.ts" }]).decision, "ALLOW");
    const cases = [
      [{ status: "A", path: "packages/ui/src/format-duration.ts" }, "UNAPPROVED_PATH"],
      [{ status: "A", path: "packages/ui/src/duration-helpers.ts" }, "UNAPPROVED_PATH"],
      [{ status: "R", from: "packages/ui/src/duration-format.ts", path: "packages/ui/src/format-duration.ts" }, "RENAME_NOT_PERMITTED"],
      [{ status: "R", from: "packages/ui/src/format-duration.ts", path: "packages/ui/src/duration-format.ts" }, "RENAME_NOT_PERMITTED"],
      [{ status: "D", path: "tests/duration-format.test.ts" }, "DELETE_NOT_PERMITTED"],
      [{ status: "M", path: "packages/ui/src/mission-http.ts" }, "PROTECTED_PATH"],
    ] as const;
    for (const [entry, code] of cases) {
      const result = checkApprovedChangeSet(order, [{ status: "A", path: "packages/ui/src/duration-format.ts" }, entry]);
      assert.equal(result.decision, "DENY", JSON.stringify(entry));
      assert.deepEqual(result.violations.map((item) => item.code), [code], JSON.stringify(entry));
    }
  });

  it("rejects a model proposal before the executor can apply it and returns compliant responses unchanged", async () => {
    const order = durationOrder();
    const proposal = (paths: readonly string[]) => JSON.stringify({ plan: { summary: "s" }, edits: [], newFiles: paths.map((path) => ({ path, content: "export {};\n", reason: "r" })) });
    assert.deepEqual(proposedPathsOf(`\`\`\`json\n${proposal(["a.ts"])}\n\`\`\``), ["a.ts"]);
    assert.equal(proposedPathsOf("not json"), undefined);

    const compliantText = proposal(["packages/ui/src/duration-format.ts", "tests/duration-format.test.ts"]);
    const compliant = new PathEnforcingModelAdapter(new ScriptedModelAdapter([compliantText, "plain text reply"]), order);
    const request = { system: "s", messages: [{ role: "user" as const, content: "u" }], maxTokens: 10, responseFormat: "json" as const };
    assert.equal((await compliant.complete(request)).text, compliantText, "compliant output is byte-for-byte unchanged");
    assert.equal((await compliant.complete(request)).text, "plain text reply", "unparseable output is left to the executor's own parser");
    assert.equal(compliant.rejected.length, 0);

    const guard = new PathEnforcingModelAdapter(new ScriptedModelAdapter([proposal(["packages/ui/src/format-duration.ts", "tests/format-duration.test.ts"])]), order);
    await assert.rejects(guard.complete(request), (error: unknown) => error instanceof PolicyViolation && error.code === "UNAPPROVED_PATH" && /duration-format\.ts/.test(error.message));
    assert.equal(guard.rejected.length, 1);
    assert.deepEqual(guard.rejected[0]?.proposedPaths, ["packages/ui/src/format-duration.ts", "tests/format-duration.test.ts"]);
    assert.equal(guard.rejected[0]?.inputTokens, 100, "usage of the rejected completion is kept for the budget");
  });

  const tenantId = "ORG-SELFDEVTENANT" as BuntyId<"ORG">;
  const requester: AuthenticatedPrincipal = { userId: "USR-HUMANREQUESTER", sessionId: "SES-HUMANREQUESTER" as BuntyId<"SES">, roles: ["DEVELOPER"], scope: { tenantId, projectIds: ["PRJ-FIXTURECLEAN0"] } };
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
  const scripted = (testPath: string) =>
    JSON.stringify({
      plan: {
        summary: "Add formatPercent next to formatPrice with focused tests.",
        currentBehavior: "src/format.js only exports formatPrice.",
        gap: "No helper turns a ratio into a percentage string.",
        gapKnown: true,
        tasks: [{ title: "Add helper", files: ["src/format.js"] }, { title: "Add tests", files: [testPath] }],
        expectedFiles: 2,
        expectedChangedLines: 16,
        criteriaCoverage: [{ id: "AC-01", test: "AC-01 formats a ratio as a percentage string" }, { id: "AC-02", test: "AC-02 formatPercent of one half returns 50%" }],
      },
      edits: [{ file: "src/format.js", search: anchor, replace: `${helper}${anchor}`, reason: "Scripted edit." }],
      newFiles: [{ path: testPath, content: testFile, reason: "Scripted test." }],
    });
  const fixtureOrder = (overrides: Partial<WorkOrderDraft> = {}) =>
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
  const deps = (responses: readonly string[]) => ({ model: new ScriptedModelAdapter([...responses]), sandbox: new LocalProcessTestSandbox(), writeEvidenceFile: false, missionHistory: "RECORD_ONLY" as const });
  async function cleanup(result: { order: { WORK_ID: BuntyId<"WORK"> }; runs: readonly { runId: BuntyId<"RUN"> }[] }) {
    const project = engineeringProjects(repoRoot).find((item) => item.id === "PRJ-FIXTURECLEAN0");
    assert.ok(project);
    for (const run of result.runs) await removeRunWorktree(project, run.runId, repoRoot);
    rmSync(join(repoRoot, "artifacts", "self-dev", result.order.WORK_ID), { recursive: true, force: true });
  }

  it("rejects an unapproved path before acceptance, records evidence, and repairs within budget to PROPOSED", async () => {
    const wrong = scripted("test/percent-format.test.js");
    const right = scripted("test/format-percent.test.js");
    const result = await runWorkOrder({ root: repoRoot, order: fixtureOrder(), requester, executorDeps: deps([wrong, right, right]), verificationSandbox: new LocalProcessTestSandbox() });
    try {
      assert.equal(result.order.STATUS, "PROPOSED", `${result.stopReason} ${JSON.stringify(result.review?.checks.filter((check) => !check.passed))}`);
      assert.equal(result.runs.length, 2);
      assert.equal(result.attempts.attempts[0]?.executorOutcome, "PATH_REJECTED");
      assert.deepEqual(result.changePackage?.FILES_CHANGED.map((file) => file.path).sort(), ["src/format.js", "test/format-percent.test.js"]);
      const entries = readLedger(result.ledgerPath);
      assert.equal(verifyLedger(entries).valid, true);
      const events = entries.map((entry) => entry.event);
      const firstRun = events.indexOf("EXECUTOR_RUN");
      const secondRun = events.indexOf("EXECUTOR_RUN", firstRun + 1);
      assert.deepEqual(events.slice(firstRun + 1, secondRun), ["PATH_REJECTED", "REPAIR_AUTHORIZED", "EXECUTOR_STARTED", "MODEL_REQUEST_SENT", "MODEL_RESPONSE_RECEIVED"], "no patch, verification or review exists for the rejected attempt; the repair is authorized with evidence (DEC-035) and recorded before the executor runs (DEC-038); the repair's model call is bracketed by flushed markers (DEC-041)");
      const marker = entries[secondRun - 1]?.data as { outcome: string; complete: boolean; callId: string };
      assert.equal(marker.outcome, "COMPLETED");
      assert.equal(marker.complete, true);
      assert.equal(marker.callId, `${result.runs[1]?.runId}-C01`);
      const rejection = entries[firstRun + 1]?.data as { stage: string; appliedToWorktree: boolean; proposedPaths: string[]; violations: { code: string }[] };
      assert.equal(rejection.stage, "MODEL_PROPOSAL");
      assert.equal(rejection.appliedToWorktree, false);
      assert.ok(rejection.proposedPaths.includes("test/percent-format.test.js"));
      assert.deepEqual(rejection.violations.map((item) => item.code), ["UNAPPROVED_PATH"]);
      const firstWorktree = result.runs[0]?.worktree;
      if (firstWorktree && existsSync(firstWorktree)) assert.equal(await git(firstWorktree, "status", "--porcelain"), "", "the rejected proposal never reached the worktree");
      assert.ok(events.includes("APPROVED_PATHS_CHECKED"));
      assert.equal(result.usage.modelCalls, 2);
      assert.equal(result.usage.inputTokens, 200, "the rejected completion's tokens are counted");
      assert.equal(result.review?.verdict, "PASS");
    } finally {
      await cleanup(result);
    }
  });

  it("stops with HUMAN_REVIEW_REQUIRED when the model repeats the same unapproved path", async () => {
    const wrong = scripted("test/percent-format.test.js");
    const result = await runWorkOrder({ root: repoRoot, order: fixtureOrder({ maxRepairAttempts: 2 }), requester, executorDeps: deps([wrong, wrong, wrong]), verificationSandbox: new LocalProcessTestSandbox() });
    try {
      assert.equal(result.order.STATUS, "HUMAN_REVIEW_REQUIRED");
      assert.equal(result.runs.length, 2);
      assert.match(result.stopReason, /failures did not change/);
      const events = readLedger(result.ledgerPath).map((entry) => entry.event);
      assert.equal(events.filter((event) => event === "PATH_REJECTED").length, 2);
      assert.ok(!events.includes("PATCH_CREATED") && !events.includes("VERIFIED") && !events.includes("PROPOSED"));
    } finally {
      await cleanup(result);
    }
  });
});

describe("h2b REM-004 new-file context selection", () => {
  const kitRepo: Record<string, string> = {
    "packages/kit/src/contracts/units.ts": "export type Millis = number;\nexport type Bytes = number;\n",
    "packages/kit/src/byte-format.ts": "import type { Bytes } from \"./contracts/units.js\";\nexport function formatBytes(value: Bytes): string { return `${value}B`; }\n",
    "packages/kit/src/percent-format.ts": "export function formatPercent(value: number): string { return `${Math.round(value * 100)}%`; }\n",
    "packages/kit/src/auth-guard.ts": "export function formatGuard(): string { return \"guard\"; }\n",
    "packages/kit/src/big-table.ts": `export const TABLE = [${"1,".repeat(9_000)}];\n`,
    "packages/kit/src/index.ts": "export * from \"./byte-format.js\";\nexport * from \"./percent-format.js\";\n",
    "tests/byte-format.test.ts": "import { test } from \"node:test\";\nimport assert from \"node:assert/strict\";\nimport { formatBytes } from \"../packages/kit/src/byte-format.js\";\ntest(\"formatBytes renders bytes\", () => assert.equal(formatBytes(3), \"3B\"));\n",
    "tests/percent-format.test.ts": "import { test } from \"node:test\";\nimport { formatPercent } from \"../packages/kit/src/percent-format.js\";\ntest(\"formatPercent\", () => { formatPercent(1); });\n",
    "tests/unrelated.test.ts": "import { test } from \"node:test\";\ntest(\"unrelated\", () => {});\n",
  };
  const kitOrder = (scope: readonly string[]) =>
    createWorkOrder(draftFromInput({ ...approvedInput, scope: [...scope] }, "USR-HUMANREQUESTER", "2026-10-07T00:00:00.000Z"));

  it("selects bounded, explained, read-only examples for approved files that do not exist yet", async () => {
    const repo = await tempRepo(kitRepo);
    try {
      const index = await buildRepositoryIndex(repo.root, "HEAD");
      const read = (path: string) => readFileSync(join(repo.root, path), "utf8");
      const order = kitOrder(["packages/kit/src/duration-format.ts", "tests/duration-format.test.ts"]);
      const context = buildContextRecord(index, order, read);
      const examples = context.FILES_SELECTED.filter((item) => item.role === "EXAMPLE_PATTERN");
      const why = (path: string) => examples.find((item) => item.path === path)?.why ?? "";

      assert.deepEqual(examples.map((item) => item.path).sort(), ["packages/kit/src/byte-format.ts", "packages/kit/src/contracts/units.ts", "packages/kit/src/percent-format.ts", "tests/percent-format.test.ts"]);
      assert.ok(examples.length <= (DEFAULT_CONTEXT_LIMITS.maxExamples ?? 0), "example cap holds");
      assert.match(why("packages/kit/src/percent-format.ts"), /^neighbouring module in packages\/kit\/src\/ for new file packages\/kit\/src\/duration-format\.ts/);
      assert.match(why("packages/kit/src/contracts/units.ts"), /^contract\/type imported by example packages\/kit\/src\/byte-format\.ts/);
      assert.match(why("tests/percent-format.test.ts"), /^test convention for new test tests\/duration-format\.test\.ts: existing test of example/);
      for (const item of examples) assert.match(item.why, /read-only/);

      const rejection = (path: string) => context.FILES_REJECTED.find((item) => item.path === path)?.why ?? "";
      assert.match(rejection("packages/kit/src/auth-guard.ts"), /protected \(APPROVAL_POLICY\)/, "protected files are never examples");
      assert.match(rejection("packages/kit/src/big-table.ts"), /not a representative example/);
      assert.ok(!context.FILES_SELECTED.some((item) => item.path === "tests/unrelated.test.ts" || item.path === "packages/kit/src/big-table.ts"), "context stays minimal");
      for (const item of context.FILES_SELECTED) assert.ok(!context.FILES_REJECTED.some((rejected) => rejected.path === item.path), `${item.path} is not both selected and rejected`);

      assert.deepEqual(context.PACKAGE_STRUCTURE.map((item) => [item.newFile, item.directory]), [["packages/kit/src/duration-format.ts", "packages/kit/src"], ["tests/duration-format.test.ts", "tests"]]);
      assert.ok(context.PACKAGE_STRUCTURE[0]?.existingFiles.includes("packages/kit/src/index.ts"));

      const restrictions = executorGoalFor(order, context).restrictions.join("\n");
      assert.match(restrictions, /Pattern examples for the new files \(read-only, never modify\): .*percent-format\.ts/);
      assert.deepEqual(buildContextRecord(index, order, read), context, "selection is deterministic");

      const capped = buildContextRecord(index, order, read, { ...DEFAULT_CONTEXT_LIMITS, maxExamples: 1 });
      assert.equal(capped.FILES_SELECTED.filter((item) => item.role === "EXAMPLE_PATTERN").length, 1);
      assert.ok(capped.FILES_REJECTED.some((item) => /example cap of 1 reached/.test(item.why)));
    } finally {
      repo.cleanup();
    }
  });

  it("falls back to the smallest unprotected test convention and leaves existing-file orders unchanged", async () => {
    const repo = await tempRepo(kitRepo);
    try {
      const index = await buildRepositoryIndex(repo.root, "HEAD");
      const read = (path: string) => readFileSync(join(repo.root, path), "utf8");
      const testOnly = buildContextRecord(index, kitOrder(["tests/duration-format.test.ts"]), read);
      const examples = testOnly.FILES_SELECTED.filter((item) => item.role === "EXAMPLE_PATTERN");
      assert.deepEqual(examples.map((item) => item.path), ["tests/percent-format.test.ts"], "a name-related test is preferred, then the smallest");
      assert.match(examples[0]?.why ?? "", /smallest unprotected test in tests\//);

      const existing = buildContextRecord(index, kitOrder(["packages/kit/src/byte-format.ts", "tests/byte-format.test.ts"]), read);
      assert.ok(!existing.FILES_SELECTED.some((item) => item.role === "EXAMPLE_PATTERN"));
      assert.deepEqual(existing.PACKAGE_STRUCTURE, []);
      assert.equal(existing.FILES_SELECTED.find((item) => item.path === "packages/kit/src/contracts/units.ts")?.role, "READ_ONLY_DEPENDENCY");
    } finally {
      repo.cleanup();
    }
  });
});
