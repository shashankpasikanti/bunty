# BUNTY MCP Operations

Status: Phase 2D baseline

## Required Flow

Agent/Model -> Tool Request -> BUNTY Tool Gateway -> Identity -> Policy -> Scope -> Schema Validation -> Approval if required -> MCP Adapter -> MCP Server -> Output Validation -> Audit -> BUNTY.

MCP servers cannot be invoked directly by the model.

## Registry Metadata

The Phase 2D registry supports:

- MCP ID
- name
- server version
- transport
- capabilities
- allowed tools
- risk class
- auth method metadata
- scope
- status
- health
- timeout
- approval policy
- data classification
- last verified timestamp
- configuration version
- BUNTY gateway tool ID

Raw credentials are not stored in registry metadata.

## Action Classes

MCP-backed tools use BUNTY action classes:

- `READ`
- `REVERSIBLE_WRITE`
- `EXTERNAL_COMMUNICATION`
- `PRIVILEGED`
- `FINANCIAL`
- `DESTRUCTIVE`
- `PHYSICAL`

External communication and high-impact actions require explicit approval.

## Failure Behavior

The Phase 2D tests cover:

- server unavailable
- timeout
- invalid schema
- malformed response
- unauthorized tool/scope
- unknown tool
- provider version mismatch
- missing secret
- approval required
- external write denied

All failures return safe denial and audit correlation IDs.

## Portability

MCP configuration metadata is portable with the repository and restored database/data. Secrets remain external. Cursor MCP configuration is development tooling, not BUNTY runtime truth.
