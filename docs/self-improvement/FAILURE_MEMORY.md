# Failure Memory (CAP-SI-002)

Status: ARCHITECTURE DEFINED. CAP-MEM-FAIL-001 is `IMPLEMENTED` (SECURITY_VERIFIED) in `services/self-development/src/phase5/failure-patterns.ts`; CAP-MEM-FAIL-002 and CAP-MEM-FAIL-003 are `PLANNED`.
Last updated: 2026-10-08

Failure memory lets BUNTY reuse what it learned from earlier failures, but only after proving the lesson applies. Its documentation foundation already exists: [`docs/roadmap/BUNTY_LESSONS_LEARNED.json`](../roadmap/BUNTY_LESSONS_LEARNED.json) (LESSON-001 to LESSON-013). Nothing consumes it at runtime yet.

## Capabilities

| ID | Name | Responsibility |
|---|---|---|
| CAP-MEM-FAIL-001 | Failure Pattern Registry | Store reusable failure patterns derived from verified incidents and lessons |
| CAP-MEM-FAIL-002 | Lesson Retrieval | Find candidate patterns for a new incident or a planned mission |
| CAP-MEM-FAIL-003 | Applicability Validation | Prove that a candidate pattern applies to the current project and context before it is used |

## Flow

```mermaid
flowchart LR
  Failure --> RootCause["Root cause (PROVEN)"] --> Remediation --> Verification["Verification (reproduction passes)"] --> Lesson["LESSON_ID"] --> Pattern["Reusable failure pattern"]
  Pattern --> Retrieval["Retrieval for a new incident or mission"] --> Applicability["Applicability validation"] --> Use["Advisory use"]
```

A lesson is created only after verification. A pattern is created only from a `VERIFIED` lesson.

## Pattern record

| Field | Notes |
|---|---|
| `PATTERN_ID` | `PAT-…` (prefix proposed for the implementation slice) |
| `LESSON_ID` | Source lesson |
| `INCIDENT_IDS` | Incidents the pattern was derived from |
| `CLASS`, `LAYER` | From [error intelligence](ERROR_INTELLIGENCE.md) |
| `SIGNATURE` | Matching rule: failure signatures, check names, detail patterns |
| `PRECONDITIONS` | Project, stack, component and version conditions under which it holds |
| `REMEDIATION` | What fixed it, with commit or remediation ID |
| `VERIFICATION` | Evidence that the fix worked |
| `FAILURE_PATTERN` | The general rule (from the lesson) |
| `SCOPE` | `PROJECT` (default) or `PORTFOLIO` after a cross-project reuse check |
| `STATUS` | `ACTIVE`, `SUPERSEDED`, `RETIRED`; never deleted |

## Applicability validation (CAP-MEM-FAIL-003)

A retrieved pattern is advisory until every check passes:

1. Same project, or the pattern has `SCOPE = PORTFOLIO` after the cross-project reuse checks in the [multi-project architecture](../projects/BUNTY_MULTI_PROJECT_ARCHITECTURE.md) (licensing, security, privacy, architecture, dependency and performance).
2. Every precondition holds for the current repository revision, stack and component versions.
3. The current failure matches the signature by evidence, not only by wording.
4. The remediation is still present and has not been reverted.
5. Applying it would not bypass a gate, weaken a test, or touch a frozen or protected path.

The result is recorded on the incident (`KNOWN_PATTERN`, `LESSON_ID`) with the checks that passed. A model may rank candidates; it may not mark a pattern applicable.

## Seed data

The thirteen existing lessons become the first patterns. Examples:

| Lesson | Pattern |
|---|---|
| LESSON-006 | A required test given as a file path can never match a test title; validate requirement shape at planning time |
| LESSON-007 | Bind evidence to stable IDs, not free text |
| LESSON-008 | One component owns each identifier; others carry it verbatim |
| LESSON-012 | Regression evidence never enters an acceptance identity namespace |
| LESSON-013 | Gate certification behind a NO_FALSE_DONE closure audit |

## Rules

- Lessons and patterns are never erased; a pattern that stops applying is `SUPERSEDED` or `RETIRED` with a reason.
- Memory is per project by default. Cross-project reuse follows DEC-028.
- Failure memory informs recovery recommendations and planning; it never approves, retries or changes state by itself.
