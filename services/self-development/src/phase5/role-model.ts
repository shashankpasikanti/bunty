import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuthAction, AuthRole, DelegatedAgentAuthority } from "../../../../packages/contracts/src/auth.js";
import { isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import type { AgentRole } from "../../../../packages/contracts/src/phase1.js";

export const ROLE_REGISTRY_PATH = "docs/agents/BUNTY_ROLE_REGISTRY.json";
export const ROLE_ID_PATTERN = /^ROLE-[A-Z]+(-[A-Z]+)*$/;

const AUTH_ROLES: readonly AuthRole[] = ["SYSTEM_ADMIN", "OWNER", "OPERATOR", "DEVELOPER", "REVIEWER", "USER", "READ_ONLY"];
const AGENT_ROLES: readonly AgentRole[] = ["SUPERVISOR", "PLANNER", "DEVELOPER", "QA", "SECURITY", "VERIFIER"];
/** An agent role can never carry owner or administrator authority. */
const ELEVATED_AUTH_ROLES: readonly AuthRole[] = ["SYSTEM_ADMIN", "OWNER"];

export interface RoleDefinition {
  readonly ROLE_ID: string;
  readonly NAME: string;
  readonly PURPOSE: string;
  readonly AUTH_ROLE: AuthRole;
  readonly PHASE1_AGENT_ROLE: AgentRole;
  readonly ALLOWED_ACTIONS: readonly string[];
  readonly FORBIDDEN_ACTIONS: readonly string[];
  readonly SCOPE: "PORTFOLIO" | "PROJECT";
  readonly STATUS: "DESIGNED" | "ACTIVE" | "RETIRED";
}

export interface RoleRegistry {
  readonly roles: readonly RoleDefinition[];
  readonly agents: readonly unknown[];
  readonly agent_record_fields?: readonly string[];
}

export function loadRoleRegistry(root: string): RoleRegistry {
  return JSON.parse(readFileSync(join(root, ROLE_REGISTRY_PATH), "utf8")) as RoleRegistry;
}

/** Role-level verbs mapped to existing authorization actions. Unmapped verbs grant nothing (fail closed). */
export const ROLE_ACTION_AUTHORITY: Readonly<Record<string, readonly AuthAction[]>> = {
  READ_REGISTERS: ["GOAL_READ", "RUN_READ", "TASK_READ", "EVIDENCE_READ", "ARTIFACT_READ"],
  READ_PROJECT: ["GOAL_READ", "RUN_READ", "TASK_READ", "CONTEXT_READ", "SOURCE_READ", "DOCUMENT_READ", "EVIDENCE_READ", "ARTIFACT_READ"],
  REPORT_STATUS: ["SYSTEM_HEALTH_READ"],
  PROPOSE_MISSION: ["COMMAND_SUBMIT"],
  PROPOSE_WORK_ORDER: ["COMMAND_SUBMIT"],
  PROPOSE_DEPLOYMENT: ["COMMAND_SUBMIT"],
  EXECUTE_WORK_ORDER: ["RUN_WRITE", "TASK_WRITE", "TOOL_EXECUTE"],
  WRITE_APPROVED_PATHS: ["TOOL_EXECUTE"],
  WRITE_APPROVED_TEST_PATHS: ["TOOL_EXECUTE"],
  RUN_TESTS: ["TOOL_EXECUTE"],
  RUN_SECURITY_GATES: ["TOOL_EXECUTE"],
  RUN_BUILD: ["TOOL_EXECUTE"],
  RECORD_FINDING: ["EVIDENCE_WRITE"],
  RECORD_REVIEW: ["EVIDENCE_WRITE"],
  WRITE_RESEARCH_NOTES: ["EVIDENCE_WRITE"],
  WRITE_DESIGN_DOCS: ["EVIDENCE_WRITE"],
  BLOCK_MISSION: ["RUN_WRITE"],
  VERIFY_CANDIDATE: ["EVIDENCE_READ", "ARTIFACT_READ"],
  READ_APPROVED_SOURCES: ["SOURCE_READ", "DOCUMENT_READ", "RAG_READ"],
  MAINTAIN_INDEX: ["RAG_READ"],
};

/** Never delegated to an agent, whatever a role or table says. */
export const NEVER_DELEGATED: readonly AuthAction[] = ["APPROVAL_GRANT", "MCP_EXECUTE", "BACKUP_READ"];

export function validateRoleRegistry(registry: RoleRegistry): readonly string[] {
  const issues: string[] = [];
  const ids = registry.roles.map((role) => role.ROLE_ID);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicates.length > 0) issues.push(`Duplicate ROLE_ID: ${[...new Set(duplicates)].join(", ")}.`);
  for (const role of registry.roles) {
    if (!ROLE_ID_PATTERN.test(role.ROLE_ID ?? "")) issues.push(`${role.ROLE_ID}: ROLE_ID is malformed.`);
    if (!AUTH_ROLES.includes(role.AUTH_ROLE)) issues.push(`${role.ROLE_ID}: unknown AUTH_ROLE ${role.AUTH_ROLE}.`);
    if (ELEVATED_AUTH_ROLES.includes(role.AUTH_ROLE)) issues.push(`${role.ROLE_ID}: AUTH_ROLE ${role.AUTH_ROLE} is not allowed for an agent role.`);
    if (!AGENT_ROLES.includes(role.PHASE1_AGENT_ROLE)) issues.push(`${role.ROLE_ID}: unknown PHASE1_AGENT_ROLE ${role.PHASE1_AGENT_ROLE}.`);
    if (!["DESIGNED", "ACTIVE", "RETIRED"].includes(role.STATUS)) issues.push(`${role.ROLE_ID}: STATUS is invalid.`);
    if (!Array.isArray(role.ALLOWED_ACTIONS) || !Array.isArray(role.FORBIDDEN_ACTIONS)) issues.push(`${role.ROLE_ID}: ALLOWED_ACTIONS and FORBIDDEN_ACTIONS must be lists.`);
    else if (role.ALLOWED_ACTIONS.some((action) => role.FORBIDDEN_ACTIONS.includes(action))) issues.push(`${role.ROLE_ID}: an action is both allowed and forbidden.`);
    if (role.ALLOWED_ACTIONS?.some((action) => /(^|_)(APPROVE|GRANT|MERGE)(_|$)/.test(action))) issues.push(`${role.ROLE_ID}: an agent role cannot hold an approval, grant or merge action.`);
  }
  if (!Array.isArray(registry.agents)) issues.push("agents must be a list.");
  return issues;
}

