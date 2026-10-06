# Security GRC, AI Governance & Secure Engineering Standard — Deep Baseline

## 1. Purpose

Security must cover governance, risk, compliance and engineering across the complete lifecycle.

This standard is defensive and applies to systems owned by or explicitly authorized for testing by SRPAILABS/customers.

---

# 2. Governance Structure

Every project should define:
- system owner
- business owner
- data owner
- security owner
- risk owner
- model/AI owner where relevant
- incident contact
- approval authority

No critical control should exist without an owner.

---

# 3. Asset Inventory

Maintain inventory of:
- applications
- services
- databases
- APIs
- AI models
- embedding models
- vector stores
- datasets
- prompts
- agents
- tools/MCP servers
- secrets
- cloud resources
- endpoints
- integrations
- vendors

Each asset should have:
- asset ID
- owner
- classification
- environment
- criticality
- data processed
- dependencies

---

# 4. Data Classification

Example levels:
- PUBLIC
- INTERNAL
- CONFIDENTIAL
- RESTRICTED

Define handling for:
- PII
- credentials
- financial data
- health data
- customer data
- employee data
- proprietary IP
- model prompts/context
- audit data

---

# 5. Risk Management

Maintain risk register:

```yaml
risk_id:
asset_id:
threat:
vulnerability:
likelihood:
impact:
inherent_risk:
controls:
residual_risk:
owner:
treatment:
review_date:
status:
```

Risk treatment:
- avoid
- mitigate
- transfer
- accept

Risk acceptance must be explicit.

---

# 6. Control Framework

Use a project-appropriate mapping across:
- NIST CSF 2.0
- NIST AI RMF
- NIST GenAI Profile
- NIST Privacy Framework
- OWASP web/application guidance
- OWASP GenAI/LLM guidance
- OWASP Agentic AI guidance

These are references, not checkbox substitutes.

---

# 7. Core GRC Control Domains

## Governance
- policies
- roles
- accountability
- risk appetite
- change governance

## Identify
- assets
- data
- dependencies
- threats
- vulnerabilities

## Protect
- IAM
- encryption
- secrets
- secure configuration
- SDLC
- training

## Detect
- logging
- monitoring
- anomaly detection
- security alerts

## Respond
- incident triage
- containment
- communication
- evidence preservation

## Recover
- backup
- restore
- rollback
- continuity
- lessons learned

---

# 8. IAM

Require:
- strong authentication
- MFA where appropriate
- least privilege
- RBAC/ABAC
- privileged-access controls
- session expiration
- device/session revocation
- periodic access reviews

---

# 9. Secrets Management

Never store secrets in:
- code
- prompts
- logs
- screenshots
- client-side bundles

Use:
- secret manager
- short-lived tokens
- scoped credentials
- rotation
- revocation

---

# 10. Cryptography

Define:
- TLS
- encryption at rest
- key ownership
- key rotation
- backup encryption
- sensitive-field encryption when justified

Do not invent custom cryptography.

---

# 11. Secure SDLC

Security gates:
- architecture review
- threat model
- dependency review
- SAST
- secret scanning
- unit security tests
- DAST where relevant
- infrastructure scanning
- container scanning
- release approval
- post-deploy monitoring

---

# 12. Software Supply Chain

Maintain:
- lockfiles
- dependency inventory
- SBOM
- provenance
- trusted registries
- vulnerability monitoring
- version pinning
- package review

Treat generated code and third-party AI-generated dependencies as untrusted until verified.

---

# 13. AI Governance

For each AI capability record:
- use case
- model
- provider
- version
- data sent
- retention terms
- risks
- eval results
- limitations
- approval owner

Assess:
- hallucination
- bias where relevant
- privacy
- security
- reliability
- misuse
- explainability
- human oversight

---

# 14. Model and Vendor Risk

Evaluate:
- provider security
- data retention
- training usage terms
- region
- sub-processors
- SLA
- outage handling
- model-change behavior
- audit/compliance posture
- exit strategy

Avoid vendor lock-in for critical AI logic.

---

# 15. Agentic AI Security

Threat-model:
- agent goal hijacking
- malicious instructions
- privilege escalation
- tool misuse
- memory poisoning
- cross-agent leakage
- unsafe handoffs
- excessive agency
- uncontrolled recursion
- unauthorized external action

Controls:
- scoped tool gateway
- approvals
- task budgets
- step limits
- tool allowlists
- output validation
- independent verification
- trace/audit

---

# 16. RAG / Embedding Security

Controls:
- authorization before retrieval
- tenant isolation
- provenance
- trusted/untrusted labels
- poisoned-content detection
- malware scanning
- index deletion lifecycle
- embedding-model versioning
- sensitive-data filtering
- retrieval logging

---

# 17. Prompt Injection Defense

Assume external content can be malicious.

Separate:
- instructions
- user content
- retrieved evidence
- tool output

Do not allow webpage/document content to override system policy.

Test direct and indirect prompt injection.

---

# 18. Security Testing

Defensive authorized testing:
- SAST
- DAST
- dependency scanning
- fuzzing
- permission tests
- authz tests
- SSRF tests
- unsafe deserialization tests
- API abuse tests
- prompt injection
- RAG poisoning
- agent tool abuse
- Unicode/multilingual attacks

---

# 19. Logging and Detection

Security events:
- authentication failures
- privilege changes
- unusual exports
- tool denials
- policy violations
- secret access
- abnormal agent loops
- suspicious retrieval
- repeated prompt injection

Logs must avoid sensitive content unless required and protected.

---

# 20. Incident Response

Document:
- severity
- triage
- containment
- eradication
- recovery
- communication
- evidence
- post-incident review

AI incidents should include:
- model version
- prompt/context
- tool trace
- retrieved evidence
- output
- affected actions

---

# 21. Business Continuity & Disaster Recovery

Define:
- RTO
- RPO
- backup
- restore tests
- provider outage fallback
- model-provider fallback
- degraded operation
- recovery ownership

---

# 22. Privacy Governance

Define:
- purpose limitation
- minimization
- retention
- consent where appropriate
- data subject handling where applicable
- cross-border considerations
- deletion
- access control
- logging

---

# 23. Control Evidence

Each important control should have:
- control ID
- objective
- owner
- implementation
- frequency
- evidence
- test method
- exceptions
- last review
- status

---

# 24. Continuous Assurance

Security is not annual documentation.

Continuously monitor:
- new vulnerabilities
- dependency changes
- model/vendor changes
- permission drift
- security findings
- AI failure patterns
- new agentic threats
