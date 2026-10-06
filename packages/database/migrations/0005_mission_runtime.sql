create table if not exists mission_runs (
  run_id text primary key,
  goal_id text not null,
  trace_id text not null,
  project_id text not null,
  tenant_id text not null,
  principal_user_id text not null,
  status text not null,
  executor text not null,
  runtime_path_verified boolean not null default false,
  mission_outcome_verified boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null default now(),
  state jsonb not null
);

create index if not exists mission_runs_updated_idx on mission_runs (updated_at desc);
create index if not exists mission_runs_status_idx on mission_runs (status);

create table if not exists mission_tasks (
  run_id text not null references mission_runs(run_id) on delete cascade,
  task_id text not null,
  title text not null,
  state text not null,
  primary key (run_id, task_id)
);

create table if not exists mission_approvals (
  approval_id text primary key,
  run_id text not null references mission_runs(run_id) on delete cascade,
  state text not null,
  action_class text not null,
  scope text not null,
  decided_by text,
  decided_at timestamptz
);

create table if not exists mission_events (
  run_id text not null references mission_runs(run_id) on delete cascade,
  event_id text not null,
  task_id text,
  type text not null,
  state text not null,
  detail text not null,
  occurred_at timestamptz not null,
  primary key (run_id, event_id)
);

create index if not exists mission_events_run_idx on mission_events (run_id, occurred_at);

create table if not exists mission_results (
  run_id text primary key references mission_runs(run_id) on delete cascade,
  outcome text not null,
  verifier_verdict text,
  mission_outcome_verified boolean not null,
  files_changed integer not null,
  tests_run integer not null,
  model text,
  cost_usd numeric,
  completed_at timestamptz not null,
  result jsonb not null
);
