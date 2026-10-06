# MCP, Tool Gateway & Connectors

MCP is interoperability, not BUNTY memory or process state.

## BUNTY owns
identity, authz, context, durable state, task graph, approvals, policy and memory.

## Modern integration rule
Assume stateless/contextless protocol calls where possible.
Any state is explicit through IDs/handles and BUNTY storage.

## Tool Gateway
Every MCP/non-MCP tool passes:
Identity → Policy → Scope → Argument validation → Approval if needed → Execution → Response validation → Audit.

## Connector registry
CONN-ID, provider, read/write, data classes, permissions, auth, owner, risk class.

## Action classes
READ, REVERSIBLE_WRITE, EXTERNAL_COMMUNICATION, PRIVILEGED, FINANCIAL, DESTRUCTIVE, PHYSICAL.

## Trace
Propagate trace/run/task IDs through connector boundaries where supported.
# Phase 2D Update

MCP is treated as a controlled capability layer, not a direct model-to-provider path.

Required flow:

Agent/Model -> Tool Request -> BUNTY Tool Gateway -> Identity -> Policy -> Scope -> Schema Validation -> Approval if required -> MCP Adapter -> MCP Server -> Output Validation -> Audit -> BUNTY.

Phase 2D implements `packages/operations` MCP registry and gateway contracts with safety tests for unavailable servers, timeout, invalid schema, malformed response, unauthorized or unknown tools, version mismatch, missing secrets, approval requirements and external write denial.

Cursor MCP configuration is development tooling only and is not BUNTY runtime truth.
