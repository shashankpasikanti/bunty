import { createHash } from "node:crypto";
import {
  parseTapOutput,
  profileCommandViolation,
  runnableTestPath,
  type EngineeringProject,
  type SandboxRunResult,
  type TestSandbox,
} from "../../engineering-executor/src/index.js";
import { detectProcessInterruption, NO_HEARTBEAT, type Heartbeat, type InterruptionEvidence } from "./host-suspend.js";

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** One test file of the full suite; `source` is the workspace path, `runnable` is what the sandbox executes. */
export interface ManifestShard {
  readonly source: string;
  readonly runnable: string;
}

/** The full regression as an explicit, ordered list of per-file shards. */
export interface TestManifest {
  readonly projectId: string;
  /** The definition the shards were derived from (the package.json test script, or the profile's full-suite command). */
  readonly definition: string;
  readonly prepare: readonly (readonly string[])[];
  readonly shards: readonly ManifestShard[];
  readonly sha256: string;
}

export class TestManifestError extends Error {
  constructor(readonly code: "MANIFEST_UNPARSEABLE", message: string) {
    super(message);
    this.name = "TestManifestError";
  }
}

const buildStep = "npm run build";
const shardStep = /^node (dist\/tests\/[a-z0-9._-]+\.test\.js)$/;

function manifestOf(projectId: string, definition: string, prepare: readonly (readonly string[])[], shards: readonly ManifestShard[]): TestManifest {
  return { projectId, definition, prepare, shards, sha256: sha256(JSON.stringify({ projectId, definition, prepare, shards })) };
}

/**
 * Derives BUNTY's shards from the package.json `test` script: `npm run build && node dist/tests/<a>.test.js && ...`.
 * Anything else is refused rather than guessed, so the shard set is always exactly the suite `npm test` would run.
 */
export function parseBuntyTestManifest(packageJsonText: string): TestManifest {
  let script: unknown;
  try {
    script = (JSON.parse(packageJsonText) as { scripts?: { test?: unknown } }).scripts?.test;
  } catch {
    throw new TestManifestError("MANIFEST_UNPARSEABLE", "package.json is not valid JSON.");
  }
  if (typeof script !== "string" || script.trim() === "") throw new TestManifestError("MANIFEST_UNPARSEABLE", "package.json has no test script.");
  const steps = script.split("&&").map((step) => step.trim().replace(/\s+/g, " "));
  if (steps[0] !== buildStep) throw new TestManifestError("MANIFEST_UNPARSEABLE", `the test script must start with "${buildStep}", found "${steps[0] ?? ""}".`);
  const shards: ManifestShard[] = [];
  for (const step of steps.slice(1)) {
    const runnable = shardStep.exec(step)?.[1];
    if (!runnable) throw new TestManifestError("MANIFEST_UNPARSEABLE", `unrecognised test script step "${step}"; every step after the build must be "node dist/tests/<name>.test.js".`);
    if (shards.some((shard) => shard.runnable === runnable)) throw new TestManifestError("MANIFEST_UNPARSEABLE", `${runnable} is listed twice.`);
    shards.push({ source: `tests/${runnable.slice("dist/tests/".length).replace(/\.js$/, ".ts")}`, runnable });
  }
  if (shards.length === 0) throw new TestManifestError("MANIFEST_UNPARSEABLE", "the test script lists no test files.");
  return manifestOf("PRJ-PHASE1000", script, [["npm", "run", "build"]], shards);
}

/** Projects whose full suite is a single `node --test` run: every committed test file becomes one shard. */
export function fileListManifest(project: EngineeringProject, testFiles: readonly string[]): TestManifest {
  const pattern = project.profile.featureScope.testFilePattern;
  const files = [...new Set(testFiles.filter((file) => pattern.test(file)))].sort();
  if (files.length === 0) throw new TestManifestError("MANIFEST_UNPARSEABLE", `${project.id} has no committed test files.`);
  return manifestOf(project.id, project.profile.fullSuite.join(" "), project.profile.prepare, files.map((source) => ({ source, runnable: runnableTestPath(project.profile, source) })));
}

/** The manifest for a project at a revision, from the files committed at that revision. */
export function manifestFor(project: EngineeringProject, packageJsonText: string | undefined, testFiles: readonly string[]): TestManifest {
  if (project.id === "PRJ-PHASE1000") {
    if (packageJsonText === undefined) throw new TestManifestError("MANIFEST_UNPARSEABLE", "package.json is missing.");
    return parseBuntyTestManifest(packageJsonText);
  }
  return fileListManifest(project, testFiles);
}

/** Test files present in the repository but not part of the suite that `npm test` runs. */
export function unregisteredTests(manifest: TestManifest, testFiles: readonly string[], pattern: RegExp): string[] {
  const registered = new Set(manifest.shards.map((shard) => shard.source));
  return testFiles.filter((file) => pattern.test(file) && !registered.has(file)).sort();
}

export interface ShardResult {
  readonly source: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly tests?: number;
  readonly pass?: number;
  readonly fail?: number;
  readonly failingTests: readonly string[];
  readonly passingTests: readonly string[];
  readonly outputSha256: string;
  readonly startedAt: string;
  readonly timeoutMs?: number;
  /** The shard never started (DEC-036): no exit code, no duration, no test result. */
  readonly notRun?: true;
}

export interface CommandResult {
  readonly name: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly outputSha256: string;
  readonly excerpt: string;
  readonly timeoutMs?: number;
}

