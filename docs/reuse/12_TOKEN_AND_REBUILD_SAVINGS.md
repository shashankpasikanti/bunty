# Token and Rebuild Savings Estimate

Status: planning estimate  
Production code changes: none

## Estimate Basis

These are planning estimates from donor inspection, not measured implementation results. Savings assume future implementation rewrites donor patterns into BUNTY-native architecture and does not copy donor code wholesale.

## Rebuild Avoided

| Capability | Estimated Avoided Discovery/Rebuild |
|---|---:|
| RAG architecture, retrieval, and security test shape | 2-3 engineering weeks |
| Hierarchical chunking and document lifecycle planning | 1-2 engineering weeks |
| Evidence validation and grounding policy | 1-2 engineering weeks |
| Context harness and trust labels | 1 engineering week |
| Process intelligence model and tests | 1-2 engineering weeks |
| Jev boundary and shadow-mode test lessons | 0.5-1 engineering week |
| Observability/audit integrity patterns | 0.5-1 engineering week |

Estimated total rebuild avoided: 8-12 engineering weeks of discovery, design, and test-pattern work.

## Token and Implementation Saving

Estimated token saving for future implementation planning and first-pass code generation: 60,000-100,000 tokens.

Estimated implementation effort reduction for Phase 2 architecture/test design: 45-65 percent.

## Why Savings Are Real

- Donors already contain working examples of scoped retrieval, evidence validation, and failure tests.
- Several edge cases are pre-discovered: stale chunks, fake citations, cross-tenant leakage, Jev failures, unsupported claims, and tool ACL denial.
- BUNTY can reuse test intent and architecture lessons without spending cycles rediscovering known failure modes.

## Why Savings Are Limited

- No donor is BUNTY-compatible as-is.
- Every reusable component must be rewritten into BUNTY's schema, identifiers, policy, and evidence model.
- Security and authority boundaries must be stricter than some donors.
- Runtime stacks and ORMs differ.

## Bottom Line

The largest savings come from avoiding architectural blind alleys and reusing donor test intent. The actual implementation must remain BUNTY-native.

