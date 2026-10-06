# Observability, Logging & Audit Standard

## Structured logs

Include:
- timestamp
- level
- service
- request_id
- run_id
- user_id
- project_id
- event
- status
- duration

## Never log

- passwords
- API secrets
- full tokens
- unnecessary sensitive data

## Audit log

Audit:
- login/security events
- permission changes
- data changes
- external actions
- deployment
- approval

Audit logs should be tamper-resistant where required.

---

## Semantic Telemetry Reference

Use `48_SEMANTIC_OBSERVABILITY_AND_TELEMETRY_STANDARD.md` for trace correlation, GenAI telemetry and semantic naming.
