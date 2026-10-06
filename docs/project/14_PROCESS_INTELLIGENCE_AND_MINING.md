# Process Intelligence & Process Mining

BUNTY must learn how work actually happens.

## Event model
EVT-ID, CASE-ID, PROC-ID, activity, actor, start/end, status, input/output refs, cost, human effort, system and TRACE-ID.

## First phase
Emit process events from day one.

## Later analysis
- process discovery
- variants
- bottlenecks
- rework loops
- waiting
- handoffs
- conformance
- exception analysis
- automation opportunity scoring

## AI-specific PI
Track model, prompt/harness version, agent path, tool path, retries, human overrides, false successes and cost per case.

Improvement loop:
Observe → Diagnose → Hypothesis → Experiment → Approve → Change → Measure.

## Decision Intelligence boundary
Decision Intelligence may classify or judge process observations, but process state remains owned by BUNTY's process engine.

Example:

```text
Process Engine:
TASK FAILED

Jev:
Likely CODE_BUG, confidence 0.92

BUNTY Policy:
decides whether to retry, repair, stop or escalate
```

Jev observations are telemetry/evidence inputs, not authoritative process transitions.
