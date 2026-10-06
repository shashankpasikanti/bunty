# Requirements & Traceability

## Requirement prefixes
- BR = Business
- FR = Functional
- NFR = Non-functional
- SEC = Security
- AI = AI/Agentic
- CTX = Context
- HRN = Harness
- RAG = Retrieval
- PI = Process Intelligence
- UX = UX/UI
- DEV = Device
- LNG = Language
- OPS = Operations
- DI = Decision Intelligence
- TEST = Testing

## Initial requirements

| ID | Requirement | Phase |
|---|---|---|
| BR-001 | Reduce repeated manual engineering work | 1 |
| FR-001 | Convert command into structured goal | 1 |
| FR-002 | Generate dependency-aware task graph | 1 |
| FR-003 | Execute scoped development task in sandbox | 1 |
| TEST-001 | Run automated browser regression | 1 |
| TEST-002 | Produce evidence bundle | 1 |
| SEC-001 | All tools pass through permission gateway | 1 |
| HRN-001 | Bounded retries, budgets and stop conditions | 1 |
| CTX-001 | Build task-specific context package | 1 |
| AI-001 | Provider-neutral model abstraction | 1 |
| AI-002 | Separate planner/developer/QA/verifier responsibilities | 1 |
| PI-001 | Emit process events for every run | 1 |
| OPS-001 | Correlate goal/run/task/tool traces | 1 |
| DI-001 | Provide bounded semantic judgment through provider-neutral Decision Intelligence | 1 / experiment |
| DI-002 | Keep Jev and future judgment providers shadow-only until separate promotion gate | 1 / experiment |
| DI-003 | Preserve deterministic BUNTY policy authority over all actions and task-state transitions | 1 / experiment |
| RAG-001 | Project/document retrieval with provenance | 2 |
| RAG-002 | Versioned embeddings/index lifecycle | 2 |
| FR-010 | Technology Radar | 3 |
| FR-011 | Autonomous R&D experiments | 3 |
| LNG-001 | Mixed/romanized language understanding | 4 |
| DEV-001 | Cross-device continuity | 4 |
| DEV-002 | Opt-in multimodal perception | 5 |
| FR-020 | Physical/robotic action adapter | future |

Each implementation PR/change must reference requirement IDs and evidence.

Decision Intelligence traceability:
- `BUNTY-JEV-EXP-001` covers DI-001 through DI-003 in shadow mode.
- `BUNTY-JEV-EXP-001A` is the next controlled benchmark for all eight existing cases.
- `BUNTY-JEV-EXP-001B` is design-only for sanitized real failure evidence.
