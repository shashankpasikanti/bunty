import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import { runGit } from "../../engineering-executor/src/workspace.js";
import { writeFileAtomicSync } from "./atomic-file.js";
import { AuditLedger } from "./audit-ledger.js";

export type UniversalSourceType = "LOCAL_REPOSITORY" | "LOCAL_DIRECTORY" | "GITHUB" | "CLOUD_REPOSITORY" | "GENERATED_WORKSPACE";
export type UniversalProjectType = "WEBSITE" | "SAAS_APPLICATION" | "AI_RAG_AGENT" | "BACKEND_API" | "AUTOMATION" | "UNKNOWN";
export type UniversalActionKind = "READ_PROJECT" | "AUDIT_PROJECT" | "REGISTER_PROJECT" | "PREPARE_PROJECT" | "CREATE_PROJECT" | "PLAN_CHANGE" | "EDIT_FILES" | "RUN_BUILD" | "RUN_TYPECHECK" | "RUN_TESTS" | "RUN_SECURITY_CHECKS" | "CREATE_BRANCH" | "STAGE_CHANGES" | "CREATE_COMMIT" | "GENERATE_EVIDENCE";

export interface UniversalProjectProfile {
  readonly PROJECT_ID: string;
  readonly NAME: string;
  readonly SOURCE_TYPE: UniversalSourceType;
  readonly REPOSITORY: string;
  readonly PROJECT_TYPE: UniversalProjectType;
  readonly TECH_STACK: readonly string[];
  readonly PACKAGE_MANAGER: string;
  readonly BUILD_COMMAND: string;
  readonly TYPECHECK_COMMAND: string;
  readonly TEST_COMMAND: string;
  readonly LINT_COMMAND: string;
  readonly DEV_COMMAND: string;
  readonly DEPLOYMENT_PROFILE: string;
  readonly SECURITY_PROFILE: string;
  readonly DATA_SENSITIVITY: string;
  readonly WRITE_POLICY: string;
  readonly EXTERNAL_INTEGRATIONS: readonly string[];
  readonly CURRENT_BRANCH: string;
  readonly BASELINE_COMMIT: string;
  readonly HEALTH: string;
  readonly CURRENT_MISSION: string;
  readonly IGNORE_PATTERNS: readonly string[];
}

export interface UniversalProjectAudit {
  readonly git: { readonly present: boolean; readonly branch: string; readonly head: string; readonly dirtyFiles: number; readonly status: string };
  readonly sensitiveFileProtection: { readonly status: "PASS" | "NEEDS_HARDENING" | "UNKNOWN"; readonly unprotectedFiles: readonly string[]; readonly missingPatterns: readonly string[] };
  readonly components: readonly string[];
  readonly candidateBaselineFiles: readonly string[];
  readonly excludedCategories: readonly string[];
  readonly excludedFiles: readonly string[];
  readonly documentation: readonly string[];
  readonly scripts: readonly string[];
  readonly filesScanned: number;
  readonly truncated: boolean;
}

export interface UniversalOperatorAction {
  readonly ACTION_ID: string;
  readonly KIND: UniversalActionKind;
  readonly DESCRIPTION: string;
  readonly WRITES_PROJECT: boolean;
  readonly REQUIRES_HUMAN_APPROVAL: boolean;
}

export interface UniversalProjectProposal {
  readonly SCHEMA: 1;
  readonly PROPOSAL_ID: string;
  readonly PROJECT_ID: string;
  readonly PROFILE: UniversalProjectProfile;
  readonly AUDIT: UniversalProjectAudit;
  readonly ACTIONS: readonly UniversalOperatorAction[];
  readonly EXPECTED_STATE_HASH: string;
  readonly INSPECTED_AT: string;
  readonly REQUIRES_HUMAN_APPROVAL: true;
  readonly PROJECT_WRITES_BEFORE_APPROVAL: false;
  readonly NO_PUSH: true;
}

export interface UniversalProjectDiscovery {
  readonly profile: UniversalProjectProfile;
  readonly audit: UniversalProjectAudit;
  readonly expectedStateHash: string;
}

export interface UniversalOperatorResult {
  readonly PROJECT_ID: string;
  readonly PROPOSAL_ID: string;
  readonly DECISION: "APPROVED" | "REJECTED";
  readonly STATUS: "APPLIED" | "REJECTED";
  readonly ACTIONS_EXECUTED: readonly string[];
  readonly STAGED_FILES: readonly string[];
  readonly EXCLUDED_CATEGORIES: readonly string[];
  readonly BASELINE_COMMIT: string;
  readonly EVIDENCE_IDS: readonly string[];
  readonly FAILURES: readonly string[];
  readonly APPLIED_AT: string;
}

