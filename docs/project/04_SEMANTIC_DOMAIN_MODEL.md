# Semantic & Domain Model

BUNTY must share one meaning model across UI, DB, agents, events and APIs.

## Core entities
- User
- Device
- Session
- Project
- Goal
- Task
- Run
- Agent
- Skill
- Tool
- Connector
- Model
- ContextPackage
- Memory
- Source
- Evidence
- Finding
- Decision
- DecisionProvider
- DecisionRequest
- DecisionJudgment
- DecisionEvaluation
- DecisionPolicy
- Approval
- Experiment
- Technology
- Process
- ProcessCase
- Event
- Artifact
- Error
- Trace

## Semantic rules
- `COMPLETED` means acceptance criteria verified, not "agent said done".
- `APPROVED` means approval record exists and is valid for the action scope.
- `EVIDENCE` is a traceable source/test/artifact supporting a claim.
- `OBSERVATION` is not automatically a confirmed fact.
- `MEMORY` must state source, confidence, sensitivity and retention.
- `DECISION_JUDGMENT` is advisory unless BUNTY policy explicitly grants authority through a separate promotion gate.
- `DECISION_POLICY` is deterministic BUNTY code and may use semantic judgments as inputs, not as commands.
- `JEV_JUDGMENT` can classify meaning but cannot define truth, task state, tool permission or final action.

## State example
Goal:
`CREATED → CONTEXT_READY → PLANNED → AUTHORIZED → RUNNING → VERIFYING → PASSED | NEEDS_REPAIR | NEEDS_HUMAN | FAILED → CLOSED`

Illegal transitions must fail.

## Decision Intelligence concepts
- `DecisionProvider`: a deterministic rule engine, Jev, LLM judge or future provider that can answer a bounded judgment request.
- `DecisionRequest`: minimal sanitized state plus typed questions, source refs, RUN-ID, TASK-ID, CTX-ID and EXP-ID where applicable.
- `DecisionJudgment`: typed result with probabilities/confidence, model/provider metadata, latency and usage.
- `DecisionEvaluation`: comparison between expected outcome, existing BUNTY outcome and provider judgment.
- `DecisionPolicy`: deterministic arbitration and fallback logic owned by BUNTY.

These concepts do not require database tables by default. Persist only experiment evidence, governance records, telemetry and operational decisions needed for audit or runtime use.
