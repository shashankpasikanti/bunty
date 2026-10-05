import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const ignored = new Set(["node_modules", "dist", ".git", "SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP"]);
const forbidden = [
  { pattern: /AKIA[0-9A-Z]{16}/, reason: "AWS access key-like token" },
  { pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, reason: "private key" },
  { pattern: /host:unrestricted["'`]\s*,?\s*allowed:\s*true/i, reason: "unrestricted host shell allowed" },
  { pattern: /prod:\*["'`]\s*,?\s*allowed:\s*true/i, reason: "production wildcard allowed" },
];

const findings = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (ignored.has(entry)) continue;
    const path = join(dir, entry);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      walk(path);
      continue;
    }
    if (!/\.(ts|tsx|js|mjs|json|md|sql|css)$/.test(entry)) continue;
    const text = readFileSync(path, "utf8");
    for (const rule of forbidden) {
      if (rule.pattern.test(text)) {
        findings.push(`${path}: ${rule.reason}`);
      }
    }
  }
}

walk(root);

if (findings.length > 0) {
  console.error("Security check failed:");
  for (const finding of findings) console.error(`- ${finding}`);
  process.exit(1);
}

console.log("Security check passed: no secret-like tokens or forbidden Phase 1 policy bypasses found.");