interface RawProjectEntry {
  readonly PROJECT_ID?: unknown;
  readonly NAME?: unknown;
  readonly REPOSITORY?: unknown;
  readonly STATUS?: unknown;
  readonly CURRENT_MISSION?: unknown;
  readonly TECH_STACK?: unknown;
  readonly PROJECT_TYPE?: unknown;
  readonly SOURCE_TYPE?: unknown;
  readonly PACKAGE_MANAGER?: unknown;
  readonly BUILD_COMMAND?: unknown;
  readonly TYPECHECK_COMMAND?: unknown;
  readonly TEST_COMMAND?: unknown;
  readonly LINT_COMMAND?: unknown;
  readonly DEV_COMMAND?: unknown;
  readonly DEPLOYMENT_PROFILE?: unknown;
  readonly SECURITY_PROFILE?: unknown;
  readonly DATA_SENSITIVITY?: unknown;
  readonly WRITE_POLICY?: unknown;
  readonly EXTERNAL_INTEGRATIONS?: unknown;
  readonly ONBOARDING_IGNORE_PATTERNS?: unknown;
}

const DEFAULT_IGNORE_PATTERNS = [
  ".env",
  ".env.*",
  "!.env.example",
  "**/.env",
  "**/.env.*",
  "!**/.env.example",
  "node_modules/",
  "dist/",
  "build/",
  "out/",
  "coverage/",
  ".next/",
  ".tanstack/",
  ".tools/",
  ".dev-logs/",
  ".loop-tmp/",
  "storage/",
  "*.log",
] as const;
const DEFAULT_IGNORED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", "out", "coverage", ".next", ".tanstack", ".tools", ".dev-logs", ".loop-tmp", "storage", "vendor"]);
const SENSITIVE_PATH = /(^|\/)\.env(?:$|\.)|(^|\/)(?:secrets?|credentials?|private)(?:\/|$)|\.(?:pem|key|p12)$/i;
const PROJECT_ID = /^PRJ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const SAFE_ACTIONS = new Set<UniversalActionKind>(["READ_PROJECT", "AUDIT_PROJECT", "REGISTER_PROJECT", "PREPARE_PROJECT", "CREATE_PROJECT", "PLAN_CHANGE", "EDIT_FILES", "RUN_BUILD", "RUN_TYPECHECK", "RUN_TESTS", "RUN_SECURITY_CHECKS", "CREATE_BRANCH", "STAGE_CHANGES", "CREATE_COMMIT", "GENERATE_EVIDENCE"]);
const REGISTRY_PATH = join("docs", "roadmap", "BUNTY_PROJECT_REGISTRY.json");

