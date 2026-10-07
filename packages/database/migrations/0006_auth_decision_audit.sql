-- BUNTY BDB-002 authorization decision audit.
-- audit_events requires a canonical runs(id) row, but HTTP/SSE/record authorization
-- decisions (including unauthenticated denials) often have no run. This table keeps
-- every allow/deny decision with principal, scope, resource and reason.

CREATE TABLE auth_decision_events (
  id text PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  channel text NOT NULL,
  principal_user_id text NOT NULL,
  session_id text,
  roles text[] NOT NULL,
  tenant_id text,
  project_id text,
  resource_kind text NOT NULL,
  resource_id text,
  action text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('ALLOW', 'DENY', 'REQUIRE_APPROVAL')),
  reason text NOT NULL,
  trace_id text
);

CREATE INDEX idx_auth_decision_scope ON auth_decision_events(tenant_id, project_id, principal_user_id, action, decision);
CREATE INDEX idx_auth_decision_time ON auth_decision_events(occurred_at);
