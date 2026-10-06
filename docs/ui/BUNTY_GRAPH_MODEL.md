# BUNTY Graph Model

Status: Phase 2E V1

## Node Types

- `GOAL`
- `LANGUAGE`
- `INTENT`
- `MEMORY`
- `RAG`
- `CONTEXT`
- `EVIDENCE`
- `DECISION`
- `JEV`
- `TOOL`
- `MCP`
- `APPROVAL`
- `QA`
- `VERIFIER`
- `RESULT`

Only existing nodes from the read model should render.

## Relationship Rule

Relationships must come from BUNTY IDs and references. The Phase 2E read model builds a deterministic trace chain from current run data and supporting Phase 2 modules.

## Inspector Rule

Each node owns a field list appropriate to its type. Missing real runtime values must be represented as `EMPTY`, `NOT_AVAILABLE`, `NOT_CONFIGURED`, `DISABLED` or `NOT_STARTED`.

## Jev Rule

Jev nodes must show:

- mode: `SHADOW`
- authority: `NONE`
- effect on action: `NONE`

No promotion controls exist in Phase 2E.
