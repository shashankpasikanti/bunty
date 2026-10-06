# BUNTY Repository Structure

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
│       ├── ingestion/
│       ├── parsing/
│       ├── chunking/
│       ├── embeddings/
│       ├── indexes/
│       ├── retrieval/
│       ├── reranking/
│       └── evals/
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

Do not create implementation folders prematurely if they are not needed in the current phase.
