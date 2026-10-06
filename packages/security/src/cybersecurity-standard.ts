export type SecurityTier = "TIER_0" | "TIER_1" | "TIER_2" | "TIER_3";
export type SecurityControlStatus =
  | "NOT_STARTED"
  | "DESIGNED"
  | "IMPLEMENTED"
  | "TESTED"
  | "LIVE_VALIDATED"
  | "BLOCKED"
  | "EXCEPTION_ACCEPTED"
  | "RETIRED";

export interface SecurityControl {
  readonly id: string;
  readonly domain: string;
  readonly title: string;
  readonly status: SecurityControlStatus;
  readonly evidence: readonly string[];
  readonly residualRisk: string;
}

export const buntySecurityTier: SecurityTier = "TIER_3";

export const requiredSecurityDomains = [
  "SEC-GOV",
  "SEC-AST",
  "SEC-IAM",
  "SEC-END",
  "SEC-NET",
  "SEC-VPS",
  "SEC-APP",
  "SEC-API",
  "SEC-DAT",
  "SEC-SEC",
  "SEC-MAL",
  "SEC-CICD",
  "SEC-SUP",
  "SEC-AI",
  "SEC-MCP",
  "SEC-RAG",
  "SEC-OBS",
  "SEC-IR",
  "SEC-BCP",
  "SEC-THI",
  "SEC-RED",
  "SEC-PRV",
  "SEC-PHY",
] as const;

