import { createHash } from "node:crypto";
import { replaceFileSync } from "../atomic-file.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import { WORK_ORDER_LIMITS } from "../work-order.js";
import { isProjectId } from "./error-intelligence.js";
import { phase5Dir } from "./incident-registry.js";
import type { RoleDefinition } from "./role-model.js";

export const AGENT_STATUSES = ["REGISTERED", "IDLE", "ASSIGNED", "RUNNING", "SUSPENDED", "RETIRED"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const AGENT_RECORD_FIELDS = ["AGENT_ID", "ROLE_ID", "DISPLAY_NAME", "PROJECT_ID", "MISSION_ID", "STATUS", "PERMISSIONS", "TOOLS", "MODEL_POLICY", "CONTEXT_SCOPE", "RESOURCE_BUDGET", "COST_BUDGET", "CHECKPOINT", "LAST_HEARTBEAT"] as const;

/** Technical identity is AGENT_ID + ROLE_ID; DISPLAY_NAME is a label and is never used for authority. */
export interface AgentRecord {
  readonly AGENT_ID: BuntyId<"AGT">;
  readonly ROLE_ID: string;
  readonly DISPLAY_NAME: string;
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly MISSION_ID: BuntyId<"MSN"> | null;
  readonly STATUS: AgentStatus;
  readonly PERMISSIONS: readonly string[];
  readonly TOOLS: readonly string[];
  readonly MODEL_POLICY: { readonly route: "WORK_ORDER_MODEL_ROUTER"; readonly maxModelCalls: number };
  readonly CONTEXT_SCOPE: { readonly projectId: BuntyId<"PRJ">; readonly missionOnly: true };
  readonly RESOURCE_BUDGET: { readonly preflight: "REQUIRED" };
  readonly COST_BUDGET: { readonly maxCostUsd: number };
  readonly CHECKPOINT: string | null;
  readonly LAST_HEARTBEAT: string | null;
}

export function agentIdFor(projectId: string, roleId: string, instanceSeed: string): BuntyId<"AGT"> {
  return createBuntyId("AGT", createHash("sha256").update(JSON.stringify(["AGT", projectId, roleId, instanceSeed])).digest("hex"));
}

export function validateAgent(agent: AgentRecord, roles: readonly RoleDefinition[]): readonly string[] {
  const issues: string[] = [];
  for (const field of AGENT_RECORD_FIELDS) if (!(field in agent)) issues.push(`${field} is missing.`);
  if (!isBuntyId(agent.AGENT_ID ?? "") || !agent.AGENT_ID.startsWith("AGT-")) issues.push("AGENT_ID is malformed.");
  const role = roles.find((item) => item.ROLE_ID === agent.ROLE_ID);
  if (!role) issues.push(`ROLE_ID ${agent.ROLE_ID} is not in the role registry.`);
  else if (role.STATUS === "RETIRED") issues.push(`ROLE_ID ${agent.ROLE_ID} is retired.`);
  if (typeof agent.DISPLAY_NAME !== "string") issues.push("DISPLAY_NAME must be a string.");
  if (!isProjectId(agent.PROJECT_ID)) issues.push("PROJECT_ID is malformed.");
  if (agent.MISSION_ID !== null && (!isBuntyId(agent.MISSION_ID ?? "") || !agent.MISSION_ID.startsWith("MSN-"))) issues.push("MISSION_ID is malformed.");
  if (!AGENT_STATUSES.includes(agent.STATUS)) issues.push("STATUS is invalid.");
  if ((agent.STATUS === "ASSIGNED" || agent.STATUS === "RUNNING") && agent.MISSION_ID === null) issues.push(`${agent.STATUS} requires a MISSION_ID.`);
  if (!Array.isArray(agent.PERMISSIONS)) issues.push("PERMISSIONS must be a list.");
  else if (role) {
    const outside = agent.PERMISSIONS.filter((permission) => !role.ALLOWED_ACTIONS.includes(permission));
    const forbidden = agent.PERMISSIONS.filter((permission) => role.FORBIDDEN_ACTIONS.includes(permission));
    if (outside.length > 0) issues.push(`PERMISSIONS outside role ${role.ROLE_ID}: ${outside.join(", ")}.`);
    if (forbidden.length > 0) issues.push(`PERMISSIONS forbidden for role ${role.ROLE_ID}: ${forbidden.join(", ")}.`);
  }
  if (!Array.isArray(agent.TOOLS)) issues.push("TOOLS must be a list.");
  if (agent.MODEL_POLICY?.route !== "WORK_ORDER_MODEL_ROUTER" || !(agent.MODEL_POLICY.maxModelCalls >= 0 && agent.MODEL_POLICY.maxModelCalls <= WORK_ORDER_LIMITS.maxModelCalls)) issues.push("MODEL_POLICY must use the work order model router within limits.");
  if (agent.CONTEXT_SCOPE?.projectId !== agent.PROJECT_ID || agent.CONTEXT_SCOPE?.missionOnly !== true) issues.push("CONTEXT_SCOPE must be limited to the agent's own project and mission.");
  if (agent.RESOURCE_BUDGET?.preflight !== "REQUIRED") issues.push("RESOURCE_BUDGET must require the resource preflight.");
  if (!(agent.COST_BUDGET?.maxCostUsd >= 0 && agent.COST_BUDGET.maxCostUsd <= WORK_ORDER_LIMITS.maxCostUsd)) issues.push("COST_BUDGET exceeds the work order limit.");
  if (agent.LAST_HEARTBEAT !== null && Number.isNaN(Date.parse(agent.LAST_HEARTBEAT ?? ""))) issues.push("LAST_HEARTBEAT must be a timestamp or null.");
  return issues;
}

export function validateAgentRegistry(agents: readonly AgentRecord[], roles: readonly RoleDefinition[]): readonly string[] {
  const ids = agents.map((agent) => agent.AGENT_ID);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  return [...(duplicates.length > 0 ? [`Duplicate AGENT_ID: ${[...new Set(duplicates)].join(", ")}.`] : []), ...agents.flatMap((agent) => validateAgent(agent, roles).map((issue) => `${agent.AGENT_ID}: ${issue}`))];
}

export function agentRegistryPath(root: string, projectId: string): string {
  return join(phase5Dir(root, projectId), "agents.json");
}

/** Per-project agent registry. It may be empty; registering validates against the role registry and refuses duplicates. */
export class AgentRegistryStore {
  constructor(readonly path: string, readonly projectId: BuntyId<"PRJ">, private readonly roles: readonly RoleDefinition[]) {}

  static forProject(root: string, projectId: BuntyId<"PRJ">, roles: readonly RoleDefinition[]): AgentRegistryStore {
    return new AgentRegistryStore(agentRegistryPath(root, projectId), projectId, roles);
  }

  list(): AgentRecord[] {
    if (!existsSync(this.path)) return [];
    return (JSON.parse(readFileSync(this.path, "utf8")) as { agents: AgentRecord[] }).agents;
  }

  register(agent: AgentRecord): void {
    if (agent.PROJECT_ID !== this.projectId) throw new Error(`Agent for ${agent.PROJECT_ID} refused by the ${this.projectId} registry.`);
    const agents = [...this.list(), agent];
    const issues = validateAgentRegistry(agents, this.roles);
    if (issues.length > 0) throw new Error(`Agent registry refused ${agent.AGENT_ID}: ${issues.join(" ")}`);
    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ projectId: this.projectId, agents }, null, 2)}\n`);
    replaceFileSync(temporary, this.path);
  }
}
