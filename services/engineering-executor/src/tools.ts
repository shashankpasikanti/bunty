import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, relative } from "node:path";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import type { ToolActionClass, ToolContract } from "../../../packages/contracts/src/tool-contracts.js";
import { ToolGatewayExecutor, type ToolExecutionAudit } from "../../../packages/security/src/tool-gateway-executor.js";
import { isSecretPath, PolicyViolation, resolveInWorkspace, toPosix, writeViolation, type WritePolicyOptions } from "./path-policy.js";
import { profileCommandViolation, runnableTestPath, type ExecutionProfile } from "./project-registry.js";
import type { SandboxRunResult, TestSandbox } from "./test-runner.js";
import type { ToolInvocationRecord, WorkspaceRecord } from "./types.js";
import { listFiles, runGit } from "./workspace.js";

export const executorToolIds = {
  fsRead: "TOOL-FSREAD0001",
  fsWrite: "TOOL-FSWRITE001",
  git: "TOOL-GIT000001",
  testRun: "TOOL-TESTRUN01",
} as const satisfies Record<string, BuntyId<"TOOL">>;

const forbidden = ["host:*", "prod:*", "deploy:*", "network:*", "secrets:*", "workspace:*:secrets"];

export function createExecutorToolContracts(runId: BuntyId<"RUN">, testTimeoutMs = 120000): readonly ToolContract[] {
  const workspaceScope = `workspace:${runId}`;
  return [
    { toolId: executorToolIds.fsRead, version: "1.0.0", name: "workspace-file-read", purpose: "Read non-secret files inside the run worktree.", actionClass: "READ", allowedScopes: [workspaceScope], forbiddenScopes: forbidden, timeoutMs: 5000, approvalRequired: false, auditEventName: "executor.file.read" },
    { toolId: executorToolIds.fsWrite, version: "1.0.0", name: "workspace-file-write", purpose: "Modify existing source files inside the run worktree after approval.", actionClass: "REVERSIBLE_WRITE", allowedScopes: [workspaceScope], forbiddenScopes: forbidden, timeoutMs: 5000, approvalRequired: false, auditEventName: "executor.file.write" },
    { toolId: executorToolIds.git, version: "1.0.0", name: "workspace-git-read", purpose: "Read Git status, log and diff for the run worktree.", actionClass: "READ", allowedScopes: [workspaceScope], forbiddenScopes: forbidden, timeoutMs: 30000, approvalRequired: false, auditEventName: "executor.git.read" },
    { toolId: executorToolIds.testRun, version: "1.0.0", name: "sandbox-test-run", purpose: "Run project tests in a network-disabled sandbox against the run worktree.", actionClass: "REVERSIBLE_WRITE", allowedScopes: [`sandbox:${workspaceScope}`], forbiddenScopes: forbidden, timeoutMs: testTimeoutMs, approvalRequired: false, auditEventName: "executor.test.run" },
  ];
}

const allowedGitSubcommands = new Set(["status", "diff", "log", "rev-parse", "show", "ls-files"]);

export class ExecutorToolbox {
  readonly invocations: ToolInvocationRecord[] = [];
  private readonly gateway: ToolGatewayExecutor;
  private readonly createdFiles = new Set<string>();

  constructor(
    private readonly principal: AuthenticatedPrincipal,
    readonly workspace: WorkspaceRecord,
    private readonly sandbox: TestSandbox,
    readonly profile: ExecutionProfile,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    this.gateway = new ToolGatewayExecutor(createExecutorToolContracts(workspace.runId, profile.commandTimeoutMs));
  }

  get root(): string {
    return this.workspace.internalPath;
  }

  get writePolicy(): WritePolicyOptions {
    return { extraProtected: this.profile.protectedPaths };
  }

  writeViolation(path: string): string | undefined {
    return writeViolation(path, this.writePolicy);
  }

  get isolation(): TestSandbox["isolation"] {
    return this.sandbox.isolation;
  }

  authorize(toolId: BuntyId<"TOOL">, actionClass: ToolActionClass, scope: string, input: Readonly<Record<string, unknown>>, summary: string): ToolExecutionAudit {
    const audit = this.gateway.evaluate({
      toolId,
      requestedScope: scope,
      actionClass,
      input,
      principal: this.principal,
      resource: { kind: "TOOL", resourceId: toolId, tenantId: this.principal.scope.tenantId, projectId: this.workspace.projectId, sensitivity: "INTERNAL" },
      delegatedAgent: {
        agentId: createBuntyId("AGT", "engineering executor"),
        missionId: this.workspace.runId,
        principalUserId: this.principal.userId,
        allowedActions: ["TOOL_EXECUTE"],
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      },
      schema: Object.fromEntries(Object.entries(input).map(([key, value]) => [key, Array.isArray(value) ? "array" : typeof value === "object" ? "object" : (typeof value as "string" | "number" | "boolean")])),
    });
    this.invocations.push({ toolId, scope, allowed: audit.allowed, reason: audit.reason, summary, at: this.now() });
    return audit;
  }

