import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { defaultSandboxResourceLimits, redactSandboxOutput, runDockerSandboxCommand } from "../../sandbox/src/docker-sandbox-runner.js";
import { executorRoot, sourcePathForOutput, type EngineeringProject, type ExecutionProfile } from "./project-registry.js";
import { parseTestFailures } from "./test-failure-parser.js";
import type { ShardedRun } from "./tools.js";
import { executorArtifactId, type TestRunRecord } from "./types.js";

export function buildTestRunRecord(runId: string, suffix: string, label: string, command: readonly string[], result: SandboxRunResult, workspacePath: string, profile?: ExecutionProfile): TestRunRecord {
  const parsed = parseTapOutput(`${result.stdout}\n${result.stderr}`, workspacePath, profile);
  const raw = `${result.stdout}\n${result.stderr}`.trim();
  const loadErrors = result.exitCode === 0 ? [] : parseTestFailures(result.stdout, result.stderr, result.exitCode).filter((item) => item.kind === "LOAD_ERROR" && item.errorName);
  const loadSummary = loadErrors.map((item) => `${item.title}: ${item.errorName}: ${item.error ?? ""}${item.location ? ` at ${item.location}` : ""}`).join("\n");
  const summary = [loadSummary, parsed.failureExcerpt || raw.split(/\r?\n/).filter((line) => /^# (tests|pass|fail|duration)/.test(line)).join("\n") || raw.slice(-3000)].filter(Boolean).join("\n");
  return {
    testId: executorArtifactId("EVD", runId, suffix),
    label,
    command: command.join(" "),
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    durationMs: result.durationMs,
    ...(parsed.tests !== undefined ? { tests: parsed.tests } : {}),
    ...(parsed.pass !== undefined ? { pass: parsed.pass } : {}),
    ...(parsed.fail !== undefined ? { fail: parsed.fail } : {}),
    failingTests: parsed.failingTests,
    passingTests: parsed.passingTests.slice(0, 300),
    failingFiles: parsed.failingFiles,
    stackFiles: parsed.stackFiles,
    isolation: result.isolation,
    outputExcerpt: summary.slice(0, 3000),
  };
}

/** One record for a sharded run: counts are summed, a failed prepare or any broken shard makes the whole run fail. */
export function mergeShardRecords(runId: string, suffix: string, label: string, run: ShardedRun, workspacePath: string, profile?: ExecutionProfile): TestRunRecord {
  const prepared = run.prepare.map((step) => buildTestRunRecord(runId, suffix, label, step.command, step.result, workspacePath, profile));
  const shards = run.shards.map((shard) => ({ file: shard.file, record: buildTestRunRecord(runId, suffix, label, shard.command, shard.result, workspacePath, profile) }));
  const records = [...prepared, ...shards.map((shard) => shard.record)];
  const prepareFailed = prepared.find((record) => record.exitCode !== 0 || record.timedOut);
  const brokenShard = shards.find(({ record }) => record.exitCode === null || record.timedOut);
  const failedShard = shards.find(({ record }) => record.exitCode !== 0);
  const sum = (pick: (record: TestRunRecord) => number | undefined) => shards.reduce<number | undefined>((total, { record }) => (pick(record) === undefined ? total : (total ?? 0) + (pick(record) ?? 0)), undefined);
  const tests = sum((record) => record.tests);
  const pass = sum((record) => record.pass);
  const fail = sum((record) => record.fail);
  const exitCode = prepareFailed ? prepareFailed.exitCode : shards.length === 0 ? null : brokenShard ? null : failedShard ? failedShard.record.exitCode : 0;
  const summaries = shards.map(({ file, record }) => `${file}: exit ${record.exitCode}${record.timedOut ? " (timed out)" : ""}, ${record.tests ?? "?"} tests, ${record.fail ?? "?"} fail`);
  const failureExcerpts = records.filter((record) => record.exitCode !== 0 || record.timedOut).map((record) => record.outputExcerpt);
  return {
    testId: executorArtifactId("EVD", runId, suffix),
    label,
    command: records.map((record) => record.command).join(" && "),
    exitCode,
    timedOut: records.some((record) => record.timedOut),
    durationMs: records.reduce((total, record) => total + record.durationMs, 0),
    ...(tests !== undefined ? { tests } : {}),
    ...(pass !== undefined ? { pass } : {}),
    ...(fail !== undefined ? { fail } : {}),
    failingTests: [...records.flatMap((record) => record.failingTests), ...shards.filter(({ record }) => record.exitCode === 0 && !record.timedOut && (record.tests ?? 0) === 0).map(({ file }) => `${file} reported no tests`)],
    passingTests: records.flatMap((record) => record.passingTests ?? []).slice(0, 2000),
    failingFiles: [...new Set(records.flatMap((record) => record.failingFiles))],
    stackFiles: [...new Set(records.flatMap((record) => record.stackFiles))],
    isolation: records[0]?.isolation ?? "LOCAL_PROCESS",
    outputExcerpt: [...summaries, ...failureExcerpts].join("\n").slice(0, 3000),
    shards: shards.map(({ file, record }) => ({ file, command: record.command, exitCode: record.exitCode, timedOut: record.timedOut, durationMs: record.durationMs, ...(record.tests !== undefined ? { tests: record.tests } : {}), ...(record.fail !== undefined ? { fail: record.fail } : {}) })),
  };
}

export function testRunPassed(record: TestRunRecord): boolean {
  return record.exitCode === 0 && !record.timedOut && (record.fail ?? 0) === 0 && (record.tests ?? 0) > 0;
}

export interface SandboxRunResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly isolation: "DOCKER_SANDBOX" | "LOCAL_PROCESS";
}

export interface TestSandbox {
  readonly isolation: "DOCKER_SANDBOX" | "LOCAL_PROCESS";
  run(workspacePath: string, command: readonly string[], timeoutMs: number, env?: Readonly<Record<string, string>>): Promise<SandboxRunResult>;
}

export const sandboxImage = "node:22-alpine";

export interface DockerSandboxSettings {
  readonly image: string;
  readonly cpus: string;
  readonly memory: string;
  readonly dependencyMount?: string;
}

const defaultDockerSettings: DockerSandboxSettings = { image: sandboxImage, cpus: "1", memory: "512m" };

export class DockerTestSandbox implements TestSandbox {
  readonly isolation = "DOCKER_SANDBOX" as const;
  constructor(private readonly root: string, private readonly settings: DockerSandboxSettings = defaultDockerSettings) {}

  async run(workspacePath: string, command: readonly string[], timeoutMs: number, env: Readonly<Record<string, string>> = {}): Promise<SandboxRunResult> {
    const started = Date.now();
    const result = await runDockerSandboxCommand(
      {
        image: this.settings.image,
        workspacePath,
        command,
        timeoutMs,
        cpus: this.settings.cpus,
        memory: this.settings.memory,
        networkDisabled: true,
        env: { ...env, CI: "1", NODE_ENV: "test" },
        ...(this.settings.dependencyMount ? { readOnlyMounts: [{ source: this.settings.dependencyMount, target: "/workspace/node_modules" }] } : {}),
      },
      { ...defaultSandboxResourceLimits, maxDurationMs: Math.max(defaultSandboxResourceLimits.maxDurationMs, timeoutMs), allowedWorkspaceRoot: executorRoot(this.root) },
    );
    return { exitCode: result.exitCode, timedOut: result.timedOut, stdout: result.stdout, stderr: result.stderr, durationMs: Date.now() - started, isolation: this.isolation };
  }
}

const localEnvPassthrough = ["PATH", "SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP"] as const;

export class LocalProcessTestSandbox implements TestSandbox {
  readonly isolation = "LOCAL_PROCESS" as const;
  constructor(private readonly npmCache?: string) {}

  run(workspacePath: string, command: readonly string[], timeoutMs: number, env: Readonly<Record<string, string>> = {}): Promise<SandboxRunResult> {
    const started = Date.now();
    const [binary, ...rest] = command;
    let args: readonly string[];
    if (binary === "node") args = rest;
    else if (binary === "npm") {
      const npmCli = locateNpmCli();
      if (!npmCli) return Promise.reject(new Error("Local test sandbox could not locate the npm CLI."));
      args = [npmCli, ...rest];
    } else return Promise.reject(new Error("Local test sandbox only runs node and npm."));
    const childEnv: Record<string, string> = { NODE_ENV: "test", CI: "1" };
    for (const key of localEnvPassthrough) if (process.env[key]) childEnv[key] = process.env[key] ?? "";
    if (env.NODE_OPTIONS && /^--test-reporter=(tap|spec|dot)$/.test(env.NODE_OPTIONS)) childEnv.NODE_OPTIONS = env.NODE_OPTIONS;
    if (binary === "npm") {
      const cache = this.npmCache ?? join(tmpdir(), "bunty-executor-npm-cache");
      mkdirSync(cache, { recursive: true });
      Object.assign(childEnv, { npm_config_cache: cache, npm_config_offline: "true", npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false" });
    }
    return new Promise((resolveRun) => {
      const child = spawn(process.execPath, args, {
        cwd: workspacePath,
        windowsHide: true,
        env: childEnv as NodeJS.ProcessEnv,
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (stdout.length < 64_000) stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        if (stderr.length < 64_000) stderr += chunk;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        if (process.platform === "win32" && child.pid !== undefined) execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
        else child.kill("SIGKILL");
      }, timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolveRun({ exitCode: code, timedOut, stdout: redactSandboxOutput(stdout), stderr: redactSandboxOutput(stderr), durationMs: Date.now() - started, isolation: this.isolation });
      });
    });
  }
}

function locateNpmCli(): string | undefined {
  const nodeDir = dirname(process.execPath);
  return [join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"), join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")].find((candidate) => existsSync(candidate));
}

export async function detectTestSandbox(root: string, project?: EngineeringProject, preference = process.env.BUNTY_EXECUTOR_SANDBOX): Promise<TestSandbox> {
  const npmCache = join(executorRoot(root), "npm-cache");
  if (preference === "local") return new LocalProcessTestSandbox(npmCache);
  const profile = project?.profile;
  const dependencyMount = profile?.dependencies === "HOST_NODE_MODULES_READONLY" && project ? join(project.repository, "node_modules") : undefined;
  if (dependencyMount && !existsSync(dependencyMount)) throw new Error(`${project?.id} needs installed dependencies at its node_modules; run npm ci first.`);
  const settings: DockerSandboxSettings = profile ? { ...profile.sandbox, ...(dependencyMount ? { dependencyMount } : {}) } : defaultDockerSettings;
  const create = () => new DockerTestSandbox(root, settings);
  if ((await execQuiet("docker", ["image", "inspect", settings.image], 20_000)) === 0) return create();
  if (preference !== "docker-no-pull") {
    const dockerfile = profile?.sandbox.dockerfile;
    const obtained = dockerfile
      ? await execQuiet("docker", ["build", "-q", "-t", settings.image, resolve(root, dockerfile)], 300_000)
      : await execQuiet("docker", ["pull", settings.image], 180_000);
    if (obtained === 0) return create();
  }
  if (preference === "docker") throw new Error("Docker sandbox requested but unavailable.");
  return new LocalProcessTestSandbox(npmCache);
}

function execQuiet(command: string, args: readonly string[], timeoutMs: number): Promise<number> {
  return new Promise((resolveExit) => {
    execFile(command, [...args], { timeout: timeoutMs, windowsHide: true }, (error) => resolveExit(error ? 1 : 0));
  });
}

export interface ParsedTestOutput {
  readonly tests?: number;
  readonly pass?: number;
  readonly fail?: number;
  readonly failingTests: readonly string[];
  readonly passingTests: readonly string[];
  readonly skippedTests: readonly string[];
  readonly failingFiles: readonly string[];
  readonly stackFiles: readonly string[];
  readonly failureExcerpt: string;
}

export function parseTapOutput(output: string, workspacePath: string, profile?: ExecutionProfile): ParsedTestOutput {
  const relative = (path: string) => {
    const file = toWorkspaceRelative(path, workspacePath);
    return file === undefined ? undefined : sourcePathForOutput(profile, file);
  };
  const lines = output.split(/\r?\n/);
  const passingTests: string[] = [];
  const skippedTests: string[] = [];
  for (const line of lines) {
    const ok = /^\s*ok \d+ - (.*)$/.exec(line);
    if (!ok) continue;
    const name = (ok[1] ?? "").trim();
    if (/#\s*(SKIP|TODO)\b/i.test(name)) skippedTests.push(name.replace(/\s*#\s*(SKIP|TODO)\b.*$/i, ""));
    else passingTests.push(name);
  }
  const failingTests: string[] = [];
  const failingFiles = new Set<string>();
  const stackFiles = new Set<string>();
  const excerpts: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*not ok \d+ - (.*)$/.exec(lines[index] ?? "");
    if (!match) continue;
    const block: string[] = [lines[index] ?? ""];
    let cursor = index + 1;
    while (cursor < lines.length && !/^\s*\.\.\.\s*$/.test(lines[cursor] ?? "") && !/^\s*(not )?ok \d+ - /.test(lines[cursor] ?? "")) {
      block.push(lines[cursor] ?? "");
      cursor += 1;
    }
    const text = block.join("\n");
    if (/failureType: 'subtestsFailed'/.test(text)) continue;
    failingTests.push((match[1] ?? "").trim());
    const location = /location: '([^']+)'/.exec(text)?.[1];
    if (location) {
      const file = relative(location.replace(/:\d+:\d+$/, ""));
      if (file) failingFiles.add(file);
    }
    for (const stackMatch of text.matchAll(/(?:file:\/\/)?((?:\/|[A-Za-z]:[\\/])[^\s():']+?\.[cm]?[jt]sx?):\d+:\d+/g)) {
      const file = relative(stackMatch[1] ?? "");
      if (file && !file.startsWith("node_modules")) stackFiles.add(file);
    }
    excerpts.push(text.slice(0, 1500));
  }
  for (const compileError of output.matchAll(/^([A-Za-z0-9._/\\-]+\.[cm]?tsx?)\((\d+),\d+\): error (TS\d+): (.*)$/gm)) {
    const file = (compileError[1] ?? "").replace(/\\/g, "/");
    if (file.startsWith("node_modules") || file.split("/").includes("..")) continue;
    failingTests.push(`TypeScript ${compileError[3]} at ${file}:${compileError[2]}`);
    stackFiles.add(file);
    excerpts.push(compileError[0].slice(0, 500));
  }
  const count = (name: string) => {
    const values = [...output.matchAll(new RegExp(`^# ${name} (\\d+)`, "gm"))].map((match) => Number(match[1]));
    return values.length === 0 ? undefined : values.reduce((sum, value) => sum + value, 0);
  };
  const tests = count("tests");
  const pass = count("pass");
  const fail = count("fail");
  return {
    ...(tests !== undefined ? { tests } : {}),
    ...(pass !== undefined ? { pass } : {}),
    ...(fail !== undefined ? { fail } : {}),
    failingTests,
    passingTests: passingTests.slice(0, 2000),
    skippedTests,
    failingFiles: [...failingFiles],
    stackFiles: [...stackFiles],
    failureExcerpt: excerpts.join("\n---\n").slice(0, 6000),
  };
}

function toWorkspaceRelative(path: string, workspacePath: string): string | undefined {
  let normalized = decodeURIComponent(path.replace(/^file:\/\//, "")).replace(/[\\/]+/g, "/");
  const workspace = workspacePath.replace(/\\/g, "/").replace(/\/$/, "");
  if (/^\/[A-Za-z]:\//.test(normalized)) normalized = normalized.slice(1);
  if (normalized.toLowerCase().startsWith(`${workspace.toLowerCase()}/`)) return normalized.slice(workspace.length + 1);
  if (normalized.startsWith("/workspace/")) return normalized.slice("/workspace/".length);
  return undefined;
}
