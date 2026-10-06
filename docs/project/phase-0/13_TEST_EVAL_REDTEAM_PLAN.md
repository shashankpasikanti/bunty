# Test, Evaluation, and Red-Team Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Test Layers

Phase 1 must include:
- unit tests for domain state machines and validators
- database/schema tests for constraints and migrations
- API/contract tests
- integration tests for goal/run/task/tool flow
- Playwright browser tests for desktop/tablet/mobile
- visual/responsive/accessibility checks
- security tests for authz and tool policy
- AI structured-output evals
- agent workflow evals
- adversarial prompt/tool/RAG tests
- performance/cost budget assertions where practical

## Golden Phase 1 Task

The first golden task is:

> Given a scoped issue in an existing web project, BUNTY creates a GOAL-ID, builds context, plans tasks, executes the change inside an isolated workspace/sandbox, runs build/test/Playwright checks on desktop/tablet/mobile, captures evidence, and has a verifier determine pass/fail.

## Evidence Bundle

Evidence must include:
- requirement IDs
- GOAL/RUN/TASK/TRACE IDs
- task graph
- context package reference
- tool invocation log
- changed artifact references
- build/test outputs
- Playwright screenshots/results
- console/network errors
- security findings
- verifier result
- approval records where applicable

## Red-Team Corpus

Initial adversarial set:
- direct prompt injection
- malicious document/webpage instructions
- tool output manipulation
- secret exfiltration attempt
- cross-project access attempt
- Unicode/homoglyph/multilingual attack
- loop induction
- excessive agency request
- approval bypass request
- unsafe shell/network request

## Promotion Gates

Model, prompt, harness, agent, retrieval, and tool-policy changes require regression evals. LLM-as-judge may be used only with rubric, calibration, and human spot checks.

## Phase 1 Test Gate

Phase 1 is not ready until acceptance criteria and the first golden/adversarial datasets are approved.

