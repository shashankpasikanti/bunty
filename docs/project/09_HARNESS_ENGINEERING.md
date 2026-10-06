# Harness Engineering

The harness is the deterministic operating shell around probabilistic models.

Owns:
- model selection
- prompt/policy versions
- context assembly
- structured outputs
- tools
- permissions
- retries
- timeouts
- state
- budgets
- checkpoints
- guardrails
- approvals
- evidence
- verification
- recovery
- traces

## Rule
Deterministic code owns:
authorization, IDs, workflow transitions, approval rules, financial math, DB invariants and irreversible mutations.

## Budget
Each run defines:
token, cost, tool-call, retry, time and recursion limits.

## Success
An LLM saying "done" is never success.
Acceptance criteria and evidence decide success.

## Decision Intelligence controls
The harness owns all Decision Intelligence controls:
- provider enable/disable flag
- mode, including shadow mode
- timeout
- bounded retries, if any
- confidence threshold
- evidence sufficiency threshold
- provider fallback
- token/cost/time budget
- telemetry
- failure behavior

These controls must live in deterministic configuration and code, not arbitrary agent prompts.

Jev failure modes are safe fallbacks: disabled, unavailable, slow, low-confidence, insufficient evidence, malformed response or API failure must not collapse BUNTY.
