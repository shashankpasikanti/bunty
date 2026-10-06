import { execFile, spawn } from "node:child_process";
import { defaultSandboxResourceLimits, redactSandboxOutput, runDockerSandboxCommand } from "../../sandbox/src/docker-sandbox-runner.js";
import { executorRoot } from "./project-registry.js";
import { executorArtifactId, type TestRunRecord } from "./types.js";

export function buildTestRunRecord(runId: string, suffix: string, label: string, command: readonly string[], result: SandboxRunResult, workspacePath: string): TestRunRecord {
  const parsed = parseTapOutput(`${result.stdout}\n${result.stderr}`, workspacePath);
  const summary = parsed.failureExcerpt || `${result.stdout}\n${result.stderr}`.trim().split(/\r?\n/).filter((line) => /^# (tests|pass|fail|duration)/.test(line)).join("\n");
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
    failingFiles: parsed.failingFiles,
    stackFiles: parsed.stackFiles,
    isolation: result.isolation,
    outputExcerpt: summary.slice(0, 3000),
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
  run(workspacePath: string, command: readonly string[], timeoutMs: number): Promise<SandboxRunResult>;
}

export const sandboxImage = "node:22-alpine";

export class DockerTestSandbox implements TestSandbox {
  readonly isolation = "DOCKER_SANDBOX" as const;
  constructor(private readonly root: string) {}

  async run(workspacePath: string, command: readonly string[], timeoutMs: number): Promise<SandboxRunResult> {
    const started = Date.now();
    const result = await runDockerSandboxCommand(
      { image: sandboxImage, workspacePath, command, timeoutMs, cpus: "1", memory: "512m", networkDisabled: true, env: { CI: "1", NODE_ENV: "test" } },
      { ...defaultSandboxResourceLimits, allowedWorkspaceRoot: executorRoot(this.root) },
    );
    return { exitCode: result.exitCode, timedOut: result.timedOut, stdout: result.stdout, stderr: result.stderr, durationMs: Date.now() - started, isolation: this.isolation };
  }
}

export class LocalProcessTestSandbox implements TestSandbox {
  readonly isolation = "LOCAL_PROCESS" as const;

  run(workspacePath: string, command: readonly string[], timeoutMs: number): Promise<SandboxRunResult> {
    const started = Date.now();
    const [binary, ...args] = command;
    if (binary !== "node") return Promise.reject(new Error("Local test sandbox only runs node."));
    return new Promise((resolveRun) => {
      const child = spawn(process.execPath, args, {
        cwd: workspacePath,
        windowsHide: true,
        env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", NODE_ENV: "test", CI: "1" },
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
        child.kill("SIGKILL");
      }, timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolveRun({ exitCode: code, timedOut, stdout: redactSandboxOutput(stdout), stderr: redactSandboxOutput(stderr), durationMs: Date.now() - started, isolation: this.isolation });
      });
    });
  }
}

export async function detectTestSandbox(root: string, preference = process.env.BUNTY_EXECUTOR_SANDBOX): Promise<TestSandbox> {
  if (preference === "local") return new LocalProcessTestSandbox();
  const inspect = await execQuiet("docker", ["image", "inspect", sandboxImage], 20_000);
  if (inspect === 0) return new DockerTestSandbox(root);
  if (preference !== "docker-no-pull") {
    const pulled = await execQuiet("docker", ["pull", sandboxImage], 180_000);
    if (pulled === 0) return new DockerTestSandbox(root);
  }
  if (preference === "docker") throw new Error("Docker sandbox requested but unavailable.");
  return new LocalProcessTestSandbox();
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
  readonly failingFiles: readonly string[];
  readonly stackFiles: readonly string[];
  readonly failureExcerpt: string;
}

export function parseTapOutput(output: string, workspacePath: string): ParsedTestOutput {
  const lines = output.split(/\r?\n/);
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
      const file = toWorkspaceRelative(location.replace(/:\d+:\d+$/, ""), workspacePath);
      if (file) failingFiles.add(file);
    }
    for (const stackMatch of text.matchAll(/(?:file:\/\/)?((?:\/workspace|[A-Za-z]:[\\/])[^\s():']+?\.[cm]?[jt]s):\d+:\d+/g)) {
      const file = toWorkspaceRelative(stackMatch[1] ?? "", workspacePath);
      if (file && !file.startsWith("node_modules")) stackFiles.add(file);
    }
    excerpts.push(text.slice(0, 1500));
  }
  const count = (name: string) => {
    const value = new RegExp(`^# ${name} (\\d+)`, "m").exec(output)?.[1];
    return value === undefined ? undefined : Number(value);
  };
  const tests = count("tests");
  const pass = count("pass");
  const fail = count("fail");
  return {
    ...(tests !== undefined ? { tests } : {}),
    ...(pass !== undefined ? { pass } : {}),
    ...(fail !== undefined ? { fail } : {}),
    failingTests,
    failingFiles: [...failingFiles],
    stackFiles: [...stackFiles],
    failureExcerpt: excerpts.join("\n---\n").slice(0, 6000),
  };
}

function toWorkspaceRelative(path: string, workspacePath: string): string | undefined {
  let normalized = decodeURIComponent(path.replace(/^file:\/\/\/?/, "")).replace(/[\\/]+/g, "/");
  const workspace = workspacePath.replace(/\\/g, "/").replace(/\/$/, "");
  if (normalized.startsWith("/workspace/")) return normalized.slice("/workspace/".length);
  if (/^[A-Za-z]:\//.test(workspace) && normalized.startsWith("/") && /^\/[A-Za-z]:\//.test(normalized)) normalized = normalized.slice(1);
  if (normalized.toLowerCase().startsWith(`${workspace.toLowerCase()}/`)) return normalized.slice(workspace.length + 1);
  return undefined;
}
