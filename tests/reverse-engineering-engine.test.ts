import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { reverseEngineerProject } from "../services/self-development/src/reverse-engineering-engine.js";

const NOW = () => new Date("2026-10-16T00:00:00.000Z");

function makeRoot(): { readonly root: string; readonly projectA: string; readonly projectB: string } {
  const root = mkdtempSync(join(tmpdir(), "bunty-re-001-root-"));
  const projectA = mkdtempSync(join(tmpdir(), "bunty-re-001-a-"));
  const projectB = mkdtempSync(join(tmpdir(), "bunty-re-001-b-"));
  mkdirSync(join(root, "docs", "roadmap"), { recursive: true });
  writeFileSync(join(root, "docs", "roadmap", "BUNTY_PROJECT_REGISTRY.json"), JSON.stringify({ projects: [
    { PROJECT_ID: "PRJ-BUNTY", NAME: "BUNTY Fixture", REPOSITORY: root, PROJECT_TYPE: "SAAS_APPLICATION", TECH_STACK: "TypeScript" },
    { PROJECT_ID: "PRJ-CONNECT", NAME: "Project Connect fixture", REPOSITORY: projectA, PROJECT_TYPE: "UNKNOWN", TECH_STACK: "UNKNOWN", WRITE_POLICY: "HUMAN_APPROVAL_REQUIRED" },
    { PROJECT_ID: "PRJ-BETA", NAME: "Beta", REPOSITORY: projectB, PROJECT_TYPE: "WEBSITE", TECH_STACK: "UNKNOWN", WRITE_POLICY: "HUMAN_APPROVAL_REQUIRED" },
  ] }, null, 2));
  return { root, projectA, projectB };
}

function seedProject(path: string, marker: string): void {
  mkdirSync(join(path, "apps", "web"), { recursive: true });
  mkdirSync(join(path, "services", "api"), { recursive: true });
  mkdirSync(join(path, "domain"), { recursive: true });
  mkdirSync(join(path, "roles"), { recursive: true });
  mkdirSync(join(path, "workflows"), { recursive: true });
  mkdirSync(join(path, "docs"), { recursive: true });
  mkdirSync(join(path, "prisma"), { recursive: true });
  mkdirSync(join(path, "tests"), { recursive: true });
  mkdirSync(join(path, "node_modules", "should-not-appear"), { recursive: true });
  writeFileSync(join(path, "package.json"), JSON.stringify({ name: marker, description: `${marker} platform`, scripts: { build: "next build", test: "node --test", dev: "next dev" }, dependencies: { next: "1", react: "1", express: "1", prisma: "1", pg: "1", openai: "1" } }));
  writeFileSync(join(path, "apps", "web", "package.json"), JSON.stringify({ name: `${marker}-web` }));
  writeFileSync(join(path, "services", "api", "package.json"), JSON.stringify({ name: `${marker}-api` }));
  writeFileSync(join(path, "domain", "candidate.ts"), "export type Candidate = unknown;\n");
  writeFileSync(join(path, "roles", "recruiter.ts"), "export const recruiter = true;\n");
  writeFileSync(join(path, "workflows", "application.ts"), "const state = RUNNING;\n");
  writeFileSync(join(path, "services", "api", "route.ts"), "export const GET = () => null;\n");
  writeFileSync(join(path, "prisma", "schema.prisma"), "model Candidate { id String @id }\n");
  writeFileSync(join(path, "tests", "application.test.ts"), "test('application', () => {});\n");
  writeFileSync(join(path, "docs", "workflow.md"), "# Workflow\n\nDRAFT -> APPROVED\n");
  writeFileSync(join(path, "Dockerfile"), "FROM node\n");
  writeFileSync(join(path, ".env"), "TOP_SECRET_VALUE=must-not-return\nDB_PASSWORD=fixture-only\n");
  writeFileSync(join(path, ".env.example"), "DB_PASSWORD=\nPUBLIC_ORIGIN=\n");
  writeFileSync(join(path, "node_modules", "should-not-appear", "secret.ts"), "TOP_SECRET_VALUE\n");
}

function cleanup(...roots: readonly string[]): void { for (const root of roots) rmSync(root, { recursive: true, force: true }); }

