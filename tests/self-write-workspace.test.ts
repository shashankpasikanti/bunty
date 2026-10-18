import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBuntyId, type BuntyId } from "../packages/contracts/src/ids.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/bunty-core.js";
import { ScriptedModelAdapter } from "../intelligence/models/src/model-adapter.js";
import {
  LocalProcessTestSandbox,
  engineeringProjects,
  removeRunWorktree,
  runEngineeringMission,
  runtimeEngineeringProject,
  selfWriteWorkspacePreflight,
  type ExecutorInput,
} from "../services/engineering-executor/src/index.js";

const root = process.cwd();
const projectId = "PRJ-BUNTY" as const;
const principal = createDevelopmentPrincipal({
  userId: "USR-SELFWRITE-E2E" as BuntyId<"USR">,
  roles: ["DEVELOPER", "REVIEWER"],
  scope: { tenantId: "ORG-DEVELOPMENT", projectIds: [projectId] },
});

const sourceSearch = 'function RecordNav() {\n  return (\n    <nav className="record-nav" aria-label="Record navigation">\n      <Link className="text-link" href="/">Focus</Link>\n      <Link className="text-link" href="/ops">Ops</Link>\n    </nav>\n  );\n}';
const sourceReplace = 'function RecordNav({ showMissions = false }: Readonly<{ showMissions?: boolean }>) {\n  return (\n    <nav className="record-nav" aria-label="Record navigation">\n      <Link className="text-link" href="/">Focus</Link>\n      <Link className="text-link" href="/ops">Ops</Link>\n      {showMissions ? <Link className="text-link" href="/ops/missions">Back to Missions</Link> : null}\n    </nav>\n  );\n}';
const scriptedFeatureProposal = JSON.stringify({
  plan: {
    summary: "Add a clear Back to Missions action to the existing mission detail navigation and prove it with the focused UI test.",
    currentBehavior: "The mission detail navigation links to Focus and Ops but not to the Missions list.",
    gap: "A user needs one direct return action to the Missions list.",
    gapKnown: true,
    tasks: [
      { title: "Add the mission list link", files: ["apps/web/app/record-detail.tsx"] },
      { title: "Prove the label", files: ["tests/phase2e-command-center-ui.test.ts"] },
    ],
    expectedFiles: 2,
    expectedChangedLines: 16,
    criteriaCoverage: [{ id: "AC-01", test: "AC-01 mission detail returns to Missions" }],
  },
  edits: [
    { file: "apps/web/app/record-detail.tsx", search: sourceSearch, replace: sourceReplace, reason: "Give mission detail a direct return to the Missions list." },
    {
      file: "apps/web/app/record-detail.tsx",
      search: 'if (!record) {\n    return (\n      <main className="record-page">\n        <RecordNav />',
      replace: 'if (!record) {\n    return (\n      <main className="record-page">\n        <RecordNav showMissions={routeKind === "runs"} />',
      reason: "Expose the return action on missing-record mission routes.",
    },
    {
      file: "apps/web/app/record-detail.tsx",
      search: 'if (record.authorization !== "AUTHORIZED") {\n    return (\n      <main className="record-page">\n        <RecordNav />',
      replace: 'if (record.authorization !== "AUTHORIZED") {\n    return (\n      <main className="record-page">\n        <RecordNav showMissions={routeKind === "runs"} />',
      reason: "Keep the mission return action consistent on denied routes.",
    },
    {
      file: "apps/web/app/record-detail.tsx",
      search: 'return (\n    <main className="record-page">\n      <RecordNav />',
      replace: 'return (\n    <main className="record-page">\n      <RecordNav showMissions={routeKind === "runs"} />',
      reason: "Expose the return action on the live mission detail route.",
    },
    {
      file: "tests/phase2e-command-center-ui.test.ts",
      search: 'test("command center mission detail links back to the Missions view", () => {',
      replace: 'test("AC-01 mission detail links back to the Missions view", () => {',
      reason: "Give the existing focused proof the canonical acceptance-criterion name.",
    },
  ],
  newFiles: [],
});

function input(runId: BuntyId<"RUN">, traceId: BuntyId<"TRACE">): ExecutorInput {
  return {
    principal,
    projectId,
    runId,
    traceId,
    approval: { id: createBuntyId("APP", `SELFWRITEE2E${Date.now()}`), state: "GRANTED", actionClass: "REVERSIBLE_WRITE", scope: projectId, projectId, runId },
    goal: "Make one tiny reversible visible change to the BUNTY mission UI by adding a clear Back to Missions action on mission detail.",
    restrictions: ["Do not change governance or approval semantics."],
    root,
    readOnlyContext: [{ path: "apps/web/app/record-detail.tsx", reason: "The mission detail navigation is the requested UI surface." }],
    acceptance: {
      criteria: [{ id: "AC-01", description: "The BUNTY mission detail view visibly provides a direct return action to the Missions list.", testRequirement: "AC-01 mission detail returns to Missions" }],
      scope: ["Change the existing mission UI presentation.", "Add one focused acceptance test."],
    },
  };
}

