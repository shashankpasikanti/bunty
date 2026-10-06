# Architecture Operating Model

## Architecture layers

```text
Experience Layer
    ↓
Application / Domain Layer
    ↓
Orchestration / Process Layer
    ↓
AI / Agent / Retrieval Layer
    ↓
Integration / Tool Layer
    ↓
Data / Semantic Layer
    ↓
Platform / Runtime Layer
    ↓
Security / Governance / Observability across all layers
```

## Key rule

Do not let framework choices define domain architecture.

Frameworks are replaceable.
Domain contracts, data semantics, policy, evidence and process state are long-lived assets.

## Preferred starting architecture

For most SRPAILABS products:
- modular monolith first
- explicit module boundaries
- async jobs where required
- extract services only when scale, isolation or independent deployment justifies it

## Architecture review dimensions

Every architecture must be reviewed for:
- functional correctness
- non-functional needs
- security/privacy
- data integrity
- observability
- operability
- testability
- failure containment
- cost
- extensibility
- vendor lock-in
- team/solo-maintainer complexity