function text(value: unknown, fallback = "UNKNOWN"): string { return typeof value === "string" && value.length > 0 ? value : fallback; }
function strings(value: unknown): readonly string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
function hash(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function nowIso(now?: () => Date): string { return (now ?? (() => new Date()))().toISOString(); }
function operatorDirectory(root: string, projectId: string): string { return join(root, "artifacts", "portfolio", "operators", projectId); }
export function universalOperatorProposalPath(root: string, projectId: string): string { if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID."); return join(operatorDirectory(root, projectId), "proposal.json"); }
export function universalOperatorLedgerPath(root: string, projectId: string): string { if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID."); return join(operatorDirectory(root, projectId), "operator-ledger.jsonl"); }

function rawRegistryProject(root: string, projectId: string): RawProjectEntry | null {
  if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID.");
  try {
    const registry = JSON.parse(readFileSync(join(root, REGISTRY_PATH), "utf8")) as { projects?: unknown };
    const found = Array.isArray(registry.projects) ? registry.projects.find((item) => item && typeof item === "object" && (item as RawProjectEntry).PROJECT_ID === projectId) : undefined;
    return found && typeof found === "object" ? found as RawProjectEntry : null;
  } catch { return null; }
}

function packageData(path: string): { readonly raw: Record<string, unknown> | null; readonly scripts: readonly string[]; readonly dependencies: readonly string[] } {
  try {
    const raw = JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { raw: null, scripts: [], dependencies: [] };
    const value = raw as Record<string, unknown>;
    const scripts = value.scripts && typeof value.scripts === "object" && !Array.isArray(value.scripts) ? Object.keys(value.scripts as Record<string, unknown>) : [];
    const dependencies = [value.dependencies, value.devDependencies, value.peerDependencies].flatMap((item) => item && typeof item === "object" && !Array.isArray(item) ? Object.keys(item as Record<string, unknown>) : []);
    return { raw: value, scripts, dependencies };
  } catch { return { raw: null, scripts: [], dependencies: [] }; }
}

function packageManager(path: string, raw: RawProjectEntry, names: ReadonlySet<string>): string {
  if (text(raw.PACKAGE_MANAGER, "UNKNOWN") !== "UNKNOWN") return text(raw.PACKAGE_MANAGER);
  if (names.has("pnpm-lock.yaml")) return "pnpm";
  if (names.has("yarn.lock")) return "yarn";
  if (names.has("bun.lockb") || names.has("bun.lock")) return "bun";
  if (names.has("package-lock.json")) return "npm";
  return "UNKNOWN";
}

function commandFor(script: string, manager: string, scripts: readonly string[], explicit: unknown): string {
  if (typeof explicit === "string" && explicit.length > 0) return explicit;
  if (!scripts.includes(script)) return "UNKNOWN";
  if (manager === "yarn") return `yarn ${script}`;
  if (manager === "pnpm") return `pnpm ${script}`;
  if (manager === "bun") return `bun run ${script}`;
  return `npm run ${script}`;
}

function detectStack(names: ReadonlySet<string>, dependencies: readonly string[], raw: RawProjectEntry): readonly string[] {
  const known = text(raw.TECH_STACK, "").split(",").map((item) => item.trim()).filter(Boolean);
  const detected = new Set(known);
  const has = (name: string) => dependencies.some((item) => item.toLowerCase() === name || item.toLowerCase().includes(name.toLowerCase()));
  if (has("next")) detected.add("Next.js");
  if (has("react")) detected.add("React");
  if (has("nestjs") || has("@nestjs")) detected.add("NestJS");
  if (has("express")) detected.add("Express");
  if (has("prisma") || has("@prisma")) detected.add("Prisma");
  if (has("pg") || has("postgres")) detected.add("PostgreSQL");
  if (has("langchain") || has("openai") || has("anthropic") || has("llama")) detected.add("AI/RAG");
  if (names.has("Dockerfile") || [...names].some((name) => /^docker-compose.*\.ya?ml$/i.test(name))) detected.add("Docker");
  if (names.has("pyproject.toml") || names.has("requirements.txt")) detected.add("Python");
  return [...detected].length > 0 ? [...detected].sort() : ["UNKNOWN"];
}

async function gitFacts(path: string): Promise<UniversalProjectAudit["git"]> {
  if (!existsSync(join(path, ".git"))) return { present: false, branch: "UNKNOWN", head: "UNKNOWN", dirtyFiles: 0, status: "NOT_A_GIT_REPOSITORY" };
  const branch = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], path);
  const head = await runGit(["rev-parse", "--verify", "HEAD^{commit}"], path);
  const status = await runGit(["status", "--porcelain", "--untracked-files=all"], path);
  return { present: true, branch: branch.exitCode === 0 ? branch.stdout.trim() || "UNKNOWN" : "UNKNOWN", head: head.exitCode === 0 ? head.stdout.trim() || "UNKNOWN" : "UNKNOWN", dirtyFiles: status.exitCode === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : 0, status: status.exitCode === 0 ? "OBSERVED" : "UNKNOWN" };
}

function relativeSafe(path: string, root: string): string { return relative(root, path).replaceAll("\\", "/"); }
function excludedDirectory(name: string, relativePath: string, patterns: readonly string[]): boolean {
  if (DEFAULT_IGNORED_DIRECTORIES.has(name)) return true;
  return patterns.some((pattern) => pattern.replace(/^!/, "").replace(/\/$/, "") === name || pattern.replace(/^!/, "").replace(/\/$/, "") === relativePath);
}

function scan(path: string, ignorePatterns: readonly string[]): { readonly files: string[]; readonly excludedFiles: string[]; readonly categories: string[]; readonly names: Set<string>; readonly truncated: boolean } {
  const files: string[] = [];
  const excludedFiles: string[] = [];
  const categories = new Set<string>();
  const names = new Set<string>();
  let truncated = false;
  const visit = (current: string, prefix: string) => {
    if (files.length + excludedFiles.length >= 10_000) { truncated = true; return; }
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!prefix) names.add(entry.name);
      if (entry.name === ".git") { categories.add("GIT_METADATA"); continue; }
      if (entry.isDirectory()) {
        if (excludedDirectory(entry.name, rel, ignorePatterns)) { categories.add(entry.name); excludedFiles.push(`${rel}/`); continue; }
        visit(join(current, entry.name), rel);
      } else if (entry.isFile()) {
        if (SENSITIVE_PATH.test(rel) || /\.log$/i.test(entry.name)) { categories.add(SENSITIVE_PATH.test(rel) ? "SECRETS" : "LOGS"); excludedFiles.push(rel); continue; }
        files.push(rel);
      }
      if (truncated) return;
    }
  };
  visit(path, "");
  return { files: files.sort(), excludedFiles: excludedFiles.sort(), categories: [...categories].sort(), names, truncated };
}

async function ignored(path: string, relativePath: string, gitPresent: boolean): Promise<boolean> {
  if (!gitPresent) return false;
  return (await runGit(["check-ignore", "--no-index", "--quiet", "--", relativePath], path)).exitCode === 0;
}

