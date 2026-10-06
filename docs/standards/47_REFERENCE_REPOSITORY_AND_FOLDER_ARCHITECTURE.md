# Reference Repository & Folder Architecture

## Default professional monorepo

```text
project-root/
│
├── apps/
│   ├── web/
│   ├── api/
│   ├── worker/
│   └── admin/                  # only if truly separate
│
├── packages/
│   ├── contracts/             # schemas, DTOs, events
│   ├── domain/                # pure domain logic
│   ├── database/
│   ├── ui/
│   ├── config/
│   ├── security/
│   ├── observability/
│   ├── errors/
│   └── shared/
│
├── intelligence/              # only for AI projects
│   ├── models/
│   ├── prompts/
│   ├── context/
│   ├── memory/
│   ├── rag/
│   │   ├── ingestion/
│   │   ├── parsing/
│   │   ├── chunking/
│   │   ├── embeddings/
│   │   ├── indexes/
│   │   ├── retrieval/
│   │   ├── reranking/
│   │   └── evals/
│   ├── agents/
│   ├── harness/
│   ├── tools/
│   ├── mcp/
│   └── evals/
│
├── processes/
│   ├── definitions/
│   ├── events/
│   ├── analytics/
│   └── mining/
│
├── services/
│   ├── sandbox/
│   ├── browser-runner/
│   └── connector-gateway/
│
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
│
├── datasets/
│   ├── gold/
│   ├── eval/
│   ├── red-team/
│   └── fixtures/
│
├── docs/
│   ├── standards/
│   ├── project/
│   ├── architecture/
│   ├── adr/
│   ├── runbooks/
│   ├── security/
│   └── status/
│
├── infrastructure/
│   ├── docker/
│   ├── environments/
│   ├── migrations/
│   └── monitoring/
│
├── scripts/
├── .github/ or ci/
├── .env.example
├── README.md
└── package/workspace files
```

---

## Rules

- domain logic must not depend on UI
- contracts are versioned
- prompts are not hidden inside business code
- agent logic does not bypass domain/security layers
- RAG pipeline stages are independently testable
- external connectors live behind adapters
- no `utils.ts` dumping ground
- no `misc/`
- no `temp-final-v2/`

---

## Project-specific simplification

Small websites should not create empty AI/process folders.

The reference architecture is a menu, not mandatory clutter.
