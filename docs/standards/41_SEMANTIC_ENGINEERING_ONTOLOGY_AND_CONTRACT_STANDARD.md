# Semantic Engineering, Ontology & Meaning Contracts

## Definition

Semantic Engineering ensures that different modules, agents, databases, APIs and humans mean the same thing when they use the same concept.

It prevents “same word, different meaning” failures.

---

## 1. Semantic assets

Maintain where relevant:
- domain glossary
- canonical entity names
- entity types
- relationships
- taxonomies
- ontologies
- status vocabularies
- event semantics
- metric definitions
- business rules
- data contracts

---

## 2. Canonical glossary

Example:

```text
Candidate
= a person represented in the recruitment domain.

Shortlisted
= recruiter-approved for client review.
NOT simply AI score > threshold.
```

Definitions must be explicit.

---

## 3. Status semantics

Never create uncontrolled statuses.

Bad:
`done`, `complete`, `closed`, `finished`

unless they have distinct definitions.

Use an enum with documented transitions.

---

## 4. Semantic IDs

Each important concept can have:
- semantic_term_id
- canonical_name
- aliases
- definition
- owner
- version
- source

This supports multilingual and legacy mapping.

---

## 5. Ontology

Use ontology/knowledge graph when relationships are critical.

Examples:
- Candidate HAS_SKILL Java
- Project USES_TECHNOLOGY PostgreSQL
- Finding AFFECTS_CONTROL SEC-12
- Requirement VERIFIED_BY Test

Every inferred relation must carry provenance/confidence.

---

## 6. Semantic contracts between systems

APIs/events must document meaning, not just JSON shape.

Example:
`status: ACTIVE`

Must state:
- who can set it
- what it means
- which transitions are legal
- what downstream systems may assume

---

## 7. Semantic versioning

When meaning changes, this is a breaking change even if JSON schema remains identical.

Record semantic changes in decision log.

---

## 8. Multilingual semantics

Map:
- canonical concept
- English label
- local-language labels
- romanized aliases

Keep canonical internal semantics language-neutral.

---

## 9. Semantic telemetry

Use consistent naming for:
- traces
- metrics
- logs
- events

Where appropriate align with OpenTelemetry semantic conventions and extend using documented project namespaces.