function lineCovers(line: string, required: string): boolean {
  const clean = line.trim();
  if (clean === required || clean === required.replace(/\/$/, "")) return true;
  if (clean.startsWith("!") || !clean.includes("*")) return false;
  const expression = new RegExp(`^${clean.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}/?$`, "i");
  return expression.test(required);
}

function profileFor(raw: RawProjectEntry, projectId: string, path: string, audit: UniversalProjectAudit, packageInfo: ReturnType<typeof packageData>, names: ReadonlySet<string>): UniversalProjectProfile {
  const manager = packageManager(path, raw, names);
  const projectType = text(raw.PROJECT_TYPE, "UNKNOWN") as UniversalProjectType;
  const explicitSource = text(raw.SOURCE_TYPE, "");
  const source: UniversalSourceType = explicitSource && ["LOCAL_REPOSITORY", "LOCAL_DIRECTORY", "GITHUB", "CLOUD_REPOSITORY", "GENERATED_WORKSPACE"].includes(explicitSource) ? explicitSource as UniversalSourceType : audit.git.present ? "LOCAL_REPOSITORY" : "LOCAL_DIRECTORY";
  const integrations = strings(raw.EXTERNAL_INTEGRATIONS);
  return {
    PROJECT_ID: projectId,
    NAME: text(raw.NAME, projectId),
    SOURCE_TYPE: source,
    REPOSITORY: "REGISTERED_PROJECT_PATH",
    PROJECT_TYPE: projectType,
    TECH_STACK: detectStack(new Set(readdirSync(path, { withFileTypes: true }).map((item) => item.name)), packageInfo.dependencies, raw),
    PACKAGE_MANAGER: manager,
    BUILD_COMMAND: commandFor("build", manager, packageInfo.scripts, raw.BUILD_COMMAND),
    TYPECHECK_COMMAND: commandFor("typecheck", manager, packageInfo.scripts, raw.TYPECHECK_COMMAND),
    TEST_COMMAND: commandFor("test", manager, packageInfo.scripts, raw.TEST_COMMAND),
    LINT_COMMAND: commandFor("lint", manager, packageInfo.scripts, raw.LINT_COMMAND),
    DEV_COMMAND: commandFor("dev", manager, packageInfo.scripts, raw.DEV_COMMAND),
    DEPLOYMENT_PROFILE: text(raw.DEPLOYMENT_PROFILE),
    SECURITY_PROFILE: text(raw.SECURITY_PROFILE),
    DATA_SENSITIVITY: text(raw.DATA_SENSITIVITY),
    WRITE_POLICY: text(raw.WRITE_POLICY, "HUMAN_APPROVAL_REQUIRED"),
    EXTERNAL_INTEGRATIONS: integrations.length > 0 ? integrations : ["UNKNOWN"],
    CURRENT_BRANCH: audit.git.branch,
    BASELINE_COMMIT: audit.git.head,
    HEALTH: audit.git.status === "OBSERVED" ? "DISCOVERED" : "UNKNOWN",
    CURRENT_MISSION: text(raw.CURRENT_MISSION, "NONE"),
    IGNORE_PATTERNS: [...new Set([...DEFAULT_IGNORE_PATTERNS, ...strings(raw.ONBOARDING_IGNORE_PATTERNS)])],
  };
}

