import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const evidenceDir = join(root, "artifacts", "phase2d", "deployment");
const checks = [];

function check(name, pass, detail = "") {
  checks.push({ name, status: pass ? "PASS" : "FAIL", detail });
}

async function text(path) {
  return readFile(join(root, path), "utf8");
}

const dockerfileExists = existsSync(join(root, "Dockerfile"));
const composeExists = existsSync(join(root, "docker-compose.yml"));
const envExampleExists = existsSync(join(root, ".env.example"));
check("Dockerfile-present", dockerfileExists);
check("docker-compose-present", composeExists);
check("env-example-present", envExampleExists);

if (dockerfileExists) {
  const dockerfile = await text("Dockerfile");
  check("node22-runtime", /node:22/.test(dockerfile));
  check("healthcheck-present", /HEALTHCHECK/.test(dockerfile));
  check("no-env-copy", !/COPY\s+\.env/i.test(dockerfile));
}

if (composeExists) {
  const compose = await text("docker-compose.yml");
  check("pgvector-service", /pgvector\/pgvector:pg16/.test(compose));
  check("persistent-volume", /bunty-postgres-data/.test(compose));
  check("postgres-healthcheck", /pg_isready/.test(compose));
  check("api-depends-on-health", /condition:\s+service_healthy/.test(compose));
  check("no-cloud-vendor-lock", !/amazonaws|azure\.com|hetzner|hostinger/i.test(compose));
}

if (envExampleExists) {
  const env = await text(".env.example");
  for (const key of ["DATABASE_URL", "POSTGRES_PASSWORD", "BACKUP_DESTINATION", "MCP_PROVIDER_SECRET_REF"]) {
    check(`env-key-${key}`, env.includes(`${key}=`));
  }
}

await mkdir(evidenceDir, { recursive: true });
const status = checks.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
await writeFile(join(evidenceDir, "deployment-check-evidence.json"), JSON.stringify({ status, checks, checkedAt: new Date().toISOString() }, null, 2), "utf8");

if (status !== "PASS") {
  console.error(JSON.stringify({ status, checks }, null, 2));
  process.exit(1);
}

console.log("Deployment configuration validation passed.");
