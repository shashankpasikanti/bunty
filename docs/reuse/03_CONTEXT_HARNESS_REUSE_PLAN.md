# Context Harness Reuse Plan

Status: planning artifact  
Production code changes: none

## Recommended Foundation

BUNTY should adapt SEO Product's trust-labeled context packs, Project Connect's deterministic context route, and ADE's minimum-work routing into a BUNTY-native Context Compiler and Harness.

## Best Donor Patterns

| Area | Donor | Decision |
|---|---|---|
| Trust levels | SEO Product | ADAPT |
| Untrusted external wrappers | SEO Product | ADAPT |
| Execution envelope | SEO Product | ADAPT |
| Tool ACL and budgets | SEO Product | ADAPT |
| Minimum-work routing | ADE | ADAPT |
| L0-L5 route permissions | Project Connect | ADAPT |
| Jev route authority boundary | Project Connect | PATTERN_ONLY |

## BUNTY Adaptation

### Context Trust Labels

Adopt BUNTY-native equivalents of:
- `system_policy`
- `internal_verified`
- `project_evidence`
- `untrusted_external`

All external or retrieved text must be explicitly wrapped or typed as untrusted data. It must not be allowed to override BUNTY policy, goals, tool permissions, or workflow state.

### Route-Gated Context

Adapt Project Connect's route idea into BUNTY:
- L0: social/no retrieval.
- L1: structured current state only.
- L2: targeted domain lookup.
- L3: targeted knowledge.
- L4: cross-context synthesis.
- L5: investigation.

Jev may inform meaning and clarification strategy, but BUNTY alone authorizes route, retrieval, tool access, and action.

### Execution Envelope

Adapt SEO Product's envelope concepts into BUNTY run state:
- run id and trace id.
- actor, tenant/workspace/project.
- policy version.
- allowed tools.
- token, cost, retry, and timeout budgets.
- evidence and audit references.
- final status and failure class.

### Minimum-Work Routing

Adapt ADE's deterministic routing so simple lookup, filter, count, or exact-answer tasks avoid unnecessary retrieval, planning, or tool calls. This should reduce cost and attack surface.

## Required Tests

- Hostile external text cannot become policy.
- Retrieved text cannot request tools.
- Jev cannot authorize retrieval or tools.
- Known structured facts are not re-asked.
- Route selection has deterministic snapshots.
- Tool ACL denial emits audit evidence.
- Budget exhaustion fails closed with a clear status.

## Reuse Decision

ADAPT the harness and context patterns. Do not reuse donor runtime stacks as-is.

