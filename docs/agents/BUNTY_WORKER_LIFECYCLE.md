# BUNTY Worker Lifecycle and 24x7 Operations

Status: DESIGNED. Child capabilities are `PLANNED`. No worker, queue or scheduler exists. The current executor runs one Work Order per CLI invocation.
Last updated: 2026-10-08

Workers are processes that pick up mission steps and run them under governance. They must be replaceable: an unhealthy worker is replaced without losing mission state.

## Capabilities

| ID | Parent | Name |
|---|---|---|
| CAP-OPS-WORKER-001 | CAP-OPS-001 | Worker Runtime |
| CAP-OPS-QUEUE-001 | CAP-OPS-001 | Durable Mission Queue |
| CAP-OPS-HEALTH-001 | CAP-OPS-001 | Worker Health Checks |
| CAP-OPS-WATCH-001 | CAP-OPS-001 | Watchdog |
| CAP-OPS-CHK-001 | CAP-SI-008 | Mission Checkpointing |
| CAP-OPS-ROTATE-001 | CAP-OPS-001 | Worker Rotation |
| CAP-OPS-RECOVER-001 | CAP-OPS-001 | Crash Recovery |
| CAP-OPS-DLQ-001 | CAP-OPS-001 | Dead Letter Queue |
| CAP-OPS-BACK-001 | CAP-OPS-001 | Backpressure |
| CAP-OPS-CB-001 | CAP-OPS-001 | Circuit Breakers |
| CAP-OPS-RESOURCE-001 | CAP-SI-007 | Worker Resource Governance |
| CAP-OPS-SOAK-001 | CAP-OPS-001 | Soak and Endurance Testing |

## Worker lifecycle

```mermaid
stateDiagram-v2
  [*] --> STARTING
  STARTING --> HEALTHY
  HEALTHY --> BUSY
  BUSY --> HEALTHY
  HEALTHY --> DRAINING
  BUSY --> DEGRADED
  HEALTHY --> DEGRADED
  DEGRADED --> HEALTHY
  DEGRADED --> DRAINING
  DRAINING --> STOPPED
  DEGRADED --> DEAD
  BUSY --> DEAD
  STOPPED --> [*]
  DEAD --> [*]
```

## Rules

- **State lives outside the worker.** Mission state, checkpoints and evidence are persisted (queue, checkpoint store, audit ledger) before a step is acknowledged. A worker holds only a lease.
- **Leases.** A worker claims one mission step with a time-limited lease and heartbeats while it runs. An expired lease returns the step to the queue at its last checkpoint.
- **Health and watchdog.** Health checks cover heartbeat, resource levels and stuck steps. The watchdog marks a worker `DEAD` when heartbeats stop and triggers recovery; it never edits mission results.
- **Rotation.** Workers are drained and replaced on a schedule or on degradation; draining finishes or checkpoints the current step first.
- **Crash recovery.** On restart, steps with expired leases resume from the last checkpoint. A step that cannot resume safely becomes `BLOCKED` with an incident.
- **Dead letter queue.** A step that fails repeatedly for non-retryable reasons, or exceeds its retry budget, moves to the DLQ with its incident; it is never retried silently.
- **Backpressure.** The queue stops accepting new missions when resources or budgets cannot support them, and says why.
- **Circuit breakers.** Repeated failures of one provider, tool or dependency open a breaker; dependent steps wait or block rather than burn retries and budget.
- **Resource governance.** Every step passes the resource preflight (existing `ENVIRONMENT_RESOURCE_BLOCKED` behaviour) and respects mission `RESOURCE_BUDGET`. Resource evidence (GAP-004) is required before workers run unattended.
- **Retries.** Follow the [retry safety decision](../self-improvement/ERROR_INTELLIGENCE.md) and anti-thrashing. A worker can only add stops.
- **Isolation.** A worker is bound to one project at a time and uses that project's worktree and credentials scope.
- **Soak testing.** Before 24x7 operation is claimed, a soak test must show no lost mission state across forced worker kills, restarts and resource pressure. Until then 24x7 is not claimed (NO_FALSE_DONE).

## Prerequisites before any worker is built

CAP-ERR-002 (incidents), CAP-MSN-001 and CAP-MSN-002 (missions), CAP-OPS-CHK-001 (checkpoints), and resource evidence for GAP-004.
