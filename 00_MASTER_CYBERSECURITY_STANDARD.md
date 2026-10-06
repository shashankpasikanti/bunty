# MASTER CYBERSECURITY & ADVERSARIAL DEFENSE STANDARD
**Standard ID:** SEC-STD-001  
**Version:** 1.0  
**Date:** 2026-10-05  
**Applies to:** BUNTY, ADE, WhatsApp/Recruitment CRM, Telegram Recruitment Automation, Tekgen Workforce OS, SEO/AI Visibility, Digital Marketing systems, and future SRPAILABS products.  
**Purpose:** A reusable security baseline for every project. This standard is defensive. It does not authorize attacking third-party systems.

---

## 1. Core security principle

Do not design security around the idea that "a hacker must not get in." Design around:

> **Prevent -> Detect -> Contain -> Recover -> Learn**

Assume that any one control can fail. Security must therefore be layered.

A VPN, firewall, antivirus product, password, cloud provider, WAF, or AI safety model is **one control**, not the security architecture.

### SEC-PRN-001 — Assume breach
Treat users, devices, networks, files, APIs, models, plugins, MCP servers, dependencies, CI/CD pipelines, cloud services, and other agents as potentially untrusted until verified.

### SEC-PRN-002 — Least privilege
Every human, service, agent, model, and tool receives the minimum permission required, for the minimum time required.

### SEC-PRN-003 — Zero trust
Do not grant trust merely because traffic comes from a VPN, office network, private subnet, internal service, or known device.

### SEC-PRN-004 — Deny by default
If authorization, tenant ownership, policy, risk state, or validation is uncertain, block or require review.

### SEC-PRN-005 — Separate decision from execution
An AI/agent may propose an action. High-impact execution must pass deterministic authorization and policy controls before a tool can act.

### SEC-PRN-006 — Evidence over claims
A phase is not "secure" because documentation says so. Security controls require test evidence, logs, configuration evidence, and repeatable verification.

---

## 2. Threat model: do not classify attackers by nationality

Do not build a security program around statements such as "Indian hackers", "Pakistani hackers", "German hackers", or any other nationality.

Attackers can operate from anywhere, route traffic through other countries, use compromised infrastructure, VPNs, proxies, botnets, cloud servers, residential IPs, or stolen accounts.

Model threats by **capability, access path, motivation, and technique**, for example:

| Threat actor class | Example risk |
|---|---|
| Opportunistic attacker | Internet scanning, exposed services, weak passwords |
| Credential thief | Phishing, stolen cookies, password reuse |
| Malware/ransomware operator | Endpoint compromise, encryption, extortion |
| Supply-chain attacker | Malicious dependency, poisoned image, compromised CI/CD |
| Insider | Misuse of legitimate access |
| API attacker | Broken authorization, token theft, abuse |
| Cloud attacker | Misconfiguration, exposed keys, IAM abuse |
| AI-specific attacker | Prompt injection, tool abuse, RAG poisoning, memory poisoning |
| Advanced persistent threat | Long-term stealth, persistence, lateral movement |
| Fraud/abuse actor | Account creation abuse, workflow manipulation |
| Automated bot | Credential stuffing, scraping, brute force, resource abuse |

Use MITRE ATT&CK-style tactics/techniques for defensive coverage rather than nationality labels.

---

## 3. Required security domains

Every project must assess these domains. "N/A" requires a written reason.

| Domain ID | Domain | Minimum expectation |
|---|---|---|
| SEC-GOV | Governance & risk | Owner, risk register, security acceptance, evidence |
| SEC-AST | Asset & attack-surface management | Inventory of hosts, apps, APIs, ports, tools, models, data stores |
| SEC-IAM | Identity & access | MFA, RBAC/ABAC, service identities, least privilege |
| SEC-END | Endpoint security | Patch, encryption, EDR/anti-malware where applicable |
| SEC-NET | Network security | Segmentation, firewall, private admin access, DDoS/WAF as needed |
| SEC-VPS | VPS/server hardening | SSH/admin hardening, patching, no unnecessary services, backups |
| SEC-APP | Application security | Secure coding, input validation, authz, session security |
| SEC-API | API security | Strong authentication, authorization, rate limits, schema validation |
| SEC-DAT | Data security | Classification, encryption, retention, backup, deletion controls |
| SEC-SEC | Secrets & key management | No secrets in code/logs; managed rotation |
| SEC-MAL | Malware/file safety | File scanning, quarantine, type validation, sandboxing where needed |
| SEC-CICD | CI/CD security | Protected branches, signed/reviewed builds, secret scanning |
| SEC-SUP | Supply-chain security | Dependency/image scanning, lockfiles, SBOM/provenance |
| SEC-AI | AI/LLM security | Prompt injection, data leakage, unsafe output/action controls |
| SEC-MCP | MCP/tool security | Tool allowlists, scopes, provenance, sandboxing, action gates |
| SEC-RAG | RAG/knowledge security | Source trust, ACL-filtered retrieval, poisoning protection |
| SEC-OBS | Logging/detection | Central logs, alerts, tamper resistance, privacy-aware telemetry |
| SEC-IR | Incident response | Detection, containment, evidence preservation, recovery |
| SEC-BCP | Backup/DR | Tested recovery, immutable/offline copies for critical data |
| SEC-THI | Threat intelligence | Vendor advisories, exploited vulnerabilities, credential exposure |
| SEC-RED | Security testing | SAST/DAST/SCA, authorized pentest/red-team scenarios |
| SEC-PRV | Privacy | Minimize PII, purpose limitation, retention and access evidence |
| SEC-PHY | Physical/device security | Relevant for laptops, mobile, IoT, cameras, robots, edge systems |