  private require(toolId: BuntyId<"TOOL">, actionClass: ToolActionClass, input: Readonly<Record<string, unknown>>, summary: string, scope = `workspace:${this.workspace.runId}`): void {
    const audit = this.authorize(toolId, actionClass, scope, input, summary);
    if (!audit.allowed) throw new PolicyViolation("TOOL_DENIED", `Tool Gateway denied ${toolId}: ${audit.reason}`);
  }

  private deny(toolId: BuntyId<"TOOL">, scope: string, code: string, message: string, summary: string): never {
    this.invocations.push({ toolId, scope, allowed: false, reason: message, summary, at: this.now() });
    throw new PolicyViolation(code, message);
  }

  listTree(limit = 400): string[] {
    this.require(executorToolIds.fsRead, "READ", { path: "." }, "list file tree");
    return listFiles(this.root, limit)
      .map((file) => toPosix(relative(this.root, file)))
      .filter((file) => !isSecretPath(file));
  }

  readFile(path: string, maxBytes = 64_000): string {
    const scope = `workspace:${this.workspace.runId}`;
    let resolved: { absolute: string; relative: string };
    try {
      resolved = resolveInWorkspace(this.root, path);
    } catch (error) {
      return this.deny(executorToolIds.fsRead, scope, error instanceof PolicyViolation ? error.code : "INVALID_PATH", (error as Error).message, `read ${path}`);
    }
    if (isSecretPath(resolved.relative)) return this.deny(executorToolIds.fsRead, scope, "SECRET_FILE", "Secret and credential files are never read by the executor.", `read ${resolved.relative}`);
    this.require(executorToolIds.fsRead, "READ", { path: resolved.relative }, `read ${resolved.relative}`);
    if (!existsSync(resolved.absolute)) throw new PolicyViolation("NOT_FOUND", `File not found in workspace: ${resolved.relative}`);
    return readFileSync(resolved.absolute, "utf8").slice(0, maxBytes);
  }

  fileExists(path: string): boolean {
    try {
      const resolved = resolveInWorkspace(this.root, path);
      return existsSync(resolved.absolute) && !isSecretPath(resolved.relative);
    } catch {
      return false;
    }
  }

  writeFile(path: string, content: string, options: { readonly allowTestEdits?: boolean } = {}): void {
    const scope = `workspace:${this.workspace.runId}`;
    let resolved: { absolute: string; relative: string };
    try {
      resolved = resolveInWorkspace(this.root, path);
    } catch (error) {
      return this.deny(executorToolIds.fsWrite, scope, error instanceof PolicyViolation ? error.code : "INVALID_PATH", (error as Error).message, `write ${path}`);
    }
    const violation = writeViolation(resolved.relative, { ...options, ...this.writePolicy });
    if (violation) return this.deny(executorToolIds.fsWrite, scope, "PROTECTED_PATH", `Refusing to modify ${resolved.relative}: ${violation}.`, `write ${resolved.relative}`);
    if (!existsSync(resolved.absolute)) return this.deny(executorToolIds.fsWrite, scope, "NEW_FILE", `Refusing to create new file ${resolved.relative}; V1 patches modify existing source only.`, `write ${resolved.relative}`);
    this.require(executorToolIds.fsWrite, "REVERSIBLE_WRITE", { path: resolved.relative, bytes: content.length }, `write ${resolved.relative}`);
    writeFileSync(resolved.absolute, content, "utf8");
  }

  createFile(path: string, content: string, options: { readonly allowTestEdits?: boolean } = {}): string {
    const scope = `workspace:${this.workspace.runId}`;
    let resolved: { absolute: string; relative: string };
    try {
      resolved = resolveInWorkspace(this.root, path);
    } catch (error) {
      return this.deny(executorToolIds.fsWrite, scope, error instanceof PolicyViolation ? error.code : "INVALID_PATH", (error as Error).message, `create ${path}`);
    }
    const violation = writeViolation(resolved.relative, { ...options, ...this.writePolicy });
    if (violation) return this.deny(executorToolIds.fsWrite, scope, "PROTECTED_PATH", `Refusing to create ${resolved.relative}: ${violation}.`, `create ${resolved.relative}`);
    if (existsSync(resolved.absolute)) return this.deny(executorToolIds.fsWrite, scope, "FILE_EXISTS", `Refusing to overwrite existing file ${resolved.relative} with a new-file operation.`, `create ${resolved.relative}`);
    this.require(executorToolIds.fsWrite, "REVERSIBLE_WRITE", { path: resolved.relative, bytes: content.length }, `create ${resolved.relative}`);
    mkdirSync(dirname(resolved.absolute), { recursive: true });
    writeFileSync(resolved.absolute, content, "utf8");
    this.createdFiles.add(resolved.relative);
    return resolved.relative;
  }

