# Final Stack Decision

Status: READY_FOR_REVIEW  
Phase: 0

## Decision

The Phase 1 stack is:

| Layer | Decision | Rationale |
|---|---|---|
| Primary language | TypeScript | Matches project constraint; keeps contracts shared across UI/API/domain. |
| Web UI | Next.js + React | Supports rich app shell, routing, SSR where useful, and familiar ecosystem. |
| UI styling | Tailwind CSS + controlled component system | Fast, consistent, token-driven UI without inventing a design system from scratch. |
| Control/API plane | NestJS | Structured modular architecture fits BUNTY's breadth better than a minimal Fastify app. |
| Database | PostgreSQL | Authoritative relational core, constraints, transactions, JSONB where useful. |
| Vector retrieval | pgvector | Good initial semantic retrieval without premature vector DB operations. |
| Validation | Zod or equivalent schema layer | Shared input/output validation for APIs, tools, model outputs, and contracts. |
| ORM/query | To be selected before code; Prisma, Drizzle, Kysely, or SQL acceptable | Requires final evaluation against migrations, pgvector support, type safety, and transaction ergonomics. |
| Sandbox | Docker-based isolated execution | Reproducible, bounded execution; no unrestricted host shell. |
| Browser QA | Playwright | Required for desktop/tablet/mobile verification and evidence capture. |
| Unit/integration tests | Vitest/Jest ecosystem | TypeScript-native, broadly supported. |
| Observability | OpenTelemetry-compatible traces/logs/metrics | Keeps provider/backend choices replaceable. |
| MCP | Official/current MCP SDK behind BUNTY Tool Gateway | Interoperability without surrendering authz/state/policy. |
| AI providers | Provider-neutral adapters | Prevents critical logic from depending on one model vendor. |

## Explicit Non-Decisions for Phase 1

- No Redis/BullMQ until async queues, locks, or rate limits require it.
- No Temporal until workflow durability exceeds the task graph/checkpoint runtime.
- No Kafka.
- No Kubernetes.
- No microservices.
- No dedicated vector database.
- No graph database.
- No uncontrolled multi-agent framework.
- No direct production credentials available to agents.

## Dependency Approval Rule

Every Phase 1 dependency must record:
- requirement served
- alternatives considered
- security risk
- maintenance burden
- lock-in risk
- exit strategy
- owner approval

## Open Stack Item

The ORM/query layer remains the only unresolved stack item. Phase 1 can be considered ready only after choosing it with a short ADR. The preferred evaluation criteria are migration discipline, PostgreSQL transaction support, pgvector ergonomics, type safety, and long-term maintainability.

