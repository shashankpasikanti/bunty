# BUNTY-JEV-EXP-001B Real Failure Shadow Design

Status: DESIGN_ONLY  
Date: 2026-10-05  
Scope: Sanitized real failure evidence from BUNTY's proven Phase-1 engineering loop. Jev remains shadow-only.

## Purpose

Evaluate whether Jev's bounded semantic judgments are useful on real BUNTY failure evidence while preserving the existing BUNTY action path.

## Evidence Sources

Potential sanitized evidence classes:
- real Playwright failure
- test failure
- build failure
- configuration failure
- dependency failure
- Tool Gateway/policy denial
- flaky/transient failure

## Input Contract

Every request must include only minimal semantic state:
- RUN-ID
- TASK-ID
- EXP-ID
- command name or task title
- exit code where available
- bounded log tail
- failed assertion text
- policy denial reason
- dependency/config key names when relevant
- sanitization status
- source/evidence references

Never include:
- API keys
- credentials
- complete repository source
- complete logs
- unrelated conversation history
- unrelated project memory
- personal information not required for the judgment

## Jev Judgments

Use the same EXP-001 judgments:
- failure classification with TypeSafe `Choice`
- evidence sufficiency with TypeSafe `Noul`

## Authority

`Authority = NONE`

Actual BUNTY action must remain unchanged. Jev output is recorded only as shadow telemetry/evidence.

## Fallback

Fallback to existing BUNTY behavior on:
- disabled provider
- missing key
- timeout
- API failure
- malformed response
- low confidence
- insufficient evidence

## Metrics

Collect:
- Jev classification
- confidence
- probability distribution
- evidence sufficiency probability
- latency
- input/output tokens
- cost if returned
- fallback status
- whether Jev agreed with later verified cause when known
- whether BUNTY action would have changed if Jev had authority, for analysis only

## Required Gate Before Execution

Before running EXP-001B, complete or explicitly defer EXP-001A benchmark results. Do not grant authority in EXP-001B.
