import { readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { verifyBackupManifest } from "../dist/packages/operations/src/index.js";

const root = process.cwd();
const requestedManifest = process.argv[2];
const backupsRoot = join(root, "artifacts", "phase2d", "backups");

async function latestManifestPath() {
  if (requestedManifest) return requestedManifest;
  if (!existsSync(backupsRoot)) throw new Error("No Phase 2D backups directory exists. Run npm run backup:create first.");
  const entries = (await readdir(backupsRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const latest = entries.at(-1);
  if (!latest) throw new Error("No Phase 2D backup manifests found.");
  return join(backupsRoot, latest, "backup-manifest.json");
}

const manifestPath = await latestManifestPath();
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const backupDir = join(manifestPath, "..");
const filesRoot = existsSync(join(backupDir, "files")) ? join(backupDir, "files") : root;
const verification = await verifyBackupManifest(filesRoot, manifest);
await writeFile(join(backupDir, "backup-verify-evidence.json"), JSON.stringify({ status: verification.status, manifestPath, checks: verification.checks }, null, 2), "utf8");

if (verification.status !== "VERIFIED") {
  console.error(JSON.stringify(verification, null, 2));
  process.exit(1);
}

console.log(`Backup verification passed: ${manifestPath}`);
