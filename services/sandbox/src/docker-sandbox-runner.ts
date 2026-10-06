import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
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
}

export interface DockerSandboxResult {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly dockerArgs: readonly string[];
  readonly workspacePath: string;
}

const allowedEnv = new Set(["CI", "NODE_ENV", "PORT"]);

export async function runDockerSandboxCommand(input: DockerSandboxCommand): Promise<DockerSandboxResult> {
  const workspacePath = resolve(input.workspacePath);
  mkdirSync(workspacePath, { recursive: true });

  const dockerArgs = [
    "run",
    "--rm",
    "--network",
    input.networkDisabled ? "none" : "bridge",
    "--cpus",
    input.cpus,
    "--memory",
    input.memory,
    "--user",
    "node",
    "--workdir",
    "/workspace",
    "--mount",
    `type=bind,source=${workspacePath},target=/workspace`,
  ];

  for (const [key, value] of Object.entries(input.env ?? {})) {
    if (allowedEnv.has(key)) dockerArgs.push("--env", `${key}=${value}`);
  }

  dockerArgs.push(input.image, ...input.command);

  const child = spawn("docker", dockerArgs, {
    windowsHide: true,
  });

  let stdout = "";
  let stderr = "";
  let timedOut = false;

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, input.timeoutMs);

  const exitCode = await new Promise<number | null>((resolveExit, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolveExit(code));
  });

  clearTimeout(timer);

  return {
    exitCode,
    timedOut,
    stdout,
    stderr,
    dockerArgs,
    workspacePath,
  };
}

export function cleanupSandboxPath(path: string): void {
  const resolved = resolve(path);
  const allowedPrefix = resolve("artifacts", "phase1b").toLowerCase();
  if (!resolved.toLowerCase().startsWith(allowedPrefix)) {
    throw new Error(`Refusing to clean path outside artifacts/phase1b: ${resolved}`);
  }
  rmSync(resolved, { recursive: true, force: true });
}
