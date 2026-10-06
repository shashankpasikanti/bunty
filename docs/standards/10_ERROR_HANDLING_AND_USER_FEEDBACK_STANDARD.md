# Error Handling & User Feedback Standard

## No silent failures

Every important failure must be:
- logged
- classified
- visible to the right user/operator
- traceable

## Error categories

```text
VALIDATION
AUTH
PERMISSION
NOT_FOUND
CONFLICT
DEPENDENCY
TIMEOUT
RATE_LIMIT
DATABASE
INTEGRATION
SECURITY
UNKNOWN
```

## User-facing errors

Do not expose stack traces or secrets.

Good:
> Unable to save the record. Please retry.

Better for internal users:
> Save failed because the client record changed. Refresh and retry.

## Error metadata

Internal error should include:
- error_id
- timestamp
- request_id
- user_id
- project_id
- component
- cause
- retryable
- severity

## Recovery

Define:
- retry
- fallback
- escalation
- rollback

---

## Deep Resilience Reference

For retries, circuit breakers, bulkheads, graceful degradation, dead-letter handling and chaos testing, use:
`45_ERROR_RESILIENCE_CHAOS_AND_FAILURE_ENGINEERING_DEEP_STANDARD.md`.
