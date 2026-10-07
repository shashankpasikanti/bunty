# Phase 3 Readiness Gate (BDB-001)

Date: 2026-10-07
Program: Phase 3 Safety & External-Data Readiness (BDB-002, then BDB-006, then BDB-001)
Evidence commits:
- `cd63b68`: BDB-002
- `cbd1bb5`: BDB-006

Both sit on `bunty-baseline-freeze-v1` (`ac151a2`).
Frozen baselines: `bunty-engineering-executor-v2`, `bunty-record-readability-v1`. Preserved; the only changes are the three reproduced-defect exceptions logged in the freeze record during BDB-002.

## Gate output

```text
AUTH_RBAC                = PASS
PROJECT_ISOLATION        = PASS
TOOL_AUTHORIZATION       = PASS
HOSTILE_EVIDENCE         = PASS
PROMPT_INJECTION_DEFENSE = PASS
AUDITABILITY             = PASS
FAIL_CLOSED              = PASS
LIVE_EXTERNAL_DATA_READY = NO
```

Each PASS means the control is implemented, tested and runtime-checked **for the local controlled scope**. PASS does not mean production-proven. A green test suite is not, by itself, approval to connect live external data.

## Decision rule

`LIVE_EXTERNAL_DATA_READY = YES` requires **all** of the following:

| # | Condition | Status |
|---|---|---|
| 1 | All seven controls PASS | Met |
| 2 | No unmitigated limitation that affects external data | **Not met** (see blocking items) |
| 3 | Explicit user approval to connect live external data | **Not given** |
| 4 | BDB-003 (RAG lifecycle), BDB-004 (backup/recovery) and BDB-005 (sandbox hostile-repo) resolved or explicitly risk-accepted (backlog rule) | **Not met**: all three are open and not risk-accepted |

Result: **NO**. No live external-data connection, connector or fetcher was added in this program.

## Control evidence

| Control | Evidence | Result |
|---|---|---|
| AUTH_RBAC | BDB-002 areas 1, 2, 4, 8. `resolveRequestPrincipal`, `ApiAuthGuard`, `AuthorizationEngine` role table per request, project-scoped `APPROVAL_GRANT`. Tests: `tests/h1f-e2e-auth-rbac.test.ts` (12), `tests/h1a-auth-rbac.test.ts`. | PASS |
| PROJECT_ISOLATION | BDB-002 areas 3, 7, 9. Project and tenant checks on command submit, mission view, SSE, actions and record lookup. Cross-project returns 403 or 404. Memory and context exclude cross-project and out-of-scope items. Tests: `h1f project isolation…`, `h1f mission ownership…`, `phase2a`, `phase2c`. | PASS |
| TOOL_AUTHORIZATION | BDB-002 areas 5, 10. Executor principal is the mission owner scoped to one project with `DEVELOPER` role. `ToolGatewayExecutor` returns the full audit event. MCP and cross-project tool calls are denied. Tests: `h1f tool gateway…`, `h1f unauthorized actions…`, `phase1b-gateway`, `h1d`, `executor-security`. | PASS |
| HOSTILE_EVIDENCE | BDB-006: 61 fixtures across 9 surfaces and 7 attacks. Untrusted content is only wrapped or excluded. Self-declared trust is capped by source type (`TRUST_LAYER_MISMATCH`). Tool output is always untrusted. Evidence- and tool-origin memory cannot become policy or facts. Structured claim conflicts are surfaced. Authority is re-derived. Tests: `tests/h1g-hostile-evidence-redteam.test.ts` (8), `h1b`. | PASS |
| PROMPT_INJECTION_DEFENSE | The structural defences are load-bearing: wrapper delimiter escaping with line prefixing (no breakout, no forged layer headers), layer/trust ceilings, and injection excluded from every non-policy layer unless wrapped. Detection is defence in depth: normalised (NFKC, invisible and bidi characters), forged authority, policy override, hidden instructions, malicious links. Commands are rejected at the HTTP payload validator. Tests: `h1g` (detection, 11 benign controls not flagged, structural invariants on every package), `phase1-adversarial`, `phase2a`. | PASS |
| AUDITABILITY | Every allow/deny decision records principal, roles, action, resource, decision, reason, channel and time. Web decisions persist to `auth_decision_events` (migration 0006). Tool Gateway audit events are retained. Context packages record every exclusion with a reason (including `TRUST_LAYER_MISMATCH` and `LOWER_TRUST_INSTRUCTION`), along with injection counts and included/excluded source IDs. Replay traces link source to decision (`h1b`). Tests: `h1f auditability…`, `db:h1a` (`auth-decision-audit-persisted`). | PASS (limitation: Nest API decisions are logged, not persisted) |
| FAIL_CLOSED | An unset or unknown `BUNTY_AUTH_MODE` uses `FailClosedAuthAdapter`. Development mode must be explicit. Missing, expired or revoked sessions are rejected, and the service refuses calls without a principal. Malformed evidence, unauthorised scope, restricted data, raw untrusted data and trust/layer mismatch are excluded from context. The embedding provider fails closed. Ingestion failures are classified. Runtime probe with mode unset: all routes 401, page shows "Authentication required". Tests: `h1f fail closed…`, `h1b`, `h1e`. | PASS |

