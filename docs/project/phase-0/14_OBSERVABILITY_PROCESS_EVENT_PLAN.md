# Observability and Process Event Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Signals

BUNTY must emit:
- structured logs
- traces
- metrics
- audit events
- process events
- evidence records

## Correlation IDs

Use:
- trace_id / TRACE-ID
- request_id
- user_id
- project_id / PRJ-ID
- goal_id / GOAL-ID
- run_id / RUN-ID
- task_id / TASK-ID
- agent_id / AGT-ID
- tool_id / TOOL-ID
- model_id / MODEL-ID
- context_package_id / CTX-ID

## Semantic Namespace

Use an SRPAILABS/BUNTY namespace for project-specific telemetry, for example:
- `srpailabs.goal.id`
- `srpailabs.run.id`
- `srpailabs.task.id`
- `srpailabs.agent.id`
- `srpailabs.tool.id`
- `srpailabs.model.id`
- `srpailabs.context_package.id`

## AI Telemetry

Track where permitted:
- provider
- requested model
- actual model
- operation
- prompt/harness version
- input/output tokens
- latency
- tool calls
- finish/error reason
- cost
- context package ID

Do not log secrets or unnecessary raw sensitive content.

## Process Event Model

Each process event includes:
- event_id
- case_id
- process_id
- activity_id/name
- actor_type/actor_id
- timestamp and duration
- status
- input_refs/output_refs
- cost
- human_effort where available
- system/component
- trace_id

## Phase 1 Scope

Emit process events from day one. Process mining, conformance checking, bottleneck analysis, and automation scoring are deferred until enough event history exists.