export const buntySecurityControlRegister: readonly SecurityControl[] = [
  control("SEC-GOV-001", "SEC-GOV", "Security evidence is versioned and reviewed at phase gates.", "IMPLEMENTED", ["docs/status", "docs/audit/BUNTY_PRODUCTION_EVIDENCE_MATRIX.md"], "Release approval remains manual."),
  control("SEC-AST-001", "SEC-AST", "Attack surface is inventoried for web, API, packages, MCP, RAG, memory, backup and database paths.", "IMPLEMENTED", ["docs/security/01_ATTACK_SURFACE_THREAT_MODEL.md"], "Live cloud assets are not deployed yet."),
  control("SEC-IAM-001", "SEC-IAM", "Human/service identity separation is designed; no shared privileged runtime credentials are in source.", "DESIGNED", ["docs/security/05_SECURITY_CONTROL_REGISTER.md"], "Real IdP/MFA integration is pending deployment phase."),
  control("SEC-END-001", "SEC-END", "Endpoint hardening requirements are documented for operator/dev machines.", "DESIGNED", ["docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md"], "Device posture is outside local repo evidence."),
  control("SEC-NET-001", "SEC-NET", "No CORS is enabled unless explicit origins are configured.", "IMPLEMENTED", ["apps/api/src/main.ts"], "Network segmentation is pending deployment."),
  control("SEC-VPS-001", "SEC-VPS", "VPS/server hardening runbook exists.", "DESIGNED", ["docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md"], "No live VPS proof in this repository."),
  control("SEC-APP-001", "SEC-APP", "Web/API security headers and command payload validation are implemented.", "TESTED", ["packages/security/src/http-security.ts", "tests/security-architecture.test.ts"], "Authentication is not yet live-integrated."),
  control("SEC-API-001", "SEC-API", "API command input is size, schema and prompt-injection-pattern checked before execution.", "TESTED", ["apps/api/src/app.service.ts", "tests/security-architecture.test.ts"], "Rate limiting is designed but not implemented."),
  control("SEC-DAT-001", "SEC-DAT", "Data classification and backup/restore evidence exist for local state.", "IMPLEMENTED", ["docs/security/01_ATTACK_SURFACE_THREAT_MODEL.md", "artifacts/phase2d"], "Production encryption evidence pending deployment."),
  control("SEC-SEC-001", "SEC-SEC", "Local secret-like source scanning and redaction controls exist.", "TESTED", ["scripts/security-check.mjs", "packages/evidence/src/index.ts"], "Managed secret rotation is not wired to a provider."),
  control("SEC-MAL-001", "SEC-MAL", "Upload/file safety pipeline is documented and deny-by-default.", "DESIGNED", ["docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md"], "No upload feature exists yet."),
  control("SEC-CICD-001", "SEC-CICD", "CI/CD requirements are documented; local gates are repeatable.", "DESIGNED", ["docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md"], "No remote CI evidence in this repo."),
  control("SEC-SUP-001", "SEC-SUP", "Dependency audit is tracked as release evidence.", "TESTED", ["docs/security/SEC_SUP_001_DEPENDENCY_REMEDIATION.md", "artifacts/security/sec-sup-001-remediation/audit-after.json"], "No current production advisories are reported; SBOM/provenance and recurring advisory review remain pending."),
  control("SEC-AI-001", "SEC-AI", "AI/agent decisions cannot bypass deterministic tool and evidence gates.", "TESTED", ["tests/phase1-adversarial.test.ts", "tests/jev-experiment.test.ts"], "Needs larger red-team corpus."),
  control("SEC-MCP-001", "SEC-MCP", "MCP tools are allowlisted, scoped, schema-checked and audited through BUNTY policy.", "TESTED", ["tests/phase2d-operational-resilience.test.ts"], "Real external MCP compatibility tests pending."),
  control("SEC-RAG-001", "SEC-RAG", "RAG retrieval enforces ACL/source trust before evidence exposure.", "TESTED", ["tests/phase2b-rag-foundation.test.ts"], "Needs hostile real corpus scale testing."),
  control("SEC-OBS-001", "SEC-OBS", "Run/task/tool/evidence events carry IDs for audit correlation.", "IMPLEMENTED", ["packages/ui/src/command-center.ts", "artifacts/evidence"], "Central log sink is pending deployment."),
  control("SEC-IR-001", "SEC-IR", "Incident response lifecycle and kill-switch procedures are documented.", "DESIGNED", ["docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md"], "No tabletop exercise evidence yet."),
  control("SEC-BCP-001", "SEC-BCP", "Backup creation, verification and restore evidence exists.", "TESTED", ["artifacts/phase2d/backups", "artifacts/phase2d/restore"], "Cross-machine restore not yet proven."),
  control("SEC-THI-001", "SEC-THI", "Threat-intelligence and advisory review is a release gate.", "DESIGNED", ["docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md"], "Automated advisory ingestion is not implemented."),
  control("SEC-RED-001", "SEC-RED", "Adversarial tests cover prompt injection, tool scope, malformed output and evidence gaps.", "TESTED", ["tests/phase1-adversarial.test.ts"], "Needs broader AI red-team suite."),
  control("SEC-PRV-001", "SEC-PRV", "Sensitive content is redacted before evidence/memory promotion.", "TESTED", ["tests/phase2a-context-evidence.test.ts", "tests/phase2c-memory-behavior.test.ts"], "Formal privacy retention jobs pending."),
  control("SEC-PHY-001", "SEC-PHY", "Physical/device security is recorded as an operator environment requirement.", "DESIGNED", ["docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md"], "Cannot be live-validated from source repo."),
];

export function missingSecurityDomains(controls: readonly SecurityControl[] = buntySecurityControlRegister): readonly string[] {
  const covered = new Set(controls.map((controlItem) => controlItem.domain));
  return requiredSecurityDomains.filter((domain) => !covered.has(domain));
}

export function controlsBlockingSecurityReady(controls: readonly SecurityControl[] = buntySecurityControlRegister): readonly SecurityControl[] {
  return controls.filter((controlItem) => ["NOT_STARTED", "BLOCKED"].includes(controlItem.status));
}

function control(
  id: string,
  domain: string,
  title: string,
  status: SecurityControlStatus,
  evidence: readonly string[],
  residualRisk: string,
): SecurityControl {
  return { id, domain, title, status, evidence, residualRisk };
}