---

## 4. Security architecture layers

Use the following mental model:

```text
Internet / User / Device / File / API / Web / Email / MCP / Sensor
                              |
                         TRUST BOUNDARY
                              |
                 Identity + Device + Session Checks
                              |
             Input Validation + Malware + Content Safety
                              |
                  Application / BUNTY / Agent Layer
                              |
                 Risk + Policy + Authorization Gate
                              |
                 Human Approval where Required
                              |
                      Sandboxed Tool Gateway
                              |
             Database / Cloud / Browser / Code / Device
                              |
                  Logs + Detection + Audit + SIEM
                              |
               Incident Response + Recovery + Learning
```

No agent should directly bypass the authorization/tool gateway for privileged actions.

---

## 5. Project security tiers

### TIER 0 — Public/low-risk content
Examples: public marketing pages with no privileged backend.

Minimum:
- HTTPS
- dependency scanning
- secure headers
- admin MFA
- backups
- logging
- secret management
- WAF/CDN where exposed to the Internet
- patching

### TIER 1 — Business system
Examples: internal workflow or automation without highly sensitive data.

Add:
- RBAC
- API authorization
- environment separation
- central audit logs
- rate limits
- CI/CD security
- vulnerability management
- incident plan

### TIER 2 — Sensitive/PII/business-critical
Examples: recruitment CRM, employee/payroll/workforce systems, candidate documents.

Add:
- tenant isolation
- row/object-level authorization
- encryption at rest and in transit
- strict retention
- DLP considerations
- malware scanning for uploads
- privileged access management
- stronger monitoring
- tested restore
- periodic penetration testing

### TIER 3 — Agentic/high-autonomy/high-impact
Examples: BUNTY, ADE components that can execute code, use tools, access enterprise data, or perform autonomous actions.

Add:
- agent/tool identity
- deterministic action-policy engine
- execution sandbox
- egress restrictions
- prompt-injection defenses
- MCP/tool provenance
- tool permission scopes
- memory/RAG poisoning defenses
- human approval for irreversible/high-impact operations
- model/provider isolation
- full action trace
- kill switch
- bounded retries
- red-team/evaluation suite
- recovery from compromised memory/tool state

---

## 6. Security control IDs

Use permanent IDs in every project.

Examples:

```text
SEC-IAM-001  MFA for privileged users
SEC-IAM-002  RBAC enforced server-side
SEC-VPS-001  Public SSH exposure minimized/restricted
SEC-MAL-001  Uploaded files malware-scanned before processing
SEC-AI-001   Untrusted retrieved content cannot directly authorize tool use
SEC-MCP-001  MCP tools use explicit allowlists and permission scopes
SEC-DAT-001  Sensitive data encrypted at rest
SEC-OBS-001  Privileged actions generate immutable audit events
SEC-IR-001   Emergency credential/session revocation exists
```

Status vocabulary:

```text
NOT_STARTED
DESIGNED
IMPLEMENTED
TESTED
LIVE_VALIDATED
BLOCKED
EXCEPTION_ACCEPTED
RETIRED
```

A control is not "complete" at `DESIGNED`.

---

## 7. Non-negotiable minimum controls

### Identity
- MFA for administrators and privileged users.
- Unique accounts; no shared privileged credentials.
- Server-side authorization on every sensitive request.
- Separate human identities from service/agent identities.
- Short-lived tokens where feasible.
- Session revocation.
- Account lockout/rate limiting appropriate to the authentication method.
- Privileged access reviewed periodically.
- Break-glass account controlled and monitored.

### Secrets
- Never store production secrets in source code.
- Never paste secrets into tickets, prompts, screenshots, or normal logs.
- Use environment/secret manager mechanisms.
- Rotate exposed or suspected secrets immediately.
- Different secrets per environment.
- Restrict outbound model/tool payloads so secrets are not leaked.

