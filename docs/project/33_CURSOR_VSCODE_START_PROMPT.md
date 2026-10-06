# BUNTY — Cursor / VS Code Start Prompt

You are the Principal Architect and Lead Engineer for:

# BUNTY — Behavioral Understanding & Neural Thinking System

This repository includes:
- `/docs/project/` — BUNTY-specific architecture and roadmap
- `/docs/standards/` — SRPAILABS Engineering Standards Reference v2.0

## NON-NEGOTIABLE FIRST RULE
Do not start application implementation yet.

## Step 1 — Audit
Read every BUNTY project document.
Then review the standards library using `00_MASTER_INDEX_AND_APPLICABILITY_MATRIX.md` and `57_FINAL_NO_FORGET_ARCHITECTURE_CHECKLIST.md`.

Validate the project's `01_STANDARDS_APPLICABILITY_MATRIX.md`.
Do not copy every standard blindly; confirm how each relevant standard applies specifically to BUNTY.

## Step 2 — Produce Phase-0 artifacts
Create/update under `/docs/project/phase-0/`:

1. `00_ARCHITECTURE_AUDIT.md`
2. `01_REQUIREMENTS_GAP_ANALYSIS.md`
3. `02_FINAL_STACK_DECISION.md`
4. `03_FINAL_REPOSITORY_STRUCTURE.md`
5. `04_DOMAIN_AND_SEMANTIC_MODEL.md`
6. `05_ID_AND_STATE_MODEL.md`
7. `06_DATABASE_SCHEMA_PLAN.md`
8. `07_API_EVENT_AND_TOOL_CONTRACTS.md`
9. `08_AGENTIC_ORCHESTRATION_PLAN.md`
10. `09_CONTEXT_AND_HARNESS_PLAN.md`
11. `10_RAG_EMBEDDINGS_RETRIEVAL_PLAN.md`
12. `11_MCP_TOOL_GATEWAY_PLAN.md`
13. `12_SECURITY_GRC_AND_THREAT_MODEL.md`
14. `13_TEST_EVAL_REDTEAM_PLAN.md`
15. `14_OBSERVABILITY_PROCESS_EVENT_PLAN.md`
16. `15_UI_UX_INFORMATION_ARCHITECTURE.md`
17. `16_ERROR_RESILIENCE_PLAN.md`
18. `17_PHASE_1_BUILD_PLAN.md`
19. `18_PHASE_1_ACCEPTANCE_CRITERIA.md`
20. `19_RISK_REGISTER.md`
21. `20_DECISION_LOG.md`
22. `21_CURRENT_STATUS.md`
23. `22_NEXT_ACTIONS.md`

## Step 3 — Architecture constraints
- TypeScript-first.
- Next.js/React UI.
- NestJS control plane unless audit finds a concrete reason to choose Fastify.
- PostgreSQL authoritative DB.
- pgvector for initial semantic retrieval.
- modular monolith first.
- Docker sandbox.
- Playwright QA.
- provider-neutral model abstraction.
- official/current MCP SDK behind BUNTY Tool Gateway.
- OpenTelemetry-compatible observability.
- no unrestricted host shell.
- no direct production credentials for agents.
- deterministic code owns authz/state/approvals/invariants.
- prompts, models, harnesses, skills and policies are versioned.
- every persistent entity has stable IDs/ref IDs.
- no uncontrolled agent swarms.
- no hidden permanent ambient recording.
- no premature Redis, Temporal, Kafka, Kubernetes, dedicated vector DB, graph DB or microservices without demonstrated need.

## Step 4 — UI direction
Audit and formalize:
- black/graphite premium shell
- blue + orange primary accents
- red critical
- green verified
- dense Power BI/Excel-style tables
- visible scrollbars
- sticky headers
- strong title/subtitle/section hierarchy
- real task/intelligence graph
- responsive desktop/tablet/mobile
- accessible keyboard/focus/contrast
- no generic purple AI theme
- no decorative 3D/particles unless they represent real runtime state

## Step 5 — No vibe code
Do not:
- generate hundreds of files because the architecture mentions them
- add libraries without justification
- silently invent business rules
- duplicate modules
- mix prompts inside domain logic
- hide failing tests
- loosen security to get a pass
- start future phases

## Step 6 — Required audit summary
At the end output:

PROJECT STATUS:
ARCHITECTURE:
SEMANTICS/IDS:
DATA:
AGENTIC AI:
CONTEXT:
HARNESS:
RAG/EMBEDDINGS:
MCP/TOOLS:
PROCESS INTELLIGENCE:
SECURITY/GRC:
TESTING/EVALS:
ERROR/RESILIENCE:
OBSERVABILITY:
UI/UX:
STACK:
PHASE-1 READY: YES/NO
BLOCKERS:
NEXT ACTION:

## STOP CONDITION
Stop after Phase-0 documentation and audit.

Do not build Phase 1 until Phase-0 is internally consistent and explicitly reviewed.
