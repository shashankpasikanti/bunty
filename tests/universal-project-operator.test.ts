import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runGit } from "../services/engineering-executor/src/index.js";
import { readLedger, verifyLedger } from "../services/self-development/src/audit-ledger.js";
import { auditUnregisteredLocalProject, UniversalProjectOperator, operatorProjectScopeAllowed, universalOperatorLedgerPath } from "../services/self-development/src/universal-project-operator.js";

const HUMAN = "USR-OPERATORTEST1";

function fixtureRoot(): { readonly buntyRoot: string; readonly projectRoot: string } {
  const buntyRoot = mkdtempSync(join(tmpdir(), "bunty-universal-root-"));
  const projectRoot = mkdtempSync(join(tmpdir(), "bunty-universal-project-"));
  mkdirSync(join(buntyRoot, "docs", "roadmap"), { recursive: true });
  writeFileSync(join(buntyRoot, "docs", "roadmap", "BUNTY_PROJECT_REGISTRY.json"), JSON.stringify({ projects: [{ PROJECT_ID: "PRJ-GENERIC", NAME: "Generic Project", REPOSITORY: projectRoot, SOURCE_TYPE: "LOCAL_REPOSITORY", PROJECT_TYPE: "SAAS_APPLICATION", TECH_STACK: "TypeScript, React", WRITE_POLICY: "HUMAN_APPROVAL_REQUIRED" }, { PROJECT_ID: "PRJ-ADE", NAME: "ADE", REPOSITORY: join(buntyRoot, "missing-ade"), SOURCE_TYPE: "LOCAL_DIRECTORY" }] }, null, 2));
  return { buntyRoot, projectRoot };
}

function seedProject(projectRoot: string): void {
  mkdirSync(join(projectRoot, "apps", "web"), { recursive: true });
  mkdirSync(join(projectRoot, "srp-signal-site"), { recursive: true });
  mkdirSync(join(projectRoot, "node_modules", "ignored"), { recursive: true });
  mkdirSync(join(projectRoot, "dist"), { recursive: true });
  mkdirSync(join(projectRoot, ".tanstack"), { recursive: true });
  mkdirSync(join(projectRoot, ".tools"), { recursive: true });
  mkdirSync(join(projectRoot, "storage"), { recursive: true });
  writeFileSync(join(projectRoot, "package.json"), JSON.stringify({ name: "generic-project", workspaces: ["apps/*", "srp-signal-site"], scripts: { build: "tsc", typecheck: "tsc --noEmit", test: "node --test", dev: "vite" }, dependencies: { react: "1.0.0", express: "1.0.0" } }));
  writeFileSync(join(projectRoot, "apps", "web", "package.json"), JSON.stringify({ name: "web", scripts: { build: "next build" } }));
  writeFileSync(join(projectRoot, "srp-signal-site", "package.json"), JSON.stringify({ name: "signal-site", scripts: { build: "vite build" } }));
  writeFileSync(join(projectRoot, "apps", "web", "page.tsx"), "export default function Page() { return null; }\n");
  writeFileSync(join(projectRoot, "srp-signal-site", "index.ts"), "export const signalSite = true;\n");
  writeFileSync(join(projectRoot, "README.md"), "# Generic project\n");
  writeFileSync(join(projectRoot, ".env"), "DB_VALUE=fixture\n");
  writeFileSync(join(projectRoot, "apps", "web", ".env.local"), "KEY_VALUE=fixture\n");
  writeFileSync(join(projectRoot, ".env.example"), "EXAMPLE_VALUE=\n");
  writeFileSync(join(projectRoot, "node_modules", "ignored", "index.js"), "ignored\n");
  writeFileSync(join(projectRoot, "dist", "generated.js"), "ignored\n");
  writeFileSync(join(projectRoot, ".tanstack", "generated.js"), "ignored\n");
  writeFileSync(join(projectRoot, ".tools", "tool.js"), "ignored\n");
  writeFileSync(join(projectRoot, "storage", "runtime.db"), "ignored\n");
}

function cleanup(root: string): void { rmSync(root, { recursive: true, force: true }); }

