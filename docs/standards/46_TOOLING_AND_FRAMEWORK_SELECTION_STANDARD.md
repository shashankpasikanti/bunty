# Tooling & Framework Selection Standard

## Philosophy

Tools must solve requirements, not create architecture.

Every dependency/framework requires:
- use case
- alternative considered
- operational cost
- security risk
- lock-in
- maintenance burden
- exit strategy

---

# Recommended default toolbox

## Language
Primary:
- TypeScript

Use Python when:
- ML/data science ecosystem requires it
- robotics/vision library requires it
- data engineering is materially easier

Do not create polyglot architecture without need.

## Web
- React
- Next.js where SSR/full-stack web benefits apply
- Tailwind CSS
- controlled component library such as shadcn/ui pattern
- TanStack Query for server-state where useful
- Zod or equivalent schema validation

## Backend
Choose one:
- NestJS for highly structured modular enterprise architecture
- Fastify for lightweight custom modular API

Do not run both unless justified.

## Database
- PostgreSQL
- pgvector where suitable

## ORM/query
Choose based on project:
- Prisma
- Drizzle
- Kysely
- direct SQL for performance-critical/advanced DB features

Migration ownership must be explicit.

## Queue/jobs
Introduce only when required:
- BullMQ + Redis for moderate async workloads
- durable workflow engine such as Temporal when true durable orchestration complexity justifies it

## AI
- provider abstraction
- official provider SDKs where practical
- model registry
- structured output validation

## Agent runtime
Prefer a thin project-owned orchestration abstraction.

Adopt frameworks such as LangGraph/other agent runtimes only when their durability/checkpoint/HITL capabilities reduce complexity.

## MCP
- official current SDK where feasible
- Tool Gateway remains project-owned policy layer

## Testing
- Vitest/Jest as appropriate
- Playwright
- Supertest or HTTP client integration tests
- Testcontainers when valuable

## Observability
- OpenTelemetry
- structured logs
- metrics backend chosen per environment

## Security
- dependency audit
- secret scanning
- SAST
- SBOM
- container scanning
- DAST where applicable

## Runtime
- Docker for reproducible execution
- local dev compose only where useful

## CI/CD
- provider-neutral pipeline concepts
- lint
- typecheck
- test
- security
- build
- artifact
- staged deploy

---

# Avoid defaulting to

- Kubernetes for small projects
- Kafka for simple queues
- microservices for one developer
- separate vector DB without benchmark need
- multiple agent frameworks
- unnecessary GraphQL
- exotic databases for standard relational workloads