async function discover(root: string, projectId: string, projectPath: string, now: (() => Date) | undefined, registered: RawProjectEntry | null): Promise<{ readonly profile: UniversalProjectProfile; readonly audit: UniversalProjectAudit; readonly path: string; readonly stateHash: string }> {
  if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID.");
  const raw = registered ?? rawRegistryProject(root, projectId);
  if (!raw) throw new Error(`Project ${projectId} is not registered in the canonical project registry.`);
  const path = resolve(projectPath);
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error("Registered project repository is unavailable.");
  if (samePath(path, resolve(root))) throw new Error("BUNTY's own repository is not an external operator target.");
  const ignorePatterns = [...new Set([...DEFAULT_IGNORE_PATTERNS, ...strings(raw.ONBOARDING_IGNORE_PATTERNS)])];
  const scanned = scan(path, ignorePatterns);
  const git = await gitFacts(path);
  const packageInfo = packageData(path);
  const ignoreText = existsSync(join(path, ".gitignore")) ? readFileSync(join(path, ".gitignore"), "utf8") : "";
  const missingPatterns = ignorePatterns.filter((pattern) => !pattern.startsWith("!") && !ignoreText.split(/\r?\n/).some((line) => lineCovers(line, pattern)));
  const sensitive = scanned.excludedFiles.filter((file) => SENSITIVE_PATH.test(file));
  const unprotectedFiles: string[] = [];
  for (const file of sensitive) if (!(await ignored(path, file, git.present))) unprotectedFiles.push(file);
  const components = [...scanned.files.filter((file) => /(^|\/)package\.json$/.test(file) && file.split("/").length <= 3).map((file) => file.replace(/\/package\.json$/, "")), ...scanned.names.has("Dockerfile") ? ["Docker"] : []];
  const audit: UniversalProjectAudit = {
    git,
    sensitiveFileProtection: { status: git.present ? (unprotectedFiles.length === 0 && missingPatterns.length === 0 ? "PASS" : "NEEDS_HARDENING") : "UNKNOWN", unprotectedFiles, missingPatterns },
    components: [...new Set(components)].sort(),
    candidateBaselineFiles: scanned.files.filter((file) => !SENSITIVE_PATH.test(file) && !file.split("/").some((segment) => DEFAULT_IGNORED_DIRECTORIES.has(segment))),
    excludedCategories: scanned.categories,
    excludedFiles: scanned.excludedFiles,
    documentation: scanned.files.filter((file) => /(^|\/)(README|AGENTS|CONTRIBUTING|architecture|design|docs?)([^/]*)\.(md|mdx|txt)$/i.test(file)).slice(0, 100),
    scripts: packageInfo.scripts,
    filesScanned: scanned.files.length + scanned.excludedFiles.length,
    truncated: scanned.truncated,
  };
  const profile = profileFor(raw, projectId, path, audit, packageInfo, scanned.names);
  const stateHash = hash({ projectId, path: profile.REPOSITORY, head: git.head, branch: git.branch, dirtyFiles: git.dirtyFiles, ignoreText: hash(ignoreText), candidates: audit.candidateBaselineFiles, excluded: audit.excludedFiles, profile });
  return { profile, audit, path, stateHash };
}

function samePath(a: string, b: string): boolean { return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b; }
function action(kind: UniversalActionKind, description: string, writes: boolean): UniversalOperatorAction { return { ACTION_ID: kind, KIND: kind, DESCRIPTION: description, WRITES_PROJECT: writes, REQUIRES_HUMAN_APPROVAL: writes }; }

function registryProfile(raw: RawProjectEntry, projectId: string): UniversalProjectProfile {
  const stack = strings(raw.TECH_STACK);
  const source = text(raw.SOURCE_TYPE, "LOCAL_DIRECTORY");
  return {
    PROJECT_ID: projectId,
    NAME: text(raw.NAME, projectId),
    SOURCE_TYPE: ["LOCAL_REPOSITORY", "LOCAL_DIRECTORY", "GITHUB", "CLOUD_REPOSITORY", "GENERATED_WORKSPACE"].includes(source) ? source as UniversalSourceType : "LOCAL_DIRECTORY",
    REPOSITORY: "REGISTERED_PROJECT_PATH",
    PROJECT_TYPE: text(raw.PROJECT_TYPE) as UniversalProjectType,
    TECH_STACK: stack.length > 0 ? stack : text(raw.TECH_STACK).split(",").map((item) => item.trim()).filter(Boolean),
    PACKAGE_MANAGER: text(raw.PACKAGE_MANAGER),
    BUILD_COMMAND: text(raw.BUILD_COMMAND),
    TYPECHECK_COMMAND: text(raw.TYPECHECK_COMMAND),
    TEST_COMMAND: text(raw.TEST_COMMAND),
    LINT_COMMAND: text(raw.LINT_COMMAND),
    DEV_COMMAND: text(raw.DEV_COMMAND),
    DEPLOYMENT_PROFILE: text(raw.DEPLOYMENT_PROFILE),
    SECURITY_PROFILE: text(raw.SECURITY_PROFILE),
    DATA_SENSITIVITY: text(raw.DATA_SENSITIVITY),
    WRITE_POLICY: text(raw.WRITE_POLICY, "HUMAN_APPROVAL_REQUIRED"),
    EXTERNAL_INTEGRATIONS: strings(raw.EXTERNAL_INTEGRATIONS).length > 0 ? strings(raw.EXTERNAL_INTEGRATIONS) : ["UNKNOWN"],
    CURRENT_BRANCH: "UNKNOWN",
    BASELINE_COMMIT: "UNKNOWN",
    HEALTH: "UNKNOWN",
    CURRENT_MISSION: text(raw.CURRENT_MISSION, "NONE"),
    IGNORE_PATTERNS: [...new Set([...DEFAULT_IGNORE_PATTERNS, ...strings(raw.ONBOARDING_IGNORE_PATTERNS)])],
  };
}

export class UniversalProjectOperator {
  constructor(readonly buntyRoot: string, private readonly now: () => Date = () => new Date()) {}

