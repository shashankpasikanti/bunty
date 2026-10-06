# Project Connect Specialist Audit

Status: donor inspection complete  
Production code changes: none

## Summary

Project Connect is the strongest specialist donor for Jev integration lessons, context route discipline, response authority hardening, and formal process-instance patterns. Its WhatsApp, recruitment, CRM, and Meta integration code must not be transplanted into BUNTY.

## Reusable Strengths

- Jev disabled by default and coerced to shadow unless explicitly permitted.
- Jev shadow execution never throws into the runtime.
- Jev state payload is minimal and redacted.
- Controlled clarification authority is narrow, confidence-gated, and bounded.
- Jev cannot mutate workflow, tools, RAG, process state, send policy, or eligibility.
- L0-L5 context routing restricts context sources and retrieval budgets.
- Evidence selection drops stale/superseded chunks and caps per document.
- Response authority detects internal leaks, stale replies, known-field re-asks, unrelated questions, and ungrounded claims.
- Process definition/version/instance/event tests cover tenant isolation, immutability, idempotent starts, and transaction atomicity.

## Limitations

- Domain is communications/recruitment-specific.
- Send gates and human takeover logic are tied to WhatsApp/Meta runtime.
- CRM and candidate data assumptions are not BUNTY-general.
- Jev implementation should inform BUNTY but not replace BUNTY's existing Decision Intelligence architecture.

## Recommended Component Decisions

| Component | Decision |
|---|---|
| Jev shadow and controlled clarification boundary | PATTERN_ONLY |
| L0-L5 deterministic context routing | ADAPT |
| Response authority arbiter | PATTERN_ONLY |
| Process definitions, versions, instances, events | ADAPT |
| WhatsApp/Meta send gate implementation | REJECT |
| Recruitment-specific CRM/workflow logic | REJECT |

## Tests Worth Recreating In BUNTY

- Jev off by default.
- Jev shadow has no user-visible behavior changes.
- Jev provider failures never affect workflow truth.
- Jev cannot authorize tools or retrieval.
- Controlled clarification changes only style/strategy within an approved domain.
- Response authority blocks stale or ungrounded output.
- Process version immutability and tenant isolation.

## Final Assessment

Use Project Connect as a lesson source for Jev boundaries, context routing, and process modeling. Do not reuse domain runtime code.

