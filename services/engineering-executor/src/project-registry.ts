import { isAbsolute, join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";

export type ProjectSource =
  | { readonly kind: "FIXTURE"; readonly fixtureSource: string }
  | { readonly kind: "LOCAL_REPOSITORY" };

export interface ProtectedPathRule {
  readonly pattern: RegExp;
  readonly reason: string;
}

export interface CompiledTestLayout {
  readonly outDir: string;
  readonly sourceExtension: string;
  readonly compiledExtension: string;
}

export interface FeatureScope {
  readonly sourceDirectories: readonly string[];
  readonly testDirectories: readonly string[];
  readonly testFilePattern: RegExp;
  readonly maxFiles: number;
  readonly maxChangedLines: number;
  readonly maxNewFiles: number;
  readonly maxNewFileBytes: number;
  readonly unverifiedExtensions: readonly string[];
  readonly conventions: string;
}

export interface ExecutionProfile {
  readonly id: "NODE_TEST_TAP" | "NPM_SCRIPTS_TAP";
  readonly featureScope: FeatureScope;
  readonly fullSuite: readonly string[];
  readonly prepare: readonly (readonly string[])[];
  readonly focusedPrefix: readonly string[];
  readonly compiled?: CompiledTestLayout;
  readonly allowedNpmScripts: readonly string[];
  readonly dependencies: "NONE" | "HOST_NODE_MODULES_READONLY";
  readonly sandbox: { readonly image: string; readonly dockerfile?: string; readonly cpus: string; readonly memory: string };
  readonly commandTimeoutMs: number;
  readonly minimumRuntimeMs: number;
  readonly env: Readonly<Record<string, string>>;
  readonly protectedPaths: readonly ProtectedPathRule[];
}

export interface EngineeringProject {
  readonly id: BuntyId<"PRJ">;
  readonly name: string;
  readonly description: string;
  readonly source: ProjectSource;
  readonly repository: string;
  readonly profile: ExecutionProfile;
  readonly supervision: "HUMAN_APPROVAL_PER_RUN";
}

const fixtureProfile: ExecutionProfile = {
  id: "NODE_TEST_TAP",
  featureScope: {
    sourceDirectories: ["src/"],
    testDirectories: ["test/"],
    testFilePattern: /^test\/[a-z0-9._-]+\.test\.js$/i,
    maxFiles: 4,
    maxChangedLines: 120,
    maxNewFiles: 2,
    maxNewFileBytes: 12_000,
    unverifiedExtensions: [],
    conventions: "ES modules (`\"type\": \"module\"`, `export function`), Node's built-in `node:test` (`import { test } from \"node:test\"`) and `node:assert/strict`. Tests live in test/*.test.js and import sources with relative paths like `../src/format.js`. `node --test` discovers every test/*.test.js file.",
  },
  fullSuite: ["node", "--test", "--test-reporter=tap"],
  prepare: [],
  focusedPrefix: ["node", "--test", "--test-reporter=tap"],
  allowedNpmScripts: [],
  dependencies: "NONE",
  sandbox: { image: "node:22-alpine", cpus: "1", memory: "512m" },
  commandTimeoutMs: 90_000,
  minimumRuntimeMs: 0,
  env: {},
  protectedPaths: [],
};

const selfProtectedPaths: readonly ProtectedPathRule[] = [
  { pattern: /^services\/engineering-executor\//i, reason: "the executor, verifier and write policy never modify themselves" },
  { pattern: /^services\/sandbox\//i, reason: "sandbox isolation is out of scope for self-modification" },
  { pattern: /^packages\/contracts\/src\/(auth|tool-contracts)\.ts$/i, reason: "authorization and tool contracts are out of scope" },
  { pattern: /^packages\/domain\/src\/bunty-core\.ts$/i, reason: "principal scopes and the core runtime are out of scope" },
  { pattern: /^packages\/ui\/src\/mission-control\.ts$/i, reason: "the approval workflow is out of scope" },
  { pattern: /^apps\/web\/app\/api\//i, reason: "approval and execution endpoints are out of scope" },
  { pattern: /^intelligence\/models\//i, reason: "model routing and provider credentials are out of scope" },
  { pattern: /^packages\/database\/migrations\//i, reason: "database migrations are out of scope for a bounded defect fix" },
  { pattern: /^scripts\//i, reason: "validation and security gate scripts are out of scope" },
  { pattern: /^test-fixtures\//i, reason: "executor fixtures are evidence and are not modified" },
  { pattern: /(^|\/)[^/]*jev[^/]*$/i, reason: "Jev stays SHADOW_ONLY with authority NONE" },
  { pattern: /(^|\/)tsconfig[^/]*\.json$|(^|\/)next\.config\.[cm]?js$/i, reason: "build configuration is out of scope" },
  { pattern: /(^|\/)(agents|claude)\.md$|(^|\/)\.cursor\//i, reason: "agent instruction files are out of scope" },
  { pattern: /^SRPAILABS_/i, reason: "the engineering pack and its credentials are out of scope" },
];

const buntyProfile: ExecutionProfile = {
  id: "NPM_SCRIPTS_TAP",
  featureScope: {
    sourceDirectories: ["packages/ui/src/", "packages/context/src/", "packages/rag/src/", "packages/memory/src/", "packages/evidence/src/", "packages/language/src/", "apps/web/app/", "services/self-development/src/phase5/capabilities/"],
    testDirectories: ["tests/"],
    testFilePattern: /^tests\/[a-z0-9._-]+\.test\.ts$/i,
    maxFiles: 5,
    maxChangedLines: 200,
    maxNewFiles: 2,
    maxNewFileBytes: 16_000,
    unverifiedExtensions: [".tsx", ".css"],
    conventions: "TypeScript (strict, exactOptionalPropertyTypes, noUncheckedIndexedAccess) compiled by `tsc -p tsconfig.build.json` to dist/. ES module imports between TypeScript files use the `.js` extension (e.g. `import { x } from \"../packages/ui/src/record-summary.js\"`). Tests use `import { describe, it } from \"node:test\"` and `import assert from \"node:assert/strict\"`, live in tests/*.test.ts and are run focused as dist/tests/*.test.js after `npm run build`. apps/web/app/*.tsx is NOT compiled or tested by this profile, so put verifiable logic in packages/*/src/*.ts.",
  },
  fullSuite: ["npm", "test"],
  prepare: [["npm", "run", "build"]],
  focusedPrefix: ["node", "--test"],
  compiled: { outDir: "dist", sourceExtension: ".ts", compiledExtension: ".js" },
  allowedNpmScripts: ["test", "build"],
  dependencies: "HOST_NODE_MODULES_READONLY",
  sandbox: { image: "bunty-executor-node22:1", dockerfile: "services/engineering-executor/sandbox", cpus: "2", memory: "4g" },
  commandTimeoutMs: 30 * 60 * 1000,
  minimumRuntimeMs: 30 * 60 * 1000,
  env: { NODE_OPTIONS: "--test-reporter=tap" },
  protectedPaths: selfProtectedPaths,
};

interface ProjectSpec {
  readonly id: BuntyId<"PRJ">;
  readonly name: string;
  readonly description: string;
  readonly fixture?: string;
  readonly profile: ExecutionProfile;
}

interface CanonicalProjectRecord {
  readonly PROJECT_ID?: unknown;
  readonly RUNTIME_PROJECT_ID?: unknown;
  readonly NAME?: unknown;
  readonly REPOSITORY?: unknown;
}

interface CanonicalProjectBinding {
  readonly publicProject: EngineeringProject;
  readonly runtimeProject: EngineeringProject;
}

const projectSpecs: readonly ProjectSpec[] = [
  {
    id: "PRJ-PHASE1000",
    name: "BUNTY Repository",
    description: "BUNTY's own Git repository: supervised missions run its npm test suite in a sandboxed worktree of the committed HEAD.",
    profile: buntyProfile,
  },
  {
    id: "PRJ-FIXTUREDEFECT",
    name: "Storefront Utilities (fixture A)",
    description: "Controlled local Git fixture project for real engineering missions.",
    fixture: "defect-project",
    profile: fixtureProfile,
  },
  {
    id: "PRJ-FIXTURECLEAN0",
    name: "Storefront Utilities (fixture B)",
    description: "Controlled local Git fixture project for real engineering missions.",
    fixture: "clean-project",
    profile: fixtureProfile,
  },
];

export function executorRoot(root: string): string {
  return resolve(root, "artifacts", "executor");
}

export function engineeringProjects(root = process.cwd()): readonly EngineeringProject[] {
  return projectSpecs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    source: spec.fixture ? { kind: "FIXTURE", fixtureSource: resolve(root, "test-fixtures", "engineering", spec.fixture) } : { kind: "LOCAL_REPOSITORY" },
    repository: spec.fixture ? join(executorRoot(root), "repos", spec.fixture) : resolve(root),
    profile: spec.profile,
    supervision: "HUMAN_APPROVAL_PER_RUN",
  }));
}

function samePath(left: string, right: string): boolean {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase();
}

function canonicalProjectBinding(root: string, projectId: string): CanonicalProjectBinding | undefined {
  const registryPath = join(resolve(root), "docs", "roadmap", "BUNTY_PROJECT_REGISTRY.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(registryPath, "utf8")) as unknown;
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { projects?: unknown }).projects)) return undefined;
  const record = (parsed as { projects: readonly unknown[] }).projects.find((item): item is CanonicalProjectRecord => {
    if (!item || typeof item !== "object") return false;
    const candidate = item as CanonicalProjectRecord;
    return candidate.PROJECT_ID === projectId || candidate.RUNTIME_PROJECT_ID === projectId;
  });
  if (!record || typeof record.RUNTIME_PROJECT_ID !== "string" || typeof record.REPOSITORY !== "string") return undefined;

  const runtimeProject = engineeringProjects(root).find((item) => item.id === record.RUNTIME_PROJECT_ID);
  if (!runtimeProject) throw new Error(`Canonical project ${projectId} references an unregistered runtime project.`);
  if (!isAbsolute(record.REPOSITORY) || !samePath(record.REPOSITORY, root)) {
    throw new Error(`Canonical project ${projectId} repository is not the authoritative BUNTY workspace.`);
  }

  return {
    runtimeProject,
    publicProject: {
      ...runtimeProject,
      id: record.PROJECT_ID as BuntyId<"PRJ">,
      ...(typeof record.NAME === "string" ? { name: record.NAME } : {}),
      repository: resolve(root),
    },
  };
}

/** Resolves a public project identity through the canonical project registry without accepting a caller path. */
export function canonicalEngineeringProject(projectId: string, root = process.cwd()): EngineeringProject {
  const binding = canonicalProjectBinding(root, projectId);
  if (!binding) throw new Error("Project is not registered in the canonical BUNTY project registry.");
  return binding.publicProject;
}

/** Returns the canonical public project identity for either a public or runtime alias. */
export function canonicalPublicProjectId(projectId: string, root = process.cwd()): BuntyId<"PRJ"> {
  return canonicalProjectBinding(root, projectId)?.publicProject.id ?? projectId as BuntyId<"PRJ">;
}

/** Resolves the project profile used to materialize a workspace, including canonical public aliases. */
export function runtimeEngineeringProject(projectId: string, root = process.cwd()): EngineeringProject {
  const binding = canonicalProjectBinding(root, projectId);
  if (binding) return binding.runtimeProject;
  const project = engineeringProjects(root).find((item) => item.id === projectId);
  if (!project) throw new Error(`${projectId} is not a registered engineering project.`);
  return project;
}

export function isEngineeringProject(projectId: string): boolean {
  return projectSpecs.some((spec) => spec.id === projectId);
}

export function resolveEngineeringProject(projectId: string, principal: AuthenticatedPrincipal, root = process.cwd()): EngineeringProject {
  let project: EngineeringProject;
  try {
    project = runtimeEngineeringProject(projectId, root);
  } catch {
    throw new Error("Project is not registered for the engineering executor.");
  }
  if (!principal.scope.projectIds.includes(projectId as BuntyId<"PRJ">)) throw new Error("Principal is not authorized for this project.");
  return project;
}

export function profileCommandViolation(profile: ExecutionProfile, command: readonly string[]): string | undefined {
  const [binary, ...args] = command;
  const same = (allowed: readonly string[]) => allowed.length === command.length && allowed.every((part, index) => part === command[index]);
  if (same(profile.fullSuite) || profile.prepare.some(same)) {
    if (binary === "npm") {
      const script = args[0] === "run" ? args[1] : args[0];
      if (!script || !profile.allowedNpmScripts.includes(script)) return `npm script ${script ?? "(none)"} is not allowed by the ${profile.id} profile`;
    }
    return undefined;
  }
  const prefix = profile.focusedPrefix;
  if (command.length > prefix.length && prefix.every((part, index) => part === command[index])) {
    const files = command.slice(prefix.length);
    const bad = files.find((file) => file.startsWith("-") || !/^[A-Za-z0-9._/-]+\.[cm]?js$/.test(file) || file.split("/").includes(".."));
    return bad ? `focused test argument ${bad} is not a workspace-relative test file` : undefined;
  }
  return `command ${command.join(" ")} is not in the ${profile.id} execution profile`;
}

export function runnableTestPath(profile: ExecutionProfile, sourcePath: string): string {
  const layout = profile.compiled;
  if (!layout || !sourcePath.endsWith(layout.sourceExtension)) return sourcePath;
  return `${layout.outDir}/${sourcePath.slice(0, -layout.sourceExtension.length)}${layout.compiledExtension}`;
}

export function sourcePathForOutput(profile: ExecutionProfile | undefined, path: string): string {
  const layout = profile?.compiled;
  if (!layout || !path.startsWith(`${layout.outDir}/`) || !path.endsWith(layout.compiledExtension)) return path;
  return `${path.slice(layout.outDir.length + 1, -layout.compiledExtension.length)}${layout.sourceExtension}`;
}
