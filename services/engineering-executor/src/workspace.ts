import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import type { EngineeringProject } from "./project-registry.js";
import { executorRoot } from "./project-registry.js";
import { toPosix } from "./path-policy.js";
import type { WorkspaceRecord } from "./types.js";

export interface GitResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

const gitIdentity = ["-c", "user.name=BUNTY Executor", "-c", "user.email=bunty-executor@localhost", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false"];

export function runGit(args: readonly string[], cwd: string, timeoutMs = 30_000): Promise<GitResult> {
  return new Promise((resolveResult) => {
    execFile(
      "git",
      [...gitIdentity, ...args],
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", GIT_TERMINAL_PROMPT: "0", HOME: process.env.HOME ?? process.env.USERPROFILE ?? "", NODE_ENV: "production" } as NodeJS.ProcessEnv },
      (error, stdout, stderr) => {
        const exitCode = error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0;
        resolveResult({ stdout: String(stdout), stderr: String(stderr), exitCode });
      },
    );
  });
}

async function git(args: readonly string[], cwd: string): Promise<string> {
  const result = await runGit(args, cwd);
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().slice(0, 300)}`);
  return result.stdout.trim();
}

export function fixtureHash(source: string): string {
  const hash = createHash("sha256");
  for (const file of listFiles(source)) {
    hash.update(toPosix(relative(source, file)));
    hash.update(readFileSync(file));
  }
  return hash.digest("hex").slice(0, 16);
}

export async function ensureProjectRepository(project: EngineeringProject): Promise<{ readonly repository: string; readonly headCommit: string }> {
  if (!existsSync(project.fixtureSource)) throw new Error(`Fixture source for ${project.id} is missing.`);
  const hash = fixtureHash(project.fixtureSource);
  const repo = project.repository;
  if (!existsSync(join(repo, ".git"))) {
    mkdirSync(repo, { recursive: true });
    await git(["init", "-q", "-b", "main"], repo);
  }
  const lastMessage = (await runGit(["log", "-1", "--format=%s"], repo)).stdout.trim();
  if (!lastMessage.includes(hash)) {
    cpSync(project.fixtureSource, repo, { recursive: true, force: true });
    await git(["add", "-A"], repo);
    const status = await git(["status", "--porcelain"], repo);
    if (status.length > 0 || lastMessage.length === 0) await git(["commit", "-q", "--allow-empty", "-m", `Seed ${project.id} fixture ${hash}`], repo);
  }
  return { repository: repo, headCommit: await git(["rev-parse", "HEAD"], repo) };
}

export function worktreePathFor(root: string, runId: BuntyId<"RUN">): string {
  return join(executorRoot(root), "worktrees", runId);
}

export async function createRunWorktree(project: EngineeringProject, runId: BuntyId<"RUN">, root: string): Promise<WorkspaceRecord> {
  if (!/^RUN-[A-Z0-9]{10,}$/.test(runId)) throw new Error("Invalid RUN-ID for worktree creation.");
  const { repository, headCommit } = await ensureProjectRepository(project);
  const path = worktreePathFor(root, runId);
  if (existsSync(path)) throw new Error(`A worktree already exists for ${runId}; refusing to reuse it.`);
  mkdirSync(join(executorRoot(root), "worktrees"), { recursive: true });
  const branch = `bunty/${runId.toLowerCase()}`;
  await git(["worktree", "add", "-q", "-b", branch, path, headCommit], repository);
  const currentBranch = await git(["rev-parse", "--abbrev-ref", "HEAD"], path);
  if (currentBranch !== branch) throw new Error("Worktree is not on the isolated run branch.");
  return { projectId: project.id, runId, sourceCommit: headCommit, branch, internalPath: resolve(path) };
}

export async function removeRunWorktree(project: EngineeringProject, runId: BuntyId<"RUN">, root: string): Promise<void> {
  const path = worktreePathFor(root, runId);
  if (existsSync(path)) await runGit(["worktree", "remove", "--force", path], project.repository);
  await runGit(["worktree", "prune"], project.repository);
  await runGit(["branch", "-D", `bunty/${runId.toLowerCase()}`], project.repository);
}

export function listFiles(dir: string, limit = 2000): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    if (out.length >= limit) return;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && statSync(full).size <= 512 * 1024) out.push(full);
      if (out.length >= limit) return;
    }
  };
  walk(dir);
  return out.sort();
}
