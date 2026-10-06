-- BUNTY Phase 2C Memory + Behavioral Intelligence foundation schema.

CREATE TABLE memory_records (
  id text PRIMARY KEY,
  memory_type text NOT NULL,
  project_id text NOT NULL,
  user_id text,
  tenant_id text NOT NULL,
  workspace_id text,
  source_id text NOT NULL,
  source_ref text NOT NULL,
  origin text NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  last_verified_at timestamptz,
  confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  trust_level text NOT NULL,
  sensitivity text NOT NULL,
  retention_policy text NOT NULL,
  expires_at timestamptz,
  status text NOT NULL CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'EXPIRED', 'CONFLICTED', 'REVOKED')),
  supersedes text REFERENCES memory_records(id),
  superseded_by text REFERENCES memory_records(id),
  evidence_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  run_id text NOT NULL,
  task_id text NOT NULL,
  trace_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  topic_key text NOT NULL
);

CREATE TABLE current_intent_events (
  id text PRIMARY KEY,
  run_id text NOT NULL,
  task_id text NOT NULL,
  trace_id text NOT NULL,
  intent_type text NOT NULL,
  process_action text NOT NULL,
  topic_key text NOT NULL,
  confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  current_instruction_hash text NOT NULL,
  stale_context_excluded boolean NOT NULL,
  historical_context_used boolean NOT NULL,
  jev_authority text NOT NULL DEFAULT 'NONE',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE behavioral_observations (
  id text PRIMARY KEY,
  intent_event_id text NOT NULL REFERENCES current_intent_events(id) ON DELETE CASCADE,
  signal text NOT NULL,
  confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  diagnostic boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memory_context_selections (
  id text PRIMARY KEY,
  context_id text NOT NULL,
  run_id text NOT NULL,
  task_id text NOT NULL,
  trace_id text NOT NULL,
  considered_memory_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  included_memory_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  excluded jsonb NOT NULL DEFAULT '[]'::jsonb,
  token_count integer NOT NULL CHECK (token_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX memory_records_scope_idx ON memory_records(tenant_id, workspace_id, project_id, user_id);
CREATE INDEX memory_records_status_topic_idx ON memory_records(status, topic_key);
CREATE INDEX current_intent_events_trace_idx ON current_intent_events(trace_id, created_at);
CREATE INDEX behavioral_observations_signal_idx ON behavioral_observations(signal);
