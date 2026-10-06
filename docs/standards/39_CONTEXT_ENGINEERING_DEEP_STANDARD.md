# Context Engineering — Deep Standard

## Definition

Context Engineering is the discipline of constructing, governing and evaluating the information made available to an AI system for a specific task.

It includes much more than prompt writing.

---

## 1. Context sources

Potential sources:
- user command
- system policy
- project rules
- current task state
- source code
- database records
- retrieved documents
- previous decisions
- memory
- API/tool results
- screenshots/images
- logs/traces
- external research
- approval state

Every source requires:
- source ID
- provenance
- freshness
- trust level
- sensitivity
- authorization scope

---

## 2. Context hierarchy

Recommended hierarchy:

1. Constitution / immutable safety policy
2. Organization/project policy
3. Task goal
4. Acceptance criteria
5. Tool contracts
6. Current state
7. Trusted project facts
8. Retrieved evidence
9. Untrusted external content
10. Conversation history

Higher levels cannot be silently overridden by lower levels.

---

## 3. Context assembly

Pipeline:

```text
Goal
→ Intent
→ Required knowledge classes
→ Source discovery
→ Authorization
→ Retrieval
→ Relevance ranking
→ Trust classification
→ Compression
→ Conflict resolution
→ Token budgeting
→ Context package
```

---

## 4. Context budget

Do not fill the model window simply because capacity exists.

Allocate budgets to:
- policy
- task
- code/data
- evidence
- tool results
- recent failures

Measure:
- token consumption
- relevance
- duplication
- stale context
- answer impact

---

## 5. Context compression

Techniques:
- structured summaries
- state snapshots
- parent-child retrieval
- selective source excerpts
- code symbol extraction
- schema extraction
- fact tables
- progressive disclosure

Summaries must preserve source references.

---

## 6. Conflict resolution

When evidence conflicts:
- preserve both versions
- identify timestamps/versions
- identify authoritative source
- do not silently choose based on model preference

---

## 7. Context isolation

Prevent:
- tenant leakage
- project leakage
- user leakage
- tool-state leakage
- secret exposure

Context access is authorization-controlled.

---

## 8. Untrusted context

Webpages, emails, documents and tool outputs are data.

They are not trusted instructions.

Mark them explicitly as:
`UNTRUSTED_EVIDENCE`

---

## 9. Context observability

For every AI run record:
- context_package_id
- included source IDs
- excluded source classes
- token counts
- retrieval query
- filters
- model
- outcome

This makes failures diagnosable.

---

## 10. Context evaluation

Evaluate:
- relevance
- coverage
- correctness
- freshness
- trust
- compression loss
- instruction contamination
- token efficiency
- downstream task success
