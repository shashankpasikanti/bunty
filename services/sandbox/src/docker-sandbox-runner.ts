import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { resolve } from "node:path";

export interface DockerSandboxCommand {
  readonly image: string;
  readonly workspacePath: string;
  readonly command: readonly string[];
  readonly timeoutMs: number;
  readonly cpus: string;
  readonly memory: string;
  readonly networkDisabled: boolean;
  readonly env?: Readonly<Record<string, string>>;
  readonly readOnlyMounts?: readonly { readonly source: string; readonly target: string }[];
}

export interface DockerSandboxResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly dockerArgs: readonly string[];
  readonly workspacePath: string;
}

export interface SandboxResourceLimits {
  readonly maxDurationMs: number;
  readonly maxOutputBytes: number;
  readonly maxConcurrentJobs: number;
  readonly maxProcessCount?: number;
  readonly allowedWorkspaceRoot: string;
}

export type SandboxPreflightIssue =
  | "TIMEOUT_LIMIT_EXCEEDED"
  | "EMPTY_COMMAND"
  | "UNAUTHORIZED_WORKSPACE"
  | "PATH_TRAVERSAL"
  | "SYMLINK_OR_JUNCTION_ESCAPE"
  | "UNSAFE_ENV"
  | "UNSAFE_MOUNT"
  | "NETWORK_ENABLED"
  | "CONCURRENCY_LIMIT_EXCEEDED";

export type SandboxRunState = "SUCCEEDED" | "FAILED" | "TIMED_OUT" | "INTERRUPTED" | "REQUIRES_REVIEW";

export interface SandboxPreflightResult {
  readonly allowed: boolean;
  readonly issues: readonly SandboxPreflightIssue[];
}

export interface SandboxRunRecord {
  readonly state: SandboxRunState;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export const defaultSandboxResourceLimits: SandboxResourceLimits = {
  maxDurationMs: 120000,
  maxOutputBytes: 64_000,
  maxConcurrentJobs: 4,
  maxProcessCount: 32,
  allowedWorkspaceRoot: resolve("artifacts", "phase1b"),
};

const allowedEnv = new Set(["CI", "NODE_ENV", "PORT", "NODE_OPTIONS"]);
const allowedEnvValues: Readonly<Record<string, RegExp>> = { NODE_OPTIONS: /^--test-reporter=(tap|spec|dot)$/ };

export async function runDockerSandboxCommand(input: DockerSandboxCommand, limits: SandboxResourceLimits = defaultSandboxResourceLimits): Promise<DockerSandboxResult> {
  const safeInput = {
    ...input,
    env: filterAllowedEnv(input.env),
  };
  const preflight = validateSandboxCommand(safeInput, limits, 0);
  if (!preflight.allowed) {
    throw new Error(`Sandbox preflight failed: ${preflight.issues.join(",")}`);
  }

  const workspacePath = resolve(safeInput.workspacePath);
  mkdirSync(workspacePath, { recursive: true });

  const dockerArgs = [
    "run",
    "--rm",
    "--network",
    safeInput.networkDisabled ? "none" : "bridge",
    "--cpus",
    safeInput.cpus,
    "--memory",
    safeInput.memory,
    "--user",
    "node",
    "--workdir",
    "/workspace",
    "--mount",
    `type=bind,source=${workspacePath},target=/workspace`,
  ];

  for (const mount of safeInput.readOnlyMounts ?? []) {
    dockerArgs.push("--mount", `type=bind,source=${resolve(mount.source)},target=${mount.target},readonly`);
  }

  for (const [key, value] of Object.entries(safeInput.env ?? {})) {
    if (allowedEnv.has(key)) dockerArgs.push("--env", `${key}=${value}`);
  }

  dockerArgs.push(safeInput.image, ...safeInput.command);

  const child = spawn("docker", dockerArgs, {
    windowsHide: true,
  });

  let stdout = "";
  let stderr = "";
  let timedOut = false;

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout = appendBoundedOutput(stdout, chunk, input.timeoutMs, limits.maxOutputBytes);
  });
  child.stderr.on("data", (chunk: string) => {
    stderr = appendBoundedOutput(stderr, chunk, input.timeoutMs, limits.maxOutputBytes);
  });

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, safeInput.timeoutMs);

  const exitCode = await new Promise<number | null>((resolveExit, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolveExit(code));
  });

  clearTimeout(timer);

  return {
    exitCode,
    timedOut,
    stdout: redactSandboxOutput(stdout),
    stderr: redactSandboxOutput(stderr),
    dockerArgs,
    workspacePath,
  };
}

