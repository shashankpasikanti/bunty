import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const ignored = new Set(["node_modules", "dist", ".git", ".next", ".turbo", ".cache"]);
const forbidden = [
  { pattern: /AKIA[0-9A-Z]{16}/, reason: "AWS access key-like token" },
  { pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, reason: "private key" },
  { pattern: /\bghp_[A-Za-z0-9_]{20,}\b/, reason: "GitHub token-like value" },
  { pattern: /\bsk-[A-Za-z0-9_-]{24,}\b/, reason: "OpenAI/OpenRouter-style secret token" },
  { pattern: /host:unrestricted["'`]\s*,?\s*allowed:\s*true/i, reason: "unrestricted host shell allowed" },
  { pattern: /prod:\*["'`]\s*,?\s*allowed:\s*true/i, reason: "production wildcard allowed" },
];
const requiredFiles = [
  "00_MASTER_CYBERSECURITY_STANDARD.md",
  "docs/security/00_SECURITY_PROGRAM_INDEX.md",
  "docs/security/01_ATTACK_SURFACE_THREAT_MODEL.md",
  "docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md",
  "docs/security/03_AI_AGENT_MCP_RAG_SECURITY.md",
  "docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md",
  "docs/security/05_SECURITY_CONTROL_REGISTER.md",
  "packages/security/src/http-security.ts",
  "packages/security/src/cybersecurity-standard.ts",
  "tests/security-architecture.test.ts",
];

const findings = [];
const checks = [];

function record(name, status, detail = "") {
  checks.push({ name, status, detail });
  if (status !== "PASS") findings.push(`${name}: ${detail}`);
}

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

for (const file of requiredFiles) {
  record(`required-file:${file}`, existsSync(join(root, file)) ? "PASS" : "FAIL", existsSync(join(root, file)) ? "" : "missing");
}

const nextConfig = readFileSync(join(root, "apps/web/next.config.mjs"), "utf8");
record("next-security-headers", /X-Frame-Options/.test(nextConfig) && /Content-Security-Policy-Report-Only/.test(nextConfig) ? "PASS" : "FAIL", "Next security headers missing");

const apiMain = readFileSync(join(root, "apps/api/src/main.ts"), "utf8");
record("api-security-middleware", /applyHttpSecurityHeaders/.test(apiMain) && /BUNTY_ALLOWED_ORIGINS/.test(apiMain) ? "PASS" : "FAIL", "API security middleware missing");

const evidenceDir = join(root, "artifacts/security");
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(
  join(evidenceDir, "security-check-evidence.json"),
  JSON.stringify({ status: findings.length === 0 ? "PASS" : "FAIL", generatedAt: new Date().toISOString(), checks }, null, 2),
  "utf8",
);

if (findings.length > 0) {
  console.error("Security check failed:");
  for (const finding of findings) console.error(`- ${finding}`);
  process.exit(1);
}

console.log("Security check passed: no secret-like tokens, forbidden policy bypasses or missing BUNTY security files found.");
