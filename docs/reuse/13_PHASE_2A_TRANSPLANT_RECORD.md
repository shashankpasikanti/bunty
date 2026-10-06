# Phase 2A Transplant Record

Status: IMPLEMENTED_AND_VALIDATED  
Date: 2026-10-05  
Transplant: Context and evidence safety baseline

## Rule

This was a BUNTY-native adaptation. Donor repositories were not modified and were not made runtime, build, test, import, filesystem-link, or deployment dependencies.

## Donor Findings Adapted

| Donor Registry ID | Adapted BUNTY Outcome |
|---|---|
| `DONOR-SEO-CTX-001` | Trust-labeled context candidates and untrusted evidence boundaries. |
| `DONOR-SEO-HARNESS-001` | Context observability and budget accounting ideas. |
| `DONOR-ADE-EVID-001` | Evidence validation, scoped evidence handling, missing/conflicting sufficiency states. |
| `DONOR-ADE-ASK-001` | Minimum-context philosophy; deterministic filtering before context exposure. |
| `DONOR-PC-CTX-001` | Current-vs-historical context separation and stale context protection. |
| `DONOR-PC-JEV-001` | Jev boundary reaffirmed as pattern-only; no authority expansion. |

## BUNTY Files Created

- `packages/evidence/src/index.ts`
- `packages/context/src/index.ts`
- `tests/phase2a-context-evidence.test.ts`
- `docs/status/phase-2a-context-evidence.md`
- `docs/reuse/13_PHASE_2A_TRANSPLANT_RECORD.md`

## BUNTY Files Modified

- `package.json`
- `docs/reuse/DONOR_REGISTRY.json`

## Safety Decisions

- Authorization is checked before context exposure.
- Restricted context requires explicit permission.
- Untrusted external evidence is wrapped and cannot become instructions.
- Retrieved evidence containing instruction-like content is excluded unless it is explicitly isolated as untrusted evidence.
- Stale historical context cannot become current intent.
- Hypotheses do not satisfy required factual evidence.
- Missing evidence is represented explicitly.
- Conflicting evidence produces a deterministic `CONFLICTING` sufficiency state.
- Evidence records require source provenance and RUN/TASK/TRACE linkage.

## Validation Evidence

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run test` | PASS |
| `npm run security` | PASS |
| `npm audit --omit=dev` | PASS |
| Donor reference portability search outside `docs/reuse` | PASS |
| Symlink/junction search | PASS |

## Phase Boundary

Phase 2A stops here. Full RAG transplantation, memory, Technology Radar, process intelligence, and Phase 2B remain prohibited until explicitly approved.

