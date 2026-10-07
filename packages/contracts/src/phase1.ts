import type { BuntyId } from "./ids.js";
import type { AuthAuditEvent, AuthenticatedPrincipal } from "./auth.js";
import type { ApprovalState, GoalState, RunState, TaskState } from "./states.js";
import type { ToolActionClass } from "./tool-contracts.js";

export type AgentRole = "SUPERVISOR" | "PLANNER" | "DEVELOPER" | "QA" | "SECURITY" | "VERIFIER";

export interface RequirementRef {
  readonly id: string;
  readonly description: string;
}

export interface GoalRecord {
  readonly id: BuntyId<"GOAL">;
  readonly command: string;
  readonly state: GoalState;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly ownerUserId?: BuntyId<"USR">;
  readonly requirements: readonly RequirementRef[];
}

export interface ContextItem {
  readonly sourceId: BuntyId<"SRC">;
  readonly trust: "TRUSTED_PROJECT_FACT" | "UNTRUSTED_EVIDENCE" | "RUNTIME_STATE";
  readonly sensitivity: "PUBLIC" | "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";
  readonly relevance: string;
}

export interface ContextPackage {
  readonly id: BuntyId<"CTX">;
  readonly goalId: BuntyId<"GOAL">;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly ownerUserId?: BuntyId<"USR">;
  readonly items: readonly ContextItem[];
  readonly tokenBudget: number;
}

export interface TaskRecord {
  readonly id: BuntyId<"TASK">;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly title: string;
  readonly ownerAgent: AgentRole;
  readonly state: TaskState;
  readonly dependsOn: readonly BuntyId<"TASK">[];
}

export interface RunRecord {
  readonly id: BuntyId<"RUN">;
  readonly goalId: BuntyId<"GOAL">;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly ownerUserId?: BuntyId<"USR">;
  readonly state: RunState;
  readonly traceId: BuntyId<"TRACE">;
  readonly taskIds: readonly BuntyId<"TASK">[];
}

export interface ApprovalRecord {
  readonly id: BuntyId<"APP">;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly state: ApprovalState;
  readonly actionClass: ToolActionClass;
  readonly scope: string;
  readonly approver: "POLICY" | "HUMAN";
}

export interface ProcessEvent {
  readonly id: BuntyId<"EVT">;
  readonly caseId: BuntyId<"CASE">;
  readonly processId: BuntyId<"PROC">;
  readonly activity: string;
  readonly actor: AgentRole | "SYSTEM";
  readonly status: "PASSED" | "FAILED" | "DENIED" | "RECORDED";
  readonly traceId: BuntyId<"TRACE">;
}

export interface AuditEvent {
  readonly id: BuntyId<"EVT">;
  readonly eventName: string;
  readonly actor: AgentRole | "SYSTEM";
  readonly status: "ALLOWED" | "DENIED" | "RECORDED";
  readonly traceId: BuntyId<"TRACE">;
}

export interface EvidenceRecord {
  readonly id: BuntyId<"EVD">;
  readonly tenantId?: BuntyId<"ORG">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly ownerUserId?: BuntyId<"USR">;
  readonly type:
    | "TASK_GRAPH"
    | "SANDBOX"
    | "CODE_CHANGE"
    | "BUILD_TEST"
    | "PLAYWRIGHT"
    | "CONSOLE_NETWORK"
    | "SECURITY"
    | "VERIFIER"
    | "ROLLBACK"
    | "INSPECTION"
    | "REPRODUCTION"
    | "ROOT_CAUSE"
    | "BUDGET"
    | "BASELINE"
    | "ACCEPTANCE"
    | "ERROR_RECORD"
    | "MISSION_HISTORY";
  readonly title: string;
  readonly summary: string;
  readonly refs: readonly string[];
}

export interface Phase1RunSnapshot {
  readonly principal?: AuthenticatedPrincipal;
  readonly goal: GoalRecord;
  readonly run: RunRecord;
  readonly context: ContextPackage;
  readonly tasks: readonly TaskRecord[];
  readonly approvals: readonly ApprovalRecord[];
  readonly auditEvents: readonly AuditEvent[];
  readonly authAuditEvents?: readonly AuthAuditEvent[];
  readonly processEvents: readonly ProcessEvent[];
  readonly evidence: readonly EvidenceRecord[];
  readonly securityFindings: readonly string[];
  readonly verifierResult: "PASSED" | "FAILED";
}