/** Authorization actions a role may hold: mapped verbs only, never an approval or other never-delegated action. */
export function authActionsForRole(role: RoleDefinition): AuthAction[] {
  const actions = role.ALLOWED_ACTIONS.flatMap((verb) => ROLE_ACTION_AUTHORITY[verb] ?? []);
  return [...new Set(actions)].filter((action) => !NEVER_DELEGATED.includes(action)).sort();
}

export interface DelegationRequest {
  readonly agentId: BuntyId<"AGT">;
  readonly role: RoleDefinition;
  readonly permissions: readonly string[];
  readonly runId: BuntyId<"RUN">;
  readonly principalUserId: BuntyId<"USR">;
  readonly expiresAt: string;
}

/**
 * Builds the existing DelegatedAgentAuthority for one agent and one work-order run.
 * The contract keys delegation by RUN; a mission delegates per run of its governed work orders.
 */
export function delegatedAuthorityFor(request: DelegationRequest): DelegatedAgentAuthority {
  if (!isBuntyId(request.agentId) || !request.agentId.startsWith("AGT-")) throw new Error("agentId must be an AGT identity.");
  if (!isBuntyId(request.principalUserId) || !request.principalUserId.startsWith("USR-")) throw new Error("Delegation needs a human USR principal.");
  if (!isBuntyId(request.runId) || !request.runId.startsWith("RUN-")) throw new Error("Delegation is scoped to one RUN.");
  if (Number.isNaN(Date.parse(request.expiresAt))) throw new Error("expiresAt must be a timestamp.");
  const granted = request.permissions.filter((verb) => request.role.ALLOWED_ACTIONS.includes(verb) && !request.role.FORBIDDEN_ACTIONS.includes(verb));
  const allowedActions = [...new Set(granted.flatMap((verb) => ROLE_ACTION_AUTHORITY[verb] ?? []))].filter((action) => !NEVER_DELEGATED.includes(action)).sort();
  return { agentId: request.agentId, missionId: request.runId, principalUserId: request.principalUserId, allowedActions, expiresAt: request.expiresAt };
}