### Network
- Deny unnecessary inbound ports.
- Put databases and internal services on private networks when possible.
- Restrict management interfaces.
- Apply TLS in transit.
- Use WAF/DDoS protection where Internet exposure warrants it.
- Segment production from development/test.
- Restrict outbound traffic for sandboxes and high-risk agent workers.

### Data
- Classify data: PUBLIC / INTERNAL / CONFIDENTIAL / RESTRICTED.
- Encrypt sensitive data at rest and in transit.
- Minimize stored PII.
- Set retention and deletion rules.
- Test backup restoration.
- Protect backups from the same credentials used by production.
- Never allow an LLM or tool to bypass tenant/data ACLs.

### Application/API
- Validate input and output schemas.
- Parameterize database queries.
- Strong authorization checks at object/record level.
- Rate limits and abuse controls.
- Safe error handling; no stack traces/secrets to users.
- CSRF/session protections where applicable.
- Secure file upload handling.
- Dependency/SCA scanning.
- Security tests in CI.

---

## 8. Antivirus, EDR and malware protection

"Antivirus" is required in many environments, but traditional antivirus alone is insufficient.

Use layered endpoint/server/file protection:

### Workstations
- Modern operating system security enabled.
- Automatic or controlled security patching.
- Disk encryption.
- EDR/endpoint protection where business risk warrants it.
- Browser hardening.
- No everyday use of local administrator privileges.
- MFA/password manager.
- USB/removable-media policy for sensitive projects.

### VPS/Linux servers
- Do not rely only on desktop-style antivirus.
- Patch the OS and packages.
- Minimize installed software.
- Restrict privileges.
- Monitor process, login, file and network anomalies.
- Use host/network telemetry appropriate to the environment.
- Scan files that users upload or that arrive from untrusted sources.
- Container/image and dependency scanning should complement malware scanning.

### Uploaded files
Use a quarantine pipeline:

```text
UPLOAD
 -> store in quarantine
 -> enforce size/type rules
 -> identify actual file type
 -> malware scan
 -> archive/decompression safety checks
 -> optional document sanitization
 -> content extraction in restricted worker/sandbox
 -> policy decision
 -> release to normal storage/indexing
```

Do not let a file go directly from upload to privileged parser/RAG/tool execution.

---

## 9. VPN: useful, but not a security guarantee

A VPN creates a protected network path. It does **not** prove that:
- the user's device is clean,
- credentials are not stolen,
- the user is authorized for every resource,
- malware is absent,
- a session is not hijacked,
- internal services are secure.

For production administration prefer:
- MFA
- identity-aware access
- least privilege
- restricted management interfaces
- private networking/bastion/ZTNA where suitable
- source restrictions where practical
- separate admin accounts
- complete audit logs
- no direct public database/admin-panel exposure

Treat "connected to VPN" as a network condition, not as automatic trust.

---

## 10. Dark web and threat intelligence

Dark-web monitoring can be useful for **defensive intelligence**, especially to detect:
- leaked company credentials
- stolen session/token data
- mentions of an organization or domain
- leaked source code/secrets
- exposed customer data
- sale/distribution of compromised access

It is **not** a replacement for security controls.

### Rules
- Do not browse criminal marketplaces or untrusted dark-web services from production or normal employee devices.
- Do not purchase stolen data or unauthorized access.
- Prefer reputable threat-intelligence, credential-exposure, breach-monitoring, domain-monitoring, or security providers.
- Treat any discovered data as potentially illegal/sensitive evidence.
- Escalate through the incident-response process.
- Reset/revoke credentials/tokens when exposure is credible.
- Preserve evidence legally and minimally.

---

## 11. Supply-chain security

Attackers can enter through libraries, packages, containers, build systems, plugins, model artifacts or MCP/tool servers.

Required:
- dependency lock files
- approved registries/sources
- software composition analysis
- vulnerability alerts
- container image scanning
- secret scanning
- branch protection
- mandatory code review for sensitive changes
- CI credentials scoped minimally
- production deploy permissions separated
- artifact provenance/signing where maturity allows
- SBOM for important releases
- emergency dependency revocation/update process

Never automatically trust a package, Docker image, model, plugin or MCP server merely because it is popular.

---

## 12. Logging, detection and alerting

At minimum log:
- authentication success/failure
- account/role changes
- permission changes
- privileged actions
- data export/download
- destructive operations
- security policy blocks
- tool/MCP invocation
- model/provider invocation metadata where safe
- agent decision/action IDs
- configuration changes
- deployment events
- backup/restore events
- malware detections
- security scan findings

