# Model, Prompt & Routing Governance

## Model registry
Track:
MODEL-ID, provider, exact model/version, modalities, context limit, cost, latency, approved uses, restricted uses, data policy and eval results.

Lifecycle:
`DISCOVERED → EVALUATING → APPROVED → LIMITED → PRODUCTION → DEPRECATED → RETIRED`

## Routing inputs
- task
- complexity
- language
- modality
- context size
- privacy
- tool reliability
- cost
- latency
- benchmark performance

## Prompt assets
Prompts are versioned governed assets:
prompt ID/version, purpose, owner, model compatibility, change reason and eval result.

Separate trusted instructions from untrusted evidence.

No production model/prompt/harness change without regression evaluation.

## Optional Jev experiment

`BUNTY-JEV-EXP-001` adds TypeSafe/Jev as an optional `EVALUATING` provider for bounded semantic judgment only.

Rules:
- default disabled: `JEV_ENABLED=false`
- shadow mode only: `JEV_MODE=shadow`
- approved use: `semantic_judgment`
- prohibited uses: code writing, architecture generation, tool execution, workflow authority and sensitive data handling
- BUNTY policy and deterministic harness logic remain authoritative

See `docs/experiments/BUNTY-JEV-EXP-001.md`.

The authoritative Decision Intelligence architecture is `docs/project/34_DECISION_INTELLIGENCE_AND_JEV_ARCHITECTURE.md`.

Promotion is prohibited until a separate decision gate reviews accuracy/agreement, calibration, stability, latency, failure rate, privacy/security, cost, false-positive severity and fallback reliability.
