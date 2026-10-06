import { spawn } from "node:child_process";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const npmCommand = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "npm";
const npmArgs = (args) => (process.platform === "win32" ? ["/d", "/s", "/c", "npm", ...args] : args);
const simulationRoot = join(root, "artifacts", "h1e", "portability-copy");
const evidencePath = join(root, "artifacts", "h1e", "portability-simulation.json");
const include = [
  ".dockerignore",
  ".env.example",
  ".gitignore",
  "00_MASTER_CYBERSECURITY_STANDARD.md",
  "Dockerfile",
  "MANIFEST.json",
  "README.md",
  "apps",
  "docker-compose.yml",
  "docs",
  "intelligence",
  "next-env.d.ts",
  "package.json",
  "package-lock.json",
  "packages",
  "scripts",
  "services",
  "test-fixtures",
  "tests",
  "tsconfig.json",
  "tsconfig.build.json",
];

async function run(command, args, cwd) {
  const started = Date.now();
  const child = spawn(command, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const exitCode = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  return {
    command: [command, ...args].join(" "),
    exitCode,
    durationMs: Date.now() - started,
    stdoutTail: stdout.slice(-2000),
    stderrTail: stderr.slice(-2000),
  };
}

await rm(simulationRoot, { recursive: true, force: true });
await mkdir(simulationRoot, { recursive: true });
for (const item of include) {
  await cp(join(root, item), join(simulationRoot, item), { recursive: true, force: true });
}

const checks = [];
checks.push(await run(npmCommand, npmArgs(["ci"]), simulationRoot));
if (checks.at(-1)?.exitCode === 0) checks.push(await run(npmCommand, npmArgs(["run", "build"]), simulationRoot));
if (checks.at(-1)?.exitCode === 0) checks.push(await run(npmCommand, npmArgs(["run", "portability:check"]), simulationRoot));

const status = checks.every((check) => check.exitCode === 0) ? "PASS" : "FAIL";
await mkdir(join(root, "artifacts", "h1e"), { recursive: true });
await writeFile(
  evidencePath,
  JSON.stringify(
    {
      status,
      simulationRoot,
      scope: "LOCAL_TEMPORARY_COPY_NOT_PHYSICAL_SECOND_MACHINE",
      donorPackRequired: false,
      checks,
    },
    null,
    2,
  ),
  "utf8",
);

if (status !== "PASS") {
  console.error(JSON.stringify({ status, checks }, null, 2));
  process.exit(1);
}

console.log(`H1-E portability simulation evidence written to ${evidencePath}`);
