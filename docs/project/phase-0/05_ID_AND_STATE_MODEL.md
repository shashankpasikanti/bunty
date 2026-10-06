# ID and State Model

Status: READY_FOR_REVIEW  
Phase: 0

## ID Rules

- Every persistent entity receives an immutable internal ID.
- Display names are mutable and never used as identifiers.
- External records store `source_system`, `external_ref_id`, import/sync timestamps, and source version where known.
- Artifacts store checksum and version.
- Logs, events, and traces include the relevant GOAL/RUN/TASK/TRACE IDs.
- Fuzzy matches never silently merge records.

## Prefixes

Use the BUNTY prefix set:

`USR-`, `DEV-`, `SES-`, `PRJ-`, `GOAL-`, `TASK-`, `RUN-`, `AGT-`, `SKILL-`, `TOOL-`, `CONN-`, `MODEL-`, `CTX-`, `MEM-`, `SRC-`, `EVD-`, `FND-`, `DEC-`, `APP-`, `EXP-`, `TECH-`, `PROC-`, `CASE-`, `EVT-`, `FILE-`, `DOC-`, `ACT-`, `ERR-`, `TRACE-`

## Canonical Lineage

```text
Goal -> Run -> Task -> Tool/Agent -> Artifact/Evidence -> Decision/Approval -> Action -> Observation
```

## Goal State Model

```text
CREATED
-> CONTEXT_READY
-> PLANNED
-> AUTHORIZATION_REQUIRED
-> AUTHORIZED
-> RUNNING
-> VERIFYING
-> PASSED | NEEDS_REPAIR | NEEDS_HUMAN | FAILED
-> CLOSED
```

Illegal transitions fail in deterministic code.

## Run State Model

```text
CREATED
-> CONTEXT_ASSEMBLING
-> READY_TO_PLAN
-> PLANNING
-> WAITING_FOR_APPROVAL
-> EXECUTING
-> VERIFYING
-> REPAIRING
-> PASSED | FAILED | CANCELLED
-> ARCHIVED
```

## Task State Model

```text
PENDING
-> READY
-> RUNNING
-> BLOCKED | VERIFYING
-> PASSED | NEEDS_REPAIR | FAILED | SKIPPED
```

## Approval Scope

Approval records must include:
- action class
- actor
- target IDs
- allowed tools
- expiry
- constraints
- approving authority
- audit evidence

Approval cannot be reused outside its scope.

