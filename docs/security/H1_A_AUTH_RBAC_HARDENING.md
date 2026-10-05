# H1-A Authentication, Authorization and RBAC Hardening

Status: IMPLEMENTED
Date: 2026-10-06
Baseline: commit `105a9ee`, tag `bunty-controlled-foundation-baseline`

## Scope

H1-A hardens the authoritative Phase 1 backend/domain boundary. It does not add Phase 3, voice, messaging, media, productivity skills, UI redesign, or Jev promotion.

## Current Auth Audit

Implemented before H1-A:
- Stable BUNTY ID helpers already supported `USR-`, `SES-`, `AGT-`, and `DEV-`.
- Tool Gateway enforced a static tool allowlist, action class matching, scope allowlist, forbidden scope list, and approval-required flag.
- PostgreSQL migration `0001_phase1_core.sql` defined goals, runs, tasks, context packages, approvals, evidence, audit events and process events.

Only architecture or fixture before H1-A:
- No checked-in `apps/*` API or UI routes existed in the authoritative repository.
- No NestJS middleware or guards existed in the authoritative repository.
- No session/auth implementation existed.
- No resource-level authorization existed for context, memory, RAG, evidence, tools, MCP, Command Center, Focus Mode or Ops Mode.
- RAG, memory, MCP, Command Center, Focus Mode and Ops Mode were not implemented runtime surfaces in the authoritative baseline.

## Identity Model

Authoritative identity is represented by authenticated backend context, not frontend-supplied fields.

Identity types:
- USER: `USR-`
- SERVICE: `SVC-`
- AGENT: `AGT-`
- DEVICE: `DEV-`
- SESSION: `SES-`
- Tenant/org scope: `ORG-`
- Project scope: `PRJ-`

Frontend request fields such as `userId` or `role` are rejected by the command boundary.

## Authentication Boundary

The authentication boundary is provider-neutral:
- `AuthAdapter` is the interface for future OIDC, OAuth2, enterprise SSO and local development adapters.
- `SessionAuthAdapter` validates backend session tokens against a session store.
- `FailClosedAuthAdapter` denies production requests when no real production adapter is configured.
- `DevelopmentAuthAdapter` is available only when explicitly selected with development mode and an explicit synthetic principal.

Production behavior fails closed.

## Session Model

Implemented session controls:
- Session IDs use `SES-` BUNTY IDs.
- Session tokens are generated server-side.
- Sessions expire.
- Sessions can be revoked.
- Sessions can be rotated; the old token is revoked.
- Cookie policy is declared as `__Host-bunty_session`, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`.
- Session authentication never reads identity from frontend identity fields.

CSRF note: no checked-in browser API surface currently exists. The session cookie policy is ready for same-site cookie use; route-level CSRF token enforcement must be added when browser mutation routes are introduced.

## RBAC Model

Initial roles:
- SYSTEM_ADMIN
- OWNER
- OPERATOR
- DEVELOPER
- REVIEWER
- USER
- READ_ONLY

Authorization also checks:
- tenant/org
- project
- owner user
- resource kind
- action
- tool action risk
- delegated agent scope
- approval requirement

RBAC alone is not treated as sufficient.

## Authorization Contract

Protected requests resolve:
- authenticated principal
- role set
- tenant/org scope
- project scope
- resource scope
- requested action
- optional delegated agent
- optional tool action class

The decision is one of:
- ALLOW
- DENY
- REQUIRE_APPROVAL

Missing identity, tenant mismatch, project mismatch, owner mismatch, wrong role, expired delegation and high-risk action classes fail closed.

## Resource Protection

Implemented enforcement in the current backend/domain boundary:
- Command submission requires authenticated principal context.
- Goals, runs, tasks, context packages, approvals and evidence now carry tenant/project/owner scope.
- Tool Gateway requires authenticated principal context and resource scope.
- MCP execution has an authorization action and is denied unless role and scope allow it.
- Memory, RAG, sources, documents, chunks, artifacts, backups, health and approvals have authorization actions and tests covering negative access patterns.

Not runtime implemented in this repository yet:
- API routes
- NestJS guards/middleware
- Command Center API
- Focus Mode/Ops Mode UI data APIs
- RAG retrieval engine
- Memory store
- MCP server runtime

## Database Defense

Migration `0002_h1a_auth_rbac.sql` adds:
- identities
- identity roles
- sessions
- delegated agent authority
- tenant/project/owner columns for current Phase 1 resources
- authorization audit fields
- scope indexes

RLS status: RLS-ready schema exists, but RLS is not claimed as runtime-enforced because no PostgreSQL integration test harness exists in this authoritative baseline.

## Tool Gateway

Tool execution carries:
- authenticated principal
- project and tenant scope
- mission/run ID in tool input
- requested action class
- optional delegated agent authority

The Tool Gateway does not trust free-form LLM identity. Missing principal denies execution.

## Agent Authority

Agents are not users. Delegated agent authority records:
- principal user
- delegated agent
- mission/run
- allowed actions
- expiry

Expired, mismatched or out-of-scope delegation denies execution. No autonomous privilege expansion is allowed.

## UI Redaction

`redactResourceForPrincipal` provides a backend redaction helper for future UI/API shaping. Since no authoritative UI app or API routes exist, H1-A does not claim route-level Command Center, Focus Mode or Ops Mode validation.

## Negative Tests

The Phase 1 regression suite covers:
- unauthenticated command submission
- forged frontend user ID and role
- missing tool principal
- expired sessions
- revoked sessions
- rotated sessions
- cross-user memory access
- cross-project RAG/source-like access
- cross-tenant approval access
- unauthorized Tool Gateway call
- MCP privileged execution requiring approval
- role-based privilege escalation denial

## Observability and Audit

Authorization decisions emit safe structured audit fields:
- principal
- roles
- resource
- action
- decision
- reason
- tenant
- project
- trace correlation

Tokens, passwords and session secrets are not logged by the authorization code.

## Performance

The in-process authorization engine performs constant-time role/scope checks over the principal's already-authenticated context. It does not perform uncontrolled repeated database lookups. No external DB latency is introduced by H1-A runtime code.

Measured baseline on 2026-10-06: 10,000 authorization decisions completed in 12.419 ms, or 1.242 microseconds per decision.

## Maturity

H1-A status is IMPLEMENTED and TESTED for the checked-in backend/domain/tool boundary.

It is not PRODUCTION_PROVEN because no production identity provider, deployed API middleware, live PostgreSQL RLS exercise, browser CSRF route test, RAG runtime, memory runtime or MCP runtime exists in this authoritative repository.
