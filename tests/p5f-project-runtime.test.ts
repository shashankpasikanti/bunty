import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "../services/engineering-executor/src/index.js";
import { protectedMatch } from "../services/self-development/src/protected-boundary.js";
import {
  PROJECT_STATE_FILES,
  PortfolioStore,
  ProjectStateError,
  ProjectStateStore,
  UNKNOWN,
  VERIFICATION_LADDER,
  confirmImport,
  continueExternalProject,
  importProposalPath,
  inspectProject,
  portabilityIssues,
  recordProjectRun,
  selectRuntimeServices,
  type AutopilotResult,
  type BuntyProjectRecord,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const HUMAN = "USR-P5FTESTHUMAN1";
const AT = "2026-10-08T00:00:00.000Z";
const now = () => new Date(AT);

async function externalRepo(name: string): Promise<string> {
  const repo = join(mkdtempSync(join(tmpdir(), "bunty-p5f-")), name);
  mkdirSync(join(repo, "docs"), { recursive: true });
  mkdirSync(join(repo, "src"), { recursive: true });
  mkdirSync(join(repo, "tests"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "# Connect\n");
  writeFileSync(join(repo, "package.json"), JSON.stringify({ name, scripts: { test: "node --test", build: "tsc" } }));
  writeFileSync(join(repo, "docs", "ROADMAP.md"), "# Roadmap\n");
  writeFileSync(join(repo, "docs", "architecture.md"), "# Architecture\n");
  writeFileSync(join(repo, "src", "index.ts"), "export const x = 1;\n");
  writeFileSync(join(repo, "tests", "index.test.ts"), "import 'node:test';\n");
  writeFileSync(join(repo, "Dockerfile"), "FROM node:22\n");
  await runGit(["init", "-q", "-b", "main"], repo);
  await runGit(["add", "-A"], repo);
  await runGit(["commit", "-q", "-m", "init"], repo);
  return repo;
}

const buntyRoot = () => mkdtempSync(join(tmpdir(), "bunty-p5f-root-"));
const listing = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).filter((item) => !item.startsWith(".git")).sort();

describe("P5 project-local state, import and portfolio (DEC-034)", () => {
  it("14. import inspects an external repository read-only and never invents completion", async () => {
    const root = buntyRoot();
    const repo = await externalRepo("connect");
    const before = listing(repo);
    const head = (await runGit(["rev-parse", "HEAD"], repo)).stdout.trim();
    const proposal = await inspectProject({ buntyRoot: root, projectPath: repo, now });
    assert.equal(proposal.PROJECT_ID, "PRJ-CONNECT");
    assert.equal(proposal.MODE, "READ_ONLY_INSPECTION");
    assert.equal(proposal.REQUIRES_HUMAN_CONFIRMATION, true);
    assert.equal(proposal.COMPLETION, UNKNOWN);
    assert.equal(proposal.CURRENT_PHASE, UNKNOWN);
    assert.equal(proposal.SOURCE.HEAD, head);
    assert.equal(proposal.SOURCE.UNCOMMITTED_CHANGES, 0);
    assert.equal(proposal.FINDINGS.README, true);
    assert.deepEqual(proposal.FINDINGS.SCRIPTS, ["test", "build"]);
    assert.ok(proposal.FINDINGS.ROADMAP_CANDIDATES.includes("docs/ROADMAP.md"));
    assert.ok(proposal.FINDINGS.ARCHITECTURE_DOCS.includes("docs/architecture.md"));
    assert.ok(proposal.FINDINGS.DEPLOYMENT_HINTS.includes("Dockerfile"));
    assert.equal(proposal.FINDINGS.TEST_FILES, 1);
    assert.deepEqual(listing(repo), before, "inspection writes nothing into the repository");
    assert.equal(existsSync(join(repo, ".bunty")), false);
    assert.equal((await runGit(["status", "--porcelain"], repo)).stdout.trim(), "");
    assert.deepEqual(portabilityIssues(JSON.parse(readFileSync(importProposalPath(root, "PRJ-CONNECT"), "utf8"))), [], "the proposal holds only repo-relative paths");
    await assert.rejects(inspectProject({ buntyRoot: root, projectPath: root }), ProjectStateError, "BUNTY is not imported as an external project");
    await assert.rejects(inspectProject({ buntyRoot: root, projectPath: repo, projectId: "PRJ-BUNTY" }), /not an importable project ID/);
  });

  it("14. confirming an import needs a human and creates only the missing .bunty/ files", async () => {
    const root = buntyRoot();
    const repo = await externalRepo("connect");
    await inspectProject({ buntyRoot: root, projectPath: repo, now });
    assert.throws(() => confirmImport({ buntyRoot: root, projectId: "PRJ-CONNECT", confirmedBy: "SVC-IMPLEMENTER01", now }), /human identity/);
    assert.equal(existsSync(join(repo, ".bunty")), false);
    mkdirSync(join(repo, ".bunty"));
    writeFileSync(join(repo, ".bunty", "ROADMAP.md"), "# Owner's roadmap\n");
    const confirmed = confirmImport({ buntyRoot: root, projectId: "PRJ-CONNECT", confirmedBy: HUMAN, now });
    assert.equal(confirmed.created.length, Object.keys(PROJECT_STATE_FILES).length - 1);
    assert.deepEqual(confirmed.kept, [".bunty/ROADMAP.md"]);
    assert.equal(readFileSync(join(repo, ".bunty", "ROADMAP.md"), "utf8"), "# Owner's roadmap\n", "existing files are never overwritten");
    const store = new ProjectStateStore(repo, "PRJ-CONNECT");
    assert.equal(store.project().IMPORT_CONFIRMED_BY, HUMAN);
    const state = store.currentState();
    assert.equal(state.VERIFICATION_LEVEL, UNKNOWN);
    assert.equal(state.LAST_APPROVED_COMMIT, UNKNOWN);
    assert.match(state.DEPLOYMENT_STATE, /HINTS_FOUND/);
    for (const file of Object.values(PROJECT_STATE_FILES)) {
      const content = readFileSync(join(repo, ".bunty", file), "utf8");
      assert.deepEqual(portabilityIssues(content), [], file);
    }
    assert.throws(() => confirmImport({ buntyRoot: root, projectId: "PRJ-OTHER", confirmedBy: HUMAN, now }), /No inspection found/);
  });

  it("15. project-local state survives a restart and project continue reloads it", async () => {
    const root = buntyRoot();
    const repo = await externalRepo("connect");
    await inspectProject({ buntyRoot: root, projectPath: repo, now });
    confirmImport({ buntyRoot: root, projectId: "PRJ-CONNECT", confirmedBy: HUMAN, now });
    new ProjectStateStore(repo, "PRJ-CONNECT").updateCurrentState({ CURRENT_MISSION: "MSN-CONNECT00000001", KNOWN_ERRORS: ["ERR-CONNECTKNOWN01"], NEXT_RECOMMENDED_ACTION: "Fix the login redirect." }, AT);
    const reopened = new ProjectStateStore(repo, "PRJ-CONNECT").currentState();
    assert.equal(reopened.CURRENT_MISSION, "MSN-CONNECT00000001");
    assert.deepEqual(reopened.KNOWN_ERRORS, ["ERR-CONNECTKNOWN01"]);
    const result = continueExternalProject({ buntyRoot: root, projectId: "PRJ-CONNECT", runId: "RUN-P5FCONTINUE01", now });
    assert.equal(result.verdict, "POLICY_BLOCKED", "governed execution is enabled only for PRJ-BUNTY");
    assert.ok(result.messages.some((line) => line.includes("MSN-CONNECT00000001")));
    assert.ok(result.messages.some((line) => line.includes("Fix the login redirect.")));
    assert.ok(result.messages.some((line) => line.includes(`Completion: ${UNKNOWN}`)));
    const history = new ProjectStateStore(repo, "PRJ-CONNECT").read<{ RUNS: { COMMAND: string; OUTCOME: string }[] }>("runHistory")!;
    assert.deepEqual(history.RUNS.map((run) => [run.COMMAND, run.OUTCOME]), [["project continue", "POLICY_BLOCKED"]]);
    const entry = new PortfolioStore(root).entry("PRJ-CONNECT")!;
    assert.equal(entry.CURRENT_MISSION, "MSN-CONNECT00000001");
    assert.equal(entry.STATUS, "POLICY_BLOCKED");
    assert.deepEqual(portabilityIssues(new PortfolioStore(root).state()), [], "the portfolio summary is portable; locations stay machine-local");
    const unknown = continueExternalProject({ buntyRoot: root, projectId: "PRJ-NEVERIMPORTED", runId: "RUN-P5FCONTINUE02", now });
    assert.equal(unknown.verdict, "HUMAN_DECISION_REQUIRED");
  });

  it("16. no cross-project contamination: stores, locations and writes fail closed", async () => {
    const root = buntyRoot();
    const connect = await externalRepo("connect");
    const shop = await externalRepo("shop");
    await inspectProject({ buntyRoot: root, projectPath: connect, now });
    await inspectProject({ buntyRoot: root, projectPath: shop, now });
    confirmImport({ buntyRoot: root, projectId: "PRJ-CONNECT", confirmedBy: HUMAN, now });
    confirmImport({ buntyRoot: root, projectId: "PRJ-SHOP", confirmedBy: HUMAN, now });
    const shopState = readFileSync(join(shop, ".bunty", "CURRENT_STATE.json"), "utf8");

    assert.throws(() => new ProjectStateStore(shop, "PRJ-CONNECT").project(), /belongs to PRJ-SHOP/);
    assert.throws(() => new ProjectStateStore(shop, "PRJ-CONNECT").updateCurrentState({ CURRENT_MISSION: "X" }, AT), /belongs to PRJ-SHOP/);
    const connectStore = new ProjectStateStore(connect, "PRJ-CONNECT");
    assert.throws(() => connectStore.write("incidents", { SCHEMA: 1, PROJECT_ID: "PRJ-SHOP", INCIDENTS: [] }), /refused by the PRJ-CONNECT store/);
    assert.throws(() => connectStore.write("incidents", { SCHEMA: 1, PROJECT_ID: "PRJ-CONNECT", INCIDENTS: [{ note: "see C:\\Users\\someone\\secrets.txt" }] }), /not portable/);
    assert.throws(() => connectStore.write("deployment", { SCHEMA: 1, PROJECT_ID: "PRJ-CONNECT", API_TOKEN: "x".repeat(12) }), /not portable/);
    assert.throws(() => new PortfolioStore(root).setLocation("PRJ-SHOP2", shop), /already registered as PRJ-SHOP/);
    await assert.rejects(inspectProject({ buntyRoot: root, projectPath: shop, projectId: "PRJ-CONNECT" }), /already registered as PRJ-SHOP/);
    assert.throws(() => new ProjectStateStore(connect, "not-a-project"), ProjectStateError);

    continueExternalProject({ buntyRoot: root, projectId: "PRJ-CONNECT", runId: "RUN-P5FCONTINUE03", now });
    assert.equal(readFileSync(join(shop, ".bunty", "CURRENT_STATE.json"), "utf8"), shopState, "continuing one project never touches another");
    assert.equal(new ProjectStateStore(shop, "PRJ-SHOP").read<{ RUNS: unknown[] }>("runHistory")!.RUNS.length, 0);
    assert.deepEqual(new PortfolioStore(root).state().PROJECTS.map((item) => item.PROJECT_ID), ["PRJ-CONNECT", "PRJ-SHOP"]);
  });

  it("selects the minimum runtime services for task class and never starts UI for backend-only work", () => {
    const backend = selectRuntimeServices("BACKEND", { projectId: "PRJ-CONNECT", services: ["backend"], dependencies: ["backend"] });
    assert.deepEqual([backend.status, backend.services], ["READY", ["backend"]]);
    assert.equal(backend.services.includes("frontend"), false);
    assert.equal(backend.services.includes("browser"), false);

    assert.deepEqual(selectRuntimeServices("LIGHT", { projectId: "PRJ-CONNECT" }).services, []);
    assert.deepEqual(selectRuntimeServices("BACKEND", { projectId: "PRJ-CONNECT", dependencies: ["backend", "database"] }).services, ["backend", "database"]);
    assert.deepEqual(selectRuntimeServices("UI", { projectId: "PRJ-CONNECT", dependencies: ["api"] }).services, ["frontend", "backend", "browser"]);
    assert.deepEqual(selectRuntimeServices("UNIT_TEST", { projectId: "PRJ-CONNECT", dependencies: ["backend"] }).services, ["backend", "test"]);
    assert.deepEqual(selectRuntimeServices("E2E", { projectId: "PRJ-CONNECT", dependencies: ["database"] }).services, ["frontend", "backend", "database", "browser", "test"]);
    assert.deepEqual(selectRuntimeServices("HEAVY_CERTIFICATION", { projectId: "PRJ-CONNECT", services: ["frontend", "backend", "docker"] }).services, ["docker", "test"]);
    const unknown = selectRuntimeServices("BACKEND", { projectId: "PRJ-CONNECT", dependencies: ["backend", "queue" as any] });
    assert.equal(unknown.status, "HUMAN_DECISION");
    assert.match(unknown.issues.join(" "), /Unknown runtime dependency/);
    assert.deepEqual(unknown.processPolicy, {
      startOnlySelectedServices: true,
      trackOnlyBuntyStartedProcesses: true,
      cleanupOnlyBuntyOwnedProcesses: true,
      neverKillUnrelatedUserProcesses: true,
    });
  });

  it("20. NO_FALSE_DONE: run records never raise the verification level, and PRJ-BUNTY's committed .bunty/ is honest and portable", () => {
    const root = buntyRoot();
    const store = new ProjectStateStore(root, "PRJ-BUNTY");
    const record: BuntyProjectRecord = { SCHEMA: 1, PROJECT_ID: "PRJ-BUNTY", NAME: "BUNTY", TRUTH: "PROJECT_LOCAL", CANONICAL_SOURCES: {}, IMPORT_CONFIRMED_BY: null, CREATED_AT: AT };
    store.initialize(record, AT);
    const result = { outcome: "HUMAN_GATE", gate: "MISSION_COMPLETION", messages: [], evidence: [], actions: [], checkpoint: { SCHEMA: 1, CURRENT_PROJECT: "PRJ-BUNTY", ENVIRONMENT_ID: "ENV-LOCAL", RUN_ID: "RUN-P5FAUTOPILOT01", CURRENT_MISSION: "MSN-P5FMISSION0001", CURRENT_CAPABILITY: "CAP-MSN-002", CURRENT_SLICE: null, CURRENT_WORK_ID: null, CURRENT_STAGE: "HUMAN_GATE", LAST_SUCCESSFUL_STAGE: "PARENT_VERIFICATION", PENDING_APPROVAL: { GATE: "MISSION_COMPLETION", REF: "MSN-P5FMISSION0001", ACTION: "complete" }, BLOCKERS: [], INCIDENTS: [], RETRY_STATE: { ATTEMPTS: [], RUN_RECOVERIES: 0 }, LAST_ACCEPTED_COMMIT: "2".repeat(40), NEXT_ACTION: "complete", UPDATED_AT: AT }, incident: null, nextAction: "Human: complete the mission.", modelCalls: 0, exitCode: 0 } as unknown as AutopilotResult;
    recordProjectRun({ buntyRoot: root, projectRoot: root, projectId: "PRJ-BUNTY", result, command: "autopilot", now });
    const state = store.currentState();
    assert.equal(state.VERIFICATION_LEVEL, UNKNOWN, "a gate reached by the autopilot is not a verification level");
    assert.equal(state.CURRENT_MISSION, "MSN-P5FMISSION0001");
    assert.deepEqual(state.PENDING_WORK, ["MISSION_COMPLETION MSN-P5FMISSION0001"]);
    assert.equal(state.LAST_APPROVED_COMMIT, "2".repeat(40));
    assert.deepEqual(VERIFICATION_LADDER, ["NONE", "IMPLEMENTED", "SUBSYSTEM_VERIFIED", "INTEGRATION_VERIFIED", "FULL_REGRESSION_VERIFIED", "SECURITY_VERIFIED", "END_TO_END_CERTIFIED", "PROVEN"]);

    const committed = new ProjectStateStore(repoRoot, "PRJ-BUNTY");
    assert.equal(committed.project().TRUTH, "PROJECT_LOCAL");
    for (const file of Object.values(PROJECT_STATE_FILES)) {
      const path = join(repoRoot, ".bunty", file);
      assert.ok(existsSync(path), file);
      assert.deepEqual(portabilityIssues(readFileSync(path, "utf8")), [], file);
    }
    const list = (JSON.parse(readFileSync(join(repoRoot, "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json"), "utf8")) as { capabilities: { CAPABILITY_ID: string; STATUS: string; VERIFICATION_LEVEL: string }[] }).capabilities;
    const auto = list.find((item) => item.CAPABILITY_ID === "CAP-OPS-AUTO-001");
    assert.ok(auto, "the autopilot capability is registered");
    assert.notEqual(auto!.STATUS, "DONE", "routine technical success is not product-level DONE");
    assert.ok(["IMPLEMENTED", "SUBSYSTEM_VERIFIED"].includes(auto!.VERIFICATION_LEVEL));
    const msn = list.find((item) => item.CAPABILITY_ID === "CAP-MSN-002");
    assert.notEqual(msn?.STATUS, "DONE", "CAP-MSN-002 was not started or finished by this task");
  });

  it("protects project-local state and the p5e/p5f governance tests", () => {
    assert.equal(protectedMatch(".bunty/PROJECT.json")?.ruleId, "GATE-PROJECT-STATE");
    assert.equal(protectedMatch("tests/p5f-project-runtime.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5F");
    assert.equal(protectedMatch("tests/p5e-autopilot.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5E");
  });
});