describe("Universal Project Operator v0.1", () => {
  it("prepare is read-only for a local unregistered-style directory and requires approval", async () => {
    const { buntyRoot, projectRoot } = fixtureRoot();
    try {
      seedProject(projectRoot);
      const before = readFileSync(join(projectRoot, "package.json"), "utf8");
      const proposal = await new UniversalProjectOperator(buntyRoot, () => new Date("2026-10-16T00:00:00.000Z")).prepare("PRJ-GENERIC");
      assert.equal(proposal.REQUIRES_HUMAN_APPROVAL, true);
      assert.equal(proposal.PROJECT_WRITES_BEFORE_APPROVAL, false);
      assert.equal(existsSync(join(projectRoot, ".git")), false);
      assert.equal(existsSync(join(projectRoot, ".gitignore")), false);
      assert.equal(readFileSync(join(projectRoot, "package.json"), "utf8"), before);
      assert.ok(proposal.ACTIONS.some((item) => item.KIND === "PREPARE_PROJECT" && item.WRITES_PROJECT));
      assert.ok(proposal.AUDIT.components.some((item) => item.includes("apps/web")));
      assert.ok(proposal.AUDIT.components.some((item) => item.includes("srp-signal-site")));
      assert.equal(proposal.AUDIT.candidateBaselineFiles.some((file) => file.includes("node_modules") || file.includes("dist/") || file.includes(".tanstack") || file.includes(".tools") || file.includes("storage/")), false);
      assert.equal(proposal.AUDIT.candidateBaselineFiles.some((file) => file === ".env" || file.endsWith("/.env.local")), false);
      const unregistered = await auditUnregisteredLocalProject({ buntyRoot, projectId: "PRJ-LOCAL", projectPath: projectRoot, allowedRoots: [tmpdir()] });
      assert.equal(unregistered.profile.SOURCE_TYPE, "LOCAL_DIRECTORY");
      await assert.rejects(auditUnregisteredLocalProject({ buntyRoot, projectId: "PRJ-OUTSIDE", projectPath: projectRoot, allowedRoots: [join(tmpdir(), "different-root")] }), /outside the explicit operator allowlist/);
    } finally { cleanup(buntyRoot); cleanup(projectRoot); }
  });

  it("reject is a zero-write decision and records auditable evidence", async () => {
    const { buntyRoot, projectRoot } = fixtureRoot();
    try {
      seedProject(projectRoot);
      const operator = new UniversalProjectOperator(buntyRoot, () => new Date("2026-10-16T00:00:00.000Z"));
      const proposal = await operator.prepare("PRJ-GENERIC");
      const result = await operator.decide({ projectId: "PRJ-GENERIC", proposalId: proposal.PROPOSAL_ID, decision: "REJECT", actor: HUMAN });
      assert.equal(result.STATUS, "REJECTED");
      assert.deepEqual(result.ACTIONS_EXECUTED, []);
      assert.equal(existsSync(join(projectRoot, ".git")), false);
      assert.equal(existsSync(join(projectRoot, ".gitignore")), false);
      const ledger = readLedger(universalOperatorLedgerPath(buntyRoot, "PRJ-GENERIC"));
      assert.equal(verifyLedger(ledger).valid, true);
      assert.ok(ledger.some((entry) => entry.event === "PROJECT_OPERATOR_AUDITED"));
      assert.ok(ledger.some((entry) => entry.event === "PROJECT_OPERATOR_REJECTED"));
    } finally { cleanup(buntyRoot); cleanup(projectRoot); }
  });

  it("approves exactly the reviewed generic baseline, protects secrets, and includes nested project source", async () => {
    const { buntyRoot, projectRoot } = fixtureRoot();
    try {
      seedProject(projectRoot);
      assert.equal((await runGit(["init", "-q", "-b", "main"], projectRoot)).exitCode, 0);
      const operator = new UniversalProjectOperator(buntyRoot, () => new Date("2026-10-16T00:00:00.000Z"));
      const proposal = await operator.prepare("PRJ-GENERIC");
      const result = await operator.decide({ projectId: "PRJ-GENERIC", proposalId: proposal.PROPOSAL_ID, decision: "APPROVE", actor: HUMAN });
      assert.equal(result.STATUS, "APPLIED");
      assert.notEqual(result.BASELINE_COMMIT, "UNKNOWN");
      assert.ok(result.ACTIONS_EXECUTED.includes("STAGE_CHANGES"));
      assert.ok(result.ACTIONS_EXECUTED.includes("CREATE_COMMIT"));
      const tracked = (await runGit(["ls-files"], projectRoot)).stdout.split(/\r?\n/).filter(Boolean);
      assert.ok(tracked.includes("apps/web/page.tsx"));
      assert.ok(tracked.includes("srp-signal-site/index.ts"));
      assert.equal(tracked.some((file) => /^\.env(?:$|\.)/.test(file) || file.endsWith("/.env.local")), false);
      assert.equal(tracked.some((file) => file.startsWith("node_modules/") || file.startsWith("dist/") || file.startsWith(".tanstack/") || file.startsWith(".tools/") || file.startsWith("storage/")), false);
      assert.equal((await runGit(["remote"], projectRoot)).stdout.trim(), "", "operator never configures or pushes a remote");
      assert.ok(result.EVIDENCE_IDS.length > 0);
    } finally { cleanup(buntyRoot); cleanup(projectRoot); }
  });

  it("fails closed when the reviewed project state changes and refuses arbitrary project scope", async () => {
    const { buntyRoot, projectRoot } = fixtureRoot();
    try {
      seedProject(projectRoot);
      const operator = new UniversalProjectOperator(buntyRoot);
      const proposal = await operator.prepare("PRJ-GENERIC");
      writeFileSync(join(projectRoot, "apps", "web", "new.tsx"), "export const changed = true;\n");
      await assert.rejects(operator.decide({ projectId: "PRJ-GENERIC", proposalId: proposal.PROPOSAL_ID, decision: "APPROVE", actor: HUMAN }), /STALE_OPERATOR_PROPOSAL/);
      await assert.rejects(operator.prepare("PRJ-NOT-REGISTERED"), /not registered/);
      assert.equal(operatorProjectScopeAllowed({ userId: HUMAN as never, sessionId: "SES-OPERATORTEST1" as never, roles: ["OWNER"], scope: { tenantId: "ORG-DEVELOPMENT" as never, projectIds: ["PRJ-PHASE1000" as never] } }, buntyRoot, "PRJ-NOT-REGISTERED"), false);
    } finally { cleanup(buntyRoot); cleanup(projectRoot); }
  });
});
