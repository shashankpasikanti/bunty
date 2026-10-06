# Final Repository Structure

Status: READY_FOR_REVIEW  
Phase: 0

## Decision

BUNTY should use a TypeScript monorepo. The structure below is approved as the target architecture, but Phase 1 should create only folders/files needed for the first engineering mission.

```text
bunty/
├── apps/
│   ├── web/
│   ├── api/
│   └── worker/
├── packages/
│   ├── contracts/
│   ├── domain/
│   ├── database/
│   ├── ui/
│   ├── config/
│   ├── security/
│   ├── observability/
│   └── errors/
├── intelligence/
│   ├── models/
│   ├── prompts/
│   ├── context/
│   ├── memory/
│   ├── harness/
│   ├── agents/
│   ├── tools/
│   ├── mcp/
│   ├── evals/
│   └── rag/
├── processes/
│   ├── definitions/
│   ├── events/
│   ├── analytics/
│   └── mining/
├── services/
│   ├── sandbox/
│   ├── browser-runner/
│   └── connector-gateway/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contract/
│   ├── e2e/
│   ├── visual/
│   ├── evals/
│   ├── security/
│   ├── adversarial/
│   ├── performance/
│   └── chaos/
├── datasets/
│   ├── gold/
│   ├── eval/
│   ├── red-team/
│   └── fixtures/
├── docs/
│   ├── project/
│   ├── standards/
│   ├── adr/
│   ├── runbooks/
│   └── status/
├── infrastructure/
├── scripts/
├── .env.example
└── README.md
```

## Boundary Rules

- Domain logic must not depend on UI, model providers, or tool adapters.
- Contracts contain schemas, DTOs, event definitions, and semantic meaning notes.
- Prompts and policies live as versioned intelligence assets, not embedded inside business logic.
- Tool adapters must be invoked only through Tool Gateway policy checks.
- RAG pipeline stages remain independently testable.
- Process events are emitted by core workflows, not reconstructed later from logs.
- `services/` is for executable boundaries with special isolation needs; it does not imply microservices in Phase 1.

## Phase 1 Minimal Creation Rule

Do not generate the full tree as empty scaffolding. Create the smallest professional subset needed for:
- web Command Center
- API/control plane
- contracts/domain/database/security/observability/errors packages
- intelligence assets for model, prompt, context, harness, agent, tool, and eval contracts
- tests and docs required by the acceptance criteria

