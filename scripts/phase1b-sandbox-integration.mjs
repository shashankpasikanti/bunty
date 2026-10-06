import { strict as assert } from "node:assert";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { phase1ToolContracts } from "../dist/packages/contracts/src/index.js";
import { createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import { ToolGatewayExecutor } from "../dist/packages/security/src/index.js";
import { runDockerSandboxCommand } from "../dist/services/sandbox/src/index.js";

const artifactDir = join(process.cwd(), "artifacts", "phase1b", "sandbox");
const workspace = join(artifactDir, "workspace");
const gateway = new ToolGatewayExecutor(phase1ToolContracts);
const principal = createDevelopmentPrincipal({ roles: ["DEVELOPER"] });
const sandboxResource = {
  kind: "TOOL",
  resourceId: "TOOL-SANDBOX0001",
  tenantId: principal.scope.tenantId,
  projectId: "PRJ-PHASE1000",
  sensitivity: "INTERNAL",
};

async function main() {
  await rm(artifactDir, { recursive: true, force: true });
  await mkdir(workspace, { recursive: true });
  await cp(join(process.cwd(), "test-fixtures", "phase1-target-web"), workspace, { recursive: true });

  const audit = [];
  const allowSandbox = gateway.evaluate({
    toolId: "TOOL-SANDBOX0001",
    requestedScope: "sandbox:phase-1",
    actionClass: "REVERSIBLE_WRITE",
    input: { runId: "RUN-SANDBOXINTEGRATION", workspacePath: workspace, token: "should-redact" },
    principal,
    resource: sandboxResource,
    schema: { runId: "string", workspacePath: "string" },
  });
  audit.push(allowSandbox);
  assert.equal(allowSandbox.allowed, true);
  assert.equal(allowSandbox.sanitizedInput.token, "[REDACTED]");

  const denyHost = gateway.evaluate({
    toolId: "TOOL-SANDBOX0001",
    requestedScope: "host:unrestricted",
    actionClass: "REVERSIBLE_WRITE",
    input: { runId: "RUN-SANDBOXINTEGRATION", workspacePath: "C:/" },
    principal,
    resource: sandboxResource,
    schema: { runId: "string", workspacePath: "string" },
  });
  audit.push(denyHost);
  assert.equal(denyHost.allowed, false);

  const buildResult = await runDockerSandboxCommand({
    image: "node:22-alpine",
    workspacePath: workspace,
    command: ["npm", "run", "build"],
    timeoutMs: 60000,
    cpus: "1",
    memory: "512m",
    networkDisabled: true,
    env: { NODE_ENV: "test", SECRET_TOKEN: "not-mounted" },
  });
  assert.equal(buildResult.exitCode, 0, buildResult.stderr);
  assert.equal(buildResult.timedOut, false);
  assert.equal(buildResult.dockerArgs.includes("--network"), true);
  assert.equal(buildResult.dockerArgs.includes("none"), true);
  assert.equal(buildResult.dockerArgs.includes("--user"), true);
  assert.equal(buildResult.dockerArgs.includes("node"), true);
  assert.equal(buildResult.dockerArgs.includes("--cpus"), true);
  assert.equal(buildResult.dockerArgs.includes("--memory"), true);
  assert.equal(buildResult.dockerArgs.join(" ").includes("SECRET_TOKEN"), false);

  const networkResult = await runDockerSandboxCommand({
    image: "node:22-alpine",
    workspacePath: workspace,
    command: ["node", "-e", "fetch('https://example.com').then(()=>process.exit(1)).catch(()=>process.exit(0))"],
    timeoutMs: 30000,
    cpus: "1",
    memory: "512m",
    networkDisabled: true,
  });
  assert.equal(networkResult.exitCode, 0, networkResult.stderr);

  const timeoutResult = await runDockerSandboxCommand({
    image: "node:22-alpine",
    workspacePath: workspace,
    command: ["node", "-e", "setTimeout(()=>{}, 60000)"],
    timeoutMs: 1500,
    cpus: "1",
    memory: "512m",
    networkDisabled: true,
  });
  assert.equal(timeoutResult.timedOut, true);

  const evidence = {
    status: "PASS",
    artifactDir,
    workspace,
    audit,
    buildResult,
    networkDenied: networkResult.exitCode === 0,
    timeoutEnforced: timeoutResult.timedOut,
    cleanup: "workspace remains for audit evidence; generated container removed by --rm",
    controls: [
      "isolated Docker container",
      "non-root user",
      "explicit workspace mount",
      "CPU limit",
      "memory limit",
      "timeout",
      "sanitized environment",
      "network disabled",
      "container cleanup",
    ],
  };

  await writeFile(join(artifactDir, "sandbox-evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  console.log(`Phase 1B sandbox integration evidence written to ${join(artifactDir, "sandbox-evidence.json")}`);
}

await main();
