# Semantic Observability & Telemetry Standard

## Goal

Observability must tell an engineer not only that something failed, but what business/AI operation was happening.

Use consistent semantic fields.

---

## Signals

- logs
- traces
- metrics
- events
- profiles where available

---

## Core correlation IDs

- trace_id
- request_id
- run_id
- task_id
- project_id
- tenant_id where applicable
- agent_id
- tool_id
- model_id

---

## AI telemetry

Track where permitted:
- provider
- requested model
- actual model
- operation
- input/output token counts
- latency
- tool calls
- finish reason
- errors
- cost
- prompt/harness version
- context_package_id

Avoid recording sensitive prompt/content by default.

---

## Semantic naming

Follow OpenTelemetry semantic conventions when suitable.

Project-specific attributes should use a documented namespace, e.g.:
`srpailabs.run.id`
`srpailabs.task.id`

---

## Business telemetry

Examples:
- recruitment.requirement.created
- deployment.rollback.completed
- rag.retrieval.empty
- agent.approval.requested

Meaning must be defined in semantic contracts.
