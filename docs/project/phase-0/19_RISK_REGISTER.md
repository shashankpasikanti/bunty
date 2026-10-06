# Phase 0 Risk Register

Status: READY_FOR_REVIEW  
Phase: 0

| ID | Risk | Likelihood | Impact | Mitigation | Status |
|---|---|---:|---:|---|---|
| RSK-001 | Overbuilding before value | Medium | High | Phase gates; one engineering mission first. | Open |
| RSK-002 | Agent excessive agency | Medium | High | Tool Gateway, scopes, approvals, budgets, verifier. | Open |
| RSK-003 | Prompt injection | High | High | Trust channels, untrusted evidence isolation, adversarial evals. | Open |
| RSK-004 | Context leakage | Medium | High | Auth before retrieval, project/workspace scoping, telemetry. | Open |
| RSK-005 | AI false success | High | High | Independent verifier and deterministic acceptance criteria. | Open |
| RSK-006 | Framework/provider lock-in | Medium | Medium | Project-owned contracts and provider-neutral adapters. | Open |
| RSK-007 | Cost runaway | Medium | Medium | Per-run budgets and telemetry. | Open |
| RSK-008 | Infinite repair loops | Medium | High | Max steps/retries, stop conditions, circuit breakers. | Open |
| RSK-009 | RAG poisoning/stale data | Medium | High | Provenance, trust labels, index versioning, evals. | Deferred active design |
| RSK-010 | Solo-maintainer complexity | High | Medium | Modular monolith, defer infra, avoid swarms. | Open |
| RSK-011 | Ambient sensor privacy | Medium | High | Opt-in, visible state, minimum retention; later phase. | Deferred |
| RSK-012 | Scope creep | High | High | Future backlog and phase freeze. | Open |
| RSK-013 | Sandbox escape/host damage | Medium | Critical | Docker isolation, no host shell, strict mounts/network. | Open |
| RSK-014 | Approval bypass | Medium | Critical | Deterministic approval scope enforcement and audit. | Open |
| RSK-015 | Missing owner/risk acceptance | Medium | High | Assign governance owners before implementation. | Blocker |
| RSK-016 | ORM choice causes migration/vector friction | Medium | Medium | ADR before code with pgvector/migration evaluation. | Open |
| RSK-017 | Evidence bundle incomplete | Medium | High | Acceptance criteria require evidence schema and verifier. | Open |
| RSK-018 | Tool/MCP server manipulation | Medium | High | Treat tool metadata/output as untrusted; allowlist privileged tools. | Open |

