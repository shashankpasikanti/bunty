# BUNTY Current State

Date: 2026-10-06
Baseline: `105a9ee` / `bunty-controlled-foundation-baseline`

## Current Phase

Foundation hardening H1-A is implemented for authentication, authorization and RBAC at the backend/domain/tool boundary.

## Implemented

- Dedicated authoritative Git repository.
- Phase 1 core contracts/domain/security/observability/database migration baseline.
- Provider-neutral authentication adapter contract.
- Fail-closed production authentication default.
- Explicit development authentication adapter.
- Session creation, expiry, revocation and rotation model.
- Initial RBAC roles.
- Tenant/project/owner-aware authorization engine.
- Authenticated command submission boundary.
- Authenticated Tool Gateway boundary.
- Delegated agent authority model.
- H1-A database migration for identity/session/scope/audit structures.
- Negative tests for IDOR, privilege escalation and missing/forged authentication.

## Not Yet Implemented

- Production identity provider integration.
- NestJS HTTP middleware/guards.
- Checked-in `apps/*` API or UI routes.
- Command Center, Focus Mode and Ops Mode runtime APIs.
- Runtime RAG, memory and MCP integrations.
- PostgreSQL RLS runtime exercise.
- Browser CSRF token route tests.

## Maturity

Authentication/RBAC maturity: TESTED for current code boundaries; not PRODUCTION_PROVEN.

## Phase 3 Readiness

Not ready. H1-A stops at foundation hardening.