export function validateSandboxCommand(input: DockerSandboxCommand, limits: SandboxResourceLimits, activeJobs: number): SandboxPreflightResult {
  const issues: SandboxPreflightIssue[] = [];
  if (input.timeoutMs > limits.maxDurationMs) issues.push("TIMEOUT_LIMIT_EXCEEDED");
  if (input.command.length === 0 || input.command.some((part) => part.trim().length === 0)) issues.push("EMPTY_COMMAND");
  const pathCheck = validateSandboxPath(input.workspacePath, limits.allowedWorkspaceRoot);
  if (!pathCheck.allowed) issues.push(...pathCheck.issues);
  if (Object.entries(input.env ?? {}).some(([key, value]) => !allowedEnv.has(key) || (allowedEnvValues[key] !== undefined && !allowedEnvValues[key].test(value)))) issues.push("UNSAFE_ENV");
  if ((input.readOnlyMounts ?? []).some((mount) => !isSafeReadOnlyMount(mount))) issues.push("UNSAFE_MOUNT");
  if (!input.networkDisabled) issues.push("NETWORK_ENABLED");
  if (activeJobs >= limits.maxConcurrentJobs) issues.push("CONCURRENCY_LIMIT_EXCEEDED");
  return { allowed: issues.length === 0, issues };
}

export function validateSandboxPath(path: string, allowedRoot: string): { readonly allowed: boolean; readonly issues: readonly SandboxPreflightIssue[] } {
  const resolvedRoot = resolve(allowedRoot);
  const resolvedPath = resolve(path);
  const issues: SandboxPreflightIssue[] = [];
  if (!isInsidePath(resolvedPath, resolvedRoot)) issues.push("UNAUTHORIZED_WORKSPACE");
  if (path.includes("..")) issues.push("PATH_TRAVERSAL");
  if (existsSync(resolvedPath)) {
    const stats = lstatSync(resolvedPath);
    if (stats.isSymbolicLink() || stats.isDirectory()) {
      const real = realpathSync(resolvedPath);
      if (!isInsidePath(real, resolvedRoot)) issues.push("SYMLINK_OR_JUNCTION_ESCAPE");
    }
  }
  return { allowed: issues.length === 0, issues };
}

export function redactSandboxOutput(output: string): string {
  return output
    .replace(/AKIA[0-9A-Z]{16}/g, "[REDACTED:AWS_ACCESS_KEY]")
    .replace(/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (RSA |EC |OPENSSH )?PRIVATE KEY-----/g, "[REDACTED:PRIVATE_KEY]")
    .replace(/\b(?:OPENROUTER|JEV|OPENAI|ANTHROPIC|GOOGLE)_?API_?KEY\s*=\s*[^;\s]+/gi, "[REDACTED:API_KEY]")
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED:MODEL_PROVIDER_KEY]")
    .replace(/\b(?:password|secret|token|credential)\s*=\s*[^;\s]+/gi, "[REDACTED:SECRET]");
}

export function classifySandboxRun(result: Pick<DockerSandboxResult, "exitCode" | "timedOut" | "stdout" | "stderr">, interrupted = false): SandboxRunRecord {
  const stdout = redactSandboxOutput(result.stdout);
  const stderr = redactSandboxOutput(result.stderr);
  if (interrupted) return { state: "INTERRUPTED", exitCode: result.exitCode, timedOut: result.timedOut, stdout, stderr };
  if (result.timedOut) return { state: "TIMED_OUT", exitCode: result.exitCode, timedOut: true, stdout, stderr };
  if (result.exitCode === 0) return { state: "SUCCEEDED", exitCode: result.exitCode, timedOut: false, stdout, stderr };
  return { state: "FAILED", exitCode: result.exitCode, timedOut: false, stdout, stderr };
}

export function cleanupSandboxPath(path: string): void {
  const resolved = resolve(path);
  const allowedPrefix = resolve("artifacts", "phase1b").toLowerCase();
  if (!resolved.toLowerCase().startsWith(allowedPrefix)) {
    throw new Error(`Refusing to clean path outside artifacts/phase1b: ${resolved}`);
  }
  rmSync(resolved, { recursive: true, force: true });
}

function appendBoundedOutput(existing: string, chunk: string, _timeoutMs: number, maxOutputBytes: number): string {
  const combined = existing + chunk;
  if (Buffer.byteLength(combined, "utf8") <= maxOutputBytes) return combined;
  return `${combined.slice(0, maxOutputBytes)}\n[TRUNCATED_SANDBOX_OUTPUT]`;
}

function isInsidePath(path: string, root: string): boolean {
  const normalizedPath = resolve(path).toLowerCase();
  const normalizedRoot = resolve(root).toLowerCase();
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}\\`) || normalizedPath.startsWith(`${normalizedRoot}/`);
}

function filterAllowedEnv(env: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(env ?? {}).filter(([key, value]) => allowedEnv.has(key) && (allowedEnvValues[key] === undefined || allowedEnvValues[key].test(value))));
}

function isSafeReadOnlyMount(mount: { readonly source: string; readonly target: string }): boolean {
  if (!/^\/workspace\/node_modules$/.test(mount.target)) return false;
  if (!existsSync(mount.source)) return false;
  const stats = lstatSync(mount.source);
  return stats.isDirectory() && !stats.isSymbolicLink() && /(^|[\\/])node_modules$/.test(resolve(mount.source));
}
