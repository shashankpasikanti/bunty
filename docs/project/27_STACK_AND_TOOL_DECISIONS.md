# Stack & Tool Decisions

## Phase-1 preferred stack
- TypeScript as primary language
- Next.js + React for web UI
- Tailwind + controlled component system
- NestJS control/API plane (modular structure is valuable for BUNTY's breadth)
- PostgreSQL
- pgvector for initial vector retrieval
- Docker for sandbox/reproducible execution
- Playwright for browser QA
- Vitest/Jest ecosystem as appropriate
- OpenTelemetry-compatible tracing
- official/provider SDK adapters behind BUNTY interfaces
- current MCP SDK behind Tool Gateway

## Python
Use only where ML/data/vision/robotics ecosystem materially requires it.

## Deferred until measured need
- Redis/BullMQ: when async queue/locks justify
- Temporal: when durable long-running workflows exceed simple task graph/checkpoint runtime
- dedicated vector DB: only after benchmark/scale requirement
- microservices: only with clear isolation/scaling need
- Kubernetes: not Phase 1
- Kafka: not Phase 1
- Graph DB: only when graph workloads justify it

Every dependency needs rationale, security review, maintenance burden and exit strategy.

## Decision Intelligence tools
- TypeSafe/Jev is accepted as an optional external provider for shadow semantic judgment experiments.
- No TypeSafe SDK dependency is required for EXP-001; the current implementation uses the official HTTP API contract.
- OpenRouter remains a separate model/provider key surface and is not Decision Intelligence authority by default.
- Provider adapters must stay behind BUNTY interfaces and must be removable without breaking core workflow.
