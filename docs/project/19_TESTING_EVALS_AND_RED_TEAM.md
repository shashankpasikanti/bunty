# Testing, Evaluation & Red-Team Strategy

Layers:
1. unit
2. DB/schema
3. API/contract
4. integration
5. browser/e2e
6. visual/responsive/accessibility
7. AI evals
8. RAG evals
9. agent workflow evals
10. security/adversarial
11. performance
12. chaos/failure
13. human acceptance for subjective/high-risk behavior

## Golden tasks
Maintain canonical BUNTY tasks that must not regress.

## Independent verification
Builder does not exclusively grade itself.

## Red-team corpus
Prompt injection, multilingual attacks, malicious documents, poisoned retrieval, tool misuse, secret exfiltration attempts, loop induction and unsafe-action attempts.

## Promotion
Model/prompt/harness/retrieval/agent changes require defined benchmark thresholds.

## Decision Intelligence evals
Jev and future Decision Intelligence providers require:
- controlled labeled cases
- agreement measurement
- confidence/probability capture
- latency and token telemetry
- fallback tests
- invalid/malformed response tests
- privacy/redaction tests
- authority boundary tests

Current status:
- `BUNTY-JEV-EXP-001`: implemented shadow-only with 14 Jev tests
- `BUNTY-JEV-EXP-001A`: next benchmark plan, 8 cases × 5 repetitions
- `BUNTY-JEV-EXP-001B`: design-only real failure shadow evaluation
