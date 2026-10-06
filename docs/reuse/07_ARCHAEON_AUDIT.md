# Archaeon Audit

Status: donor inspection complete  
Production code changes: none

## Summary

Archaeon is the strongest direct donor for BUNTY's future RAG foundation. Its most useful assets are evidence RAG design, scoped pgvector retrieval, stable chunk citations, embedding provenance, freshness/version checks, and security tests.

## Reusable Strengths

- SQL scope filters before vector ranking.
- pgvector similarity with candidate limits.
- Freshness-aware retrieval and stale fallback behavior.
- Stable public chunk ids for citations.
- Content hash, provider, model, version, and dimension tracking.
- Fake embedding provider for deterministic tests.
- Current/all version scope.
- Fail-closed OpenAI embedding behavior when required key is missing.
- Evidence-gated process archaeology patterns.

## Limitations

- No direct BUNTY schema compatibility.
- Process archaeology domain concepts are donor-specific.
- App-layer ACL patterns should be strengthened with BUNTY's security model.
- Hybrid retrieval is useful but should be expanded with ADE-style full-text/RRF.
- Malware scanning, MIME/magic validation, and quarantine behavior were not complete enough to adopt as a whole.

## Recommended Component Decisions

| Component | Decision |
|---|---|
| Evidence RAG hybrid retrieval | ADAPT |
| Ingest/chunk/embed provenance | ADAPT |
| Stable chunk citations | ADAPT |
| Process archaeology propose/accept flow | PATTERN_ONLY |
| Donor schema/runtime boundaries | REJECT |

## Tests Worth Recreating In BUNTY

- Chunk/embed deterministic behavior.
- Stable citation id behavior.
- Current vs historical version retrieval.
- Cross-tenant/workspace ACL denial.
- Missing embedding provider fail-closed behavior.

## Final Assessment

Use Archaeon as the primary RAG reference, not as a direct code transplant.

