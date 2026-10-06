# Error, Resilience, Chaos & Failure Engineering — Deep Standard

## 1. Principle

Failures must be designed for, not treated as exceptions to architecture.

---

## 2. Failure domains

- user/input
- validation
- auth/authz
- application
- database
- cache
- queue
- network
- dependency
- AI model
- embeddings/vector index
- agent/tool
- browser automation
- external API
- device
- deployment
- security policy
- data corruption
- capacity/cost

---

## 3. Error contract

Every operational error should expose internally:
- error_id
- code
- class
- severity
- retryability
- component
- trace_id
- cause chain
- evidence
- recommended action

---

## 4. Retry policy

Only retry transient failures.

Use:
- bounded retry
- exponential backoff
- jitter
- idempotency
- circuit breaker

Never retry authorization/security failures automatically.

---

## 5. Circuit breakers

Open when:
- dependency failure rate high
- agent loop detected
- cost budget exceeded
- security anomaly
- downstream overload

---

## 6. Bulkheads

Isolate:
- tenants
- high-risk tools
- background jobs
- model providers
- experimental agents

One failure should not collapse the system.

---

## 7. Graceful degradation

Examples:
- strong model unavailable → approved fallback model
- vector search unavailable → lexical search
- analytics unavailable → core transaction continues
- external email unavailable → queue draft

---

## 8. Dead-letter and quarantine

Failed events/tasks should preserve:
- payload reference
- error
- retries
- time
- recovery status

Sensitive payloads require secure storage.

---

## 9. Chaos/failure testing

Authorized controlled tests:
- kill worker
- DB timeout
- provider 429
- malformed tool output
- stale vector index
- network partition
- queue delay
- model unavailable
- corrupted cache

Verify recovery and observability.
