# SRPAILABS Project Standards Pack v1.0

## Purpose

This pack is the reusable baseline for **all SRPAILABS projects**.

Use it for:
- websites
- SaaS platforms
- internal tools
- AI products
- agentic AI systems
- recruitment systems
- SEO/AI visibility systems
- digital marketing platforms
- document intelligence systems
- client projects
- dashboards
- admin portals
- automation systems

This pack prevents repeated discussions and forgotten requirements.

Each new project should:
1. copy this standards pack into `/docs/standards/`
2. keep the standards files unchanged where possible
3. add project-specific docs separately
4. explicitly record approved deviations

---

## Recommended project documentation layout

```text
docs/
  standards/
    <this standards pack>

  project/
    00_PROJECT_OVERVIEW.md
    01_BUSINESS_REQUIREMENTS.md
    02_SCOPE.md
    03_ARCHITECTURE.md
    04_DATA_MODEL.md
    05_API_CONTRACTS.md
    06_SECURITY.md
    07_TEST_PLAN.md
    08_UI_CONTENT.md
    09_DEPLOYMENT.md
    10_STATUS.md
```

---

## Rule hierarchy

If requirements conflict, use this order:

1. Legal / regulatory / contractual requirements
2. Security and privacy controls
3. Project-specific approved requirements
4. SRPAILABS standards
5. Framework defaults
6. Developer preference

---

## Non-negotiable principle

No project should start by immediately generating code.

Required flow:

```text
Discovery
→ Requirements
→ Architecture
→ Data/ID design
→ Security
→ UX/content structure
→ Test strategy
→ Build plan
→ Implementation
→ Verification
→ Release
```

---

## v1.1 Deep Baseline Expansion

This version deeply expands:
- Agentic AI and AI agents
- RAG
- embeddings
- vector search
- sparse/hybrid retrieval
- reranking
- graph retrieval
- memory
- context/harness engineering
- AI model lifecycle/routing
- prompt governance
- Security GRC
- AI governance
- model/vendor risk
- data governance
- multi-tenancy
- MCP/tools/connectors
- AI red teaming
- performance/cost/SLOs
- architecture readiness
- release evidence

Total Markdown standards: 39


---

# v2.0 Final Deep Architecture Baseline

This release expands the standards from a library of checklists into a reusable reference architecture.

Major deep additions:
- Context Engineering
- Harness Engineering
- Semantic Engineering / Ontology / semantic contracts
- Process Intelligence / process mining
- Stateless/contextless MCP architecture
- Tool Gateway
- Deep Research / Evidence Engineering
- Failure / Resilience / Chaos Engineering
- Tool & Framework selection
- Reference repository structure
- Semantic observability
- Evaluation science
- Privacy / human control
- Database/transaction standard
- Frontend architecture
- Infrastructure/configuration
- Threat model
- final project audit prompt
- final no-forget checklist

Total Markdown files: 60
