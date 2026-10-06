# ADE Investigation Reuse Plan

Status: planning artifact  
Production code changes: none

## Recommended Use

ADE is the strongest donor for evidence/provenance, investigation packaging, grounded answers, and security tests. BUNTY should adapt the mechanisms, not the scientific/R&D domain model.

## Best ADE Patterns

- Retrieval evidence must come from the current scoped retrieval run.
- Model-proposed citations are rejected unless they match retrieved and authorized evidence.
- Evidence refs must be tenant and workspace scoped.
- Quotes must be validated against retrieved content, not model output.
- Grounding status separates measured, computed, simulated, and evidence-grounded claims.
- Investigation package export/import preserves provenance and status.
- Imported packages do not auto-promote claims.
- Audit hash-chain detects tampering.

## BUNTY Adaptation

| ADE Capability | BUNTY Target | Decision |
|---|---|---|
| Evidence ref validation | Evidence Bundle / Verifier | ADAPT |
| Quote validation | Verifier | ADAPT |
| Grounding classification | Evidence policy | ADAPT |
| Investigation package roundtrip | Future investigation workflows | PATTERN_ONLY |
| Retrieval eval harness | RAG/security tests | ADAPT |
| Audit hash chain | Audit event integrity | ADAPT |

## Exclusions

Do not transplant:
- ADE scientific domain objects.
- research-specific status labels as BUNTY truth.
- ADE-specific API shapes.
- ADE's workflow authority.

## Security Requirements For Any Future Adaptation

- Evidence scope must be checked before the model sees the evidence.
- Final citations must be revalidated after model generation.
- Claims without retrieved evidence must be marked unsupported or refused.
- Cross-tenant and cross-workspace references must fail closed.
- Hash-chain verification must be testable after manual tampering.

## Reuse Decision

ADAPT ADE's evidence, provenance, retrieval tests, and audit chain. Use investigation package mechanics as PATTERN_ONLY until BUNTY's own investigation model is approved.

