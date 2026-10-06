# Data Architecture

## PostgreSQL is authoritative operational storage.

Core tables/modules:
- users
- devices
- sessions
- projects
- goals
- tasks
- task_dependencies
- runs
- run_steps
- agents
- skills
- tools
- connectors
- models
- model_policies
- context_packages
- context_items
- memories
- sources
- documents
- chunks
- embedding_indexes
- evidence
- findings
- decisions
- approvals
- experiments
- experiment_results
- process_definitions
- process_cases
- process_events
- artifacts
- errors
- audit_events
- traces_metadata

## Data rules
- foreign keys for invariants
- unique constraints for canonical refs
- transactions for state transitions
- soft deletion/status where audit requires history
- version fields for governed assets
- migrations only through version-controlled migration framework
- RLS evaluated when future multi-tenancy begins; not used as the sole authorization layer
