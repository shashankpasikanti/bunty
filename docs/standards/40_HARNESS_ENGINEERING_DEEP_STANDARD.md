# Harness Engineering — Deep Standard

## Definition

The harness is the controlled runtime surrounding an AI/model/agent.

It determines:
- what the model sees
- what the model can do
- when it can do it
- how outputs are validated
- how errors are recovered
- how cost is controlled
- how behavior is observed

A powerful model with a weak harness is not a reliable system.

---

## 1. Harness responsibilities

- provider/model selection
- system instructions
- context assembly
- structured outputs
- tool registration
- permission enforcement
- action budgets
- retry policy
- timeout
- concurrency
- checkpoints
- state transitions
- human approval
- guardrails
- evidence capture
- eval hooks
- tracing
- recovery

---

## 2. Harness state machine

Example:

```text
CREATED
→ CONTEXT_READY
→ PLANNED
→ AUTHORIZED
→ EXECUTING
→ VERIFYING
→ REPAIRING
→ APPROVAL_REQUIRED
→ COMPLETED
→ OBSERVED
→ CLOSED
```

Invalid transitions must fail.

---

## 3. Deterministic shell around nondeterministic core

Use deterministic code for:
- authorization
- ID creation
- financial math
- state transitions
- retries
- database mutations
- approval rules
- policy enforcement

Use models for:
- interpretation
- planning
- extraction where uncertainty is acceptable
- synthesis
- open-ended reasoning

---

## 4. Budgeting

Per run define:
- token budget
- monetary budget
- tool-call budget
- time budget
- retry budget
- max recursion/depth

---

## 5. Recovery

Classify failure before retry.

Do not repeat identical prompts blindly.

Possible recovery:
- regenerate structured output
- retrieve more context
- use fallback model
- invoke deterministic parser
- change tool
- escalate human

---

## 6. Checkpoints

Checkpoint:
- task graph
- completed steps
- context references
- artifacts
- model/tool outputs
- approvals
- cost

Long runs should resume.

---

## 7. Verification

No run is successful merely because an LLM says “done”.

Success must be defined by:
- deterministic acceptance criteria
- tests
- external evidence
- verifier/evaluator

---

## 8. Harness versioning

Version:
- policies
- routing
- prompts
- guardrails
- tool definitions
- retry rules
- eval suite

A harness change can change behavior as much as a model change.
