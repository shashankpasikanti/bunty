import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseImportsExports, type RepositoryIndex } from "./repo-index.js";
import { sha256, type TestManifest } from "./test-manifest.js";

/** Phase 3 security suites: always part of Stage 1 and Stage 3 for BUNTY, never skipped by selection. */
export const PHASE3_SECURITY_SHARDS: readonly string[] = [
  "tests/h1a-auth-rbac.test.ts",
  "tests/h1b-source-trust-hostile-evidence.test.ts",
  "tests/h1d-sandbox-tool-stress.test.ts",
  "tests/h1f-e2e-auth-rbac.test.ts",
  "tests/h1g-hostile-evidence-redteam.test.ts",
  "tests/phase1-adversarial.test.ts",
  "tests/phase1b-gateway.test.ts",
  "tests/security-architecture.test.ts",
  "tests/executor-security.test.ts",
];

export const MAX_TARGETED_CLOSURE = 25;

export class ValidationPlanError extends Error {
  constructor(readonly code: "SECURITY_SHARD_MISSING" | "STAGE1_EMPTY", message: string) {
    super(message);
    this.name = "ValidationPlanError";
  }
}

export type SelectionMode = "TARGETED" | "FULL";

export interface ValidationSelection {
  readonly mode: SelectionMode;
  /** Every test file to run, security shards included. */
  readonly files: readonly string[];
  readonly security: readonly string[];
  readonly reasons: readonly string[];
  readonly selectionSha256: string;
}

export function securityShardsFor(projectId: string, manifest: TestManifest): readonly string[] {
  if (projectId !== "PRJ-PHASE1000") return [];
  const registered = new Set(manifest.shards.map((shard) => shard.source));
  const missing = PHASE3_SECURITY_SHARDS.filter((file) => !registered.has(file));
  if (missing.length > 0) throw new ValidationPlanError("SECURITY_SHARD_MISSING", `Phase 3 security suite(s) not in the test manifest: ${missing.join(", ")}`);
  return PHASE3_SECURITY_SHARDS;
}

const inScope = (path: string, scope: readonly string[]) => scope.some((entry) => path === entry || path.startsWith(entry.endsWith("/") ? entry : `${entry}/`));

/** Stage 1: the security shards plus existing tests that exercise the approved scope. Projects without security shards run their whole (small) manifest. */
export function stage1Files(index: RepositoryIndex, manifest: TestManifest, allowedScope: readonly string[], security: readonly string[]): string[] {
  if (security.length === 0) return manifest.shards.map((shard) => shard.source);
  const registered = new Set(manifest.shards.map((shard) => shard.source));
  const related = new Set<string>();
  for (const file of index.files) {
    if (!inScope(file.path, allowedScope)) continue;
    if (registered.has(file.path)) related.add(file.path);
    for (const test of index.testsBySource[file.path] ?? []) if (registered.has(test)) related.add(test);
  }
  const files = [...new Set([...security, ...related])].sort();
  if (files.length === 0) throw new ValidationPlanError("STAGE1_EMPTY", "Stage 1 selected no test file.");
  return files;
}

