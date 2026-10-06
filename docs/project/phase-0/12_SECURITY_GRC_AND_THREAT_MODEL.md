# Security, GRC, and Threat Model

Status: READY_FOR_REVIEW  
Phase: 0

## Governance Owners To Assign

Before Phase 1 implementation, assign:
- system owner
- business/product owner
- data owner
- security owner
- AI/model owner
- risk owner
- incident owner
- approval authority

## Asset Classes

Assets include:
- web app and API
- PostgreSQL database
- model provider adapters
- prompts/policies/harness versions
- agents and skills
- context packages
- memory records
- embeddings and vector indexes
- tools/MCP servers/connectors
- sandbox runtime
- evidence bundles/artifacts
- audit logs and telemetry
- secrets and scoped credentials

## Data Classification

Use:
- PUBLIC
- INTERNAL
- CONFIDENTIAL
- RESTRICTED

Default BUNTY operational data is INTERNAL. Credentials, personal data, model context containing sensitive project data, audit evidence, and production secrets are CONFIDENTIAL or RESTRICTED depending on content.

## Trust Boundaries

```text
User/UI
-> API/Auth
-> Domain/Policy
-> Harness/Context
-> Tool Gateway
-> Sandbox/Connector/MCP
-> External Systems
```

Model outputs, tool outputs, documents, webpages, and emails are untrusted until validated.

## Key Threats

- direct and indirect prompt injection
- malicious webpages/docs/tool outputs
- RAG poisoning
- memory poisoning
- cross-project leakage
- goal hijacking
- unsafe delegation
- tool misuse
- privilege escalation
- credential theft
- sandbox escape
- SSRF/network pivot
- supply-chain compromise
- model/provider outage or compromise
- cost/token exhaustion
- infinite repair loops
- audit tampering
- ambient sensor privacy breach
- future physical safety risk

## Phase 1 Required Controls

- Strong auth and server-side authorization.
- Tool Gateway allowlists and scoped execution.
- No direct production credentials for agents.
- No unrestricted host shell.
- Approval for high-impact actions.
- Secret scanning and dependency review.
- Prompt injection and tool-abuse adversarial tests.
- Structured audit events for permissions, approvals, denials, and external actions.
- Evidence preservation for AI incidents.

## Security Gate

Phase 1 is not ready until owners and approval authority are assigned and the initial Tool Gateway/sandbox policy is approved.

