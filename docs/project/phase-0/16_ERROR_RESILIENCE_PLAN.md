# Error and Resilience Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Failure Domains

BUNTY must classify failures across:
- input
- validation
- auth/authz
- context
- planning
- model/provider
- tool
- sandbox
- build/test
- browser automation
- database
- RAG/index
- connector/MCP
- security policy
- deployment
- device
- capacity/cost

## Error Contract

Every operational error includes:
- ERR-ID
- code
- class
- severity
- retryability
- component
- trace_id
- cause chain
- evidence reference
- recommended action

## Recovery Patterns

Use only where appropriate:
- bounded retry
- exponential backoff with jitter
- idempotency keys
- circuit breakers
- bulkheads
- graceful degradation
- dead-letter/quarantine
- checkpoints
- rollback
- human escalation

## Retry Rules

- Retry only transient failures.
- Never retry authorization/security failures automatically.
- Do not repeat identical model prompts blindly.
- Repair loops have maximum attempt count.
- Cost/token/time budgets override retries.

## Graceful Degradation Examples

- Model unavailable -> approved fallback model.
- Vector retrieval unavailable -> lexical/structured search where safe.
- Browser test transient failure -> retry once with evidence.
- External communication unavailable -> draft/queue only; do not duplicate-send.
- Security policy block -> stop and request approval or policy change.

## Chaos Testing

Chaos/failure testing starts after a stable V1 baseline. Phase 1 should only design hooks and basic failure tests.

