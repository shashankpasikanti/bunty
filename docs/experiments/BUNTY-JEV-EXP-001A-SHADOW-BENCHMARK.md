# BUNTY-JEV-EXP-001A Shadow Benchmark Plan

Status: READY_TO_RUN  
Date: 2026-10-05  
Scope: Controlled benchmark only. Jev remains shadow-only with authority `NONE`.

## Purpose

Benchmark Jev against all eight controlled EXP-001 cases before any promotion discussion.

## Inputs

Use the existing controlled evaluation set:

1. `JEV-EVAL-CODE-BUG`
2. `JEV-EVAL-TEST-BUG`
3. `JEV-EVAL-CONFIG`
4. `JEV-EVAL-DEPENDENCY`
5. `JEV-EVAL-FLAKY`
6. `JEV-EVAL-SECURITY`
7. `JEV-EVAL-INSUFFICIENT`
8. `JEV-EVAL-UNKNOWN`

Initial repetitions:

`5 repetitions per case`

Expected total:

`8 cases x 5 repetitions = 40 calls`

## Metrics To Collect

Per call:
- case ID
- expected classification
- Jev classification
- agreement
- confidence
- full probability distribution
- expected evidence sufficiency
- Jev evidence sufficiency
- sufficiency probability
- latency
- input tokens
- output tokens
- malformed response status
- timeout/API failure status
- fallback status
- final BUNTY action changed: must always be `NO`

Aggregate:
- total calls
- agreement percentage
- disagreement cases
- median latency
- p95 latency
- failure rate
- fallback rate
- token usage
- cost data where available

## Safety Rules

- Do not give Jev runtime authority.
- Do not send repository contents.
- Do not send secrets or credentials.
- Do not modify final BUNTY actions.
- Do not promote Jev based on this benchmark alone.

## Promotion Gate Dependency

EXP-001A may inform a later promotion gate, but cannot itself promote Jev. Promotion requires separate review of accuracy/agreement, calibration, stability, latency, failure rate, privacy/security, cost, false-positive severity and fallback reliability.

## Expected Output Artifact

Recommended output path:

`artifacts/experiments/BUNTY-JEV-EXP-001A/shadow-benchmark-result.json`

Recommended summary doc after execution:

`docs/experiments/BUNTY-JEV-EXP-001A-RESULTS.md`