  profile(projectId: string): UniversalProjectProfile | null {
    const raw = rawRegistryProject(this.buntyRoot, projectId);
    if (!raw) return null;
    return registryProfile(raw, projectId);
  }

  async prepare(projectId: string): Promise<UniversalProjectProposal> {
    const raw = rawRegistryProject(this.buntyRoot, projectId);
    if (!raw) throw new Error(`Project ${projectId} is not registered in the canonical project registry.`);
    if (typeof raw.REPOSITORY !== "string" || !/^[A-Za-z]:[\\/]/.test(raw.REPOSITORY)) throw new Error(`Project ${projectId} has no supported local repository profile.`);
    const discovered = await discover(this.buntyRoot, projectId, raw.REPOSITORY, this.now, raw);
    if (discovered.audit.truncated) throw new Error("Project audit exceeded the bounded discovery limit; no proposal was created.");
    const actions: UniversalOperatorAction[] = [action("READ_PROJECT", "Inspect normalized project metadata and repository structure.", false), action("AUDIT_PROJECT", "Verify Git state, sensitive-file protection and candidate baseline files.", false)];
    if (!discovered.audit.git.present) actions.push(action("PREPARE_PROJECT", "Initialize local Git metadata after approval.", true));
    if (discovered.audit.sensitiveFileProtection.status !== "PASS") actions.push(action("EDIT_FILES", "Harden .gitignore with the profile-approved secret and runtime patterns after approval.", true));
    if (discovered.audit.candidateBaselineFiles.length > 0) actions.push(action("STAGE_CHANGES", "Stage only the reviewed candidate baseline files after approval.", true), action("CREATE_COMMIT", "Create one local baseline commit with no push.", true));
    actions.push(action("GENERATE_EVIDENCE", "Record the operator audit, decision and resulting Git state in BUNTY evidence.", true));
    const expectedStateHash = discovered.stateHash;
    const proposalId = `OPR-${hash({ projectId, expectedStateHash, at: nowIso(this.now) }).slice(0, 16).toUpperCase()}`;
    const proposal: UniversalProjectProposal = { SCHEMA: 1, PROPOSAL_ID: proposalId, PROJECT_ID: projectId, PROFILE: discovered.profile, AUDIT: discovered.audit, ACTIONS: actions, EXPECTED_STATE_HASH: expectedStateHash, INSPECTED_AT: nowIso(this.now), REQUIRES_HUMAN_APPROVAL: true, PROJECT_WRITES_BEFORE_APPROVAL: false, NO_PUSH: true };
    const dir = operatorDirectory(this.buntyRoot, projectId);
    mkdirSync(dir, { recursive: true });
    writeFileAtomicSync(universalOperatorProposalPath(this.buntyRoot, projectId), `${JSON.stringify(proposal, null, 2)}\n`);
    const ledger = new AuditLedger(universalOperatorLedgerPath(this.buntyRoot, projectId), () => nowIso(this.now));
    ledger.append("PROJECT_OPERATOR_AUDITED", {}, { PROJECT_ID: projectId, PROPOSAL_ID: proposalId, EVIDENCE_ID: evidenceId(projectId, "AUDIT", expectedStateHash), MODEL_CALLS: 0, PROJECT_WRITES: 0 });
    return proposal;
  }

