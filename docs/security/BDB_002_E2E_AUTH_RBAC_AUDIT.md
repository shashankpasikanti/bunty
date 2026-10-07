# BDB-002 End-to-End Auth/RBAC Audit

Date: 2026-10-07
Baseline: `bunty-baseline-freeze-v1` (`ac151a2`)
Scope: authentication, authorization and audit across Web routes, SSE, record pages, Nest API, mission actions, executor input and Tool Gateway.
Out of scope: production IdP/MFA, session issuance UI, database RLS. Production mode authenticates only sessions present in the server session store; with no IdP integration, production mode fails closed for every request.

## Summary

Before BDB-002 the authorization engine and Tool Gateway were correct in isolation, but no HTTP route, SSE stream or record page authenticated the caller. Every request ran as `USR-DEVELOPMENT`, the mission principal's project scope was built from the client-supplied `projectId`, and allow/deny decisions were never persisted.

BDB-002 reuses the existing `AuthAdapter`, `SessionAuthAdapter`, `FailClosedAuthAdapter`, `AuthorizationEngine` and `ToolGateway`. No new auth framework was added.

## Defects reproduced against the frozen baseline

Reproduced with a scratch script against `dist/` built from `ac151a2` before any change:

```text
DEFECT project-scope-from-client :: resolveMissionPrincipal scope=PRJ-ANYCLIENTVALUE
DEFECT submit-ignores-caller-principal :: owner=USR-DEVELOPMENT tenant=ORG-DEVELOPMENT
DEFECT lookupRecord-ignores-principal :: returned=DENIED
DEFECT api-drops-forged-identity :: allowed=true
DEFECT fail-closed-adapter-unused-by-routes :: adapter exists (fail-closed) but no route calls it; routes use createDevelopmentPrincipal()
DEFECT gateway-audit-event-discarded :: ToolGatewayExecutor keeps only authDecision
```

## Changes

| Change | Files |
|---|---|
| Request authentication: `resolveRequestPrincipal` reads `Authorization: Bearer` or the `__Host-bunty_session` / `bunty_session` cookie. `BUNTY_AUTH_MODE` unset or unknown uses `FailClosedAuthAdapter`; `development` must be explicit | `packages/security/src/request-auth.ts` |
| Auth decision audit: `AuthAuditSink`, `InMemoryAuthAuditSink`, `AuthDecisionRecord` (`AUD-` IDs), `unauthenticatedAuditEvent` | `packages/security/src/auth-audit.ts` |
| Persisted audit: migration `0006_auth_decision_audit.sql` (`auth_decision_events`), `MissionRepository.recordAuthDecision` / `authDecisions` | `packages/database/migrations`, `packages/database/src/mission-repository.ts` |
| Tool Gateway keeps the full `auditEvent` | `packages/security/src/tool-gateway-executor.ts` |
| Client identity fields (`userId`, `role`, `roles`, `principal`, `tenantId`, `sessionId`) rejected by the API payload validator | `packages/security/src/http-security.ts` |
| Shared HTTP policy: authenticate, mission view (tenant + project + owner, or project-scoped reviewer of a pending approval), approval grant (project-scoped `APPROVAL_GRANT`), cancel (owner `RUN_WRITE`), per-requester record read, latest accessible mission | `packages/ui/src/mission-http.ts` |
| Executor input acts as the mission owner, scoped to the single mission project with `DEVELOPER` role | `packages/ui/src/mission-persistence.ts` |
| Web routes, SSE and pages use the shared policy; `readLatestMission` (unfiltered) removed | `apps/web/app/api/**`, `apps/web/app/page.tsx`, `apps/web/app/ops/ops-page.tsx`, `apps/web/app/auth-required.tsx` |
| Nest API global guard; service fails closed without a principal | `apps/api/src/auth.guard.ts`, `app.module.ts`, `app.controller.ts`, `app.service.ts` |
| Reproduced-defect fixes in frozen files (logged in the freeze record) | `packages/ui/src/mission-control.ts`, `apps/web/app/record-detail.tsx` |
| `ui:validate` sets `BUNTY_AUTH_MODE=development`; `.env.example` documents the setting | `scripts/phase2e-ui-validation.mjs`, `.env.example` |

The local development principal is `USR-DEVELOPMENT` in `ORG-DEVELOPMENT` with roles `OWNER`, `DEVELOPER`, `REVIEWER`, scoped to the registered projects. It is used only when `BUNTY_AUTH_MODE=development`.

