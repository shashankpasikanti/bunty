# Evaluation Science & Benchmark Engineering

## Purpose

AI quality cannot be proven by a few manual examples.

---

## Eval hierarchy

### Unit-style AI eval
Single narrow capability.

### Workflow eval
Multi-step behavior.

### Regression eval
Known historical cases.

### Adversarial eval
Hostile/edge cases.

### Human eval
Subjective quality/judgment.

### Online eval
Production telemetry/A-B/canary where safe.

---

## Dataset construction

Maintain:
- eval_dataset_id
- version
- provenance
- representative distribution
- edge cases
- failure cases
- sensitive-data policy

Avoid training/eval contamination where relevant.

---

## Metrics

Depending on capability:
- exact match
- F1
- precision/recall
- ranking metrics
- groundedness
- citation correctness
- completion
- tool correctness
- safety violation
- latency
- cost

---

## Judge models

LLM-as-judge is useful but not absolute truth.

Controls:
- clear rubric
- multiple examples
- judge calibration
- human spot checks
- deterministic metrics where possible

---

## Promotion gate

New model/prompt/harness/retrieval configuration must beat or meet baseline on pre-defined thresholds before promotion.
