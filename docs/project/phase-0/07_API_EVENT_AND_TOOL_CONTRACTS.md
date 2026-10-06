# API, Event, and Tool Contracts

Status: READY_FOR_REVIEW  
Phase: 0

## API Contract Rule

Every API must define:
- endpoint
- method
- auth
- input schema
- output schema
- error model
- permissions
- idempotency requirements
- emitted events
- trace/correlation IDs

## Initial API Surface

| Area | Purpose |
|---|---|
| Goals | Create and inspect GOAL-ID from a command. |
| Runs | Start, pause, cancel, inspect execution. |
| Tasks | View dependency graph and task state. |
| Context | Inspect CTX-ID contents and source references. |
| Approvals | Request, grant, deny, expire scoped approvals. |
| Tools | Register tools, inspect allowed actions, invoke via gateway. |
| Evidence | Store and view evidence bundle. |
| Models | View provider/model policy and routing decision. |
| Telemetry | Read run/task/tool trace summaries. |

## Event Contract Rule

Events must include:
- event_id
- event_name
- schema_version
- occurred_at
- actor_type and actor_id
- project_id
- goal_id/run_id/task_id when relevant
- trace_id
- input_refs
- output_refs
- status

## Initial Event Names

- `goal.created`
- `goal.compiled`
- `context.package.created`
- `run.created`
- `run.started`
- `task.created`
- `task.started`
- `tool.invocation.requested`
- `tool.invocation.allowed`
- `tool.invocation.denied`
- `tool.invocation.completed`
- `approval.requested`
- `approval.granted`
- `approval.denied`
- `evidence.created`
- `verification.passed`
- `verification.failed`
- `run.completed`
- `run.failed`
- `error.recorded`

## Tool Contract

Each tool must define:
- tool_id and version
- name and purpose
- owner
- input/output schema
- action class: READ, REVERSIBLE_WRITE, EXTERNAL_COMMUNICATION, PRIVILEGED, FINANCIAL, DESTRUCTIVE, PHYSICAL
- allowed scopes
- forbidden scopes
- timeout
- rate limit
- cost budget
- approval requirement
- response validation
- audit behavior
- error model

## Idempotency

Use idempotency keys for tool calls and API operations that can create side effects or duplicate records.

