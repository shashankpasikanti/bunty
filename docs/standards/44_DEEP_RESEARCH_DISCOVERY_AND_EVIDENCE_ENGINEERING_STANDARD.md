# Deep Research, Discovery & Evidence Engineering

## Purpose

Research systems must produce verifiable evidence, not polished unsupported summaries.

---

## 1. Research lifecycle

```text
Question
→ Scope
→ Research plan
→ Source discovery
→ Primary-source search
→ Secondary-source triangulation
→ Extraction
→ Claim decomposition
→ Evidence linking
→ Conflict analysis
→ Synthesis
→ Confidence
→ Open questions
```

---

## 2. Source hierarchy

Prefer:
1. primary official source
2. standards/regulators
3. peer-reviewed/original research
4. source code/release artifacts
5. respected technical analysis
6. community/practitioner reports
7. social-media signal

Social media is discovery, not proof.

---

## 3. Claim ledger

Important research outputs should store:

```yaml
claim_id:
claim:
source_ids:
support_type:
contradicting_sources:
confidence:
as_of_date:
researcher/run_id:
```

---

## 4. International research

Do not restrict discovery to English/US sources.

Use original-language sources when they are material.

Preserve:
- original text reference
- translation
- translation confidence
- region
- publication date

---

## 5. Evidence engineering

Every material recommendation should be reproducible.

Evidence packages can include:
- URLs
- source snapshots where lawful
- excerpts
- benchmark outputs
- screenshots
- raw test data
- commit/version
- timestamps

---

## 6. Research freshness

Mark:
- current
- potentially stale
- historical

Time-sensitive claims must carry `as_of`.

---

## 7. Contradiction handling

Do not force false consensus.

Report:
- source A says X
- source B says Y
- quality/freshness differences
- unresolved uncertainty
