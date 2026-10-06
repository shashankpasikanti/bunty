# Decision Intelligence & Jev Architecture

Status: ARCHITECTURE_INTEGRATED  
Date: 2026-10-05  
Scope: BUNTY Decision Intelligence layer and optional Jev provider. Phase 2 is not started.

## Frozen Rule

`Jev judges meaning. BUNTY owns truth, workflow, policy, permissions, tools and actions.`

Jev must not become:
- workflow authority
- task-state authority
- code execution authority
- Tool Gateway authority
- security-policy authority
- deployment authority
- database truth authority
- agent supervisor
- human-approval replacement

## Decision Intelligence Purpose

BUNTY distinguishes five concerns that are easy to blur:

| Concern | Owner | Notes |
|---|---|---|
| Deterministic logic | BUNTY code | IDs, DB invariants, policy gates, transitions, budgets, approvals and permissions. |
| Semantic judgment | Decision Intelligence providers | Bounded meaning judgments over minimal state. |
| Generative reasoning | Approved model routes / agents | Planning or explanations where justified, never success authority by itself. |
| Policy decisions | BUNTY policy/harness | Interprets evidence, risk, thresholds and authority. |
| Workflow actions | BUNTY orchestrator + Tool Gateway | Executes only after deterministic authorization. |

Decision Intelligence exists because some observations require semantic interpretation, but semantic interpretation is not the same thing as truth or permission.

## Provider Architecture

```text
DecisionRequest
-> DecisionProvider
-> Typed Judgment
-> Confidence / probabilities
-> Decision Arbitration
-> BUNTY Policy
-> Action or fallback
```

Provider set:

```text
Decision Intelligence
|-- deterministic rules
|-- Jev
|-- LLM-based judge where justified
`-- future providers
```

## Abstract Provider Contract

Conceptual contract:

| Field | Requirement |
|---|---|
| `provider_id` | Stable provider/model identity. |
| `request_id` | Traceable request, usually linked to RUN-ID, TASK-ID, CTX-ID and EXP-ID. |
| `state` | Minimal sanitized semantic state. |
| `questions` | Typed bounded questions. |
| `authority` | Defaults to `NONE`. |
| `timeout_ms` | Harness-owned timeout. |
| `budget` | Harness-owned token/cost/time budget. |
| `judgment` | Typed output only; no direct actions. |
| `confidence/probabilities` | Captured when provider supports them. |
| `usage` | Tokens/cost/latency where available. |
| `fallback` | Deterministic path when disabled, failed or uncertain. |

## Jev Provider

| Attribute | Value |
|---|---|
| Provider ID | `typesafe-jev` |
| Lifecycle | `EVALUATING` |
| Model alias requested | `jev-latest` |
| Actual model observed | `jev-1.13.0` in EXP-001 live shadow evidence |
| Approved use | `semantic_judgment` |
| Forbidden uses | code writing, architecture generation, file modification, tool execution, workflow authority, Tool Gateway authority, security-policy authority, deployment authority, database truth authority, human approval replacement |
| Authority | `NONE` |
| Initial mode | `shadow` |
| Default enablement | `JEV_ENABLED=false` |
| Timeout | Harness-owned; EXP-001 default code path uses bounded timeout |
| Confidence handling | Low confidence causes fallback; no action changes |
| Evidence sufficiency | Noul probability below threshold causes fallback |
| Fallback | Existing BUNTY behavior remains final |
| Telemetry | status, model, label, probabilities, confidence, sufficiency, latency, tokens, cost if returned |
| Privacy | minimal sanitized state only |

## Jev EXP-001 Judgments

`JEV-J01`: failure classification using TypeSafe `Choice`.

Allowed labels:
- `CODE_BUG`
- `TEST_BUG`
- `CONFIG_OR_ENVIRONMENT`
- `DEPENDENCY`
- `TRANSIENT_OR_FLAKY`
- `SECURITY_OR_POLICY`
- `INSUFFICIENT_EVIDENCE`
- `UNKNOWN`

`JEV-J02`: evidence sufficiency using TypeSafe `Noul`.

This judgment answers whether BUNTY has enough evidence to continue automated diagnosis safely. It does not diagnose root cause.

## Authority And Arbitration

Default:

`Authority = NONE`

Shadow results may never modify final actions.

Promotion requires a separate decision gate reviewing:
- benchmark accuracy/agreement
- confidence calibration
- stability
- latency
- failure rate
- privacy/security
- cost
- false-positive severity
- fallback reliability

## Context And Privacy

Jev receives only task-specific minimal semantic state.

Never automatically send:
- repository contents
- unrelated logs
- secrets
- credentials
- entire conversation history
- unrelated project memory
- unnecessary source files

Preserve:
- RUN-ID
- TASK-ID
- CTX-ID when available
- EXP-ID
- source references
- sanitization/redaction status

## Harness Controls

The harness owns:
- enable/disable flag
- mode
- timeout
- retries, if any
- confidence threshold
- evidence threshold
- provider fallback
- token/cost/time budget
- telemetry
- failure behavior

These controls must not be hidden inside agent prompts.

## Process Boundary

Jev may classify process observations.

Jev must not decide process state.

```text
Process Engine:
TASK FAILED

Jev:
Likely CODE_BUG, confidence 0.92

BUNTY Policy:
decides whether to retry, repair, stop or escalate
```

## Agent Boundary

Agents may request Decision Intelligence judgments.

Agents must not treat Jev output as unconditional truth.

No direct Jev-to-tool execution is allowed.

## Persistence

Do not create database tables merely because Decision Intelligence concepts exist.

Persist only:
- experiment evidence
- governance decisions
- telemetry needed for evaluation
- operational decisions needed for audit

## Current Status

```text
BUNTY PHASE 1: COMPLETE
JEV EXP-001: SHADOW IMPLEMENTED
JEV AUTHORITY: NONE
DECISION INTELLIGENCE: ARCHITECTURE INTEGRATED
EXP-001A: NEXT
PHASE 2: NOT STARTED
```
