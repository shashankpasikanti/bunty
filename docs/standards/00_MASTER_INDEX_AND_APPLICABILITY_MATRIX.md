# SRPAILABS Engineering Standards Reference v2.0 — Master Index

## Purpose

This is the reusable engineering baseline for future SRPAILABS projects.

It is intentionally deeper than a normal template library. It separates:
- universal standards
- conditional standards
- advanced AI standards
- operational standards
- project-specific requirements

Do not copy every feature into every project. Apply only the relevant standards, but never forget to assess them.

---

# 1. Project categories

Each project must declare one or more categories:

- STATIC_WEB
- WEB_APPLICATION
- SAAS
- INTERNAL_PLATFORM
- API_SERVICE
- DATA_PLATFORM
- AI_APPLICATION
- AGENTIC_AI_SYSTEM
- RAG_KNOWLEDGE_SYSTEM
- AUTOMATION_PLATFORM
- ANALYTICS_PLATFORM
- MOBILE_APP
- MULTIMODAL_SYSTEM
- EDGE_AI
- ROBOTICS
- ENTERPRISE_INTEGRATION

---

# 2. Applicability matrix

| Standard Area | Website | SaaS | AI App | Agentic AI | RAG | Automation | Enterprise |
|---|---:|---:|---:|---:|---:|---:|---:|
| Discovery / Scope | R | R | R | R | R | R | R |
| Requirement IDs | R | R | R | R | R | R | R |
| ID / Ref-ID | O | R | R | R | R | R | R |
| Security | R | R | R | R | R | R | R |
| GRC | O | O/R | R | R | R | R | R |
| Context Engineering | - | O | R | R | R | O | O |
| Harness Engineering | - | O | R | R | R | O | O |
| Agentic AI | - | O | O | R | O | O/R | O |
| RAG / Embeddings | - | O | O/R | O/R | R | O | O |
| Semantic Engineering | O | R | R | R | R | R | R |
| Process Intelligence | O | O | O | R | O | R | R |
| Model Lifecycle | - | - | R | R | R | O | O |
| MCP / Tool Gateway | - | O | O | R | O | R | O |
| Evals | - | O | R | R | R | O | O |
| Observability | O | R | R | R | R | R | R |
| Resilience | O | R | R | R | R | R | R |
| Multi-tenancy | - | R | O | O | O | O | O/R |
| Data Governance | O | R | R | R | R | R | R |
| UI/UX | R | R | R | R | R | R | R |

R = required; O = assess/apply if relevant; "-" = generally not required.

---

# 3. Standard groups

## A. Foundation
- discovery
- requirements
- IDs/references
- architecture
- semantics
- data contracts
- repository structure
- code quality

## B. Experience
- IA
- homepage/content
- navigation
- design system
- tables
- forms
- accessibility
- analytics layouts

## C. Intelligence
- AI/agentic architecture
- context engineering
- memory
- RAG
- embeddings
- model routing
- prompts
- evals
- process intelligence
- deep research

## D. Integration
- APIs
- events
- MCP
- tools
- connectors
- external actions

## E. Trust
- security engineering
- GRC
- privacy
- red team
- data governance
- vendor/model risk

## F. Operations
- observability
- semantic telemetry
- error handling
- resilience
- performance
- SLO
- deployment
- rollback
- incident response

---

# 4. No-forget gate

Before implementation, every standard in this matrix must have one status:

- APPLIES
- NOT_APPLICABLE
- DEFERRED_WITH_REASON

No row may remain unreviewed.
