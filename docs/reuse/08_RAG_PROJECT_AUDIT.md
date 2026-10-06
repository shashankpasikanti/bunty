# RAG Project Audit

Status: donor inspection complete  
Production code changes: none

## Summary

RAG Project is valuable for hierarchical chunking, document lifecycle, governance, citation checks, and tenant-isolation evaluation ideas. It is not the best donor for embedding failure behavior or authority boundaries.

## Reusable Strengths

- Duplicate detection by checksum.
- Version supersede and archive/current handling.
- Hierarchical chunks with section, subsection, parent, and paragraph levels.
- Parent-child retrieval expansion.
- Source authority weighting.
- Fresh/current/conflict-aware retrieval ideas.
- Citation grouping scripts.
- Tenant isolation scripts across search/API/chat/retrieve paths.
- Governance patterns for delete, export, retention, and purge.

## Limitations

- Embedding functions may return null when the provider key is missing or provider calls fail.
- Direct app schema and Next.js implementation should not define BUNTY architecture.
- Some retrieval behavior is product-specific and requires BUNTY policy reconciliation.
- Authority and confidence logic must be re-owned by BUNTY's Verifier and Evidence Bundle.

## Recommended Component Decisions

| Component | Decision |
|---|---|
| Hierarchical parent-child chunking | ADAPT |
| Document lifecycle and duplicate/version handling | ADAPT |
| Citation and isolation scripts | PATTERN_ONLY |
| Null-on-fail embedding behavior | REJECT |
| Product-specific assistant/workflow implementation | REJECT |

## Tests Worth Recreating In BUNTY

- Duplicate document ingestion.
- Current/archive document retrieval.
- Parent-child context expansion.
- Cross-tenant isolation.
- Citation coverage and citation accuracy.
- Prompt injection resistance in retrieved content.

## Final Assessment

Use RAG Project for chunking and document lifecycle design. Do not adopt its provider failure behavior.