export interface ShardedRunResult {
  readonly prepare: readonly CommandResult[];
  readonly shards: readonly ShardResult[];
  readonly totals: { readonly tests: number; readonly pass: number; readonly fail: number };
  readonly passed: boolean;
  readonly refused?: string;
  /** A prepare step or shard was stopped by a host or environment interruption, not by the code under test. */
  readonly interruption?: InterruptionEvidence;
  /** The suite never started: the runtime budget was gone before the first command. */
  readonly notRun?: "RUNTIME_BUDGET_EXHAUSTED";
}

export const shardPassed = (shard: ShardResult): boolean => shard.exitCode === 0 && !shard.timedOut && (shard.fail ?? 0) === 0 && (shard.tests ?? 0) > 0;

export function commandResult(name: string, command: readonly string[], result: SandboxRunResult): CommandResult {
  const output = `${result.stdout}\n${result.stderr}`;
  return { name, command: command.join(" "), exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs, outputSha256: sha256(output), excerpt: output.trim().slice(-1500) };
}

export interface ShardedRunOptions {
  readonly project: EngineeringProject;
  readonly sandbox: TestSandbox;
  readonly worktree: string;
  readonly sources: readonly string[];
  /** Absolute epoch ms after which no further command starts. */
  readonly deadline?: number;
  readonly now?: () => number;
  readonly clock?: () => string;
  /** Process heartbeat used to recognise a host suspend (DEC-036). */
  readonly heartbeat?: Heartbeat;
}

/** Prepares once, then runs each test file as its own sandboxed command with its own timeout. Every command passes the profile allow-list. */
export async function runShardedSuite(options: ShardedRunOptions): Promise<ShardedRunResult> {
  const { project, sandbox, worktree } = options;
  const profile = project.profile;
  const now = options.now ?? Date.now;
  const clock = options.clock ?? (() => new Date().toISOString());
  const sources = [...new Set(options.sources)];
  const commands = sources.map((source) => ({ source, command: [...profile.focusedPrefix, runnableTestPath(profile, source)] }));
  for (const command of [...profile.prepare, ...commands.map((item) => item.command)]) {
    const violation = profileCommandViolation(profile, command);
    if (violation) return { prepare: [], shards: [], totals: { tests: 0, pass: 0, fail: 0 }, passed: false, refused: `refused ${command.join(" ")}: ${violation}` };
  }
  if (sources.length === 0) return { prepare: [], shards: [], totals: { tests: 0, pass: 0, fail: 0 }, passed: false, refused: "no test shard selected" };
  const timeout = () => (options.deadline === undefined ? profile.commandTimeoutMs : Math.min(profile.commandTimeoutMs, options.deadline - now()));
  const heartbeat = options.heartbeat ?? NO_HEARTBEAT;
  const empty = { tests: 0, pass: 0, fail: 0 };
  let interruption: InterruptionEvidence | undefined;
  const prepare: CommandResult[] = [];
  for (const command of profile.prepare) {
    const timeoutMs = timeout();
    if (timeoutMs <= 0) return { prepare, shards: [], totals: empty, passed: false, refused: "runtime budget exhausted before preparing", ...(prepare.length === 0 ? { notRun: "RUNTIME_BUDGET_EXHAUSTED" as const } : {}) };
    const windowStart = now();
    const run = await sandbox.run(worktree, command, timeoutMs, profile.env);
    const result = { ...commandResult("PREPARE", command, run), timeoutMs };
    prepare.push(result);
    interruption ??= detectProcessInterruption({ command: result.command, timeoutMs, durationMs: result.durationMs, exitCode: result.exitCode, timedOut: result.timedOut, maxHeartbeatGapMs: heartbeat.maxGapSince(windowStart), stdout: run.stdout, stderr: run.stderr }) ?? undefined;
    if (result.exitCode !== 0 || result.timedOut) return { prepare, shards: [], totals: empty, passed: false, ...(interruption ? { interruption } : {}) };
  }
  const shards: ShardResult[] = [];
  for (const { source, command } of commands) {
    const startedAt = clock();
    const timeoutMs = timeout();
    if (timeoutMs <= 0) {
      shards.push({ source, command: command.join(" "), exitCode: null, timedOut: true, durationMs: 0, failingTests: ["runtime budget exhausted before this shard"], passingTests: [], outputSha256: sha256(""), startedAt, notRun: true });
      continue;
    }
    const windowStart = now();
    const result = await sandbox.run(worktree, command, timeoutMs, profile.env);
    interruption ??= detectProcessInterruption({ command: command.join(" "), timeoutMs, durationMs: result.durationMs, exitCode: result.exitCode, timedOut: result.timedOut, maxHeartbeatGapMs: heartbeat.maxGapSince(windowStart), stdout: result.stdout, stderr: result.stderr }) ?? undefined;
    const parsed = parseTapOutput(`${result.stdout}\n${result.stderr}`, worktree, profile);
    shards.push({
      source,
      command: command.join(" "),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      ...(parsed.tests !== undefined ? { tests: parsed.tests } : {}),
      ...(parsed.pass !== undefined ? { pass: parsed.pass } : {}),
      ...(parsed.fail !== undefined ? { fail: parsed.fail } : {}),
      failingTests: parsed.failingTests.slice(0, 50),
      passingTests: parsed.passingTests,
      outputSha256: sha256(`${result.stdout}\n${result.stderr}`),
      startedAt,
      timeoutMs,
    });
  }
  const totals = shards.reduce((sum, shard) => ({ tests: sum.tests + (shard.tests ?? 0), pass: sum.pass + (shard.pass ?? 0), fail: sum.fail + (shard.fail ?? 0) }), { tests: 0, pass: 0, fail: 0 });
  return { prepare, shards, totals, passed: shards.every(shardPassed), ...(interruption ? { interruption } : {}) };
}
