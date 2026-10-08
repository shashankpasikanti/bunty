# BUNTY Agent Architecture

Status: No runtime agent exists and zero agents are registered. CAP-AGT-001 (agent record schema) and CAP-AGT-002 (role model) are `IMPLEMENTED` (SECURITY_VERIFIED) in `services/self-development/src/phase5/agent-registry.ts` and `role-model.ts`; CAP-AGT-003 to CAP-AGT-012 are `PLANNED`.
Last updated: 2026-10-08

BUNTY will run work through specialised agents, each bound to one role, one project and one mission at a time, under the same governance that certified Phase 4. This document fixes identities, roles, permissions and boundaries before any agent is built.

## Principles

- Agents are governed workers, not autonomous authorities. Every agent action passes the existing gates: work-order contract, approved paths, protected boundary, staged verification, independent review, human approval, audit ledger.
- An agent never approves its own work. Review and approval are always different identities (existing H2-D rule).
- Agents act only through `DelegatedAgentAuthority` (`packages/contracts/src/auth.ts`). Auth stays fail-closed. Jev has no authority and stays `SHADOW_ONLY` (DEC-024).
- Friendly names are labels only. Records, permissions and audits use technical IDs.
- Start small: the first slice defines schemas only. No agent fleet is created.

## Identity

| ID | Format | Rule |
|---|---|---|
| `AGENT_ID` | `AGT-…` (existing prefix) | One agent instance; never reused |
| `ROLE_ID` | `ROLE-…` (new prefix, added in the slice) | Defined in [BUNTY_ROLE_REGISTRY.json](BUNTY_ROLE_REGISTRY.json) |
| `PROJECT_ID` | `PRJ-…` | Exactly one per agent instance; no cross-project writes |
| `MISSION_ID` | `MSN-…` (new prefix, added in the slice) | The mission the agent is currently assigned to |

An agent record: `AGENT_ID`, `ROLE_ID`, `PROJECT_ID`, `FRIENDLY_NAME`, `STATUS` (`REGISTERED`, `IDLE`, `ASSIGNED`, `RUNNING`, `SUSPENDED`, `RETIRED`), `CURRENT_MISSION_ID`, `MODEL_POLICY`, `TOOL_POLICY`, `CREATED_AT`, `LAST_HEARTBEAT`, `EVIDENCE`.

## Roles

| ROLE_ID | Name | AuthRole | Phase 1 `AgentRole` |
|---|---|---|---|
| ROLE-PRIME | BUNTY Prime | OPERATOR | SUPERVISOR |
| ROLE-ARCHITECT | Architect | DEVELOPER | PLANNER |
| ROLE-DEVELOPER | Developer | DEVELOPER | DEVELOPER |
| ROLE-TESTER | Tester | DEVELOPER | QA |
| ROLE-SECURITY | Security | REVIEWER | SECURITY |
| ROLE-REVIEWER | Reviewer | REVIEWER | VERIFIER |
| ROLE-RESEARCH | Research | READ_ONLY | PLANNER |
| ROLE-UIUX | UI/UX | DEVELOPER | DEVELOPER |
| ROLE-DEVOPS | DevOps | OPERATOR | DEVELOPER |
| ROLE-DATA-RAG | Data/RAG | DEVELOPER | DEVELOPER |
| ROLE-PROJECT-WORKER | Project Worker | DEVELOPER | DEVELOPER |

The registry JSON is canonical; allowed and forbidden actions per role are listed there. Roles map onto the existing `AuthRole` and `AgentRole` types instead of replacing them. Human approval (`REVIEWER` granting final approval through an approval record) stays a human identity, never an agent.

## Capabilities

| ID | Name | Notes |
|---|---|---|
| CAP-AGT-001 | Agent Registry | Agent records; schema in the first slice |
| CAP-AGT-002 | Role and Permission Model | Role registry bound to AuthRole and DelegatedAgentAuthority; schema in the first slice |
| CAP-AGT-003 | Agent Context Isolation | Each agent sees only its project and mission context |
| CAP-AGT-004 | Agent Memory Isolation | Per-agent, per-project memory; no shared mutable memory |
| CAP-AGT-005 | Agent Tool Permissions | Tool policy per role and mission; deny by default |
| CAP-AGT-006 | Agent Model Policy | Model routing per role and mission (depends on CAP-MOD-001) |
| CAP-AGT-007 | Agent Handoff Protocol | Structured handoff with evidence between roles |
| CAP-AGT-008 | Agent Review Separation | Enforce that producer, reviewer and approver are different identities |
| CAP-AGT-009 | Agent Audit Trail | Every agent action in the append-only audit with AGENT_ID, ROLE_ID, MISSION_ID |
| CAP-AGT-010 | Agent Checkpoint and Resume | Parent CAP-SI-008; agent state survives restarts |
| CAP-AGT-011 | Agent Budget Enforcement | Cost, time and model-call budgets per agent and mission |
| CAP-AGT-012 | Agent Health and Lifecycle | Heartbeats, suspension and retirement (see [worker lifecycle](BUNTY_WORKER_LIFECYCLE.md)) |

## Mission flow through roles

```mermaid
flowchart LR
  Prime["ROLE-PRIME proposes mission"] --> Human1["Human approves mission"]
  Human1 --> Architect["ROLE-ARCHITECT designs, proposes Work Order"]
  Architect --> Dev["ROLE-DEVELOPER / ROLE-UIUX executes"]
  Dev --> Test["ROLE-TESTER evidence"]
  Test --> Sec["ROLE-SECURITY gates"]
  Sec --> Rev["ROLE-REVIEWER independent review"]
  Rev --> Human2["Human approval"]
  Human2 --> Update["Governed state update"]
```

Every arrow carries evidence IDs. A failed gate produces an incident ([error intelligence](../self-improvement/ERROR_INTELLIGENCE.md)) and moves the mission to `BLOCKED` or `FAILED`, never forward.

## Not in scope now

No agent runtime, no worker processes, no parallel agents, no model calls. The first slice delivers only the CAP-AGT-001 and CAP-AGT-002 schemas.
