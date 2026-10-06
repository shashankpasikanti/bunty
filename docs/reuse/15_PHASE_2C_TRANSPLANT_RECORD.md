# Phase 2C Transplant Record

Status: IMPLEMENTED_AND_VALIDATED  
Date: 2026-10-05  
Transplant: Memory + behavioral intelligence foundation

## Rule

This was a BUNTY-native adaptation. Donor repositories were not modified and were not made runtime, build, test, import, filesystem-link, or deployment dependencies.

## Donor Findings Adapted

| Donor Registry ID | Adapted BUNTY Outcome |
|---|---|
| `DONOR-PC-JEV-001` | Jev remains shadow-only and cannot write memory, change intent, or transition workflow. |
| `DONOR-PC-CTX-001` | Current turn, historical context, memory and process state are separated. |
| `DONOR-PC-RA-001` | Response-authority lessons adapted into stale-context/correction tests. |
| `DONOR-SEO-CTX-001` | Trust/sensitivity/scope metadata preserved as memory enters context. |
| `DONOR-SEO-HARNESS-001` | Memory observability and selection budget accounting. |
| `DONOR-ADE-EVID-001` | Memory requires provenance, confidence and explicit insufficiency/conflict behavior. |

Rejected donor behavior remains rejected, especially WhatsApp/Meta transport, recruitment workflow, CRM schema and direct Jev authority.

## BUNTY Files Created

- `packages/memory/src/index.ts`
- `packages/database/migrations/0003_phase2c_memory_behavior.sql`
- `tests/phase2c-memory-behavior.test.ts`
- `scripts/phase2c-memory-db-integration.mjs`
- `docs/status/phase-2c-memory-behavior.md`
- `docs/reuse/15_PHASE_2C_TRANSPLANT_RECORD.md`
- `artifacts/phase2c/database/memory-db-evidence.json`

## BUNTY Files Modified

- `package.json`
- `packages/database/src/schema.ts`
- `packages/database/src/kysely-db.ts`
- `docs/project/10_MEMORY_ARCHITECTURE.md`
- `docs/reuse/DONOR_REGISTRY.json`

## Safety Decisions

- Current user intent, process state, historical context, memory and inferred context are separate.
- Newest valid instruction wins over stale context, subject to BUNTY policy/security.
- Memory write policy rejects secrets, untrusted instructions and low-confidence inference.
- Superseded and conflicted memory is preserved rather than overwritten.
- Expired/revoked/superseded/conflicted/unauthorized/cross-project memory is excluded from context.
- Behavioral signals are operational routing signals, not diagnosis.
- Jev may be logged as shadow semantic telemetry only; no direct Jev-to-memory writes or workflow transitions.

## Validation Evidence

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run test` | PASS |
| `npm run db:memory` | PASS |
| `npm run security` | PASS |
| `npm audit --omit=dev` | PASS |
| Donor reference portability search outside `docs/reuse` | PASS |
| Symlink/junction search | PASS |

## Phase Boundary

Phase 2C stops here. Technology Radar, Autonomous R&D, voice, camera, ambient memory, Graph RAG, physical AI and Jev promotion remain prohibited until explicitly approved.

