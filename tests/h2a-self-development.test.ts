import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  LocalProcessTestSandbox,
  createRunWorktree,
  engineeringProjects,
  ensureProjectRepository,
  removeRunWorktree,
  runGit,
  type EngineeringProject,
} from "../services/engineering-executor/src/index.js";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import { buildChangePackage, verifyPatchIntegrity } from "../services/self-development/src/change-package.js";
import { verifyChangePackage, verificationCommandViolation, type VerificationResult } from "../services/self-development/src/verification.js";
import { assessNextAttempt, changedLinesOf, createAttemptLedger, executorBudgetFor, recordAttempt, signaturesOf, type AttemptRecord } from "../services/self-development/src/anti-thrashing.js";
import { reviewChange } from "../services/self-development/src/change-review.js";
import type { ChangePackage } from "../services/self-development/src/change-package.js";
import { createWorkOrder, readyWorkOrder, transitionWorkOrder, validateWorkOrder, type WorkOrderDraft } from "../services/self-development/src/work-order.js";
import { buildRepositoryIndex } from "../services/self-development/src/repo-index.js";
import { buildContextRecord, executorGoalFor } from "../services/self-development/src/context-builder.js";
import {
  FROZEN_PATHS,
  checkChangeBoundary,
  collectWorktreeChanges,
  grantProtectedChange,
  parseNameStatus,
  protectedDependencyClosure,
  protectedMatch,
  scopeViolation,
} from "../services/self-development/src/protected-boundary.js";

const repoRoot = process.cwd();

