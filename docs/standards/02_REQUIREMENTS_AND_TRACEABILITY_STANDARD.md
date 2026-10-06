# Requirements & Traceability Standard

## Requirement IDs

Every important requirement must have an ID.

Examples:

```text
BR-001   Business Requirement
FR-001   Functional Requirement
NFR-001  Non-Functional Requirement
SEC-001  Security Requirement
UX-001   UX Requirement
DATA-001 Data Requirement
TEST-001 Test Requirement
INT-001  Integration Requirement
```

## Requirement structure

```yaml
id: FR-001
title: User can create project
description: ...
priority: must
source: client / product / regulation
acceptance_criteria:
  - ...
status: approved
```

## Traceability

Every major feature must map:

```text
Requirement
→ Design
→ Implementation
→ Test
→ Evidence
```

No important feature should exist without an origin.
