# Phased Implementation Roadmap

> Historical plan. The canonical roadmap is [`docs/roadmap/BUNTY_MASTER_ROADMAP.md`](../roadmap/BUNTY_MASTER_ROADMAP.md), which maps these phase numbers to the delivered work.

## Phase 0 — Audit & Freeze
Deliver:
- standards applicability
- architecture
- semantic/domain model
- IDs
- data schema
- threat model
- stack/repo
- UI IA/design tokens
- test/eval strategy
- Phase-1 acceptance criteria

NO production feature code until Definition of Ready passes.

## Phase 1 — BUNTY Core + One Engineering Mission
Build:
- command input
- Goal Compiler
- CTX package
- planner/task graph
- model/provider abstraction
- Tool Gateway
- Docker sandbox
- Developer Agent
- QA Agent
- Verifier
- evidence bundle
- approvals
- audit/trace/process events

Mission:
"Fix one scoped issue in an existing web project and prove it across desktop/tablet/mobile."

Status:
Phase 1 is complete. Decision Intelligence synchronization and Jev EXP-001 are post-Phase-1 architecture/experiment work, not Phase 2 implementation.

## Phase 2 — Reliability + Knowledge
- security hardening
- memory
- project/document RAG
- embeddings/index lifecycle
- lexical + dense hybrid retrieval
- reranking if benchmarks justify
- expanded evals
- resilient background jobs if needed

Pre-Phase-2 gate:
- review `BUNTY-JEV-EXP-001A` benchmark results if Jev remains under consideration
- keep Jev authority at `NONE` unless a separate decision gate explicitly changes it

## Phase 3 — Radar + Autonomous R&D
- global source ingestion
- claim/evidence ledger
- project relevance
- experiment engine
- model/tool benchmark
- cost/security comparison

## Phase 4 — Business Skills
- Recruitment
- SEO
- Digital Marketing
- Communication
- ADE integration
All behind skill contracts and approval policies.

## Phase 5 — Process Intelligence
- process mining
- conformance
- bottlenecks
- automation scoring
- BUNTY self-improvement experiments

## Phase 6 — Multilingual + Cross-device
- mixed language
- voice
- device/session continuity
- mobile/tablet clients as justified

## Phase 7 — Multimodal/Ambient
- camera/screen perception
- opt-in presence/object observations
- privacy controls

## Phase 8 — Physical AI / Robotics
Only after software maturity and dedicated physical safety architecture.

Each phase needs Definition of Done before next phase.