const codeFile = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/i;
const fullTriggers: readonly { readonly pattern: RegExp; readonly reason: string }[] = [
  { pattern: /^package(-lock)?\.json$|(^|\/)tsconfig[^/]*\.json$/, reason: "package or compiler configuration changed" },
  { pattern: /^packages\/contracts\//, reason: "shared contracts changed" },
  { pattern: /(^|\/)index\.[cm]?[jt]sx?$/, reason: "a barrel module changed" },
  { pattern: /^scripts\//, reason: "a script changed" },
  { pattern: /^(tests|test)\/(fixtures|helpers|support)\//, reason: "shared test infrastructure changed" },
];
const dynamicLoad = /\bimport\s*\(|\brequire\s*\(/;

export interface SelectOptions {
  readonly index: RepositoryIndex;
  readonly manifest: TestManifest;
  readonly baseRevision: string;
  readonly testPattern: RegExp;
  readonly security: readonly string[];
  readonly changedPaths: readonly string[];
  /** Reads a workspace file; returns undefined if it does not exist. */
  readonly read: (path: string) => string | undefined;
  readonly maxClosure?: number;
}

/**
 * Stage 2: affected-test selection by reverse imports. Any doubt selects FULL. Targeted selection only shortens the
 * executor's inner loop; BUNTY's pre-proposal full regression always runs regardless of this decision.
 */
export function selectValidation(options: SelectOptions): ValidationSelection {
  const { index, manifest, testPattern, security } = options;
  const maxClosure = options.maxClosure ?? MAX_TARGETED_CLOSURE;
  const changed = [...new Set(options.changedPaths.map((path) => path.replace(/\\/g, "/")))].sort();
  const registered = new Set(manifest.shards.map((shard) => shard.source));
  const indexed = new Map(index.files.map((file) => [file.path, file]));
  const fullReasons: string[] = [];
  const selected = new Set<string>();

  if (index.source !== "GIT") fullReasons.push("the index was not built from a committed revision");
  if (index.revision !== options.baseRevision) fullReasons.push(`the index revision ${index.revision.slice(0, 12)} is not the run base ${options.baseRevision.slice(0, 12)}`);

  const reverse = new Map<string, string[]>();
  for (const file of index.files) for (const target of file.imports) reverse.set(target, [...(reverse.get(target) ?? []), file.path]);

  const changedTests = changed.filter((path) => testPattern.test(path));
  const known = new Set([...indexed.keys(), ...changed]);
  const importedByChangedTests = new Set<string>();
  for (const test of changedTests) {
    const content = options.read(test);
    if (content === undefined) continue;
    if (dynamicLoad.test(content)) fullReasons.push(`${test} loads modules dynamically`);
    for (const target of parseImportsExports(test, content, known).imports) importedByChangedTests.add(target);
  }

  for (const path of changed) {
    const trigger = fullTriggers.find((item) => item.pattern.test(path));
    if (trigger) {
      fullReasons.push(`${trigger.reason}: ${path}`);
      continue;
    }
    if (testPattern.test(path)) {
      selected.add(path);
      if (!registered.has(path) && indexed.has(path)) fullReasons.push(`${path} is an existing test that the suite does not run`);
      continue;
    }
    if (/\.md$/i.test(path)) continue;
    if (!codeFile.test(path)) {
      fullReasons.push(`non-code change: ${path}`);
      continue;
    }
    const content = options.read(path);
    if (content !== undefined && dynamicLoad.test(content)) fullReasons.push(`${path} loads modules dynamically`);
    if (!indexed.has(path)) {
      if (!importedByChangedTests.has(path)) fullReasons.push(`new source ${path} is not imported by any changed test`);
      continue;
    }
    const closure = new Set<string>([path]);
    const queue = [path];
    while (queue.length > 0 && closure.size <= maxClosure) {
      const current = queue.shift() ?? "";
      for (const dependent of reverse.get(current) ?? []) {
        if (closure.has(dependent)) continue;
        closure.add(dependent);
        queue.push(dependent);
      }
    }
    if (closure.size > maxClosure) {
      fullReasons.push(`${path} has more than ${maxClosure} dependents`);
      continue;
    }
    for (const file of closure) {
      if (file !== path && !testPattern.test(file)) {
        const dependentContent = options.read(file);
        if (dependentContent !== undefined && dynamicLoad.test(dependentContent)) fullReasons.push(`${file} loads modules dynamically`);
      }
      if (testPattern.test(file)) selected.add(file);
      for (const test of index.testsBySource[file] ?? []) selected.add(test);
    }
  }
  for (const test of selected) if (!registered.has(test) && indexed.has(test) && !changed.includes(test)) fullReasons.push(`${test} is not in the test manifest`);

  const newTests = changedTests.filter((path) => !registered.has(path) && options.read(path) !== undefined);
  if (fullReasons.length === 0 && [...selected].filter((test) => registered.has(test) || newTests.includes(test)).length === 0) fullReasons.push("no affected test was selected");
  const mode: SelectionMode = fullReasons.length > 0 ? "FULL" : "TARGETED";
  const base = mode === "FULL" ? [...manifest.shards.map((shard) => shard.source), ...newTests] : [...selected].filter((test) => registered.has(test) || newTests.includes(test));
  const files = [...new Set([...base, ...security])].sort();
  const reasons = mode === "FULL" ? [...new Set(fullReasons)] : [`${selected.size} affected test file(s) for ${changed.length} changed path(s)`];
  return { mode, files, security, reasons, selectionSha256: sha256(JSON.stringify({ mode, files, reasons, changed })) };
}

/** A selector bound to one run: what the executor calls with the changed paths of each candidate. */
export function createSelector(options: Omit<SelectOptions, "changedPaths" | "read">): (changedPaths: readonly string[], workspaceRoot: string) => ValidationSelection {
  return (changedPaths, workspaceRoot) =>
    selectValidation({
      ...options,
      changedPaths,
      read: (path) => {
        const absolute = join(workspaceRoot, path);
        return existsSync(absolute) ? readFileSync(absolute, "utf8") : undefined;
      },
    });
}
