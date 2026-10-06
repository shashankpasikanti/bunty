-- BUNTY Phase 1 core schema plan.
-- PostgreSQL is authoritative. pgvector indexes remain planned for Phase 2 retrieval expansion.

CREATE TABLE goals (
  id text PRIMARY KEY,
  command text NOT NULL,
  state text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX goals_command_unique ON goals(command);

CREATE TABLE runs (
  id text PRIMARY KEY,
  goal_id text NOT NULL REFERENCES goals(id),
  state text NOT NULL,
  trace_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id),
  title text NOT NULL,
  owner_agent text NOT NULL,
  state text NOT NULL
);

CREATE TABLE task_dependencies (
  task_id text NOT NULL REFERENCES tasks(id),
  depends_on_task_id text NOT NULL REFERENCES tasks(id),
  PRIMARY KEY (task_id, depends_on_task_id)
);

CREATE TABLE context_packages (
  id text PRIMARY KEY,
  goal_id text NOT NULL REFERENCES goals(id),
  token_budget integer NOT NULL CHECK (token_budget > 0)
);

CREATE TABLE approvals (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id),
  state text NOT NULL,
  action_class text NOT NULL,
  scope text NOT NULL
);

CREATE TABLE evidence (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id),
  type text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL
);

CREATE TABLE audit_events (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id),
  event_name text NOT NULL,
  status text NOT NULL,
  trace_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE process_events (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id),
  case_id text NOT NULL,
  process_id text NOT NULL,
  activity text NOT NULL,
  actor text NOT NULL,
  status text NOT NULL,
  trace_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
