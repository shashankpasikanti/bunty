# Phase 1 Build Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Phase 1 Mission

Build BUNTY Core for one engineering mission:

> Fix one scoped issue in an existing web project and prove it across desktop/tablet/mobile.

## Build Sequence

1. Create minimal monorepo structure and docs/status files.
2. Add shared contracts for IDs, states, events, errors, tool contracts, and evidence.
3. Implement database schema/migrations for goals, runs, tasks, context, tools, evidence, approvals, audit/process events, and traces.
4. Build NestJS control plane with goal/run/task APIs.
5. Build provider-neutral model abstraction and model registry.
6. Build context package creation with CTX-ID and source refs.
7. Build planner/task graph contract.
8. Build Tool Gateway permission and validation layer.
9. Build Docker sandbox adapter with strict scope.
10. Add logical Developer, QA, Security, Verifier agent contracts.
11. Add Playwright runner and evidence capture.
12. Build Next.js Command Center, Run Graph, Evidence, Approval, Tool Gateway, and Health views.
13. Add unit, integration, contract, browser, security, and adversarial tests.
14. Run the golden engineering mission.
15. Review evidence and close Phase 1 only if acceptance criteria pass.

## Build Rules

- Do not add future-phase folders or services unless needed.
- Do not add Redis, Temporal, Kafka, Kubernetes, graph DB, or dedicated vector DB.
- Do not bypass Tool Gateway for convenience.
- Do not grant agents direct production credentials.
- Do not merge prompt logic into domain logic.
- Do not consider generated code done without verification evidence.

## Phase 1 Gate

Implementation should not start until Phase 0 documents receive explicit human approval.

