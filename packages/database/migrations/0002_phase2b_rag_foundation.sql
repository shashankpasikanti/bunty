-- BUNTY Phase 2B Knowledge / RAG foundation schema.
-- PostgreSQL remains authoritative. pgvector is used for dense retrieval storage.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE rag_sources (
  id text PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL,
  ref text NOT NULL,
  tenant_id text NOT NULL,
  workspace_id text,
  project_id text NOT NULL,
  user_id text,
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  trust_level text NOT NULL,
  sensitivity text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rag_documents (
  id text PRIMARY KEY,
  source_id text NOT NULL REFERENCES rag_sources(id),
  title text NOT NULL,
  version text NOT NULL,
  status text NOT NULL CHECK (status IN ('INGESTED', 'PARTIAL', 'FAILED', 'REJECTED', 'ARCHIVED')),
  mime_type text NOT NULL,
  content_hash text NOT NULL,
  captured_at timestamptz NOT NULL,
  as_of timestamptz NOT NULL,
  parse_failures jsonb NOT NULL DEFAULT '[]'::jsonb,
  current boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, title, version, content_hash)
);

CREATE TABLE rag_indexes (
  id text PRIMARY KEY,
  version text NOT NULL,
  embedding_provider text NOT NULL,
  embedding_model text NOT NULL,
  embedding_model_version text NOT NULL,
  dimensions integer NOT NULL CHECK (dimensions = 12),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version, embedding_provider, embedding_model, embedding_model_version)
);

CREATE TABLE rag_chunks (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES rag_documents(id),
  source_id text NOT NULL REFERENCES rag_sources(id),
  parent_chunk_id text REFERENCES rag_chunks(id),
  chunk_order integer NOT NULL CHECK (chunk_order >= 0),
  kind text NOT NULL,
  heading_path jsonb NOT NULL DEFAULT '[]'::jsonb,
  content text NOT NULL,
  content_hash text NOT NULL,
  token_count integer NOT NULL CHECK (token_count > 0),
  location text NOT NULL,
  tenant_id text NOT NULL,
  workspace_id text,
  project_id text NOT NULL,
  user_id text,
  trust_level text NOT NULL,
  sensitivity text NOT NULL,
  document_version text NOT NULL,
  current boolean NOT NULL DEFAULT true,
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  UNIQUE (document_id, chunk_order, content_hash)
);

CREATE TABLE rag_chunk_embeddings (
  chunk_id text NOT NULL REFERENCES rag_chunks(id) ON DELETE CASCADE,
  index_id text NOT NULL REFERENCES rag_indexes(id),
  embedding vector(12) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chunk_id, index_id)
);

CREATE TABLE rag_retrieval_runs (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES runs(id),
  task_id text NOT NULL REFERENCES tasks(id),
  trace_id text NOT NULL,
  context_id text REFERENCES context_packages(id),
  query_hash text NOT NULL,
  index_id text NOT NULL REFERENCES rag_indexes(id),
  tenant_id text NOT NULL,
  workspace_id text,
  project_id text NOT NULL,
  top_k integer NOT NULL CHECK (top_k > 0),
  candidate_count integer NOT NULL CHECK (candidate_count >= 0),
  authorized_candidate_count integer NOT NULL CHECK (authorized_candidate_count >= 0),
  returned_count integer NOT NULL CHECK (returned_count >= 0),
  excluded_unauthorized_count integer NOT NULL CHECK (excluded_unauthorized_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rag_retrieval_results (
  retrieval_run_id text NOT NULL REFERENCES rag_retrieval_runs(id) ON DELETE CASCADE,
  chunk_id text NOT NULL REFERENCES rag_chunks(id),
  rank integer NOT NULL CHECK (rank > 0),
  lexical_score double precision NOT NULL,
  dense_score double precision NOT NULL,
  hybrid_score double precision NOT NULL,
  citation_ref text NOT NULL,
  evidence_id text,
  PRIMARY KEY (retrieval_run_id, chunk_id)
);

CREATE INDEX rag_sources_scope_idx ON rag_sources(tenant_id, workspace_id, project_id, user_id);
CREATE INDEX rag_documents_source_current_idx ON rag_documents(source_id, current, status);
CREATE INDEX rag_chunks_scope_current_idx ON rag_chunks(tenant_id, workspace_id, project_id, current);
CREATE INDEX rag_chunks_search_vector_idx ON rag_chunks USING gin(search_vector);
CREATE INDEX rag_chunk_embeddings_vector_idx ON rag_chunk_embeddings USING hnsw (embedding vector_cosine_ops);