describe("real PRJ-BUNTY self-write workspace pipeline", () => {
  it("preflights and verifies a real isolated BUNTY worktree without using a fixture", async () => {
    const runtime = runtimeEngineeringProject(projectId, root);
    const runId = createBuntyId("RUN", `SELFWITEE2E${Date.now().toString(36).toUpperCase()}`);
    const traceId = createBuntyId("TRACE", `SELFWITEE2E${Date.now().toString(36).toUpperCase()}`);
    try {
      const result = await runEngineeringMission(input(runId, traceId), {
        model: new ScriptedModelAdapter([scriptedFeatureProposal]),
        sandbox: new LocalProcessTestSandbox(),
        missionHistory: "RECORD_ONLY",
        writeEvidenceFile: false,
      });

      assert.equal(result.evidence.find((item) => item.title === "SELF_WRITE_WORKSPACE_PREFLIGHT")?.summary.startsWith("PASS"), true);
      assert.equal(result.workspace?.projectId, projectId);
      assert.equal(result.workspace?.sourceKind, "LOCAL_REPOSITORY");
      const preflight = selfWriteWorkspacePreflight(runtime, result.workspace!, root);
      assert.equal(preflight.valid, true, preflight.issues.join("; "));
      assert.ok(preflight.markers.includes("apps/web/app/command-center.tsx"));
      assert.ok(preflight.markers.includes("services/self-development/src"));
      assert.ok(preflight.markers.includes("tests"));
      assert.ok(result.promptContext?.some((file) => file.path === "apps/web/app/record-detail.tsx"), "planner context contains the real mission UI source");
      assert.equal(preflight.issues.some((issue) => /fixture/i.test(issue)), false);
      assert.ok(
        result.filesChanged.some((file) => file.path === "apps/web/app/record-detail.tsx"),
        JSON.stringify({ outcome: result.outcome, error: result.error, problemFound: result.problemFound, tests: result.testsRun.map((test) => ({ label: test.label, command: test.command, exitCode: test.exitCode, timedOut: test.timedOut, tests: test.tests, fail: test.fail, failingTests: test.failingTests.slice(0, 5), output: test.outputExcerpt.slice(-500) })), verifier: result.verifier, budget: result.budget, candidates: result.candidates }, null, 2),
      );
      assert.ok(result.filesChanged.some((file) => file.path === "tests/phase2e-command-center-ui.test.ts"));
      assert.ok(
        result.testsRun.some((test) => test.command === "npm test" && test.exitCode === 0 && !test.timedOut),
        JSON.stringify(result.testsRun.map((test) => ({ label: test.label, command: test.command, exitCode: test.exitCode, timedOut: test.timedOut, tests: test.tests, fail: test.fail, failingTests: test.failingTests.slice(0, 12), output: test.outputExcerpt.slice(-1200) })), null, 2),
      );
      assert.equal(result.verifier?.verdict, "VERIFIED");
      assert.equal(result.missionOutcomeVerified, true);
      assert.equal(result.budget.modelCalls, 1, "the only planner call is the deterministic scripted adapter");
      assert.equal(result.tools.some((tool) => /fixture|src[\\/]format\.js/i.test(tool.summary)), false);
    } finally {
      await removeRunWorktree(runtime, runId, root);
    }
  });

  it("fails the self-write preflight closed for a fixture workspace", () => {
    const fixture = engineeringProjects(root).find((project) => project.id === "PRJ-FIXTURECLEAN0");
    assert.ok(fixture);
    const preflight = selfWriteWorkspacePreflight(fixture, {
      projectId: "PRJ-FIXTURECLEAN0",
      runId: "RUN-SELFWITEE2FIXTURE" as BuntyId<"RUN">,
      sourceCommit: "0".repeat(40),
      branch: "fixture",
      internalPath: fixture.repository,
      sourceKind: fixture.source.kind,
      uncommittedChangesExcluded: 0,
    }, root);
    assert.equal(preflight.valid, false);
    assert.equal(preflight.code, "SELF_WRITE_WORKSPACE_INVALID");
    assert.match(preflight.issues.join("; "), /authoritative BUNTY|canonical PRJ-BUNTY|fixture/i);
  });
});
