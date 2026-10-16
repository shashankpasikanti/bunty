import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../packages/contracts/src/auth.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/bunty-core.js";
import { applyMissionAction, submitMissionCommand } from "../packages/ui/src/mission-control.js";
import { canonicalEngineeringProject, resolveEngineeringProject } from "../services/engineering-executor/src/project-registry.js";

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
    assert.equal(publicProject.repository.toLowerCase(), root.toLowerCase());
    assert.equal(runtimeProject.repository.toLowerCase(), root.toLowerCase());
    assert.equal(runtimeProject.id, "PRJ-PHASE1000");
    assert.deepEqual(runtimeProject.profile.fullSuite, ["npm", "test"]);
    assert.ok(runtimeProject.profile.featureScope.sourceDirectories.includes("apps/web/app/"));
    assert.ok(runtimeProject.profile.featureScope.sourceDirectories.includes("services/self-development/src/phase5/capabilities/"));
    assert.ok(runtimeProject.profile.featureScope.testDirectories.includes("tests/"));
    for (const relative of ["apps/web", "services/self-development", "packages", "tests", "docs"]) {
      assert.equal(existsSync(`${root}/${relative}`), true, `BUNTY source location exists: ${relative}`);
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