  async decide(input: { readonly projectId: string; readonly proposalId: string; readonly decision: "APPROVE" | "REJECT"; readonly actor: string }): Promise<UniversalOperatorResult> {
    if (!/^USR-[A-Z0-9]{10,}$/.test(input.actor)) throw new Error("Universal project operator decisions require a human identity.");
    const proposalFile = universalOperatorProposalPath(this.buntyRoot, input.projectId);
    if (!existsSync(proposalFile)) throw new Error("No current operator proposal exists for this project.");
    const proposal = JSON.parse(readFileSync(proposalFile, "utf8")) as UniversalProjectProposal;
    if (proposal.PROJECT_ID !== input.projectId || proposal.PROPOSAL_ID !== input.proposalId || proposal.REQUIRES_HUMAN_APPROVAL !== true) throw new Error("Operator proposal identity does not match the requested project.");
    if (input.decision === "REJECT") return this.recordDecision(proposal, input.actor, "REJECTED", [], [], "UNKNOWN", ["Human rejected the proposal."]);
    if (proposal.ACTIONS.some((item) => !SAFE_ACTIONS.has(item.KIND) || (item.WRITES_PROJECT && !item.REQUIRES_HUMAN_APPROVAL))) throw new Error("Unsupported or ungated operator action refused.");
    const raw = rawRegistryProject(this.buntyRoot, input.projectId);
    if (!raw || typeof raw.REPOSITORY !== "string") throw new Error("Project registration is unavailable.");
    const current = await discover(this.buntyRoot, input.projectId, raw.REPOSITORY, this.now, raw);
    if (current.stateHash !== proposal.EXPECTED_STATE_HASH) throw new Error("STALE_OPERATOR_PROPOSAL: project Git state, ignore policy or candidate baseline changed.");
    const executed: string[] = [];
    let staged: string[] = [];
    let baseline = current.audit.git.head;
    if (proposal.ACTIONS.some((item) => item.KIND === "PREPARE_PROJECT")) { const result = await runGit(["init", "-q", "-b", "main"], current.path); if (result.exitCode !== 0) throw new Error("Git initialization failed."); executed.push("PREPARE_PROJECT"); }
    if (proposal.ACTIONS.some((item) => item.KIND === "EDIT_FILES")) { this.hardenIgnore(current.path, proposal.PROFILE.IGNORE_PATTERNS); executed.push("EDIT_FILES"); }
    if (proposal.ACTIONS.some((item) => item.KIND === "STAGE_CHANGES")) { await this.stageSafeFiles(current.path, proposal.AUDIT.candidateBaselineFiles); staged = (await runGit(["diff", "--cached", "--name-only"], current.path)).stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean); if (staged.some((file) => !isSafeStagePath(file))) throw new Error("Unsafe staged path detected; commit refused."); executed.push("STAGE_CHANGES"); }
    if (proposal.ACTIONS.some((item) => item.KIND === "CREATE_COMMIT")) { const result = await runGit(["commit", "-q", "--allow-empty", "-m", `BUNTY baseline: ${input.projectId}`], current.path); if (result.exitCode !== 0) throw new Error(`Baseline commit failed: ${result.stderr.trim().slice(0, 240)}`); baseline = (await runGit(["rev-parse", "HEAD"], current.path)).stdout.trim() || "UNKNOWN"; executed.push("CREATE_COMMIT"); }
    const result = await this.recordDecision(proposal, input.actor, "APPLIED", executed, staged, baseline, []);
    return { ...result, EXCLUDED_CATEGORIES: proposal.AUDIT.excludedCategories };
  }

  private hardenIgnore(path: string, patterns: readonly string[]): void {
    const file = join(path, ".gitignore");
    const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
    const lines = existing.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const missing = patterns.filter((pattern) => !pattern.startsWith("!") && !lines.some((line) => lineCovers(line, pattern)));
    if (missing.length === 0) return;
    const suffix = `${existing.length > 0 && !existing.endsWith("\n") ? "\n" : ""}\n# BUNTY universal operator protected paths\n${missing.join("\n")}\n`;
    writeFileAtomicSync(file, `${existing}${suffix}`);
  }

  private async stageSafeFiles(path: string, files: readonly string[]): Promise<void> {
    const safe = files.filter(isSafeStagePath);
    if (safe.length !== files.length) throw new Error("Proposal contains a non-stageable path.");
    for (let offset = 0; offset < safe.length; offset += 100) { const result = await runGit(["add", "--", ...safe.slice(offset, offset + 100)], path); if (result.exitCode !== 0) throw new Error("Staging the reviewed baseline failed."); }
  }

  private async recordDecision(proposal: UniversalProjectProposal, actor: string, decision: "APPLIED" | "REJECTED", executed: readonly string[], staged: readonly string[], baseline: string, failures: readonly string[]): Promise<UniversalOperatorResult> {
    const at = nowIso(this.now);
    const evidence = [evidenceId(proposal.PROJECT_ID, decision === "APPLIED" ? "APPLY" : "REJECT", `${proposal.PROPOSAL_ID}:${actor}:${at}`)];
    const ledger = new AuditLedger(universalOperatorLedgerPath(this.buntyRoot, proposal.PROJECT_ID), () => at);
    ledger.append(decision === "APPLIED" ? "PROJECT_OPERATOR_APPLIED" : "PROJECT_OPERATOR_REJECTED", {}, { PROJECT_ID: proposal.PROJECT_ID, PROPOSAL_ID: proposal.PROPOSAL_ID, ACTOR: actor, DECISION: decision, ACTIONS_EXECUTED: executed, STAGED_FILES: staged.length, BASELINE_COMMIT: baseline, EVIDENCE_IDS: evidence, MODEL_CALLS: 0 });
    const result: UniversalOperatorResult = { PROJECT_ID: proposal.PROJECT_ID, PROPOSAL_ID: proposal.PROPOSAL_ID, DECISION: decision === "APPLIED" ? "APPROVED" : "REJECTED", STATUS: decision === "APPLIED" ? "APPLIED" : "REJECTED", ACTIONS_EXECUTED: [...executed], STAGED_FILES: [...staged], EXCLUDED_CATEGORIES: proposal.AUDIT.excludedCategories, BASELINE_COMMIT: baseline, EVIDENCE_IDS: evidence, FAILURES: [...failures], APPLIED_AT: at };
    writeFileAtomicSync(join(operatorDirectory(this.buntyRoot, proposal.PROJECT_ID), "result.json"), `${JSON.stringify(result, null, 2)}\n`);
    if (decision === "APPLIED") writeFileAtomicSync(join(operatorDirectory(this.buntyRoot, proposal.PROJECT_ID), "state.json"), `${JSON.stringify({ SCHEMA: 1, PROJECT_ID: proposal.PROJECT_ID, BASELINE_COMMIT: baseline, EVIDENCE_IDS: evidence, UPDATED_AT: at }, null, 2)}\n`);
    return result;
  }
}

