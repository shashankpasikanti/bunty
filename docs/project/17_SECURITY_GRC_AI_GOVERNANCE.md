# Security GRC & AI Governance

## Governance
Define system owner, business owner, data owner, security owner, AI/model owner, risk owner and incident owner.

## Assets
Inventory apps, services, DBs, models, embeddings, indexes, prompts, agents, tools/MCP servers, datasets, connectors, secrets and cloud resources.

## Data classification
PUBLIC / INTERNAL / CONFIDENTIAL / RESTRICTED with explicit handling.

## Risk
Maintain risk records with likelihood, impact, controls, residual risk, owner and treatment.

## Controls
Reference NIST CSF/AI RMF/GenAI Profile, privacy frameworks and OWASP application/GenAI/agentic guidance as external baselines; BUNTY's own control matrix remains authoritative.

## AI governance
Every AI capability records:
use case, model/provider/version, data sent, retention terms, limitations, evals, risks and human oversight.

## Secure SDLC
Threat model, dependency review, secret scan, SAST, SBOM, container scan, authz tests, prompt-injection/RAG/agent tests, staged release, monitoring.

## Incident
AI incident evidence includes model/prompt/harness version, context refs, tools, retrieved evidence, output and external actions.

## Jev provider inventory

| Field | Value |
|---|---|
| Provider | TypeSafe / Jev |
| BUNTY provider ID | `typesafe-jev` |
| Lifecycle | `EVALUATING` |
| Approved use | bounded semantic judgment only |
| Data sent | minimal sanitized task/failure evidence |
| Forbidden data | secrets, credentials, repository dumps, unrelated logs, unrelated memory, entire conversation history |
| Key storage | local secret in `.env`; never committed or printed |
| Timeout | harness-owned bounded timeout |
| Failure/fallback | existing BUNTY path remains authoritative |
| Vendor dependency | external TypeSafe API when enabled |
| Telemetry | latency, model, probabilities, confidence, sufficiency, token usage, fallback status, cost if returned |
| Retention assumption | treat sent state as external-provider data; send only INTERNAL-minimal, non-secret evidence until contractual retention terms are reviewed |
| Authority | `NONE` |
