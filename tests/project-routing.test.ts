import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { createBuntyId, type BuntyId } from "../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/bunty-core.js";
import { applyMissionAction, submitMissionCommand } from "../packages/ui/src/mission-control.js";
import { removeRunWorktree, runEngineeringMission, runtimeEngineeringProject, type TestSandbox } from "../services/engineering-executor/src/index.js";
import { canonicalEngineeringProject, canonicalPublicProjectId, resolveEngineeringProject } from "../services/engineering-executor/src/project-registry.js";
import { engineeringProject as selfDevelopmentProject } from "../services/self-development/src/engine-ops.js";

const root = process.cwd();
const buntyId = "PRJ-BUNTY" as const;
const fixtureId = "PRJ-FIXTURECLEAN0" as const;

function principal(projectIds: readonly string[]): AuthenticatedPrincipal {
  return createDevelopmentPrincipal({
    roles: ["DEVELOPER", "REVIEWER"],
    scope: { tenantId: "ORG-DEVELOPMENT", projectIds: projectIds as readonly BuntyId<"PRJ">[] },
  });
}

describe("canonical self-development workspace routing", () => {
  it("binds PRJ-BUNTY to the authoritative repository and existing BUNTY profile", () => {
    const publicProject = canonicalEngineeringProject(buntyId, root);
    const runtimeProject = resolveEngineeringProject(buntyId, principal([buntyId]), root);

    assert.equal(publicProject.id, buntyId);
    assert.equal(canonicalPublicProjectId("PRJ-PHASE1000", root), buntyId);
    assert.equal(canonicalEngineeringProject("PRJ-PHASE1000", root).id, buntyId);
    assert.equal(publicProject.repository.toLowerCase(), root.toLowerCase());
    assert.equal(runtimeProject.repository.toLowerCase(), root.toLowerCase());
    assert.equal(runtimeProject.id, "PRJ-PHASE1000");
    assert.deepEqual(runtimeProject.profile.fullSuite, ["npm", "test"]);
    assert.equal(runtimeProject.profile.commandTimeoutMs, runtimeProject.profile.minimumRuntimeMs);
    assert.ok(runtimeProject.profile.featureScope.sourceDirectories.includes("apps/web/app/"));
    assert.ok(runtimeProject.profile.featureScope.sourceDirectories.includes("services/self-development/src/phase5/capabilities/"));
    assert.ok(runtimeProject.profile.featureScope.testDirectories.includes("tests/"));
    for (const relative of ["apps/web", "services/self-development", "packages", "tests", "docs"]) {
      assert.equal(existsSync(`${root}/${relative}`), true, `BUNTY source location exists: ${relative}`);
    }
  });

  it("materializes and executes PRJ-BUNTY from the real repository, never a fixture or prior correction workspace", async () => {
    const runtime = runtimeEngineeringProject(buntyId, root);
    const selfDevelopment = selfDevelopmentProject(root, buntyId);
    assert.equal(runtime.id, "PRJ-PHASE1000");
    assert.equal(selfDevelopment.id, "PRJ-PHASE1000");
    assert.equal(selfDevelopment.repository.toLowerCase(), root.toLowerCase());

    const observedWorkspaces: string[] = [];
    const sandbox: TestSandbox = {
      isolation: "LOCAL_PROCESS",
      async run(workspacePath) {
        observedWorkspaces.push(workspacePath);
        for (const relative of ["apps/web", "services/self-development", "packages", "tests"]) assert.equal(existsSync(`${workspacePath}/${relative}`), true, `executor workspace contains ${relative}`);
        assert.equal(existsSync(`${workspacePath}/src/format.js`), false, "executor workspace is not the sample fixture");
        return {
          exitCode: 0,
          timedOut: false,
          stdout: "TAP version 13\n1..1\nok 1 - canonical BUNTY workspace\n# tests 1\n# pass 1\n# fail 0\n",
          stderr: "",
          durationMs: 1,
          isolation: "LOCAL_PROCESS",
        };
      },
    };
    const runId = createBuntyId("RUN", `ROUTING${Date.now().toString(36).toUpperCase()}`);
    const traceId = createBuntyId("TRACE", `ROUTING${Date.now().toString(36).toUpperCase()}`);
    let result: Awaited<ReturnType<typeof runEngineeringMission>> | undefined;
    try {
      result = await runEngineeringMission(
        {
          principal: principal([buntyId, "PRJ-PHASE1000"]),
          projectId: "PRJ-PHASE1000",
          runId,
          traceId,
          approval: { id: createBuntyId("APP", `ROUTING${Date.now().toString(36).toUpperCase()}`), state: "GRANTED", actionClass: "REVERSIBLE_WRITE", scope: "PRJ-PHASE1000", projectId: "PRJ-PHASE1000", runId },
          goal: "Fix the broken BUNTY workspace routing in packages/ui/src/mission-control.ts.",
          restrictions: [],
          root,
        },
        { sandbox, missionHistory: "RECORD_ONLY", writeEvidenceFile: false },
      );
      assert.equal(result.workspace?.projectId, buntyId);
      assert.equal(result.workspace?.sourceKind, "LOCAL_REPOSITORY");
      assert.equal(result.budget.limits.maxRuntimeMs, runtime.profile.commandTimeoutMs);
      assert.ok(observedWorkspaces.length > 0, "the executor used the canonical workspace");
      assert.ok(observedWorkspaces.every((workspace) => !/clean-project|defect-project|src[\\/]format\.js/i.test(workspace)), "no fixture/correction workspace was inherited");
    } finally {
      await removeRunWorktree(runtime, runId, root);
    }
  });

  it("does not allow a fixture principal or fixture workspace to substitute for PRJ-BUNTY", () => {
    assert.throws(
      () => resolveEngineeringProject(buntyId, principal([fixtureId]), root),
      /not authorized/i,
    );
    const fixture = resolveEngineeringProject(fixtureId, principal([fixtureId]), root);
    assert.equal(fixture.source.kind, "FIXTURE");
    assert.notEqual(fixture.repository.toLowerCase(), root.toLowerCase());
    assert.match(fixture.repository, /clean-project/i);
  });

  it("rejects arbitrary project paths and keeps projects isolated", () => {
    assert.throws(
      () => resolveEngineeringProject("..\\PRJ-FIXTURECLEAN0", principal([buntyId]), root),
      /not registered/i,
    );
    assert.throws(
      () => resolveEngineeringProject("C:\\Windows", principal([buntyId]), root),
      /not registered/i,
    );
    assert.throws(
      () => resolveEngineeringProject(fixtureId, principal([buntyId]), root),
      /not authorized/i,
    );
  });

  it("keeps PRJ-BUNTY reversible writes behind the existing human approval gate", () => {
    const result = submitMissionCommand(
      { command: "Fix the BUNTY Command Center workspace routing defect.", projectId: buntyId, requestedMode: "EXECUTE" },
      root,
      "2026-10-16T00:00:00.000Z",
      { principal: principal([buntyId]) },
    );

    assert.equal(result.contract.projectId, buntyId);
    assert.equal(result.understanding.project.id, buntyId);
    assert.equal(result.understanding.project.workspace.toLowerCase(), root.toLowerCase());
    assert.equal(result.understanding.riskCategory, "REVERSIBLE_WRITE");
    assert.equal(result.mission.status, "WAITING_FOR_APPROVAL");
    assert.equal(result.currentApproval?.state, "REQUESTED");
    assert.equal(result.currentApproval?.actionClass, "REVERSIBLE_WRITE");
    assert.equal(result.currentApproval?.policyDecision, "REQUIRES_HUMAN_APPROVAL");
  });

  it("does not broaden privileged or deployment actions", () => {
    const result = submitMissionCommand(
      { command: "Deploy BUNTY to production.", projectId: buntyId, requestedMode: "EXECUTE" },
      root,
      "2026-10-16T00:00:00.000Z",
      { principal: principal([buntyId]) },
    );

    assert.equal(result.understanding.riskCategory, "PRIVILEGED");
    const approval = result.currentApproval;
    assert.ok(approval);
    assert.equal(approval.policyDecision, "BLOCKED_UNSUPPORTED_CAPABILITY");
    assert.throws(
      () => applyMissionAction(result, { runId: result.mission.runId, approvalId: approval.id, action: "APPROVE", projectId: buntyId }, "2026-10-16T00:00:01.000Z", principal([buntyId])),
      /not supported/i,
    );
  });
});
