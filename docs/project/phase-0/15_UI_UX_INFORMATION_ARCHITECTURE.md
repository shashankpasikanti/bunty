# UI/UX Information Architecture

Status: READY_FOR_REVIEW  
Phase: 0

## Visual Direction

BUNTY uses:
- black/graphite premium shell
- electric blue primary accent
- warm orange attention/action accent
- red for critical/error
- green for verified/passed
- restrained cyan only where it carries meaning

Avoid generic purple AI styling, decorative 3D, decorative particles, and charts/graphs that do not represent real runtime state.

## Phase 1 Screen Map

| Screen | Purpose |
|---|---|
| Command Center | Submit command, see goal compilation, current run state. |
| Run/Task Graph | View dependency-aware tasks and agent/tool progress. |
| Evidence | Inspect evidence bundle and verification result. |
| Approvals | Grant/deny scoped actions. |
| Tool Gateway | View allowed tools, permission classes, denials, audit. |
| System Health | Trace/log/error summaries for current run. |
| Settings | Model/tool/sandbox policy read-only or minimal admin controls. |

## Layout Rules

- Compact header/navigation.
- Strong title/subtitle/section hierarchy.
- Dense working area, not marketing layout.
- Evidence/detail drawer where useful.
- Sticky table headers.
- Visible scrollbars.
- Copyable IDs.
- Clear status badges.

## Tables

Use Excel/Power BI-style density for:
- runs
- tasks
- tool invocations
- evidence
- findings
- audit events
- process events

Tables need search, filter, sort, column visibility, horizontal scroll where needed, and virtualization for large datasets.

## Graph

The task/intelligence graph represents real entities: tasks, agents, tools, dependencies, evidence, approvals, and failures. No decorative graph animation without runtime meaning.

## Accessibility and Responsive Requirements

- desktop/tablet/mobile support
- keyboard navigation
- visible focus states
- sufficient contrast
- semantic HTML
- reduced motion support
- no hidden critical actions
- no overlapping content

