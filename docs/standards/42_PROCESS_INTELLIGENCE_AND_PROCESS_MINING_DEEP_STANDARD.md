# Process Intelligence & Process Mining — Deep Standard

## Definition

Process Intelligence combines event data, workflow knowledge and analysis to understand how work actually happens and how it should improve.

It is not just dashboards.

---

## 1. Event foundation

Every process event should contain:

```yaml
event_id:
case_id:
process_id:
activity_id:
activity_name:
actor_type:
actor_id:
timestamp:
duration:
status:
input_refs:
output_refs:
cost:
human_effort:
system:
trace_id:
```

---

## 2. Core analyses

- process discovery
- conformance checking
- bottleneck analysis
- variant analysis
- rework loops
- waiting time
- handoff analysis
- exception frequency
- automation opportunity analysis
- root-cause analysis
- SLA/SLO breach analysis

---

## 3. Process discovery

Observed event logs create an “as-is” process.

Compare with designed “to-be” workflow.

Differences must be visible.

---

## 4. Conformance

Ask:
- Are required approvals being skipped?
- Are users bypassing intended steps?
- Are agents taking unexpected paths?
- Are retries creating loops?

---

## 5. Automation score

Potential score dimensions:
- frequency
- human minutes
- determinism
- reversibility
- testability
- risk
- exception rate
- economic value

---

## 6. Process improvement loop

```text
Observe
→ Discover
→ Measure
→ Diagnose
→ Hypothesize
→ Simulate/Test
→ Approve
→ Change
→ Measure again
```

---

## 7. AI process intelligence

For agentic systems also track:
- model
- prompt/harness version
- tool path
- retries
- agent handoffs
- human overrides
- false success
- cost per case

This enables improvement of the AI operating process itself.
