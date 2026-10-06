# ID, Reference ID & Data Integrity Standard

## Core rule

Names and labels are not unique identifiers.

Use stable IDs everywhere.

## Standard entity prefixes

```text
USR-   User
PRJ-   Project
ORG-   Organization
TEN-   Tenant
WS-    Workspace
RUN-   Run
TASK-  Task
FILE-  File
DOC-   Document
SRC-   Source
REF-   Reference
EVT-   Event
AUD-   Audit
ERR-   Error
API-   API
FORM-  Form
PAGE-  Page
CMP-   Component
REQ-   Requirement
TEST-  Test
FND-   Finding
DEC-   Decision
APP-   Approval
```

Projects may add domain IDs.

Examples:

```text
JOB-
CAND-
CAMPAIGN-
LEAD-
CLIENT-
ORDER-
```

## External reference IDs

For external systems store:

- internal ID
- source system
- external reference ID
- imported_at
- source version if known

## Duplicate prevention

Prefer:
1. exact internal ID
2. unique external ID
3. canonical composite key
4. hash/checksum
5. fuzzy matching only with review

Never auto-merge records only because names look similar.

## Auditability

Important tables should include:
- created_at
- updated_at
- created_by
- updated_by
- source
- version
- status
