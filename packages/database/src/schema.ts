import type { Generated, Insertable, Kysely, Selectable, Updateable } from "kysely";

export interface GoalsTable {
  id: string;
  command: string;
  state: string;
  created_at: Generated<Date>;
}

export interface RunsTable {
  id: string;
  goal_id: string;
  state: string;
  trace_id: string;
  created_at: Generated<Date>;
}

export interface TasksTable {
  id: string;
  run_id: string;
  title: string;
  owner_agent: string;
  state: string;
}

export interface TaskDependenciesTable {
  task_id: string;
  depends_on_task_id: string;
}

export interface ContextPackagesTable {
  id: string;
  goal_id: string;
  token_budget: number;
}

export interface ApprovalsTable {
  id: string;
  run_id: string;
  state: string;
  action_class: string;
  scope: string;
}

export interface EvidenceTable {
  id: string;
  run_id: string;
  type: string;
  title: string;
  summary: string;
}

export interface AuditEventsTable {
  id: string;
  run_id: string;
  event_name: string;
  status: string;
  trace_id: string;
  created_at: Generated<Date>;
}

export interface ProcessEventsTable {
  id: string;
  run_id: string;
  case_id: string;
  process_id: string;
  activity: string;
  actor: string;
  status: string;
  trace_id: string;
  created_at: Generated<Date>;
}

export interface MigrationsTable {
  name: string;
  applied_at: Generated<Date>;
}

export interface RagSourcesTable {
  id: string;
  title: string;
  kind: string;
  ref: string;
  tenant_id: string;
  workspace_id: string | null;
  project_id: string;
  user_id: string | null;
  permissions: unknown;
  trust_level: string;
  sensitivity: string;
  registered_at: Generated<Date>;
}

export interface RagDocumentsTable {
  id: string;
  source_id: string;
  title: string;
  version: string;
  status: string;
  mime_type: string;
  content_hash: string;
  captured_at: Date;
  as_of: Date;
  parse_failures: unknown;
  current: boolean;
  created_at: Generated<Date>;
}

export interface RagIndexesTable {
  id: string;
  version: string;
  embedding_provider: string;
  embedding_model: string;
  embedding_model_version: string;
  dimensions: number;
  created_at: Generated<Date>;
}

export interface RagChunksTable {
  id: string;
  document_id: string;
  source_id: string;
  parent_chunk_id: string | null;
  chunk_order: number;
  kind: string;
  heading_path: unknown;
  content: string;
  content_hash: string;
  token_count: number;
  location: string;
  tenant_id: string;
  workspace_id: string | null;
  project_id: string;
  user_id: string | null;
  trust_level: string;
  sensitivity: string;
  document_version: string;
  current: boolean;
  search_vector: unknown;
}

export interface RagChunkEmbeddingsTable {
  chunk_id: string;
  index_id: string;
  embedding: unknown;
  created_at: Generated<Date>;
}

export interface RagRetrievalRunsTable {
  id: string;
  run_id: string;
  task_id: string;
  trace_id: string;
  context_id: string | null;
  query_hash: string;
  index_id: string;
  tenant_id: string;
  workspace_id: string | null;
  project_id: string;
  top_k: number;
  candidate_count: number;
  authorized_candidate_count: number;
  returned_count: number;
  excluded_unauthorized_count: number;
  created_at: Generated<Date>;
}

export interface RagRetrievalResultsTable {
  retrieval_run_id: string;
  chunk_id: string;
  rank: number;
  lexical_score: number;
  dense_score: number;
  hybrid_score: number;
  citation_ref: string;
  evidence_id: string | null;
}

export interface MemoryRecordsTable {
  id: string;
  memory_type: string;
  project_id: string;
  user_id: string | null;
  tenant_id: string;
  workspace_id: string | null;
  source_id: string;
  source_ref: string;
  origin: string;
  content: string;
  content_hash: string;
  created_at: Date;
  observed_at: Date;
  last_verified_at: Date | null;
  confidence: number;
  trust_level: string;
  sensitivity: string;
  retention_policy: string;
  expires_at: Date | null;
  status: string;
  supersedes: string | null;
  superseded_by: string | null;
  evidence_ids: unknown;
  run_id: string;
  task_id: string;
  trace_id: string;
  version: number;
  topic_key: string;
}

export interface CurrentIntentEventsTable {
  id: string;
  run_id: string;
  task_id: string;
  trace_id: string;
  intent_type: string;
  process_action: string;
  topic_key: string;
  confidence: number;
  current_instruction_hash: string;
  stale_context_excluded: boolean;
  historical_context_used: boolean;
  jev_authority: string;
  created_at: Generated<Date>;
}

export interface BehavioralObservationsTable {
  id: string;
  intent_event_id: string;
  signal: string;
  confidence: number;
  diagnostic: boolean;
  created_at: Generated<Date>;
}

export interface MemoryContextSelectionsTable {
  id: string;
  context_id: string;
  run_id: string;
  task_id: string;
  trace_id: string;
  considered_memory_ids: unknown;
  included_memory_ids: unknown;
  excluded: unknown;
  token_count: number;
  created_at: Generated<Date>;
}

export interface Phase1Database {
  goals: GoalsTable;
  runs: RunsTable;
  tasks: TasksTable;
  task_dependencies: TaskDependenciesTable;
  context_packages: ContextPackagesTable;
  approvals: ApprovalsTable;
  evidence: EvidenceTable;
  audit_events: AuditEventsTable;
  process_events: ProcessEventsTable;
  schema_migrations: MigrationsTable;
}

export interface Phase2BDatabase extends Phase1Database {
  rag_sources: RagSourcesTable;
  rag_documents: RagDocumentsTable;
  rag_indexes: RagIndexesTable;
  rag_chunks: RagChunksTable;
  rag_chunk_embeddings: RagChunkEmbeddingsTable;
  rag_retrieval_runs: RagRetrievalRunsTable;
  rag_retrieval_results: RagRetrievalResultsTable;
}

export interface Phase2CDatabase extends Phase2BDatabase {
  memory_records: MemoryRecordsTable;
  current_intent_events: CurrentIntentEventsTable;
  behavioral_observations: BehavioralObservationsTable;
  memory_context_selections: MemoryContextSelectionsTable;
}

export type Phase1Db = Kysely<Phase1Database>;
export type Phase2BDb = Kysely<Phase2BDatabase>;
export type Phase2CDb = Kysely<Phase2CDatabase>;
export type GoalRow = Selectable<GoalsTable>;
export type NewGoal = Insertable<GoalsTable>;
export type GoalUpdate = Updateable<GoalsTable>;
