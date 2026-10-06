# MCP, Tools, Connectors & External Actions Standard

## Tool trust

External tool servers/connectors are dependencies and must be threat-modeled.

## Connector registry

Track:
- connector ID
- provider
- permissions
- auth type
- data accessed
- write capability
- owner
- status

## Actions

Classify:
- read
- reversible write
- external communication
- financial
- destructive
- privileged

## Approval

High-impact writes require explicit approval or an approved policy.

## Validation

Validate both tool arguments and returned data.

## MCP

Protocol compatibility must not bypass:
- authentication
- authorization
- data minimization
- approvals
- logging