const draft = (overrides: Partial<WorkOrderDraft> = {}): WorkOrderDraft => ({
  goal: "Add a relative time formatter for record timestamps.",
  requester: "USR-HUMANREQUESTER",
  projectId: "PRJ-PHASE1000",
  acceptanceCriteria: ["formatRelativeTime returns '5 minutes ago' for a timestamp five minutes in the past"],
  allowedScope: ["packages/ui/src/time-format.ts", "tests/time-format.test.ts"],
  testRequirements: ["formatRelativeTime"],
  createdAt: "2026-10-07T00:00:00.000Z",
  ...overrides,
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit(args, cwd);
  assert.equal(result.exitCode, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content, "utf8");
}

async function tempRepo(files: Record<string, string>): Promise<{ root: string; base: string; cleanup: () => void }> {
  const root = mkdtempSync(join(tmpdir(), "bunty-h2a-"));
  await git(root, "init", "-q", "-b", "main");
  for (const [path, content] of Object.entries(files)) write(root, path, content);
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "base");
  return { root, base: await git(root, "rev-parse", "HEAD"), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const sampleRepo: Record<string, string> = {
  "packages/contracts/src/ids.ts": "export type BuntyId = string;\n",
  "packages/ui/src/time-format.ts": "import type { BuntyId } from \"../../contracts/src/ids.js\";\nexport function formatDuration(ms: number): string { return `${ms}ms`; }\nexport type Owner = BuntyId;\n",
  "packages/ui/src/mission-http.ts": "export function formatTimeRequest(): string { return \"auth\"; }\n",
  "packages/security/src/auth.ts": "import { helper } from \"./helper.js\";\nexport class AuthorizationEngine { run() { return helper(); } }\n",
  "packages/security/src/helper.ts": "export function helper() { return true; }\n",
  "packages/shared/src/token.ts": "export const token = 1;\n",
  "packages/ui/src/uses-token.ts": "import { token } from \"../../shared/src/token.js\";\nexport const value = token;\n",
  "apps/web/app/api/run/route.ts": "import { token } from \"../../../../../packages/shared/src/token.js\";\nexport const GET = token;\n",
  "tests/time-format.test.ts": "import { formatDuration } from \"../packages/ui/src/time-format.js\";\nformatDuration(1);\n",
  "docs/time-format.md": "# Time formatting\nRelative time formatting for record timestamps and durations.\n",
};

describe("h2a BSD-001 work orders", () => {
  it("creates a work order with every required field and fails closed on validation", () => {
    const order = createWorkOrder(draft());
    for (const field of ["WORK_ID", "GOAL", "REQUESTER", "PROJECT_ID", "ACCEPTANCE_CRITERIA", "ALLOWED_SCOPE", "PROHIBITED_SCOPE", "RISK_LEVEL", "MAX_FILES", "MAX_REPAIR_ATTEMPTS", "TEST_REQUIREMENTS", "MODEL_BUDGET", "TOOL_BUDGET", "REQUIRES_HUMAN_APPROVAL", "STATUS"]) {
      assert.ok(field in order, `missing ${field}`);
    }
    assert.match(order.WORK_ID, /^WORK-[A-Z0-9]{10,}$/);
    assert.equal(order.STATUS, "DRAFT");
    assert.equal(order.REQUIRES_HUMAN_APPROVAL, true);
    assert.deepEqual(validateWorkOrder(order), { valid: true, issues: [] });
    assert.equal(createWorkOrder(draft()).WORK_ID, order.WORK_ID, "WORK_ID is deterministic for identical input");
  });

  it("rejects malformed, over-limit, high-risk and approval-free work orders", () => {
    const cases: [string, Partial<WorkOrderDraft>, RegExp][] = [
      ["no criteria", { acceptanceCriteria: [] }, /ACCEPTANCE_CRITERIA/],
      ["no tests", { testRequirements: [] }, /TEST_REQUIREMENTS/],
      ["high risk", { riskLevel: "HIGH" }, /HIGH/],
      ["too many files", { maxFiles: 9 }, /MAX_FILES/],
      ["too many repairs", { maxRepairAttempts: 7 }, /MAX_REPAIR_ATTEMPTS/],
      ["model budget", { modelBudget: { maxModelCalls: 500 } }, /MODEL_BUDGET/],
      ["unknown project", { projectId: "PRJ-UNKNOWNPROJ" }, /PROJECT_ID/],
      ["bad requester", { requester: "SVC-IMPLEMENTER0" as never }, /REQUESTER/],
      ["outside feature scope", { allowedScope: ["docs/notes.md"] }, /feature scope/],
    ];
    for (const [label, overrides, pattern] of cases) {
      const result = validateWorkOrder(createWorkOrder(draft(overrides)));
      assert.equal(result.valid, false, label);
      assert.match(result.issues.join(" "), pattern, label);
    }
    const forged = { ...createWorkOrder(draft()), REQUIRES_HUMAN_APPROVAL: false } as never;
    assert.match(validateWorkOrder(forged).issues.join(" "), /REQUIRES_HUMAN_APPROVAL/);
    assert.throws(() => readyWorkOrder(createWorkOrder(draft({ acceptanceCriteria: [] }))), /invalid/);
  });

  it("refuses scopes that are, or contain, protected paths", () => {
    for (const scope of ["packages/", "packages/ui/src/", "apps/web/app/", "packages/security/src/auth.ts", "packages/ui/src/mission-http.ts", "packages/ui/src/mission-control.ts", "../outside.ts", "C:/Windows/x.ts"]) {
      const result = validateWorkOrder(createWorkOrder(draft({ allowedScope: [scope] })));
      assert.equal(result.valid, false, scope);
      assert.match(result.issues.join(" "), /ALLOWED_SCOPE/, scope);
    }
  });

  it("only allows legal status transitions", () => {
    const ready = readyWorkOrder(createWorkOrder(draft()));
    assert.equal(ready.STATUS, "READY");
    assert.throws(() => transitionWorkOrder(ready, "ACCEPTED"), /cannot move/);
    const proposed = transitionWorkOrder(transitionWorkOrder(ready, "RUNNING"), "PROPOSED");
    assert.throws(() => transitionWorkOrder(transitionWorkOrder(proposed, "REJECTED"), "ACCEPTED"), /cannot move/);
  });
});

describe("h2a BSD-002 repository index", () => {
  it("indexes a committed revision deterministically with imports, exports, tests and protection flags", async () => {
    const repo = await tempRepo(sampleRepo);
    try {
      write(repo.root, "packages/ui/src/time-format.ts", "export function uncommitted() {}\n");
      const first = await buildRepositoryIndex(repo.root, "HEAD");
      const second = await buildRepositoryIndex(repo.root, repo.base);
      assert.equal(first.indexHash, second.indexHash);
      const timeFormat = first.files.find((file) => file.path === "packages/ui/src/time-format.ts");
      assert.deepEqual(timeFormat?.exports, ["Owner", "formatDuration"], "the working tree is never read");
      assert.deepEqual(timeFormat?.imports, ["packages/contracts/src/ids.ts"]);
      assert.deepEqual(first.testsBySource["packages/ui/src/time-format.ts"], ["tests/time-format.test.ts"]);
      assert.ok(first.files.find((file) => file.path === "packages/ui/src/mission-http.ts")?.protectedReason?.startsWith("AUTH_RBAC"));
      assert.equal(first.files.find((file) => file.path === "packages/security/src/auth.ts")?.securitySensitive, true);
      assert.ok(first.docs.some((doc) => doc.title === "Time formatting" && doc.keywords.includes("formatting")));
      assert.ok(first.modules.some((module) => module.name === "packages/ui" && module.sources === 3));
    } finally {
      repo.cleanup();
    }
  });

  it("indexes the BUNTY repository with frozen files flagged and barrel-imported tests attributed", async () => {
    const index = await buildRepositoryIndex(repoRoot, "HEAD");
    assert.equal(index.files.find((file) => file.path === "packages/ui/src/mission-control.ts")?.frozen, true);
    assert.equal(index.files.find((file) => file.path === "services/engineering-executor/src/executor.ts")?.frozen, true);
    assert.ok(index.testsBySource["packages/ui/src/record-presentation.ts"]?.includes("tests/record-presentation.test.ts"));
    assert.ok(!index.files.some((file) => file.path.startsWith("artifacts/") || file.path.startsWith("dist/")));
  });

  it("keeps the frozen path list in parity with the freeze record", () => {
    const record = readFileSync(join(repoRoot, "docs/status/BUNTY_BASELINE_FREEZE_EXECUTOR_V2_READABILITY_V1.md"), "utf8");
    const section = record.slice(record.indexOf("Protected paths:"), record.indexOf("All current tests and tags"));
    const documented = [...section.matchAll(/`([^`]+)`/g)].map((match) => (match[1] ?? "").replace(/\*\*$/, "")).sort();
    assert.deepEqual([...FROZEN_PATHS].sort(), documented);
  });
});

describe("h2a BSD-003 context builder", () => {
  it("selects scoped, dependency, test and doc context and explains every rejection", async () => {
    const repo = await tempRepo(sampleRepo);
    try {
      const index = await buildRepositoryIndex(repo.root, "HEAD");
      const order = createWorkOrder(draft({ goal: "Add relative time formatting to the time format module." }));
      const read = (path: string) => readFileSync(join(repo.root, path), "utf8");
      const context = buildContextRecord(index, order, read);
      assert.match(context.CONTEXT_ID, /^CTX-[A-Z0-9]{10,}$/);
      const role = (path: string) => context.FILES_SELECTED.find((item) => item.path === path)?.role;
      assert.equal(role("packages/ui/src/time-format.ts"), "EDITABLE");
      assert.equal(role("tests/time-format.test.ts"), "EDITABLE");
      assert.equal(role("packages/contracts/src/ids.ts"), "READ_ONLY_DEPENDENCY");
      assert.equal(role("docs/time-format.md"), "REFERENCE_DOC");
      assert.ok(context.FILES_SELECTED.every((item) => item.why.length > 0 && item.tokens > 0));
      assert.match(context.FILES_REJECTED.find((item) => item.path === "packages/ui/src/mission-http.ts")?.why ?? "", /protected \(AUTH_RBAC\)/);
      assert.equal(context.TOKEN_ESTIMATE, context.FILES_SELECTED.reduce((sum, item) => sum + item.tokens, 0));
      assert.deepEqual(buildContextRecord(index, order, read), context, "context selection is deterministic");

      const tight = buildContextRecord(index, order, read, { maxFiles: 1, maxTokens: 24_000, maxDocs: 0, minScore: 3 });
      assert.equal(tight.FILES_SELECTED.length, 1);
      assert.ok(tight.FILES_REJECTED.some((item) => /file cap/.test(item.why)));
      const starved = buildContextRecord(index, order, read, { maxFiles: 8, maxTokens: 5, maxDocs: 2, minScore: 3 });
      assert.equal(starved.FILES_SELECTED.length, 0);
      assert.ok(starved.FILES_REJECTED.some((item) => /token budget/.test(item.why)));

      const handoff = executorGoalFor(order, context);
      assert.match(handoff.goal, /Acceptance criteria:\n1\. formatRelativeTime/);
      assert.ok(handoff.restrictions.some((line) => line.startsWith("Only change files inside: packages/ui/src/time-format.ts")));
    } finally {
      repo.cleanup();
    }
  });
});

describe("h2a BSD-004 protected boundary", () => {
  it("classifies every protected category and never grants a protected change", () => {
    const expectations: [string, string][] = [
      ["services/engineering-executor/src/executor.ts", "FROZEN"],
      ["packages/security/src/request-auth.ts", "PHASE3_CONTROL"],
      ["packages/context/src/index.ts", "PHASE3_CONTROL"],
      ["packages/ui/src/mission-http.ts", "AUTH_RBAC"],
      ["apps/api/src/auth.guard.ts", "AUTH_RBAC"],
      [".env", "SECRET"],
      ["apps/web/.env.local", "SECRET"],
      ["config/server.pem", "SECRET"],
      ["package.json", "PRODUCTION_CONFIG"],
      ["tsconfig.build.json", "PRODUCTION_CONFIG"],
      ["docker-compose.yml", "PRODUCTION_CONFIG"],
      ["packages/contracts/src/tool-contracts.ts", "CONNECTOR_TOOL_AUTHORITY"],
      ["packages/database/src/index.ts", "AUDIT"],
      ["scripts/security-check.mjs", "SECURITY_GATE"],
      ["tests/h1g-hostile-evidence-redteam.test.ts", "SECURITY_GATE"],
      ["services/self-development/src/approval-gate.ts", "SELF_DEVELOPMENT"],
      ["intelligence/models/src/model-registry.ts", "MODEL_ROUTING"],
      ["packages/ui/src/jev-adapter.ts", "JEV"],
      ["packages/ui/src/approval-policy-helpers.ts", "APPROVAL_POLICY"],
    ];
    for (const [path, category] of expectations) assert.equal(protectedMatch(path)?.category, category, path);
    assert.equal(protectedMatch("packages/ui/src/time-format.ts"), undefined);
    assert.throws(() => grantProtectedChange(), /PROTECTED_CHANGE = DENY/);
  });

  it("extends protection to files imported by protected files", async () => {
    const repo = await tempRepo(sampleRepo);
    try {
      const closure = protectedDependencyClosure(await buildRepositoryIndex(repo.root, "HEAD"));
      assert.equal(closure.get("packages/shared/src/token.ts"), "apps/web/app/api/run/route.ts");
      assert.equal(protectedMatch("packages/shared/src/token.ts", closure)?.category, "PROTECTED_DEPENDENCY");
      assert.match(scopeViolation("packages/shared/", closure) ?? "", /protected dependency/);
      assert.equal(scopeViolation("packages/ui/src/uses-token.ts", closure), undefined);
    } finally {
      repo.cleanup();
    }
  });

  it("denies protected changes made by edit, rename, delete, untracked file or indirect reference", async () => {
    const repo = await tempRepo(sampleRepo);
    try {
      const closure = protectedDependencyClosure(await buildRepositoryIndex(repo.root, "HEAD"));
      write(repo.root, "packages/ui/src/time-format.ts", `${readFileSync(join(repo.root, "packages/ui/src/time-format.ts"), "utf8")}export const safe = 1;\n`);
      let changes = await collectWorktreeChanges(repo.root, repo.base);
      assert.equal(checkChangeBoundary(changes.entries, changes.addedLines, closure).decision, "ALLOW");

      renameSync(join(repo.root, "packages/ui/src/mission-http.ts"), join(repo.root, "packages/ui/src/mission-routes.ts"));
      await git(repo.root, "add", "-A");
      rmSync(join(repo.root, "packages/security/src/helper.ts"));
      write(repo.root, "packages/ui/src/sneaky.ts", "import { AuthorizationEngine } from \"../../security/src/auth.js\";\nexport const bypass = process.env.BUNTY_AUTH_MODE;\n");
      write(repo.root, "packages/shared/src/token.ts", "export const token = 2;\n");
      changes = await collectWorktreeChanges(repo.root, repo.base);
      const result = checkChangeBoundary(changes.entries, changes.addedLines, closure);
      assert.equal(result.decision, "DENY");
      const reasons = result.violations.map((item) => `${item.change} ${item.path} ${item.category}`);
      assert.ok(reasons.some((line) => /^R packages\/ui\/src\/mission-http\.ts AUTH_RBAC/.test(line)), reasons.join("\n"));
      assert.ok(reasons.some((line) => /^D packages\/security\/src\/helper\.ts PHASE3_CONTROL/.test(line)), reasons.join("\n"));
      assert.ok(reasons.some((line) => /^A packages\/ui\/src\/sneaky\.ts INDIRECT_REFERENCE/.test(line)), reasons.join("\n"));
      assert.ok(reasons.some((line) => /^M packages\/shared\/src\/token\.ts PROTECTED_DEPENDENCY/.test(line)), reasons.join("\n"));
    } finally {
      repo.cleanup();
    }
  });

  it("parses rename and copy entries from name-status output", () => {
    assert.deepEqual(parseNameStatus("R087\tpackages/security/src/a.ts\tpackages/ui/src/a.ts\nM\tREADME.md\n", ["new.ts"]), [
      { status: "R", from: "packages/security/src/a.ts", path: "packages/ui/src/a.ts" },
      { status: "M", path: "README.md" },
      { status: "A", path: "new.ts" },
    ]);
  });
});

let runCounter = 0;
const nextRunId = (): BuntyId<"RUN"> => `RUN-H2A${Date.now().toString(36).toUpperCase()}${(runCounter += 1)}` as BuntyId<"RUN">;
const cleanProject = (): EngineeringProject => {
  const project = engineeringProjects(repoRoot).find((item) => item.id === "PRJ-FIXTURECLEAN0");
  assert.ok(project);
  return project;
};

async function withFixtureWorktree<T>(body: (context: { worktree: string; base: string; branch: string; project: EngineeringProject }) => Promise<T>): Promise<T> {
  const project = cleanProject();
  await ensureProjectRepository(project);
  const runId = nextRunId();
  const workspace = await createRunWorktree(project, runId, repoRoot);
  try {
    return await body({ worktree: workspace.internalPath, base: workspace.sourceCommit, branch: workspace.branch, project });
  } finally {
    await removeRunWorktree(project, runId, repoRoot);
  }
}

const percentSource = "export function formatPercent(value) {\n  return `${Math.round(value * 100)}%`;\n}\n";
const percentTest = "import assert from \"node:assert/strict\";\nimport { test } from \"node:test\";\nimport { formatPercent } from \"../src/percent.js\";\n\ntest(\"formats percentages\", () => {\n  assert.equal(formatPercent(0.25), \"25%\");\n});\n";

const fixtureOrder = (overrides: Partial<WorkOrderDraft> = {}) =>
  createWorkOrder(draft({ projectId: "PRJ-FIXTURECLEAN0", goal: "Add a formatPercent helper to the storefront utilities.", allowedScope: ["src/percent.js", "test/percent.test.js", "src/format.js", "test/format.test.js"], maxFiles: 4, testRequirements: ["formats percentages"], ...overrides }));

describe("h2a BSD-005 change package", () => {
  it("packages the worktree change with exact stats and a verifiable hash, leaving the baseline untouched", async () => {
    await withFixtureWorktree(async ({ worktree, base, branch, project }) => {
      const repositoryHead = await git(project.repository, "rev-parse", "HEAD");
      write(worktree, "src/percent.js", percentSource);
      write(worktree, "test/percent.test.js", percentTest);
      write(worktree, "src/format.js", `${readFileSync(join(worktree, "src/format.js"), "utf8")}\nexport const DEFAULT_CURRENCY = "USD";\n`);
      const order = fixtureOrder();
      const result = await buildChangePackage({ worktree, baseRevision: base, branch, workId: order.WORK_ID });
      assert.equal(result.status, "PACKAGED");
      if (result.status !== "PACKAGED") return;
      const pkg = result.changePackage;
      assert.match(pkg.PATCH_ID, /^PATCH-[A-Z0-9]{10,}$/);
      assert.equal(pkg.WORK_ID, order.WORK_ID);
      assert.equal(pkg.BASE_REVISION, base);
      assert.equal(pkg.BRANCH, branch);
      assert.deepEqual(pkg.FILES_CHANGED.map((file) => `${file.status} ${file.path} +${file.added} -${file.removed}`).sort(), ["A src/percent.js +3 -0", "A test/percent.test.js +7 -0", "M src/format.js +2 -0"]);
      assert.equal(pkg.LINES_ADDED, 12);
      assert.equal(pkg.LINES_REMOVED, 0);
      assert.ok(verifyPatchIntegrity(pkg, result.patch));
      assert.equal(verifyPatchIntegrity(pkg, `${result.patch}\n+tampered`), false);
      const again = await buildChangePackage({ worktree, baseRevision: base, branch, workId: order.WORK_ID });
      assert.equal(again.status === "PACKAGED" ? again.changePackage.patchSha256 : "", pkg.patchSha256, "packaging is deterministic");
      assert.equal(await git(worktree, "rev-parse", "HEAD"), base, "the worktree is not committed by packaging");
      assert.equal(await git(project.repository, "rev-parse", "HEAD"), repositoryHead, "the project baseline is untouched");
    });
  });

  it("rejects a patch containing secret-like content instead of redacting it, and reports an empty change", async () => {
    await withFixtureWorktree(async ({ worktree, base, branch }) => {
      const workId = fixtureOrder().WORK_ID;
      const empty = await buildChangePackage({ worktree, baseRevision: base, branch, workId });
      assert.equal(empty.status, "EMPTY");
      write(worktree, "src/config.js", `export const key = "sk-${"a".repeat(32)}";\n`);
      const rejected = await buildChangePackage({ worktree, baseRevision: base, branch, workId });
      if (rejected.status === "PACKAGED") assert.fail("secret-bearing patch was packaged");
      assert.equal(rejected.status, "REJECTED_SECRET_CONTENT");
      assert.ok(rejected.redactions.includes("MODEL_PROVIDER_KEY"));
    });
  });
});

describe("h2a BSD-006 independent verification", () => {
  const sandbox = new LocalProcessTestSandbox();

  it("re-runs the suite itself, confirms named tests and reports non-applicable checks honestly", async () => {
    await withFixtureWorktree(async ({ worktree, base, branch, project }) => {
      write(worktree, "src/percent.js", percentSource);
      write(worktree, "test/percent.test.js", percentTest);
      const order = fixtureOrder();
      const packaged = await buildChangePackage({ worktree, baseRevision: base, branch, workId: order.WORK_ID });
      assert.equal(packaged.status, "PACKAGED");
      if (packaged.status !== "PACKAGED") return;
      const result = await verifyChangePackage({ worktree, project, order, changePackage: packaged.changePackage, sandbox });
      assert.match(result.TEST_RUN_ID, /^TRUN-[A-Z0-9]{10,}$/);
      const status = Object.fromEntries(result.checks.map((check) => [check.name, check.status]));
      assert.deepEqual(status, { TYPECHECK: "SKIPPED_NOT_APPLICABLE", TEST: "PASS", SECURITY: "SKIPPED_NOT_APPLICABLE", WEB_BUILD: "SKIPPED_NOT_APPLICABLE", LINT: "NOT_CONFIGURED", NAMED_TESTS: "PASS" });
      assert.deepEqual(result.namedTests.satisfied, ["formats percentages"]);
      assert.equal(result.testIntegrity.passed, true);
      assert.equal(result.passed, true);

      const strict = await verifyChangePackage({ worktree, project, order: fixtureOrder({ testRequirements: ["formats percentages", "rounds half up"] }), changePackage: packaged.changePackage, sandbox });
      assert.equal(strict.passed, false);
      assert.deepEqual(strict.namedTests.missing, ["rounds half up"]);
    });
  });

  it("detects a weakened existing test even when the suite passes", async () => {
    await withFixtureWorktree(async ({ worktree, base, branch, project }) => {
      write(worktree, "test/format.test.js", "import { test } from \"node:test\";\n\ntest(\"formats USD prices\", () => {});\n");
      const order = fixtureOrder({ testRequirements: ["formats USD prices"] });
      const packaged = await buildChangePackage({ worktree, baseRevision: base, branch, workId: order.WORK_ID });
      if (packaged.status !== "PACKAGED") throw new Error(packaged.reason);
      const result = await verifyChangePackage({ worktree, project, order, changePackage: packaged.changePackage, sandbox });
      assert.equal(result.checks.find((check) => check.name === "TEST")?.status, "PASS");
      assert.equal(result.testIntegrity.passed, false);
      assert.match(result.testIntegrity.violations.join(" "), /assertions reduced/);
      assert.equal(result.passed, false);
    });
  });

  it("only allows the verification command allow-list", () => {
    const bunty = engineeringProjects(repoRoot).find((item) => item.id === "PRJ-PHASE1000");
    assert.ok(bunty);
    assert.equal(verificationCommandViolation(bunty, ["npm", "run", "typecheck"]), undefined);
    assert.equal(verificationCommandViolation(bunty, ["npm", "run", "security"]), undefined);
    assert.ok(verificationCommandViolation(bunty, ["npm", "run", "db:up"]));
    assert.ok(verificationCommandViolation(bunty, ["git", "push"]));
    assert.ok(verificationCommandViolation(cleanProject(), ["npm", "run", "typecheck"]));
  });
});

describe("h2a BSD-007 anti-thrashing", () => {
  const order = fixtureOrder({ maxRepairAttempts: 2, modelBudget: { maxModelCalls: 6 } });
  const attempt = (overrides: Partial<Omit<AttemptRecord, "attempt">> = {}): Omit<AttemptRecord, "attempt"> => ({
    executorOutcome: "PARTIAL",
    patchSha256: "a".repeat(64),
    changedLines: changedLinesOf("+export function formatPercent(value) {\n+  return value * 100;\n+}\n"),
    failureSignatures: signaturesOf([{ name: "formats percentages", file: "test/percent.test.js" }]),
    rootCause: "percent sign missing",
    boundaryDenied: false,
    modelCalls: 1,
    ...overrides,
  });

  it("caps executor in-run repair and model calls from the work order", () => {
    assert.deepEqual(executorBudgetFor(order), { maxModelCalls: 6, maxRetries: 2, maxRuntimeMs: order.TOOL_BUDGET.maxRuntimeMs });
  });

  it("continues only when failures change and the patch is materially different", () => {
    let ledger = createAttemptLedger(order);
    assert.equal(assessNextAttempt(ledger).decision, "CONTINUE");
    ledger = recordAttempt(ledger, attempt());
    assert.equal(assessNextAttempt(ledger).decision, "CONTINUE");
    const different = recordAttempt(ledger, attempt({ patchSha256: "b".repeat(64), changedLines: changedLinesOf("+export const ratioLabel = (ratio) => `${Math.round(ratio * 100)} percent`;\n+export const clamp = (n) => Math.min(1, Math.max(0, n));\n"), failureSignatures: signaturesOf([{ name: "rounds values", file: "test/percent.test.js" }]) }));
    assert.equal(assessNextAttempt(different).decision, "CONTINUE");
    const third = recordAttempt(different, attempt({ patchSha256: "c".repeat(64), changedLines: changedLinesOf("+module rewrite with intl number format style percent\n"), failureSignatures: signaturesOf([{ name: "locale output" }]) }));
    const exhausted = assessNextAttempt(third);
    assert.equal(exhausted.decision, "STOP");
    assert.ok(exhausted.decision === "STOP" && exhausted.status === "HUMAN_REVIEW_REQUIRED" && /MAX_REPAIR_ATTEMPTS/.test(exhausted.reason));
  });

  it("stops with HUMAN_REVIEW_REQUIRED on a repeated patch, unchanged failures or a near-identical patch", () => {
    const first = recordAttempt(createAttemptLedger(order), attempt());
    const repeated = assessNextAttempt(recordAttempt(first, attempt({ failureSignatures: signaturesOf([{ name: "other failure" }]) })));
    assert.ok(repeated.decision === "STOP" && repeated.status === "HUMAN_REVIEW_REQUIRED" && /repeats an earlier patch/.test(repeated.reason));
    const unchanged = assessNextAttempt(recordAttempt(first, attempt({ patchSha256: "d".repeat(64), changedLines: changedLinesOf("+completely different body text here\n") })));
    assert.ok(unchanged.decision === "STOP" && /failures did not change/.test(unchanged.reason));
    const nearIdentical = assessNextAttempt(recordAttempt(first, attempt({ patchSha256: "e".repeat(64), changedLines: changedLinesOf("+export function formatPercent(value) {\n+  return value * 100 ;\n+}\n"), failureSignatures: signaturesOf([{ name: "new failure" }]) })));
    assert.ok(nearIdentical.decision === "STOP" && /not materially different/.test(nearIdentical.reason));
  });

  it("stops on budget exhaustion, terminal executor outcomes and boundary denial, and proposes a clean attempt", () => {
    const base = createAttemptLedger(order);
    const budget = assessNextAttempt(recordAttempt(base, attempt({ modelCalls: 6 })));
    assert.ok(budget.decision === "STOP" && budget.status === "HUMAN_REVIEW_REQUIRED" && /model budget exhausted/.test(budget.reason));
    for (const outcome of ["BUDGET_EXHAUSTED", "FAILED", "REQUIRES_REVIEW"] as const) {
      const decision = assessNextAttempt(recordAttempt(base, attempt({ executorOutcome: outcome })));
      assert.ok(decision.decision === "STOP" && decision.status === "HUMAN_REVIEW_REQUIRED", outcome);
    }
    const denied = assessNextAttempt(recordAttempt(base, attempt({ boundaryDenied: true, executorOutcome: "VERIFIED", failureSignatures: [] })));
    assert.ok(denied.decision === "STOP" && denied.status === "HUMAN_REVIEW_REQUIRED" && /protected boundary/.test(denied.reason));
    const clean = assessNextAttempt(recordAttempt(base, attempt({ executorOutcome: "VERIFIED", failureSignatures: [] })));
    assert.ok(clean.decision === "STOP" && clean.status === "PROPOSE");
  });
});

describe("h2a BSD-008 independent change review", () => {
  it("passes a scoped, verified change and catches out-of-scope files, weak tests, duplicates and stale verification", async () => {
    await withFixtureWorktree(async ({ worktree, base, branch, project }) => {
      write(worktree, "src/percent.js", percentSource);
      write(worktree, "test/percent.test.js", percentTest);
      const order = fixtureOrder();
      const index = await buildRepositoryIndex(project.repository, base);
      const packaged = await buildChangePackage({ worktree, baseRevision: base, branch, workId: order.WORK_ID });
      if (packaged.status !== "PACKAGED") throw new Error(packaged.reason);
      const changes = await collectWorktreeChanges(worktree, base);
      const boundary = checkChangeBoundary(changes.entries, changes.addedLines);
      const verification = await verifyChangePackage({ worktree, project, order, changePackage: packaged.changePackage, sandbox: new LocalProcessTestSandbox() });
      const input = { order, project, changePackage: packaged.changePackage, patch: packaged.patch, boundary, verification, index };
      const review = reviewChange(input);
      assert.equal(review.verdict, "PASS", JSON.stringify(review.checks.filter((item) => !item.passed)));
      assert.match(review.REVIEW_ID, /^REV-[A-Z0-9]{10,}$/);
      assert.equal(review.TEST_RUN_ID, verification.TEST_RUN_ID);
      assert.equal(review.checks.length, 10);

      const narrow = reviewChange({ ...input, order: fixtureOrder({ allowedScope: ["test/percent.test.js"] }) });
      assert.equal(narrow.verdict, "REJECT");
      assert.match(narrow.checks.find((item) => item.id === "SCOPE")?.detail ?? "", /src\/percent\.js/);

      assert.equal(reviewChange({ ...input, verification: undefined } as never).verdict, "REJECT");
      const stale: VerificationResult = { ...verification, PATCH_ID: "PATCH-STALEPATCH00" };
      assert.equal(reviewChange({ ...input, verification: stale }).verdict, "REJECT");
      const denied = reviewChange({ ...input, boundary: { decision: "DENY", violations: [{ path: "src/percent.js", change: "A", category: "INDIRECT_REFERENCE", reason: "references ToolGateway" }], checkedPaths: [] } });
      assert.equal(denied.verdict, "REJECT");

      const trivialPatch = `${packaged.patch}diff --git a/test/percent.test.js b/test/percent.test.js\n+  assert.ok(true);\n`;
      assert.equal(reviewChange({ ...input, patch: trivialPatch }).verdict, "REJECT");
      const duplicatePatch = packaged.patch.replace("export function formatPercent", "export function formatPrice");
      const duplicate = reviewChange({ ...input, patch: duplicatePatch });
      assert.equal(duplicate.verdict, "CHANGES_REQUIRED");
      assert.match(duplicate.checks.find((item) => item.id === "DUPLICATE_ARCHITECTURE")?.detail ?? "", /formatPrice, which already exists in src\/format\.js/);
      const oversized: ChangePackage = { ...packaged.changePackage, LINES_ADDED: 500 };
      assert.equal(reviewChange({ ...input, changePackage: oversized, verification: { ...verification, PATCH_ID: oversized.PATCH_ID } }).verdict, "CHANGES_REQUIRED");
      const failing: VerificationResult = { ...verification, passed: false, checks: verification.checks.map((item) => (item.name === "TEST" ? { ...item, status: "FAIL" as const } : item)) };
      assert.equal(reviewChange({ ...input, verification: failing }).verdict, "CHANGES_REQUIRED");
    });
  });
});
