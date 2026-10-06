# Master Project Start Audit / Build Gate Prompt

Use with Cursor, VS Code AI assistants, coding agents, or human engineers.

## Instruction

Before coding:

1. Read project-specific documentation.
2. Read `00_MASTER_INDEX_AND_APPLICABILITY_MATRIX.md`.
3. Mark each standard APPLIES / NOT_APPLICABLE / DEFERRED_WITH_REASON.
4. Audit requirements, IDs, semantics, security, data, UI, testing, errors, observability and deployment.
5. For AI systems additionally audit context, harness, memory, RAG, embeddings, models, prompts, agents, MCP/tools and evals.
6. Propose the smallest professional architecture that satisfies requirements.
7. Do not introduce technology without justification.
8. Do not write production code until Definition of Ready passes.

## Required planning output

- project classification
- standards applicability matrix
- missing requirements
- architecture
- semantic/domain model
- IDs
- data model
- tool/framework choices and rationale
- security/GRC
- context/harness if relevant
- agent/RAG if relevant
- UI/UX
- testing/evals
- observability
- error/resilience
- phased plan
- risks
- Definition of Ready status

Stop if fundamental ambiguity remains.
