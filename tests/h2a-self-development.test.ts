import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runGit } from "../services/engineering-executor/src/index.js";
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