Do not log:
- plaintext passwords
- full access tokens
- private keys
- unnecessary PII
- full sensitive prompts/documents unless explicitly required and protected

Important logs should be centralized and protected against easy alteration/deletion by the same account that produced them.

---

## 13. Incident response lifecycle

```text
DETECT
 -> TRIAGE
 -> CONTAIN
 -> PRESERVE EVIDENCE
 -> ERADICATE
 -> RECOVER
 -> VALIDATE
 -> LESSONS LEARNED
 -> CONTROL UPDATE
```

### Severity
- **SEV-1 Critical:** confirmed major breach, destructive action, widespread compromise, sensitive data exfiltration, production control loss.
- **SEV-2 High:** confirmed limited compromise, privileged credential theft, serious vulnerability under active abuse.
- **SEV-3 Medium:** suspicious activity or exploitable issue with constrained impact.
- **SEV-4 Low:** hardening issue, low-risk finding, unsuccessful/contained attempt.

Every project must know how to:
- disable/revoke credentials,
- terminate sessions,
- disable an integration/tool,
- disable an agent,
- isolate a worker/server,
- block external traffic,
- restore clean state,
- validate data integrity,
- notify the correct owner.

---

## 14. Security lifecycle for every project phase

A development phase cannot close only because features work.

Required gates:

```text
ARCHITECTURE
 -> threat model
 -> trust boundaries
 -> data classification
 -> security requirements

BUILD
 -> secure coding
 -> dependency checks
 -> secret checks
 -> unit/integration security tests

PRE-RELEASE
 -> SAST/SCA
 -> configuration review
 -> authorization tests
 -> API/security tests
 -> AI red-team/evals where applicable
 -> backup/restore evidence

RELEASE
 -> approved change
 -> versioned artifact
 -> production secrets separated
 -> monitoring enabled
 -> rollback ready

POST-RELEASE
 -> vulnerability monitoring
 -> log review/alerts
 -> patching
 -> incident exercises
 -> periodic access review
```

---

## 15. Security freeze rule

A project must not be called `SECURITY_READY` unless:

1. Attack-surface register exists.
2. Threat model exists.
3. Critical assets/data are classified.
4. Admin MFA/authorization is verified.
5. Secrets are controlled.
6. Production network exposure is documented.
7. Vulnerability/dependency scans are reviewed.
8. Uploads are safely handled if uploads exist.
9. Backups are restorable.
10. Logging covers privileged/security events.
11. Incident isolation/revocation procedures exist.
12. Critical/high findings have no unexplained open state.
13. AI/tool projects have tool/action boundaries tested.
14. Evidence is attached to the security control register.

---

## 16. Standards to map against

This project standard should be cross-mapped, as relevant, to:
- NIST Cybersecurity Framework (CSF) 2.0
- CIS Critical Security Controls v8.1
- NIST SP 800-207 Zero Trust Architecture
- MITRE ATT&CK Enterprise
- OWASP application/API guidance
- OWASP Top 10 for LLM/GenAI Applications (for AI systems)
- Cloud/provider security baselines
- Applicable privacy/regulatory requirements for the deployed country/customer

These frameworks guide the control program; they do not replace project-specific threat modeling.

---

## 17. Reference sources

- NIST CSF 2.0: https://www.nist.gov/cyberframework
- NIST SP 800-207 Zero Trust Architecture: https://csrc.nist.gov/pubs/sp/800/207/final
- CIS Controls v8.1: https://www.cisecurity.org/controls/v8-1
- MITRE ATT&CK Enterprise: https://attack.mitre.org/matrices/enterprise/
- OWASP GenAI Security Project: https://genai.owasp.org/
- CISA Secure by Design: https://www.cisa.gov/securebydesign

---

## 18. Required companion standards

Use this file together with:

- `01_ATTACK_SURFACE_THREAT_MODEL.md`
- `02_VPS_ENDPOINT_MALWARE_HARDENING.md`
- `03_AI_AGENT_MCP_RAG_SECURITY.md`
- `04_SECURITY_TESTING_INCIDENT_RESPONSE.md`
- `05_SECURITY_CONTROL_REGISTER_TEMPLATE.md`

For the BUNTY repository, the project-owned companion implementation files are stored under `docs/security/`:

- `docs/security/00_SECURITY_PROGRAM_INDEX.md`
- `docs/security/01_ATTACK_SURFACE_THREAT_MODEL.md`
- `docs/security/02_VPS_ENDPOINT_MALWARE_HARDENING.md`
- `docs/security/03_AI_AGENT_MCP_RAG_SECURITY.md`
- `docs/security/04_SECURITY_TESTING_INCIDENT_RESPONSE.md`
- `docs/security/05_SECURITY_CONTROL_REGISTER.md`
