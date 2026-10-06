import { readdir, lstat, readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const evidenceDir = join(root, "artifacts", "phase2d", "portability");
const ignoredDirs = new Set(["node_modules", "dist", ".git", ".next"]);
const activeDirs = ["apps", "intelligence", "packages", "scripts", "services", "tests"];
const requiredFiles = ["package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json", "Dockerfile", "docker-compose.yml", ".env.example"];
const checks = [];

function check(name, pass, detail = "") {
  checks.push({ name, status: pass ? "PASS" : "FAIL", detail });
}

async function walk(dir, files = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (ignoredDirs.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(path, files);
    } else {
      files.push(path);
    }
  }
  return files;
}

for (const file of requiredFiles) check(`required-file:${file}`, existsSync(join(root, file)));
for (const migration of ["0001_phase1_core.sql", "0002_phase2b_rag_foundation.sql", "0003_phase2c_memory_behavior.sql", "0004_h1a_auth_rbac.sql"]) {
  check(`migration-present:${migration}`, existsSync(join(root, "packages", "database", "migrations", migration)));
}

const activeFiles = [];
for (const dir of activeDirs) {
  const full = join(root, dir);
  if (existsSync(full)) activeFiles.push(...await walk(full));
}
for (const file of ["package.json", "Dockerfile", "docker-compose.yml", ".env.example"]) activeFiles.push(join(root, file));

const donorPatterns = [
  /C:\\New AI OS system\\New Projects\\Archaeon/i,
  /C:\\New AI OS system\\New Projects\\Discovery Engine/i,
  /C:\\New AI OS system\\New Projects\\SEO product/i,
  /C:\\New AI OS system\\New Projects\\RAG Project/i,
  /C:\\New AI OS system\\New Projects\\Project Connect wtsapp/i,
  /\.\.[\\/](Archaeon|Discovery Engine|SEO product|RAG Project|Project Connect wtsapp)/i,
];
const absoluteDevPath = /C:\\New AI OS system\\/i;
const secretPatterns = [/AKIA[0-9A-Z]{16}/, /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/];
const donorFindings = [];
const absoluteFindings = [];
const secretFindings = [];

for (const file of activeFiles) {
  if (!/\.(ts|tsx|js|mjs|json|md|sql|css|yml|yaml|example|Dockerfile)$|Dockerfile$/.test(file)) continue;
  const content = await readFile(file, "utf8");
  const rel = relative(root, file);
  if (donorPatterns.some((pattern) => pattern.test(content))) donorFindings.push(rel);
  if (absoluteDevPath.test(content)) absoluteFindings.push(rel);
  if (secretPatterns.some((pattern) => pattern.test(content))) secretFindings.push(rel);
}
check("no-donor-runtime-paths", donorFindings.length === 0, donorFindings.join(", "));
check("no-active-absolute-development-paths", absoluteFindings.length === 0, absoluteFindings.join(", "));
check("no-secret-like-tokens", secretFindings.length === 0, secretFindings.join(", "));

const envExample = existsSync(join(root, ".env.example")) ? await readFile(join(root, ".env.example"), "utf8") : "";
for (const key of ["DATABASE_URL", "OPENROUTER_API_KEY", "JEV_API_KEY", "BACKUP_DESTINATION", "MCP_PROVIDER_SECRET_REF"]) {
  check(`documented-env:${key}`, envExample.includes(`${key}=`));
}

const allFiles = await walk(root);
const symlinks = [];
for (const file of allFiles) {
  const stats = await lstat(file);
  if (stats.isSymbolicLink()) symlinks.push(relative(root, file));
}
check("no-symlinks", symlinks.length === 0, symlinks.join(", "));

await mkdir(evidenceDir, { recursive: true });
const status = checks.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
await writeFile(join(evidenceDir, "portability-check-evidence.json"), JSON.stringify({ status, checks, checkedAt: new Date().toISOString() }, null, 2), "utf8");

if (status !== "PASS") {
  console.error(JSON.stringify({ status, checks }, null, 2));
  process.exit(1);
}

console.log("Portability check passed.");