describe("RE-001 Universal Reverse Engineering Engine", () => {
  it("builds a generic evidence-backed understanding without writing the target", async () => {
    const { root, projectA, projectB } = makeRoot();
    try {
      seedProject(projectA, "alpha");
      writeFileSync(join(projectB, "beta-only.txt"), "beta\n");
      const before = readFileSync(join(projectA, "package.json"), "utf8");
      const result = await reverseEngineerProject(root, "PRJ-CONNECT", NOW);
      const serialized = JSON.stringify(result);
      assert.equal(result.READ_ONLY, true);
      assert.equal(result.MODEL_CALLS, 0);
      assert.equal(result.PROTECTION.EXTERNAL_PROJECT_WRITES, 0);
      assert.equal(result.PROTECTION.GIT_WRITES, 0);
      assert.equal(result.PROTECTION.SECRET_VALUES_RETURNED, 0);
      assert.equal(readFileSync(join(projectA, "package.json"), "utf8"), before);
      assert.equal(existsSync(join(projectA, ".git")), false);
      assert.equal(serialized.includes("TOP_SECRET_VALUE=must-not-return"), false);
      assert.equal(serialized.includes("fixture-only"), false);
      assert.ok(serialized.includes("DB_PASSWORD"));
      const technology = Array.isArray(result.UNDERSTANDING.TECHNOLOGY.VALUE) ? result.UNDERSTANDING.TECHNOLOGY.VALUE : [];
      const entities = Array.isArray(result.UNDERSTANDING.BUSINESS_ENTITIES.VALUE) ? result.UNDERSTANDING.BUSINESS_ENTITIES.VALUE : [];
      const roles = Array.isArray(result.UNDERSTANDING.ROLES.VALUE) ? result.UNDERSTANDING.ROLES.VALUE : [];
      const apis = Array.isArray(result.UNDERSTANDING.APIS.VALUE) ? result.UNDERSTANDING.APIS.VALUE : [];
      const stores = Array.isArray(result.UNDERSTANDING.DATA_STORES.VALUE) ? result.UNDERSTANDING.DATA_STORES.VALUE : [];
      assert.ok(technology.includes("Next.js"));
      assert.ok(technology.includes("Express"));
      assert.ok(entities.includes("Candidate"));
      assert.ok(roles.includes("Recruiter"));
      assert.ok(apis.some((value) => value.includes("route.ts")));
      assert.ok(stores.some((value) => value.includes("schema.prisma")));
      assert.equal(result.UNDERSTANDING.PROJECT_TYPE.STATUS, "UNKNOWN");
      assert.ok(result.CONFLICTS.some((item) => item.FIELD === "WORKFLOWS"));
      assert.equal(result.UNDERSTANDING.WORKFLOWS.STATUS, "CONFLICTING");
      for (const [field, value] of Object.entries(result.UNDERSTANDING)) {
        if (field === "PROJECT_ID") continue;
        const claim = value as { readonly VALUE?: unknown; readonly STATUS?: string; readonly CONFIDENCE?: string; readonly SOURCE?: string; readonly PROVENANCE?: string; readonly LAST_OBSERVED?: string; readonly EVIDENCE: readonly string[] };
        assert.ok(claim.VALUE !== undefined && claim.STATUS && claim.CONFIDENCE && claim.SOURCE && claim.PROVENANCE && claim.LAST_OBSERVED, field);
        assert.ok(claim.EVIDENCE.length > 0);
      }
      assert.equal(result.EVIDENCE.every((item) => item.SECRET_VALUES_REDACTED), true);
      assert.equal(result.UNDERSTANDING.MODULES.VALUE.includes("node_modules"), false);
      assert.equal(result.UNDERSTANDING.MODULES.VALUE.includes("beta-only"), false);
      assert.ok(result.RELATIONSHIPS.length > 0);
    } finally { cleanup(root, projectA, projectB); }
  });

  it("uses the same generic engine for the BUNTY profile and isolates project selection", async () => {
    const { root, projectA, projectB } = makeRoot();
    try {
      seedProject(root, "bunty-fixture");
      writeFileSync(join(projectA, "alpha-only.txt"), "alpha\n");
      writeFileSync(join(projectB, "beta-only.txt"), "beta\n");
      const bunty = await reverseEngineerProject(root, "PRJ-BUNTY", NOW);
      assert.equal(bunty.PROJECT_ID, "PRJ-BUNTY");
      assert.equal(bunty.PROFILE.PROJECT_TYPE, "SAAS_APPLICATION");
      assert.equal(bunty.PROTECTION.EXTERNAL_INTEGRATION_CALLS, 0);
      await assert.rejects(reverseEngineerProject(root, "PRJ-NOT-REGISTERED", NOW), /not registered/);
      const traversalRoot = join(root, "..", "outside");
      writeFileSync(join(root, "docs", "roadmap", "BUNTY_PROJECT_REGISTRY.json"), JSON.stringify({ projects: [{ PROJECT_ID: "PRJ-BETA", NAME: "Beta", REPOSITORY: traversalRoot }] }));
      await assert.rejects(reverseEngineerProject(root, "PRJ-BETA", NOW), /not registered/);
      assert.equal(JSON.stringify(bunty).includes("alpha-only"), false);
      assert.equal(JSON.stringify(bunty).includes("beta-only"), false);
    } finally { cleanup(root, projectA, projectB); }
  });
});
