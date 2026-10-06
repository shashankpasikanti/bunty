# Observability, Telemetry & Audit

Signals:
logs, traces, metrics, events.

Correlation:
TRACE-ID, RUN-ID, TASK-ID, GOAL-ID, PRJ-ID, AGT-ID, TOOL-ID, MODEL-ID.

AI telemetry:
requested/actual model, operation, input/output tokens, latency, tool calls, finish/error reason, cost, prompt/harness version and CTX-ID.

Do not log secrets or unnecessary raw sensitive content.

Semantic telemetry names must be consistent and documented.

Audit:
permissions, approvals, external communications, deployments, data changes, tool denials and security events.

Decision Intelligence telemetry:
- provider ID
- requested model alias
- actual returned model/version
- experiment ID
- RUN-ID / TASK-ID / TRACE-ID
- judgment type
- typed result
- probabilities/confidence
- evidence sufficiency probability
- latency
- token usage
- cost if returned
- fallback status
- authority level
- sanitization/redaction status

Decision provider telemetry must never include secrets or unnecessary raw sensitive content.
# Phase 2D Update

Backup and restore events produce evidence under `artifacts/phase2d`.

Required operational events:

- backup started
- backup completed
- backup failed
- verification result
- restore verification
- retention event

MCP calls must correlate `RUN-ID`, `TASK-ID`, `TRACE-ID`, `TOOL-ID` and `MCP-ID`. Secrets and unnecessary payload content must not be logged.
