# Domain and Semantic Model

Status: READY_FOR_REVIEW  
Phase: 0

## Principle

BUNTY must use one meaning model across UI, API, database, agents, events, tools, and evidence. A status or event name is not valid until its semantics and allowed transitions are defined.

## Core Entities

| Entity | Meaning |
|---|---|
| User | Human actor who owns goals and approvals. |
| Device | Trusted client or future perception/execution device. |
| Session | Authenticated user interaction context. |
| Project | Bounded work context and authorization scope. |
| Goal | Human intent compiled into a governed objective. |
| Run | One execution attempt for a goal. |
| Task | Dependency-aware unit of work inside a run. |
| Agent | Versioned role contract using model/tool capabilities. |
| Skill | Versioned business/automation capability. |
| Tool | Callable capability behind policy and validation. |
| Connector | External system adapter or MCP server registration. |
| Model | Provider/model/version entry with policy and eval status. |
| ContextPackage | Versioned, traceable context bundle for a run/task. |
| Memory | Durable knowledge with provenance, confidence, sensitivity, retention. |
| Source | Origin of evidence, document, tool output, or observation. |
| Evidence | Verifiable artifact supporting a claim or decision. |
| Finding | Issue, defect, risk, or eval result. |
| Decision | Recorded architectural, runtime, or approval decision. |
| Approval | Human or policy approval for a scoped action. |
| Artifact | Produced file, report, screenshot, patch, or evidence bundle item. |
| Error | Classified failure with recovery guidance. |
| Trace | Correlated telemetry context. |
| ProcessEvent | Structured event log entry for process intelligence. |

## Semantic Contracts

- `COMPLETED` means acceptance criteria passed with evidence.
- `APPROVED` means a valid approval record exists for the exact action scope.
- `BLOCKED` means progress requires human input, permission, dependency recovery, or policy change.
- `FAILED` means the run exhausted allowed recovery or hit non-retryable failure.
- `NEEDS_REPAIR` means verification found a bounded, retryable defect.
- `EVIDENCE` must reference source, artifact, test, or observation lineage.
- `MEMORY` is never just a model statement; it needs source, confidence, sensitivity, and retention.
- `OBSERVATION` is not a confirmed fact until validated or accepted as low-confidence observation.

## Required Semantic Assets

Phase 1 must create versioned definitions for:
- goal states
- run states
- task states
- approval classes
- tool action classes
- error classes
- evidence types
- process event names
- model/prompt/harness lifecycle states

## Deferred Semantic Assets

The ontology should be graph-ready but no graph database is required in Phase 1. Relationship-heavy querying, process mining, and Graph RAG are deferred until demonstrated need.

