# Capability, Gap and Priority Engine (CAP-SI-003, CAP-SI-004, CAP-SI-005)

Status: ARCHITECTURE DEFINED. Children CAP-GAP-001 to CAP-GAP-004 and CAP-PRI-001 to CAP-PRI-005 are `PLANNED`.
Last updated: 2026-10-08

Today the capability registry, gap register and backlog are maintained by hand as JSON with rendered Markdown (DEC-023). This design describes the runtime that reads them, detects gaps, resolves dependencies, updates status from evidence and recommends the next mission.

## Capabilities

| ID | Parent | Name | Responsibility |
|---|---|---|---|
| CAP-GAP-001 | CAP-SI-003 | Capability Registry Runtime | Load, validate and query the registry (IDs, parents, statuses, verification levels, evidence) |
| CAP-GAP-002 | CAP-SI-004 | Gap Detection | Derive gaps from capabilities, incidents, security findings and user priorities |
| CAP-GAP-003 | CAP-SI-004 | Dependency Resolution | Build the dependency graph and find what blocks what |
| CAP-GAP-004 | CAP-SI-004 | Evidence-Based Status Update | Propose status and verification-level changes backed by evidence, applied only through the governed cycle |
| CAP-PRI-001 | CAP-SI-005 | Priority Scoring | Score candidate work on all dimensions below |
| CAP-PRI-002 | CAP-SI-005 | Revenue Priority | Apply the business priority policy (DEC-026) |
| CAP-PRI-003 | CAP-SI-005 | Risk Priority | Weight security, production and data risk |
| CAP-PRI-004 | CAP-SI-005 | Dependency Priority | Weight blocking power and unblocked downstream work |
| CAP-PRI-005 | CAP-SI-005 | Next Mission Recommendation | Produce one recommended mission with reasons and evidence |

## Inputs

Current state, master roadmap, capability registry, project registry, backlog, gap register, incidents and failure patterns, lessons, security findings, process intelligence findings, Technology Radar (GATED until Phase 3 opens; absent input is recorded, not guessed), and explicit user priorities.

## Gap output

| Field | Notes |
|---|---|
| `GAP_ID` | Existing `GAP-…` series |
| `CAPABILITY_ID` | One or more |
| `IMPACT` | What is not possible, or unsafe, because of the gap |
| `URGENCY` | `LOW` to `CRITICAL`, with the triggering evidence |
| `DEPENDENCIES` | Capabilities or gaps it needs first |
| `BLOCKERS` | Gates or decisions holding it |
| `EFFORT` | `S`, `M`, `L`, `XL`, with the basis for the estimate |
| `RISK` | Risk register IDs (`RSK-…`) |
| `RECOMMENDATION` | Next step |
| `EVIDENCE` | IDs that prove the gap exists |

A gap without evidence is not created. A gap is closed only with the evidence that removed it, and stays in the register as `CLOSED`.

## Priority dimensions

Business value, revenue readiness, risk, urgency, dependency impact, security impact, effort, cost, confidence, blocking power and reuse value.

Rules:

- No single dimension decides. In particular, the engine must never optimise purely for the cheapest model or the easiest task.
- Security and governance blockers outrank feature work when they block safe delivery.
- Revenue readiness follows DEC-026: complete existing products before speculative new BUNTY capabilities, unless a BUNTY gap blocks safe delivery.
- Readiness scores are never invented. A project without an audit has revenue readiness `UNKNOWN`, which lowers confidence instead of being filled with a guess.
- Every score lists the evidence behind each dimension. A recommendation without evidence is not shown.

## Next mission recommendation (CAP-PRI-005)

Output: one recommended mission (a `DRAFT` in the [mission contract](../agents/BUNTY_MISSION_CONTRACT.md)) plus up to two alternatives, each with `WHY`, the scores, the evidence and the dependencies. It is advisory: it never starts a mission, approves a change or bypasses a gate. This is the engine behind "BUNTY, continue."

## Evidence-based status update (CAP-GAP-004)

- Proposes `STATUS` and `VERIFICATION_LEVEL` changes only from evidence IDs that exist (commits, WORK, TRUN, REV, APP, ATTEST, security evidence).
- Enforces NO_FALSE_DONE (DEC-025): a level needs every level below it; `PROVEN` needs `END_TO_END_CERTIFIED` evidence.
- Writes through the governed update cycle (DEC-023), as a reviewed change, never silently.
- Never lowers or erases a historical result; a regression is recorded as a new entry with its evidence.
