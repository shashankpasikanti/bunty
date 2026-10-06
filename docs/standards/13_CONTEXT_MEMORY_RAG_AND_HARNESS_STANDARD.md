# Context, Memory, RAG, Embeddings & Harness Engineering Standard — Deep Baseline

## 1. Context Engineering

The model should receive the **smallest correct context**, not the largest possible context.

Context layers:
1. system constitution
2. project rules
3. task goal
4. acceptance criteria
5. relevant code/data
6. retrieved evidence
7. runtime failures
8. tool contracts
9. current state

Every context item should ideally carry:
- source
- timestamp/version
- trust level
- access scope
- relevance
- sensitivity

---

# 2. RAG Architecture

RAG = Retrieval-Augmented Generation.

A production RAG system is not just:
`document → embedding → vector DB → LLM`

It requires a complete lifecycle.

```text
Source
→ Ingest
→ Parse
→ Normalize
→ Classify
→ ACL/Policy
→ Chunk
→ Metadata
→ Embed / Sparse Index
→ Store
→ Retrieve
→ Filter
→ Hybrid Search
→ Rerank
→ Context Pack
→ Generate
→ Cite
→ Evaluate
→ Feedback
→ Re-index
```

---

## 3. Ingestion

Support where relevant:
- PDF
- DOCX
- XLSX
- CSV
- HTML
- Markdown
- email
- database records
- API data
- scanned documents
- images

Ingestion must preserve:
- document ID
- source ID
- original filename
- checksum
- version
- created/modified date
- owner
- access scope
- parent-child relationships

---

## 4. Parsing

Do not reduce every file to plain text.

Preserve structure:
- headings
- paragraphs
- tables
- lists
- page numbers
- sections
- sheet names
- row/column locations
- formulas where relevant
- image/caption relationship

Structured extraction should be preferred when exactness matters.

---

## 5. Chunking

Chunking strategy must be selected by document type.

Strategies:
- fixed-token
- recursive semantic
- heading/section aware
- paragraph
- sentence window
- table-aware
- spreadsheet row/region
- code-aware
- parent-child
- hierarchical

Store:
- chunk ID
- document ID
- parent section
- page/row/sheet
- token count
- sequence
- checksum

Chunk overlap is not a universal answer. Measure it.

---

# 6. Embeddings

Embeddings convert semantic content into vectors for similarity retrieval.

Every project using embeddings must define:

- embedding model
- model version
- vector dimensions
- distance metric
- normalization policy
- language coverage
- maximum input length
- cost
- privacy constraints

Never silently change embedding models on an existing index.

Changing embedding model generally requires a new index/version or controlled re-embedding migration.

---

## 7. Embedding model selection

Evaluate:
- semantic retrieval quality
- multilingual performance
- domain fit
- latency
- cost
- vector size
- hosting/privacy
- model stability

Maintain benchmark datasets for important domains.

---

## 8. Vector index

Potential choices:
- PostgreSQL + pgvector
- dedicated vector DB only if justified

Document:
- index type
- distance metric
- search parameters
- partitioning
- filtering strategy
- index build/rebuild process

Never assume approximate nearest-neighbor defaults are optimal.

---

# 9. Sparse Retrieval

Semantic vectors should not replace lexical retrieval.

Use sparse methods where useful:
- BM25
- keyword
- exact phrase
- identifier lookup
- structured filters

Sparse retrieval is especially important for:
- IDs
- names
- error codes
- legal clauses
- exact technical terms

---

# 10. Hybrid Retrieval

Preferred enterprise pattern:

```text
Query
├─ Dense retrieval
├─ Sparse retrieval
├─ Structured lookup
└─ Graph/entity lookup
        ↓
Fusion
        ↓
Reranker
        ↓
Final evidence set
```

Use methods such as reciprocal-rank fusion or tested equivalent where appropriate.

---

# 11. Metadata Filtering

Filter before/with retrieval using:
- tenant/workspace
- project
- user authorization
- date
- document type
- language
- source
- sensitivity
- version
- status

Authorization must happen before evidence is exposed to the model.

---

# 12. Reranking

First-stage retrieval maximizes recall.

Reranking improves precision.

Possible approaches:
- cross-encoder reranker
- late-interaction model
- LLM-based reranking for small candidate sets
- rule-based boosts

Measure:
- recall@k
- precision@k
- MRR
- NDCG
- citation success
- downstream answer quality

---

# 13. Query transformation

Possible controlled techniques:
- query rewrite
- decomposition
- multi-query
- acronym expansion
- entity extraction
- language translation
- hypothetical-document embedding

Do not transform away important identifiers or constraints.

---

# 14. Graph RAG / Knowledge Graph

Use graph retrieval when relationships matter.

Entities may include:
- people
- companies
- projects
- technologies
- requirements
- files
- events
- decisions

Graph edges require provenance.

Do not invent relationships from model inference without marking them as inferred.

---

# 15. Multi-vector and multimodal retrieval

Advanced systems may use:
- title embedding
- body embedding
- summary embedding
- table embedding
- image embedding
- OCR/text embedding
- code embedding

Keep vector purpose explicit.

---

# 16. Context assembly

Retrieved chunks should not be concatenated blindly.

Context assembly should:
- deduplicate
- rank
- preserve source
- preserve local structure
- respect token budget
- diversify evidence
- avoid contradictory version mixing

---

# 17. Citation and provenance

Every material answer from RAG should be traceable to:
- source ID
- document ID
- chunk/reference
- version
- location
- retrieval run

Citation correctness must be evaluated.

---

# 18. RAG Evaluation

Evaluate ingestion, retrieval and generation separately.

## Ingestion
- parse completeness
- structural accuracy
- OCR quality
- metadata correctness

## Retrieval
- recall@k
- precision@k
- MRR
- NDCG
- answer-source coverage

## Generation
- groundedness
- factuality
- citation correctness
- completeness
- refusal when evidence absent

Build a gold dataset.

---

# 19. RAG Security

Threats:
- poisoned documents
- malicious instructions in documents
- tenant leakage
- unauthorized retrieval
- sensitive-data exposure
- embedding inversion/privacy risk
- malicious metadata
- stale documents
- source spoofing

Controls:
- ACL before retrieval
- trust labels
- malware scanning
- provenance
- untrusted-content channel
- document sanitization
- prompt-injection tests
- retention policy
- redaction where needed

---

# 20. Index lifecycle

Define:
- initial indexing
- incremental indexing
- deletion
- retention
- re-index
- model migration
- corrupted index recovery
- stale-data detection
- version rollback

---

# 21. Memory

Separate:
- working
- episodic
- semantic
- procedural
- project
- policy
- observation

Every durable memory needs:
- memory ID
- provenance
- confidence
- sensitivity
- retention
- expiry/review
- conflict handling

---

# 22. Harness Engineering

Harness controls:
- model/provider routing
- context construction
- tools
- retries
- timeouts
- state
- budgets
- checkpoints
- guardrails
- evaluation
- approvals
- observability
- recovery

The harness is a product subsystem, not a prompt file.
