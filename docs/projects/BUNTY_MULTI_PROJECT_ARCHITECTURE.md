# BUNTY Multi-Project Architecture

Status: DESIGNED. Umbrellas CAP-MP-001 to CAP-MP-005 keep their current statuses; child CAP-MP-006 (Project Local State, `.bunty/`) is `PLANNED`.
Last updated: 2026-10-08

BUNTY must manage several projects (the portfolio in the [project registry](../roadmap/BUNTY_PROJECT_REGISTRY.md)) without mixing their context, memory, permissions or records.

## Source of truth (DEC-028)

- **The project repository is the detailed local truth.** Each managed project holds its own state in a `.bunty/` folder.
- **The BUNTY Project Registry is the portfolio-level summary.** It records identity, phase, health, blockers and next action, and links to the project's local state. It never duplicates detailed project data.
- When they disagree, the project's `.bunty/` state wins for detail, and the registry is corrected through the governed update cycle.

## Per-project local state (CAP-MP-006)

| File | Contents |
|---|---|
| `.bunty/PROJECT.json` | `PROJECT_ID`, name, repository, owner, stack, permissions, links |
| `.bunty/CURRENT_STATE.json` | Phase, status, blockers, next action, last verified evidence |
| `.bunty/ROADMAP.md` | Project roadmap |
| `.bunty/BACKLOG.json` | Project backlog items |
| `.bunty/CAPABILITIES.json` | Project capabilities with `STATUS` and `VERIFICATION_LEVEL` |
| `.bunty/DECISIONS.md` | Project decision log |
| `.bunty/LESSONS.json` | Project lessons and failure patterns |
| `.bunty/RUN_HISTORY.json` | Missions, Work Orders and runs with evidence IDs |

The BUNTY repository itself keeps its existing `docs/roadmap/` and `docs/status/` files as its local truth; it is not migrated to `.bunty/` in this phase. No `.bunty/` folder is created until CAP-MP-006 is implemented and the target project's owner approves it.

### Future local-state requirements (recorded under P5-011; not implemented)

Rule: each managed project owns its detailed local BUNTY state; the central Project Registry stores portfolio-level summaries and pointers only (DEC-028).

| Requirement | Capability | Backlog |
|---|---|---|
| Project Local State Runtime | CAP-MP-006 | P5-010 |
| Central and Local Project State Sync | CAP-MP-007 | P5-013 |
| Project Resume / Continue | CAP-MP-008 | P5-014 |

Local-state fields: `PROJECT_ID`, `CURRENT_PHASE`, `CURRENT_MISSION`, `LAST_COMPLETED_MISSION`, `BACKLOG`, `CAPABILITIES`, `BLOCKERS`, `KNOWN_ERRORS`, `UI_UX_ISSUES`, `SECURITY_FINDINGS`, `LAST_APPROVED_COMMIT`, `DEPLOYMENT_STATE`, `NEXT_RECOMMENDED_ACTION`, `RUN_HISTORY`.

## Isolation guarantees

- **No cross-project writes.** A mission, agent or worker is bound to one `PROJECT_ID` and can write only inside that project's repository and worktrees.
- **Project-specific permissions.** Authorisation is evaluated per project; a grant in one project gives nothing in another.
- **Separate context.** Retrieval, prompts and model context are scoped to one project.
- **Separate memory.** Incidents, lessons, patterns and agent memory are per project.
- **Separate worktrees.** Each project's governed changes use its own worktrees and branches.
- **Separate audit IDs.** Every audit, evidence and incident record carries the `PROJECT_ID`; ledgers are per project.
- Isolation failures are `SECURITY_EVENT` incidents.

## Cross-project reuse

DEC-021 already limits automatic reuse to proven lessons and patterns; code and data are never copied across project boundaries automatically. Any reuse, including a human-requested one, passes all checks below and records them:

| Check | Question |
|---|---|
| Licensing | May this be reused in the target under both licences? |
| Security | Does it carry secrets, vulnerabilities or unsafe assumptions? |
| Privacy | Does it contain personal or customer data from the source? |
| Architecture | Does it fit the target's architecture and contracts? |
| Dependency | Does it bring dependencies the target cannot accept? |
| Performance | Does it meet the target's performance needs? |

Reuse is a mission in the target project with the checks as acceptance criteria. Source records are never modified by the reuse.

## Portfolio policy

Business priority follows DEC-026. Portfolio order after the Phase 5 foundation: Project Connect, ADE, Archaeon, SEO AI, Smart Recruitment AI, Digital Marketing. No readiness percentage is recorded before an audit produces evidence.
