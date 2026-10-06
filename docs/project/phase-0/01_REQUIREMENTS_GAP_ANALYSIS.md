# Requirements Gap Analysis

Status: READY_FOR_REVIEW  
Phase: 0

## Baseline Requirements Reviewed

The initial requirements in `02_REQUIREMENTS_TRACEABILITY.md` are valid for BUNTY's phased roadmap. Phase 1 focuses on one engineering mission: convert a user command into a goal, build a task graph, execute a scoped code task in an isolated sandbox, test it, verify evidence, and present the result.

## Phase 1 Must-Have Requirements

| ID | Requirement | Phase 0 Assessment |
|---|---|---|
| BR-001 | Reduce repeated manual engineering work | Valid; needs success metric. |
| FR-001 | Convert command into structured goal | Valid; goal schema must be frozen. |
| FR-002 | Generate dependency-aware task graph | Valid; task states and dependencies must be enforced. |
| FR-003 | Execute scoped development task in sandbox | Valid; sandbox constraints need owner approval. |
| TEST-001 | Run automated browser regression | Valid; Playwright desktop/tablet/mobile coverage required. |
| TEST-002 | Produce evidence bundle | Valid; evidence schema required. |
| SEC-001 | All tools pass through permission gateway | Valid; critical blocker if skipped. |
| HRN-001 | Bounded retries, budgets, stop conditions | Valid; harness state machine required. |
| CTX-001 | Build task-specific context package | Valid; CTX-ID and source policy required. |
| AI-001 | Provider-neutral model abstraction | Valid; exact providers can remain configurable. |
| AI-002 | Separate planner/developer/QA/verifier responsibilities | Valid; roles are logical contracts, not necessarily separate services. |
| PI-001 | Emit process events for every run | Valid; must start in Phase 1. |
| OPS-001 | Correlate goal/run/task/tool traces | Valid; required for debug and audit. |

## Missing or Under-Specified Requirements

| Proposed ID | Gap | Required Phase 1 Clarification |
|---|---|---|
| NFR-001 | Supported execution environment | Define local dev, sandbox runtime, filesystem scope, network defaults. |
| NFR-002 | Phase 1 performance budget | Define command-to-plan and mission runtime expectations. |
| NFR-003 | Cost budget | Define max model/tool cost per run and per repair loop. |
| SEC-002 | Host shell restrictions | Confirm no unrestricted host shell; define allowed sandbox commands. |
| SEC-003 | Secrets policy | Confirm no direct production credentials for agents. |
| SEC-004 | Approval triggers | Define approval for external write, privileged, destructive, deployment actions. |
| DATA-001 | Retention classes | Define operational, evidence, audit, memory, and log retention defaults. |
| DATA-002 | Backup/restore expectations | Define at least local/dev and future production expectations. |
| UX-001 | Phase 1 screen set | Freeze Command Center, Run Graph, Evidence, Approval, System Health subset. |
| UX-002 | Required UI states | Loading, empty, failed, blocked, verifying, needs approval, passed. |
| TEST-003 | AI eval baseline | Define first golden tasks and adversarial corpus. |
| TEST-004 | Security gate | Define dependency, secret, prompt-injection, tool-abuse checks. |
| OPS-002 | Telemetry namespace | Define `srpailabs.*` semantic fields before implementation. |
| RAG-003 | Retrieval benchmark seed | Define initial docs/project retrieval gold set for Phase 2; design now. |
| MCP-001 | Tool contract schema | Define tool ID, permission class, input/output schema, timeout, audit. |

## Deferred Requirements

| Area | Reason |
|---|---|
| Full multi-tenancy | Personal-first; use workspace/project scoping now. |
| Graph RAG | Ontology-ready design now; graph DB deferred until relationship workloads justify it. |
| Dedicated vector DB | pgvector is sufficient until benchmark or scale disproves it. |
| Process mining/conformance UI | Emit process events now; analytics later. |
| Ambient camera/mic | Requires explicit opt-in privacy design; later phase. |
| Robotics/physical action | Requires dedicated physical safety architecture; future only. |
| Temporal/Kafka/Kubernetes | Premature for Phase 1. |

## Requirement Gate

Phase 1 requirements are directionally complete but not owner-approved. Phase 1 should not begin until the proposed missing requirements are reviewed and accepted or explicitly deferred.

