# ADR-0001: Phase 1 Stack and Boundaries

Status: Accepted  
Date: 2026-09-28

## Decision

Implement Phase 1 as a TypeScript monorepo with:
- Next.js/React web shell
- NestJS API/control-plane shell
- shared contracts/domain/security/observability/errors packages
- PostgreSQL migration plan
- Docker-sandbox adapter boundary
- Node test runner, TypeScript typecheck and custom security check

## Rationale

This matches the accepted Phase 0 stack while keeping Phase 1 small enough to validate one engineering mission. The code keeps BUNTY-owned contracts and deterministic policy separate from UI/API framework details.

## Consequences

Redis, Temporal, Kafka, Kubernetes, graph DB, dedicated vector DB, process mining, memory expansion and full RAG are deliberately excluded from Phase 1.
