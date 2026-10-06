# Multilingual & Language Layer

Status: PARTIALLY_IMPLEMENTED_AS_PHASE_2C_FOUNDATION  
Implementation: `packages/language/src/index.ts`  
Tests: `tests/phase2c-language-intelligence.test.ts`

## Target

English, Telugu, Romanized Telugu, Hindi, Romanized Hindi, Tamil, Malay, Sanskrit/historical metadata, Greek/historical metadata and mixed-language/code-switching.

Chinese, Japanese and Korean remain target languages for later expansion and are not implemented in the Phase 2C foundation.

## Pipeline

Raw utterance -> protected span detection -> language/script/era observation -> resource-backed normalization -> semantic reconstruction -> canonical intent/entities -> behavior integration -> preserve original -> execute through existing BUNTY authority gates.

Internal semantics remain language-neutral.

Technical terms remain canonical when translation or normalization reduces clarity.

## Phase 2C Foundation

The Phase 2C language foundation provides:

- Raw input preservation.
- Protected technical spans for BUNTY terms, Jev, ADE, Archaeon, IDs, error codes, file paths, URLs, code spans and quoted evidence.
- Noisy spelling normalization for known fixtures.
- Shortcut, abbreviation, slang and project glossary normalization through `LanguageResourceRegistry`.
- Project-scoped glossary isolation.
- Romanized Telugu, Hindi, Tamil and Malay observations.
- English and non-English code-switching observations.
- Sanskrit and Greek historical/classical metadata with bounded confidence, not comprehensive scholarly parsing.
- Canonical semantic reconstruction and ambiguity/confidence output.
- Phase 2C behavior integration by classifying behavioral signals from canonical text.
- Future voice convergence contract: ASR transcript text enters this same language layer.

## Resource Registry

Language resources are explicit typed records:

- `GENERAL_DICTIONARY`
- `DOMAIN_GLOSSARY`
- `PROJECT_GLOSSARY`
- `USER_VOCABULARY`
- `SLANG_LEXICON`
- `TRANSLITERATION_RESOURCE`
- `HISTORICAL_DICTIONARY`
- `TECHNICAL_DICTIONARY`
- `LANGUAGE_MODEL`
- `FUTURE_PROVIDER`

Provider resources are optional and cannot own BUNTY truth, workflow, policy, permissions, tools or actions.

## Jev Boundary

Jev may support meaning judgment in a future provider role, but BUNTY remains authoritative.

`Jev judges meaning. BUNTY owns truth, workflow, policy, permissions, tools and actions.`

If a provider is unavailable, the current Phase 2C language layer continues through deterministic fallback behavior.

## Security And Evals

Security/evals include multilingual and Unicode/homoglyph attacks, protected-span preservation, project glossary isolation, confidence/ambiguity checks and provider fallback.

Global research uses original-language sources where material and stores original + translation + confidence.
