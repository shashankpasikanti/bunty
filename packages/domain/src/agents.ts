import type { AgentRole } from "../../contracts/src/phase1.js";

export interface AgentContract {
  readonly role: AgentRole;
  readonly version: string;
  readonly responsibility: string;
  readonly maxSteps: number;
  readonly maxRetries: number;
  readonly forbiddenTools: readonly string[];
}

export const phase1AgentContracts: readonly AgentContract[] = [
  {
    role: "SUPERVISOR",
    version: "1.0.0",
    responsibility: "Own the bounded run lifecycle, budgets, approvals, handoffs and stop conditions.",
    maxSteps: 16,
    maxRetries: 1,
    forbiddenTools: ["host:unrestricted", "prod:*"],
  },
  {
    role: "PLANNER",
    version: "1.0.0",
    responsibility: "Compile a dependency-aware task graph from the goal and context package.",
    maxSteps: 8,
    maxRetries: 1,
    forbiddenTools: ["sandbox:write", "prod:*"],
  },
  {
    role: "DEVELOPER",
    version: "1.0.0",
    responsibility: "Apply scoped code changes inside the sandbox only.",
    maxSteps: 8,
    maxRetries: 1,
    forbiddenTools: ["host:unrestricted", "prod:*", "secrets:*"],
  },
  {
    role: "QA",
    version: "1.0.0",
    responsibility: "Run build, tests and viewport checks, then capture evidence.",
    maxSteps: 8,
    maxRetries: 1,
    forbiddenTools: ["prod:*", "secrets:*"],
  },
  {
    role: "SECURITY",
    version: "1.0.0",
    responsibility: "Validate tool scope, credential isolation and critical security findings.",
    maxSteps: 8,
    maxRetries: 0,
    forbiddenTools: ["prod:*"],
  },
  {
    role: "VERIFIER",
    version: "1.0.0",
    responsibility: "Independently compare evidence against Phase 1 acceptance criteria.",
    maxSteps: 8,
    maxRetries: 0,
    forbiddenTools: ["sandbox:write", "prod:*"],
  },
];
