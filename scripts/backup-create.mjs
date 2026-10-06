import { mkdir, copyFile, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  buildFileReference,
  createBackupManifest,
  verifyBackupManifest,
} from "../dist/packages/operations/src/index.js";

const root = process.cwd();
const createdAt = new Date().toISOString();
const backupId = `BKP-${createdAt.replace(/[^0-9A-Z]/gi, "").toUpperCase().slice(0, 18).padEnd(10, "0")}`;
const backupRoot = join(root, "artifacts", "phase2d", "backups", backupId);
const filesRoot = join(backupRoot, "files");
const manifestPath = join(backupRoot, "backup-manifest.json");
const selectedFiles = [
  ["package.json", "AUTHORITATIVE"],
  ["package-lock.json", "AUTHORITATIVE"],
  ["tsconfig.json", "AUTHORITATIVE"],
  ["tsconfig.build.json", "AUTHORITATIVE"],
  ["Dockerfile", "AUTHORITATIVE"],
  ["docker-compose.yml", "AUTHORITATIVE"],
  [".env.example", "AUTHORITATIVE"],
  ["packages/database/migrations/0001_phase1_core.sql", "AUTHORITATIVE"],
  ["packages/database/migrations/0002_phase2b_rag_foundation.sql", "AUTHORITATIVE"],
  ["packages/database/migrations/0003_phase2c_memory_behavior.sql", "AUTHORITATIVE"],
  ["packages/database/migrations/0004_h1a_auth_rbac.sql", "AUTHORITATIVE"],
  ["docs/status/phase-2c-memory-behavior.md", "OPTIONAL"],
  ["docs/status/phase-2c-language-intelligence.md", "OPTIONAL"],
];

async function copySelectedFiles() {
  for (const [relativePath] of selectedFiles) {
    const destination = join(filesRoot, relativePath);
    await mkdir(join(destination, ".."), { recursive: true });
    await copyFile(join(root, relativePath), destination);
  }
}

async function latestMigration() {
  return selectedFiles.filter(([file]) => file.startsWith("packages/database/migrations/")).map(([file]) => file.split("/").at(-1)).sort().at(-1) ?? "UNKNOWN";
}

async function packageVersion() {
  const packageJson = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  return String(packageJson.version ?? "UNKNOWN");
}

await mkdir(filesRoot, { recursive: true });
await copySelectedFiles();

const refs = [];
for (const [relativePath, classification] of selectedFiles) {
  refs.push(await buildFileReference(filesRoot, relativePath, classification));
}

const manifest = createBackupManifest({
  backupId,
  createdAt,
  buntyVersion: await packageVersion(),
  commitRef: existsSync(join(root, ".git")) ? "GIT_WORKTREE" : "WORKTREE_NOT_GIT",
  schemaMigrationVersion: await latestMigration(),
  fileArtifactRefs: refs,
  backupType: "CONFIG_METADATA",
  encryptionStatus: "NOT_ENCRYPTED_LOCAL_DEV",
  destination: { type: "LOCAL_FILESYSTEM", uri: `artifacts/phase2d/backups/${backupId}` },
  retentionClass: "MANUAL_RELEASE_CHECKPOINT",
});

const verification = await verifyBackupManifest(filesRoot, manifest);
const verifiedManifest = {
  ...manifest,
  verificationStatus: verification.status,
};

await writeFile(manifestPath, JSON.stringify(verifiedManifest, null, 2), "utf8");
await writeFile(join(backupRoot, "backup-create-evidence.json"), JSON.stringify({ status: verification.status, manifestPath, checks: verification.checks }, null, 2), "utf8");

if (verification.status !== "VERIFIED") {
  console.error(JSON.stringify(verification, null, 2));
  process.exit(1);
}

console.log(`Backup created and verified: ${manifestPath}`);
