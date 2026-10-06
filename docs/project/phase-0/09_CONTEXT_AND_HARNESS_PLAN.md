# Context and Harness Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Context Principle

Context is a governed artifact. BUNTY should give the model the smallest correct context, with provenance, trust classification, sensitivity, authorization scope, token size, and relevance reason.

## Context Package Pipeline

```text
Goal
-> Intent
-> Required knowledge classes
-> Source discovery
-> Authorization
-> Retrieval
-> Trust classification
-> Relevance ranking
-> Conflict check
-> Compression
-> Token budget
-> CTX-ID
```

## Context Layers

1. Constitution/safety policy
2. Project policy
3. Goal
4. Acceptance criteria
5. Tool contracts
6. Runtime state
7. Trusted project facts
8. Retrieved evidence
9. Untrusted external content
10. Conversation history

Lower layers cannot override higher layers.

## Harness Responsibilities

The harness owns:
- provider/model routing
- prompt/policy version selection
- context assembly
- structured output validation
- tool registration and permission checks
- retries and recovery
- budgets
- checkpoints
- state transitions
- approvals
- evidence capture
- eval hooks
- tracing

## Harness State Machine

```text
CREATED
-> CONTEXT_READY
-> PLANNED
-> AUTHORIZATION_REQUIRED
-> AUTHORIZED
-> EXECUTING
-> VERIFYING
-> REPAIRING
-> APPROVAL_REQUIRED
-> COMPLETED | FAILED | CANCELLED
-> CLOSED
```

## Budget Fields

Every run defines:
- token budget
- cost budget
- tool-call budget
- retry budget
- time budget
- max recursion/depth
- max repair attempts

## Evaluation

Context and harness changes require regression evals. Success is determined by acceptance criteria and evidence, not by an LLM's assertion.

