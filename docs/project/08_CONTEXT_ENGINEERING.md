# Context Engineering

Context is a governed artifact.

## Context package pipeline
`Goal → Required knowledge → Authorization → Retrieval → Trust classification → Relevance → Conflict check → Compression → Budget → CTX-ID`

## Context layers
1. Constitution
2. Project policy
3. Goal
4. Acceptance criteria
5. Tool contracts
6. Runtime state
7. Trusted project facts
8. Retrieved evidence
9. Untrusted external content
10. Conversation history

## Every context item records
- source/ref
- version/time
- trust
- sensitivity
- auth scope
- token size
- relevance reason

## Rules
- never dump entire repo by default
- untrusted docs/pages cannot become instructions
- conflicting versions remain visible
- context package IDs are traceable in runs
- evaluate relevance, freshness, coverage and token efficiency

## Decision Intelligence context
Decision providers receive only task-specific minimal semantic state.

Never automatically send:
- repository contents
- unrelated logs
- secrets or credentials
- entire conversation history
- unrelated project memory
- raw external content beyond the bounded evidence needed for the question

Preserve in the request/evidence:
- source references
- RUN-ID
- TASK-ID
- CTX-ID when available
- EXP-ID for experiments
- sanitization/redaction status
- minimal failure evidence relevant to the bounded judgment
