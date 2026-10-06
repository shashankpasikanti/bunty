# Agentic AI & AI Agents Standard — Deep Baseline

## 1. Purpose

This standard defines how SRPAILABS designs, secures, tests and operates agentic systems.

Agentic AI is not simply:
`prompt → answer`

It is:
`goal → plan → state → tool use → observation → decision → action → verification → recovery`

Use an agent only when dynamic reasoning/tool selection is genuinely required. Prefer deterministic workflows where rules are stable.

---

## 2. Agentic system types

### Deterministic workflow
Code owns the path.

Use when:
- process is stable
- rules are known
- compliance needs predictability

### Agentic workflow
Code defines boundaries, but model selects some steps.

Use when:
- branching varies
- tool selection changes by context

### Autonomous agent
Model dynamically controls multi-step execution within strict bounds.

Use only when:
- environment is uncertain
- flexibility has measurable value
- testing and safeguards are strong

---

## 3. Core agent roles

Potential roles:
- Supervisor / Orchestrator
- Planner
- Researcher
- Retriever
- Developer
- QA
- Security
- Verifier / Critic
- Data Analyst
- Domain Specialist
- Communication Agent
- Deployment Agent
- Monitoring Agent

Do not create agents simply to create a “multi-agent” architecture.

---

## 4. Agent contract

Every agent must define:

```yaml
agent_id:
name:
version:
purpose:
owner:
input_schema:
output_schema:
model_policy:
allowed_tools:
forbidden_tools:
context_policy:
memory_policy:
risk_class:
max_steps:
max_retries:
timeout:
token_budget:
cost_budget:
handoff_rules:
approval_rules:
stop_conditions:
failure_policy:
eval_suite:
observability_fields:
```

---

## 5. Orchestration patterns

Supported patterns:

### Sequential
A → B → C

### Parallel
A + B + C → Aggregator

### Router
Classifier → Specialist

### Supervisor / Workers
Supervisor decomposes work and delegates bounded tasks.

### Evaluator / Optimizer
Generator → Evaluator → Revision

### Planner / Executor
Planner creates task graph; executor follows it.

### Debate / multi-perspective
Only where independent perspectives measurably improve quality.

Do not use uncontrolled recursive agent swarms.

---

## 6. Agent handoffs

Every handoff should carry:
- task ID
- goal
- relevant context
- evidence references
- remaining constraints
- previous decisions
- expected output
- budget remaining

Do not transfer full conversation history automatically.

---

## 7. Tool use

Tools are capabilities, not instructions.

Each tool must have:
- tool ID
- schema
- permission scope
- side-effect classification
- timeout
- rate limit
- cost
- audit behavior
- error model

High-impact tools require approval.

---

## 8. Model routing

Agent architecture must support multiple model families.

Routing factors:
- reasoning depth
- latency
- cost
- context size
- modality
- privacy
- tool-call reliability
- structured-output reliability
- language
- safety profile
- historical task performance

Model routing should be measurable and versioned.

---

## 9. Agent state

Separate:
- immutable goal
- current task state
- tool state
- conversation state
- retrieved evidence
- working memory
- durable memory

Do not let transient model output become authoritative system state without validation.

---

## 10. Guardrails

Use layered guardrails:

### Input
- schema
- policy
- prompt-injection indicators
- sensitive-data detection

### Planning
- allowed objectives
- action bounds
- budget bounds

### Tool
- permission enforcement
- argument validation
- allowlists

### Output
- schema validation
- unsafe content checks
- factual/evidence validation

### Action
- approval gate
- rollback
- audit trail

---

## 11. Autonomy levels

```text
A0 Observe
A1 Suggest
A2 Draft
A3 Sandbox Execute
A4 Execute With Approval
A5 Trusted Low-Risk Execute
```

No agent jumps directly to A5.

Promotion requires evidence.

---

## 12. Stop conditions

Agents must stop when:
- goal satisfied
- max steps reached
- cost budget reached
- repeated failures exceed threshold
- security policy blocks action
- context becomes insufficient
- ambiguity affects high-impact action
- external system state cannot be reconciled

---

## 13. Evaluation

Agent evals should measure:
- task completion
- tool selection
- plan quality
- handoff correctness
- factuality
- evidence quality
- safety
- permission compliance
- latency
- cost
- human intervention
- false-success rate

---

## 14. Observability

Trace:
- model calls
- tool calls
- handoffs
- guardrails
- approvals
- retries
- failures
- cost
- latency
- evidence

Every run must have a stable run ID and trace ID.

---

## 15. Security

Agentic systems must explicitly threat-model:
- malicious tool output
- tool hijacking
- prompt injection
- memory poisoning
- goal hijacking
- privilege escalation
- excessive agency
- unsafe delegation
- untrusted MCP/tool servers
- cross-agent data leakage
- supply-chain compromise
- cost exhaustion
- infinite loops

Use current OWASP agentic security guidance as a reference, not as the entire control framework.
