-- BUNTY H1-A authentication, authorization and RBAC hardening.
-- PostgreSQL remains authoritative. This migration adds tenant/project/owner
-- scope required for backend authorization and RLS readiness.

CREATE TABLE identities (
  id text PRIMARY KEY,
  identity_type text NOT NULL CHECK (identity_type IN ('USER', 'SERVICE', 'AGENT', 'DEVICE')),
  tenant_id text NOT NULL,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz
);

CREATE TABLE identity_roles (
  identity_id text NOT NULL REFERENCES identities(id),
  tenant_id text NOT NULL,
  project_id text,
  role text NOT NULL CHECK (
    role IN ('SYSTEM_ADMIN', 'OWNER', 'OPERATOR', 'DEVELOPER', 'REVIEWER', 'USER', 'READ_ONLY')
  ),
  PRIMARY KEY (identity_id, tenant_id, project_id, role)
);

CREATE TABLE sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES identities(id),
  device_id text REFERENCES identities(id),
  tenant_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  rotated_from_session_id text REFERENCES sessions(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE delegated_agent_authority (
  id text PRIMARY KEY,
  principal_user_id text NOT NULL REFERENCES identities(id),
  agent_id text NOT NULL REFERENCES identities(id),
  mission_run_id text NOT NULL,
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  allowed_actions text[] NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

ALTER TABLE goals
  ADD COLUMN tenant_id text NOT NULL DEFAULT 'ORG-UNMIGRATED',
  ADD COLUMN project_id text NOT NULL DEFAULT 'PRJ-UNMIGRATED',
  ADD COLUMN owner_user_id text NOT NULL DEFAULT 'USR-UNMIGRATED';

ALTER TABLE runs
  ADD COLUMN tenant_id text NOT NULL DEFAULT 'ORG-UNMIGRATED',
  ADD COLUMN project_id text NOT NULL DEFAULT 'PRJ-UNMIGRATED',
  ADD COLUMN owner_user_id text NOT NULL DEFAULT 'USR-UNMIGRATED';

ALTER TABLE tasks
  ADD COLUMN tenant_id text NOT NULL DEFAULT 'ORG-UNMIGRATED',
  ADD COLUMN project_id text NOT NULL DEFAULT 'PRJ-UNMIGRATED';

ALTER TABLE context_packages
  ADD COLUMN tenant_id text NOT NULL DEFAULT 'ORG-UNMIGRATED',
  ADD COLUMN project_id text NOT NULL DEFAULT 'PRJ-UNMIGRATED',
  ADD COLUMN owner_user_id text NOT NULL DEFAULT 'USR-UNMIGRATED';

ALTER TABLE approvals
  ADD COLUMN tenant_id text NOT NULL DEFAULT 'ORG-UNMIGRATED',
  ADD COLUMN project_id text NOT NULL DEFAULT 'PRJ-UNMIGRATED';

ALTER TABLE evidence
  ADD COLUMN tenant_id text NOT NULL DEFAULT 'ORG-UNMIGRATED',
  ADD COLUMN project_id text NOT NULL DEFAULT 'PRJ-UNMIGRATED',
  ADD COLUMN owner_user_id text NOT NULL DEFAULT 'USR-UNMIGRATED';

ALTER TABLE audit_events
  ADD COLUMN principal_user_id text,
  ADD COLUMN tenant_id text,
  ADD COLUMN project_id text,
  ADD COLUMN resource_kind text,
  ADD COLUMN resource_id text,
  ADD COLUMN action text,
  ADD COLUMN decision text CHECK (decision IN ('ALLOW', 'DENY', 'REQUIRE_APPROVAL')),
  ADD COLUMN reason text;

CREATE INDEX idx_goals_scope ON goals(tenant_id, project_id, owner_user_id);
CREATE INDEX idx_runs_scope ON runs(tenant_id, project_id, owner_user_id);
CREATE INDEX idx_tasks_scope ON tasks(tenant_id, project_id);
CREATE INDEX idx_context_scope ON context_packages(tenant_id, project_id, owner_user_id);
CREATE INDEX idx_evidence_scope ON evidence(tenant_id, project_id, owner_user_id);
CREATE INDEX idx_sessions_active ON sessions(user_id, tenant_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX idx_delegated_agent_scope ON delegated_agent_authority(tenant_id, project_id, mission_run_id, agent_id);
CREATE INDEX idx_audit_auth_decisions ON audit_events(tenant_id, project_id, principal_user_id, action, decision);

-- RLS policy installation is intentionally left to deployment migration context
-- after application roles are created. H1-A code enforces backend authorization
-- in-process and records this migration as the RLS-ready schema boundary.
