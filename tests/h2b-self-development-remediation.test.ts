import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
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
import { runGit } from "../services/engineering-executor/src/index.js";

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

      writeFiles(worktree, { ".env": "OPENROUTER_API_KEY=sk-h2b-should-never-be-read\n" });
      const withSecret = await buildRepositoryIndex(worktree, "HEAD", { allowWorkingTreeFallback: true });
      const secret = withSecret.files.find((file) => file.path === ".env");
      assert.equal(secret?.securitySensitive, true);
      assert.ok(!JSON.stringify(withSecret).includes("sk-h2b-should-never-be-read"), "secret content is never read into the index");
    } finally {
      rmSync(worktree, { recursive: true, force: true });
      await runGit(["worktree", "prune"], repo.root);
      repo.cleanup();
    }
  });
});