function isSafeStagePath(file: string): boolean {
  const normalized = file.replaceAll("\\", "/");
  return normalized.length > 0 && !normalized.startsWith("/") && !normalized.split("/").includes("..") && !SENSITIVE_PATH.test(normalized) && !normalized.split("/").some((segment) => DEFAULT_IGNORED_DIRECTORIES.has(segment));
}

function evidenceId(projectId: string, kind: string, seed: string): string { return `EVD-${projectId.slice(4)}-${kind}-${hash(seed).slice(0, 12).toUpperCase()}`; }

/** Read-only discovery for a local project before it is registered. The caller must provide an explicit allowlist. */
export async function auditUnregisteredLocalProject(input: { readonly buntyRoot: string; readonly projectId: string; readonly projectPath: string; readonly allowedRoots: readonly string[]; readonly now?: () => Date }): Promise<UniversalProjectDiscovery> {
  if (!PROJECT_ID.test(input.projectId) || input.projectId === "PRJ-BUNTY") throw new Error("The local project ID is not allowed.");
  if (rawRegistryProject(input.buntyRoot, input.projectId)) throw new Error(`${input.projectId} is already registered; use its registered profile.`);
  const path = resolve(input.projectPath);
  const allowed = input.allowedRoots.some((root) => { const relativePath = relative(resolve(root), path); return relativePath === "" || (!relativePath.startsWith("..") && !relativePath.includes(":")); });
  if (!allowed) throw new Error("The local project path is outside the explicit operator allowlist.");
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error("The local project path is unavailable.");
  const raw: RawProjectEntry = { PROJECT_ID: input.projectId, NAME: basename(path), REPOSITORY: path, SOURCE_TYPE: "LOCAL_DIRECTORY", PROJECT_TYPE: "UNKNOWN", WRITE_POLICY: "HUMAN_APPROVAL_REQUIRED" };
  const discovered = await discover(input.buntyRoot, input.projectId, path, input.now, raw);
  return { profile: discovered.profile, audit: discovered.audit, expectedStateHash: discovered.stateHash };
}

export function operatorProjectIds(root: string): readonly string[] {
  try { const registry = JSON.parse(readFileSync(join(root, REGISTRY_PATH), "utf8")) as { projects?: unknown }; return Array.isArray(registry.projects) ? registry.projects.map((item) => item && typeof item === "object" ? (item as RawProjectEntry).PROJECT_ID : undefined).filter((id): id is string => typeof id === "string" && PROJECT_ID.test(id) && id !== "PRJ-BUNTY") : []; } catch { return []; }
}

/** Resolves only a canonical registry workspace; callers never receive this path through the browser API. */
export function registeredProjectWorkspace(root: string, projectId: string): string | null {
  const raw = rawRegistryProject(root, projectId);
  if (!raw || typeof raw.REPOSITORY !== "string" || !isAbsolute(raw.REPOSITORY) || raw.REPOSITORY.split(/[\\/]/).includes("..")) return null;
  const workspace = resolve(raw.REPOSITORY);
  if (!existsSync(workspace) || !statSync(workspace).isDirectory()) return null;
  if (samePath(workspace, resolve(root)) && projectId !== "PRJ-BUNTY") return null;
  return workspace;
}

export function operatorProjectScopeAllowed(principal: AuthenticatedPrincipal, root: string, projectId: string): boolean {
  if (!operatorProjectIds(root).includes(projectId)) return false;
  return principal.scope.projectIds.includes("PRJ-PHASE1000" as AuthenticatedPrincipal["scope"]["projectIds"][number]) || principal.scope.projectIds.includes(projectId as AuthenticatedPrincipal["scope"]["projectIds"][number]);
}

export function readUniversalOperatorState(root: string, projectId: string): { readonly proposal: UniversalProjectProposal | null; readonly result: UniversalOperatorResult | null } {
  const proposalFile = universalOperatorProposalPath(root, projectId);
  const resultFile = join(operatorDirectory(root, projectId), "result.json");
  const read = <T>(path: string): T | null => { try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as T : null; } catch { return null; } };
  return { proposal: read<UniversalProjectProposal>(proposalFile), result: read<UniversalOperatorResult>(resultFile) };
}
