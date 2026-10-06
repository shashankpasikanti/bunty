# Agentic AI Orchestration

## Core agents in first maturity stages
- Supervisor/Orchestrator
- Planner
- Developer
- QA
- Security
- Verifier
- Researcher

Later:
- Radar
- R&D
- Recruitment
- SEO
- Marketing
- Communication
- ADE
- Device/Robot

## Every agent contract
Must define:
- agent_id / version
- responsibility
- input/output schema
- model policy
- tools
- forbidden tools
- context policy
- memory policy
- risk class
- max steps/retries
- time/token/cost budget
- handoff rules
- approval rules
- stop conditions
- eval suite

## Orchestration
Prefer:
- planner/executor
- supervisor/workers
- router/specialists
- generator/verifier

No uncontrolled agent swarms.

## Decision Intelligence boundary
Agents may request bounded Decision Intelligence judgments, including Jev shadow judgments, but they must not treat those judgments as unconditional truth.

Allowed flow:

`Agent → DecisionRequest → DecisionProvider → Typed judgment → Harness/Policy → allowed next step`

Forbidden flow:

`Jev → Tool execution`

Jev must not become an agent supervisor, human-approval replacement, Tool Gateway authority or task-state authority.

## Handoffs
Carry only:
goal + task + relevant context refs + evidence refs + constraints + expected output + remaining budget.