## Area results

| # | Area | Implementation | Proving tests | Result |
|---|---|---|---|---|
| 1 | Authentication boundaries | `resolveRequestPrincipal`, `authenticateRequest`, `ApiAuthGuard` | `h1f auth boundary…`, `h1f fail closed…`; runtime probe below | PASS |
| 2 | User/session identity | Mission contract owner and session come from the authenticated principal | `h1f user/session identity…` | PASS |
| 3 | Project/workspace isolation | `AuthorizationEngine` project check on `COMMAND_SUBMIT` and mission resources; `BuntyCore` command check | `h1f project isolation…` | PASS |
| 4 | Role and permission enforcement | `actionRoles` applied per request, including record reads | `h1f role enforcement…`, `h1f approval authority…` | PASS |
| 5 | Tool Gateway authorization | Executor principal = owner scoped to mission project; `ToolGatewayExecutor` returns `auditEvent` | `h1f tool gateway…`, existing `h1a`, `executor-security`, `phase1-adversarial` | PASS |
| 6 | File/data access authorization | `handleRecordLookup` + `authorizeRecordRead`; `lookupRecord` honours principal; system read model fails closed for other tenants | `h1f data access…` | PASS |
| 7 | Mission ownership | `authorizeMissionView` on read, SSE, actions and record lookup | `h1f mission ownership…` | PASS |
| 8 | Approval authority | Project-scoped `APPROVAL_GRANT`; `decidedBy` is the authenticated reviewer | `h1f approval authority…`, existing `phase2e` approval tests | PASS |
| 9 | Cross-project access denial | Other-project reviewer and other-tenant owner get 404; cross-project command 403 | `h1f project isolation…`, `h1f mission ownership…`, `h1f approval authority…` | PASS |
| 10 | Unauthorized tool/action denial | Unknown actions, forged approval IDs and client identity in actions rejected without state change; MCP and cross-project tool calls denied | `h1f unauthorized actions…`, `h1f tool gateway…` | PASS |
| 11 | Fail-closed behaviour | Unset/unknown mode, development mode without principal, missing/invalid/expired/revoked session, Nest guard, service without principal | `h1f auth boundary…`, `h1f fail closed…`; runtime probe | PASS |
| 12 | Audit evidence for allow/deny | Every decision recorded with principal, roles, action, resource, decision, reason, channel and time; persisted to `auth_decision_events` | `h1f auditability…`; `db:h1a` `auth-decision-audit-persisted` | PASS |

## Runtime evidence

`next start` on the production build with `BUNTY_AUTH_MODE` unset:

```text
POST /api/commands -> 401
POST /api/missions/RUN-ANY00000000001/actions -> 401
GET /api/missions/RUN-ANY00000000001/events -> 401
GET /api/records/GOAL-ANY0000000001 -> 401
GET / -> 200 authRequired=True
[bunty] auth DENY HTTP_WEB COMMAND_SUBMIT COMMAND:- by ANONYMOUS: Authentication failed: No production authentication adapter configured.
[bunty] auth DENY MISSION_ACTION RUN_WRITE RUN:RUN-ANY00000000001 by ANONYMOUS: ...
[bunty] auth DENY SSE RUN_READ RUN:RUN-ANY00000000001 by ANONYMOUS: ...
```

## Regression

| Check | Result |
|---|---|
| `npm run check` | PASS: 229/229 node:test cases across 20 files plus `phase1b-gateway`; security PASS |
| `npm run web:build` | PASS |
| `npm run ui:validate` (explicit development mode) | PASS: golden flow, approvals, action rejections, 35 Ops interactions, 47 links, all viewports |
| `npm run db:h1a` | PASS: migrations 0001-0006, auth decisions persisted and read back |

## Known limitations

- No production IdP/MFA or session issuance. Production mode is fail-closed for every request until a real adapter is configured.
- Nest API decisions are kept in memory and logged; only the web runtime persists decisions to `auth_decision_events`.
- Executor `tools.ts` mints its own delegated authority, so the delegation check adds no restriction beyond the executor principal. Not exploitable now that the executor principal is the owner scoped to one project with `DEVELOPER` role; a database-backed delegation remains future work.
- Records stored on a mission keep the authorization flags computed when they were built; access is re-evaluated per request, but stored owner fields for executor-generated records may show `USR-DEVELOPMENT`.
- No separation of duties: a principal holding both `DEVELOPER` and `REVIEWER` can approve its own mission.
- Database RLS is not installed.
