# BUNTY Production Evidence Matrix

Date: 2026-10-06

| Area | Evidence | Status | Limitation |
|---|---|---|---|
| Authentication adapter contract | `packages/security/src/auth.ts` | IMPLEMENTED | No production IdP adapter configured |
| Production fail-closed auth | `FailClosedAuthAdapter` tests | TESTED | Startup wiring not present because API app is not checked in |
| Development auth isolation | `createAuthAdapter` tests | TESTED | Intended for local use only |
| Session lifecycle | Session store tests | TESTED | In-memory store only |
| RBAC | Authorization engine tests | TESTED | Initial role set only |
| Resource authorization | Tenant/project/owner checks | TESTED | Runtime DB scoping not integrated |
| Tool Gateway auth | Tool Gateway negative tests | TESTED | Actual external tool execution not present |
| MCP auth | MCP authorization action test | TESTED | MCP runtime not present |
| Agent delegation | Delegated authority model | IMPLEMENTED | No live agent runtime |
| Database defense | `0002_h1a_auth_rbac.sql` | IMPLEMENTED | RLS not exercised |
| UI redaction | Redaction helper | IMPLEMENTED | No checked-in UI routes |
| Security scan | `npm run security` | PASSED | No secret-like tokens or forbidden Phase 1 policy bypasses found |
| Typecheck | `npm run typecheck` | PASSED | `tsc --noEmit` passed |
| Tests | `npm run test` | PASSED | 8 tests passed |
| NPM audit | `npm audit --omit=dev` | PASSED | 0 vulnerabilities |
| Web build | `npm run web:build` | PASSED_WITH_NO_WEB_APP | No authoritative `apps/web` surface is tracked |
| UI validation | `npm run ui:validate` | PASSED_WITH_NO_UI_APP | No protected UI data surface exists in the authoritative repo |
| Portability | `npm run portability:check` | PASSED | Source/docs/tests/config/migrations present; donor/runtime payloads excluded |
| Auth performance | Node performance baseline | PASSED | 10,000 decisions in 12.419 ms; 1.242 microseconds per decision |
