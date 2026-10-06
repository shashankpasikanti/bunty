# System Architecture

## Architecture
```text
Experience Layer
  Command Center / Graph / Evidence / Approvals / Devices
        ↓
Goal + Semantic Compiler
        ↓
Context Engine
        ↓
Decision Intelligence Layer
        ↓
Agentic Orchestrator / Task Graph
        ↓
Harness Runtime
        ↓
Skills / Agents
        ↓
Tool Gateway / MCP / Connectors
        ↓
Sandbox / Browser / APIs / Files / External Systems
        ↓
Evidence + Verification
        ↓
Observability + Process Events + Memory
```

Security, GRC, policy and audit cross every layer.

## Decision Intelligence Layer
Decision Intelligence sits between context assembly and orchestration/harness policy. It supplies bounded typed judgments to BUNTY policy. It does not own workflow state or actions.

```text
Decision Intelligence
├── deterministic rules
├── Jev
├── LLM-based judge where justified
└── future providers
```

Canonical flow:

`DecisionRequest → DecisionProvider → Typed Judgment → Confidence / probabilities → Decision Arbitration → BUNTY Policy → Action or fallback`

Authority rule:

`Jev judges meaning. BUNTY owns truth, workflow, policy, permissions, tools and actions.`

## Control plane
Owns:
- identity
- goals
- tasks
- state
- context
- policy
- approvals
- memory
- agent/model registry
- evidence
- tracing

## Execution plane
Owns:
- isolated shell/code execution
- browser automation
- connector calls
- build/test runners
- future device/robot adapters

LLMs do not own credentials or authoritative workflow state.
Decision providers also do not own credentials, Tool Gateway decisions, task-state transitions, approvals, deployment decisions or database truth.

## Starting deployment style
Modular monolith.
Extract services only when independent scaling, isolation or security boundaries justify them.
