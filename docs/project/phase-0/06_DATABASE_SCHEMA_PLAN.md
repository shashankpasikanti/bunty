# Database Schema Plan

Status: READY_FOR_REVIEW  
Phase: 0

## Decision

PostgreSQL is the authoritative operational data store. Use normalized relational tables with foreign keys, unique constraints, check constraints, indexes based on query needs, and transactions for state transitions. Use pgvector for initial semantic retrieval.

## Core Modules and Tables

| Module | Tables |
|---|---|
| Identity | users, devices, sessions |
| Project Scope | projects, project_memberships |
| Goals/Runs/Tasks | goals, runs, tasks, task_dependencies, run_steps |
| Agents/Skills | agents, agent_versions, skills, skill_versions |
| Tools/Connectors | tools, tool_versions, connectors, connector_permissions, tool_invocations |
| Models/Prompts/Harness | models, model_policies, prompts, prompt_versions, harness_versions |
| Context | context_packages, context_items |
| Memory | memories, memory_links, memory_conflicts |
| Sources/Documents/RAG | sources, documents, chunks, embedding_models, embedding_indexes, embeddings |
| Evidence | evidence, artifacts, findings, decisions, approvals |
| Process Intelligence | process_definitions, process_cases, process_events |
| Experiments | experiments, experiment_results |
| Errors/Audit/Telemetry | errors, audit_events, trace_metadata |

## Cross-Cutting Columns

Important tables should include:
- immutable ID
- status
- version where relevant
- created_at, updated_at
- created_by, updated_by where relevant
- source and external_ref_id where imported
- classification/sensitivity where data-bearing
- trace_id/run_id/task_id for operational records

## Transaction Rules

Use transactions for:
- state transitions
- approval creation/consumption
- task dependency changes
- artifact/evidence registration
- memory promotion
- embedding index alias switch
- tool invocation audit and state update

## Authorization and Tenancy

Phase 1 is personal-first but must include project/workspace scope columns where relevant. PostgreSQL RLS can be evaluated later for stronger isolation, but application authorization remains mandatory.

## Migration Rules

- All schema changes are version-controlled.
- Migrations are reviewed.
- Rollback path is documented where practical.
- Seed/demo data must not contain secrets.
- Vector index migrations require index versioning and compatibility checks.

## Open Item

Select ORM/query/migration tool before implementation.

