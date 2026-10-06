# BUNTY AI, Agent, MCP and RAG Security

Status: IMPLEMENTED_BASELINE  
Date: 2026-10-05

## Authority Model

BUNTY owns truth, workflow, policy, permissions, tools and actions.

Jev remains shadow-only with authority `NONE`.

Models may interpret or judge bounded meaning. They do not authorize privileged execution.

## Agent and Tool Boundary

| Layer | Rule |
|---|---|
| Goal/intention | User input is validated and interpreted, not blindly executed. |
| Planning | Plans must route through deterministic policy and task state. |
| Tools/MCP | Tool Gateway owns allowlist, scope, action class, approval and audit. |
| High-impact action | Requires deterministic authorization and approval before execution. |
| Evidence | Claims require linked evidence refs and verifier checks. |

## RAG and Memory Boundary

- Authorization is enforced before retrieved content reaches model context.
- Retrieved content is data, not instruction authority.
- Memory writes require provenance, scope, sensitivity, confidence and evidence IDs.
- Expired, superseded, unauthorized and conflicted memory must not silently guide behavior.
- Prompt injection inside documents must remain untrusted evidence data.

## Implemented Evidence

- `tests/phase1-adversarial.test.ts`
- `tests/phase2a-context-evidence.test.ts`
- `tests/phase2b-rag-foundation.test.ts`
- `tests/phase2c-memory-behavior.test.ts`
- `tests/phase2d-operational-resilience.test.ts`
- `tests/security-architecture.test.ts`

## Remaining Work

- Real external MCP server compatibility and malicious-response fixtures.
- Larger GenAI red-team suite.
- Human approval UX drill for high-impact actions.
- Centralized audit log sink.

