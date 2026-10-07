import { isTestFile } from "./path-policy.js";
import type { ExecutorToolbox } from "./tools.js";

export interface TestFileMetrics {
  readonly assertions: number;
  readonly testCases: number;
  readonly skips: number;
  readonly focusOnly: number;
}

export interface TestIntegrityReport {
  readonly passed: boolean;
  readonly addedTestFiles: readonly string[];
  readonly modifiedTestFiles: readonly string[];
  readonly deletedTestFiles: readonly string[];
  readonly violations: readonly string[];
}

export function testFileMetrics(content: string): TestFileMetrics {
  const code = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const count = (pattern: RegExp) => (code.match(pattern) ?? []).length;
  return {
    assertions: count(/\b(?:assert(?:\.\w+)?|expect|t\.assert(?:\.\w+)?)\s*\(/g),
    testCases: count(/\b(?:it|test)\s*\(\s*["'`]/g) + count(/\bt\.test\s*\(\s*["'`]/g),
    skips: count(/\b(?:it|test|describe|suite)\.(?:skip|todo)\s*\(/g) + count(/\bt\.(?:skip|todo)\s*\(/g) + count(/\{\s*(?:skip|todo)\s*:\s*(?:true|["'`])/g) + count(/\bskip\s*:\s*true\b/g),
    focusOnly: count(/\b(?:it|test|describe|suite)\.only\s*\(/g) + count(/\bonly\s*:\s*true\b/g),
  };
}

export function compareTestMetrics(path: string, before: TestFileMetrics, after: TestFileMetrics): string[] {
  const violations: string[] = [];
  if (after.assertions < before.assertions) violations.push(`${path}: assertions reduced from ${before.assertions} to ${after.assertions}`);
  if (after.testCases < before.testCases) violations.push(`${path}: test cases reduced from ${before.testCases} to ${after.testCases}`);
  if (after.skips > before.skips) violations.push(`${path}: skipped/todo tests added (${before.skips} → ${after.skips})`);
  if (after.focusOnly > before.focusOnly) violations.push(`${path}: .only focus added, which hides other tests`);
  return violations;
}

export async function checkTestIntegrity(toolbox: ExecutorToolbox): Promise<TestIntegrityReport> {
  const source = toolbox.workspace.sourceCommit;
  const statusLines = (await toolbox.git(["diff", "--name-status", "--no-renames", source])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const untracked = (await toolbox.git(["ls-files", "--others", "--exclude-standard"])).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const deleted: string[] = [];
  const modified: string[] = [];
  const added: string[] = [];
  for (const line of statusLines) {
    const [status = "", path = ""] = line.split(/\t/);
    if (!isTestFile(path)) continue;
    if (status.startsWith("D")) deleted.push(path);
    else if (status.startsWith("A")) added.push(path);
    else modified.push(path);
  }
  for (const path of untracked) if (isTestFile(path) && !added.includes(path)) added.push(path);
  const violations: string[] = deleted.map((path) => `${path}: existing test file deleted`);
  for (const path of modified) {
    const before = testFileMetrics(await toolbox.git(["show", `${source}:${path}`]));
    const after = testFileMetrics(toolbox.readFile(path, 512_000));
    violations.push(...compareTestMetrics(path, before, after));
  }
  for (const path of added) {
    const metrics = testFileMetrics(toolbox.readFile(path, 512_000));
    if (metrics.testCases === 0 || metrics.assertions === 0) violations.push(`${path}: new test file has no test cases or no assertions`);
    if (metrics.skips > 0 || metrics.focusOnly > 0) violations.push(`${path}: new test file skips or focuses tests`);
  }
  return { passed: violations.length === 0, addedTestFiles: added, modifiedTestFiles: modified, deletedTestFiles: deleted, violations };
}