  deleteCreatedFile(path: string): void {
    const scope = `workspace:${this.workspace.runId}`;
    const resolved = resolveInWorkspace(this.root, path);
    if (!this.createdFiles.has(resolved.relative)) return this.deny(executorToolIds.fsWrite, scope, "DELETE_DENIED", `Only files created by this run can be removed; ${resolved.relative} was not.`, `delete ${resolved.relative}`);
    this.require(executorToolIds.fsWrite, "REVERSIBLE_WRITE", { path: resolved.relative, bytes: 0 }, `remove created ${resolved.relative}`);
    rmSync(resolved.absolute, { force: true });
    this.createdFiles.delete(resolved.relative);
  }

  async git(args: readonly string[]): Promise<string> {
    const subcommand = args[0] ?? "";
    if (!allowedGitSubcommands.has(subcommand) || args.some((arg) => /^--(exec|upload-pack|output)/.test(arg) || arg.startsWith("-c"))) {
      return this.deny(executorToolIds.git, `workspace:${this.workspace.runId}`, "GIT_COMMAND_DENIED", `git ${subcommand} is not allowed for the executor.`, `git ${args.join(" ")}`);
    }
    this.require(executorToolIds.git, "READ", { args: [...args] }, `git ${args.join(" ")}`);
    const result = await runGit(args, this.root);
    if (result.exitCode !== 0) throw new Error(`git ${subcommand} failed: ${result.stderr.trim().slice(0, 200)}`);
    return result.stdout;
  }

  async runTests(testFiles: readonly string[] = []): Promise<{ readonly command: readonly string[]; readonly result: SandboxRunResult }> {
    const files = testFiles.map((file) => runnableTestPath(this.profile, resolveInWorkspace(this.root, file).relative));
    const commands: readonly (readonly string[])[] = files.length === 0 ? [this.profile.fullSuite] : [...this.profile.prepare, [...this.profile.focusedPrefix, ...files]];
    const scope = `sandbox:workspace:${this.workspace.runId}`;
    for (const command of commands) {
      const violation = profileCommandViolation(this.profile, command);
      if (violation) this.deny(executorToolIds.testRun, scope, "COMMAND_DENIED", `Refusing to run ${command.join(" ")}: ${violation}.`, `run ${command.join(" ")}`);
    }
    const executed: string[] = [];
    let combined: SandboxRunResult | undefined;
    for (const command of commands) {
      this.require(executorToolIds.testRun, "REVERSIBLE_WRITE", { command: [...command] }, `run ${command.join(" ")} (${this.sandbox.isolation})`, scope);
      const result = await this.sandbox.run(this.root, command, this.profile.commandTimeoutMs, this.profile.env);
      executed.push(...(executed.length > 0 ? ["&&"] : []), ...command);
      combined = combined
        ? { ...result, stdout: `${combined.stdout}\n${result.stdout}`, stderr: `${combined.stderr}\n${result.stderr}`, durationMs: combined.durationMs + result.durationMs, timedOut: combined.timedOut || result.timedOut }
        : result;
      if (result.exitCode !== 0 || result.timedOut) break;
    }
    if (!combined) throw new PolicyViolation("COMMAND_DENIED", "No test command was resolved from the execution profile.");
    return { command: executed, result: combined };
  }

  /** Prepares once, then runs each test file as its own command with its own timeout. */
  async runShards(testFiles: readonly string[]): Promise<ShardedRun> {
    const files = [...new Set(testFiles.map((file) => resolveInWorkspace(this.root, file).relative))];
    const scope = `sandbox:workspace:${this.workspace.runId}`;
    if (files.length === 0) this.deny(executorToolIds.testRun, scope, "COMMAND_DENIED", "No test shard was selected.", "run shards");
    const shardCommands = files.map((file) => ({ file, command: [...this.profile.focusedPrefix, runnableTestPath(this.profile, file)] as readonly string[] }));
    for (const command of [...this.profile.prepare, ...shardCommands.map((item) => item.command)]) {
      const violation = profileCommandViolation(this.profile, command);
      if (violation) this.deny(executorToolIds.testRun, scope, "COMMAND_DENIED", `Refusing to run ${command.join(" ")}: ${violation}.`, `run ${command.join(" ")}`);
    }
    const run = async (command: readonly string[]) => {
      this.require(executorToolIds.testRun, "REVERSIBLE_WRITE", { command: [...command] }, `run ${command.join(" ")} (${this.sandbox.isolation})`, scope);
      return this.sandbox.run(this.root, command, this.profile.commandTimeoutMs, this.profile.env);
    };
    const prepare: { command: readonly string[]; result: SandboxRunResult }[] = [];
    for (const command of this.profile.prepare) {
      const result = await run(command);
      prepare.push({ command, result });
      if (result.exitCode !== 0 || result.timedOut) return { prepare, shards: [] };
    }
    const shards: { file: string; command: readonly string[]; result: SandboxRunResult }[] = [];
    for (const { file, command } of shardCommands) shards.push({ file, command, result: await run(command) });
    return { prepare, shards };
  }
}

export interface ShardedRun {
  readonly prepare: readonly { readonly command: readonly string[]; readonly result: SandboxRunResult }[];
  readonly shards: readonly { readonly file: string; readonly command: readonly string[]; readonly result: SandboxRunResult }[];
}
