# Multi-Tenancy, Authorization & Isolation Standard

Use when a system serves multiple organizations/workspaces.

## Tenant boundaries

Every tenant-owned entity must carry tenant/workspace scope.

## Authorization

Enforce server-side.

Never rely on:
- UI hiding
- client-supplied tenant ID
- vector similarity
- prompt instructions

## Isolation layers

- application
- database
- cache
- object storage
- vector index
- logs
- background jobs

## Testing

Create cross-tenant negative tests.
