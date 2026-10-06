# Tool Selection Matrix

## Default choices are starting points, not mandates.

| Concern | Preferred starting point | Use alternative when |
|---|---|---|
| Primary language | TypeScript | Python/other ecosystem materially required |
| Web UI | React + Next.js | SPA/static/framework constraint |
| Styling | Tailwind + controlled design system | existing enterprise design system |
| Validation | Zod/equivalent | framework standard stronger |
| API | NestJS OR Fastify | platform constraint |
| Relational DB | PostgreSQL | workload truly non-relational |
| Vector | pgvector | benchmark shows dedicated vector engine need |
| Cache | none initially | measured need |
| Queue | BullMQ/Redis | durable enterprise workflows justify Temporal |
| Workflow | code/task graph first | long-running durable orchestration requires engine |
| Browser test | Playwright | platform limitation |
| Unit test | Vitest/Jest | language/framework standard |
| Telemetry | OpenTelemetry | managed platform wrapper still should export standard signals |
| Container | Docker | serverless/edge constraint |
| MCP | official current SDK | protocol adapter required |
| CI | GitHub/GitLab/etc. | organization platform |
| SAST | ecosystem/CI scanner | customer tooling mandates alternative |
| SBOM | CycloneDX/SPDX-capable tooling | customer standard |
| IaC | Terraform/OpenTofu/provider-native | small local-only system does not need IaC |

## Rule

A tool becomes “approved” only when:
- it solves an explicit need
- maintenance is acceptable
- security is reviewed
- version is pinned/managed
- exit path is understood