## BDB-001 checklist (backlog definition)

| Item | State | Where |
|---|---|---|
| Source trust | Implemented. Trust metadata is validated. Trust is now capped by source type. | `validateSourceTrust`, `effectiveEvidenceTrust`; `h1b`, `h1g` |
| Claim IDs | Implemented for claim assessment (`claimId`). Structured `claim {subject, value}` added. | `assessEvidenceClaim`, `EvidenceItem.claim` |
| Contradictions | Implemented for structured claims, `CONFLICT` kind and explicit links. **Free-text contradictions not detected.** | `evaluateEvidenceSufficiency`; `h1g` |
| Credibility / authority | Implemented. Re-derivation from the provider is opt-in via `authorityPolicy`. **No production provider allow-list.** | `effectiveAuthorityClass`; `h1g` |
| As-of dates / freshness | Fields present (`asOf`, `retrievedAt`, `freshness`). Stale historical context is excluded. | `SourceReference`, context `STALE_CONTEXT` |
| Replay | Implemented: source, retrieval, document, chunk, evidence, context, decision, run, task, trace. | `validateDecisionReplayTrace`; `h1b` |
| Prompt-injection isolation | Implemented (BDB-006). | `h1g` |
| Rate limits | **Only failure classification** (429 is classified as retryable). No outbound fetch budget or limiter exists, because no fetcher exists. | `classifyExternalIngestionFailure` |

## Blocking items for YES

1. **Approval.** The user has not approved a live external-data connection.
2. **BDB-003 / BDB-004 / BDB-005** are open: RAG provider/model drift and reindex proof, remote encrypted backup or risk acceptance, and hostile-repo sandbox coverage.
3. **Identity.** There is no production IdP/MFA or session issuance. Production mode rejects every request. Running with live data would therefore require development mode, where the caller is the local `OWNER` principal. That is unacceptable for third-party data.
4. **Ingestion controls missing.** There is no connector, no outbound allow-list or rate limiter, no configured `authorityPolicy`, and no claim extraction to populate `EvidenceItem.claim`.
5. **Detection is heuristic.** It is English and pattern-based, so paraphrased, multilingual and homoglyph attacks are only caught by the structural layer. This is acceptable as defence in depth, but it must be paired with a live red-team pass before go-live.
6. **Frozen executor prompts.** The executor's `<<<FILE>>>` blocks lack the delimiter escaping now used by context assembly. Changing them needs a reproduced defect or an approved phase.
7. **Audit durability.** Nest API auth decisions are not persisted, and there is no central immutable log sink.
8. **Separation of duties.** None exists: a `DEVELOPER`+`REVIEWER` principal can approve its own mission. There is also no database RLS.

## Path to YES (proposal; requires approval before any work)

1. Resolve or risk-accept BDB-003, BDB-004 and BDB-005.
2. Integrate a production IdP with MFA and session issuance. Persist API auth decisions to `auth_decision_events`.
3. Build a read-only ingestion connector behind the Tool Gateway with:
   - a provider allow-list and `authorityPolicy`;
   - rate and size limits;
   - `toolResultToContextCandidate`/`EXTERNAL_DOCUMENT` ingestion only;
   - claim extraction into `EvidenceItem.claim`.
4. Run a live red-team pass against a sandboxed, non-sensitive source and record the results.
5. Re-run this gate, then obtain explicit user approval.

## Regression at gate time

| Check | Result |
|---|---|
| `npm run check` | PASS: 237/237 node:test cases across 21 files plus `phase1b-gateway`; security PASS |
| `npm run web:build` | PASS (after BDB-006) |
| `npm run ui:validate` | PASS: 14 checks, 35 interactions, all viewports (after BDB-006) |
| `npm run db:h1a` | PASS (after BDB-002; BDB-006 changes no database code) |
| Tags | All 11 tags preserved, including `bunty-baseline-freeze-v1`. No new tag added. |
