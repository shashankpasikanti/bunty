import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadCommandCenterReadModel, normalizeCommandCenterProjectId } from "../apps/web/app/api/command-center-read-model.js";
import { readExternalProject } from "../apps/web/app/api/external-project-read-model.js";

const repoRoot = process.cwd();

describe("Command Center read model", () => {
  it("uses the registered project and canonical mission/evidence sources", () => {
    const model = loadCommandCenterReadModel(repoRoot, "PRJ-BUNTY");
    assert.equal(model.projectId, "PRJ-BUNTY");
    assert.ok(model.projects.some((project) => project.id === "PRJ-PHASE1000"));
    assert.ok(model.projects.every((project) => !project.repository.includes(repoRoot)));
    assert.equal(model.runtime.coreTag, "bunty-v0.1-core");
    assert.ok(Array.isArray(model.missions));
    assert.ok(Array.isArray(model.verification));
    assert.ok(Array.isArray(model.attestations));
    assert.ok(Array.isArray(model.incidents));
    assert.ok(Array.isArray(model.decisions));
    assert.equal(JSON.stringify(model).includes(repoRoot), false);
    assert.equal(JSON.stringify(model).match(/(?:sk-|OPENAI_API_KEY=|DATABASE_URL=)/i), null);
  });

  it("rejects malformed and unregistered project identifiers before reading a path", () => {
    assert.throws(() => normalizeCommandCenterProjectId("C:\\secret\\.env"), /Invalid project identifier/);
    assert.throws(() => loadCommandCenterReadModel(repoRoot, "PRJ-NOT-REGISTERED"), /Project is not registered/);
  });

  it("returns UNKNOWN for missing repository evidence instead of inventing health", () => {
    const root = mkdtempSync(join(tmpdir(), "bunty-command-center-"));
    try {
      const model = loadCommandCenterReadModel(root, "PRJ-BUNTY");
      assert.equal(model.runtime.availability, "UNKNOWN");
      assert.equal(model.runtime.head, null);
      assert.deepEqual(model.attestations, []);
      assert.equal(model.modelUsage.availability, "UNKNOWN");
      assert.equal(model.modelUsage.modelCalls, null);
      assert.ok(model.projects.every((project) => project.repository === "BUNTY workspace" || project.repository.startsWith("registered fixture:")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps registered project selection isolated from mission state", () => {
    const model = loadCommandCenterReadModel(repoRoot, "PRJ-FIXTURECLEAN0");
    assert.equal(model.projectId, "PRJ-FIXTURECLEAN0");
    assert.deepEqual(model.missions, []);
    assert.deepEqual(model.verification, []);
    assert.ok(model.attestations.every((item) => item.projectId === "PRJ-FIXTURECLEAN0"));
    assert.ok(model.projects.find((project) => project.id === "PRJ-FIXTURECLEAN0")?.repository.startsWith("registered fixture:"));
  });

  it("reads Project Connect through the external read-only adapter", () => {
    const model = loadCommandCenterReadModel(repoRoot, "PRJ-CONNECT");
    const project = model.projects.find((item) => item.id === "PRJ-CONNECT");
    assert.ok(project);
    assert.equal(project.currentMissionId, null);
    assert.equal(project.details?.writeCapability, "DISABLED");
    assert.match(project.details?.gitState ?? "", /^(?:NOT_A_GIT_REPOSITORY|GIT_METADATA_PRESENT; branch\/HEAD not exposed by this non-executing adapter)$/);
    assert.match(project.details?.stack ?? "", /Next\.js|Express|PostgreSQL/);
    assert.match(project.details?.documentation ?? "", /README\.md/);
    assert.deepEqual(model.missions, []);
    assert.deepEqual(model.verification, []);
    assert.deepEqual(model.attestations, []);
    assert.equal(JSON.stringify(project).includes(repoRoot), false);
    assert.equal(JSON.stringify(project).match(/(?:\.env|OPENROUTER_API_KEY|DATABASE_URL=|sk-)/i), null);
  });

  it("fails closed for an invalid registered path and preserves UNKNOWN evidence", () => {
    const project = readExternalProject({ PROJECT_ID: "PRJ-CONNECT", NAME: "Project Connect", REPOSITORY: `${repoRoot}\\..\\not-registered` });
    assert.equal(project.availability, "UNAVAILABLE");
    assert.equal(project.health, "UNKNOWN");
    assert.equal(project.details?.writeCapability, "DISABLED");
    assert.equal(project.details?.evidence, "INVALID_REGISTERED_PATH");
  });

  it("does not expose a missing external repository or any write capability", () => {
    const project = readExternalProject({ PROJECT_ID: "PRJ-CONNECT", NAME: "Project Connect", REPOSITORY: join(tmpdir(), "missing-project-connect") });
    assert.equal(project.availability, "UNAVAILABLE");
    assert.equal(project.readiness, "UNAVAILABLE");
    assert.equal(project.details?.writeCapability, "DISABLED");
    assert.equal(project.currentMissionId, null);
  });
});
