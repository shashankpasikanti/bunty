# MCP and Tool Gateway Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Principle

MCP is interoperability. It is not BUNTY's memory, authorization architecture, context engine, process engine, or durable state store.

## Tool Gateway Responsibilities

All MCP and non-MCP tools pass through:

```text
Identity
-> Policy
-> Scope
-> Tool Allowlist
-> Argument Validation
-> Budget/Rate Limit
-> Approval if Required
-> Execution
-> Response Validation
-> Audit
-> Evidence/Observation Capture
```

## Connector Registry

Each connector must define:
- connector_id
- provider
- read/write capabilities
- auth mechanism
- requested scopes
- sensitive data classes
- owner
- risk class
- approval requirements
- audit requirements
- status

## Action Classes

- READ
- REVERSIBLE_WRITE
- EXTERNAL_COMMUNICATION
- PRIVILEGED
- FINANCIAL
- DESTRUCTIVE
- PHYSICAL

Phase 1 may support READ and sandbox-scoped REVERSIBLE_WRITE. Higher classes require explicit approval policy and likely remain blocked.

## Stateless Design

Assume MCP calls are stateless/contextless. Any state needed across calls must be explicit through IDs, handles, or BUNTY storage.

## Threat Controls

- Treat external tool servers as third-party dependencies.
- Validate tool descriptions and outputs as untrusted.
- Never forward unrelated credentials.
- Scope credentials per connector/tool.
- Propagate trace/run/task IDs where supported.
- Require allowlisting for privileged servers.

## Phase 1 Gate

Phase 1 is blocked until the first tool allowlist and sandbox command policy are owner-reviewed.

