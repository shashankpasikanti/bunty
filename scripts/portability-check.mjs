import { spawnSync } from "node:child_process";

const tracked = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
if (tracked.status !== 0) {
  console.error(tracked.stderr || "git ls-files failed");
  process.exit(tracked.status ?? 1);
}

const files = tracked.stdout.split(/\r?\n/).filter(Boolean);
const required = [
  "package.json",
  "package-lock.json",
  "packages/database/migrations/0001_phase1_core.sql",
  "packages/database/migrations/0002_h1a_auth_rbac.sql",
  "docs/security/H1_A_AUTH_RBAC_HARDENING.md",
];
const forbidden = [
  "node_modules/",
  "dist/",
  "SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP/",
  "artifacts/",
  "backups/",
  ".env",
];

const missing = required.filter((path) => !files.includes(path));
const forbiddenTracked = files.filter((path) => forbidden.some((prefix) => path === prefix || path.startsWith(prefix)));

if (missing.length > 0 || forbiddenTracked.length > 0) {
  if (missing.length > 0) console.error(`Missing required portable files: ${missing.join(", ")}`);
  if (forbiddenTracked.length > 0) console.error(`Forbidden tracked files: ${forbiddenTracked.join(", ")}`);
  process.exit(1);
}

console.log("Portability check passed: source/docs/tests/config/migrations are present and donor/runtime payloads are excluded.");
