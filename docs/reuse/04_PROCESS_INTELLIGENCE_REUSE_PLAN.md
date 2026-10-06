# Process Intelligence Reuse Plan

Status: planning artifact  
Production code changes: none

## Recommended Foundation

BUNTY should adapt Project Connect's process definitions, immutable published versions, process instances, and event model as the strongest concrete donor pattern. Archaeon's process archaeology should remain a pattern for discovering and proposing inferred processes. SEO Product's process analytics should be used as a low-risk reporting pattern over existing events.

## Donor Contributions

| Donor | Useful Pattern | Decision |
|---|---|---|
| Project Connect | process definitions, versions, instances, idempotent starts, tenant isolation, immutable published versions | ADAPT |
| Archaeon | propose/accept workflow, evidence-linked process archaeology, inferred vs observed claims | PATTERN_ONLY |
| SEO Product | process analytics over existing step logs | PATTERN_ONLY |
| ADE | investigation packages and provenance preservation | PATTERN_ONLY |

## BUNTY Design Direction

1. Keep BUNTY process events as the authoritative event source.
2. Add process definitions only as BUNTY-native records with versioned policy.
3. Published process definitions must be immutable.
4. Process instances must be tenant/workspace scoped.
5. Instance start must be idempotent where the same subject/open definition is already active.
6. Inferred process knowledge must never be promoted to observed truth without evidence and policy approval.
7. Analytics must read from events rather than invent a competing event stream.

## What To Adapt

- Project Connect's tests for tenant isolation and transaction atomicity.
- Idempotent process start semantics.
- Nullable stage keys where the process model permits partial state.
- Unique open process per definition and subject where appropriate.
- Immutable published version discipline.

## What To Avoid

- Recruitment-specific process stages.
- WhatsApp send-state coupling.
- Domain-specific conversation assumptions.
- Donor process ids, table names, or state labels as BUNTY authorities.

## Required Planning Decisions

- Define the BUNTY process-definition schema.
- Decide how process definitions link to GOAL-ID, TASK-ID, RUN-ID, TRACE-ID, and EVT-ID.
- Decide which process transitions require approval.
- Decide which process intelligence views are diagnostic only.

## Reuse Decision

ADAPT Project Connect's formal process model. Use Archaeon and SEO Product as pattern-only references for process discovery and analytics.

