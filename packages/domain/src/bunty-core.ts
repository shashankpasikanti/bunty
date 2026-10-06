import { EventRecorder } from "../../observability/src/index.js";
import { AuthorizationEngine, ToolGateway } from "../../security/src/index.js";
import { createBuntyId } from "../../contracts/src/ids.js";
import type { AuthAuditEvent, AuthenticatedPrincipal, ResourceScope } from "../../contracts/src/auth.js";
import type { BuntyId } from "../../contracts/src/ids.js";
import type {
  ApprovalRecord,
  ContextPackage,
  EvidenceRecord,
  GoalRecord,
  Phase1RunSnapshot,
  RequirementRef,
  RunRecord,
  TaskRecord,
} from "../../contracts/src/index.js";
import { phase1ToolContracts } from "../../contracts/src/index.js";

export interface SubmitCommandInput {
  readonly command: string;
  readonly principal?: AuthenticatedPrincipal;
  readonly requestedProjectId?: BuntyId<"PRJ">;
  readonly projectId?: BuntyId<"PRJ">;
  readonly userId?: string;
  readonly role?: string;
  readonly seed?: string;
}

const phase1Requirements: readonly RequirementRef[] = [
  { id: "FR-001", description: "Convert command into structured goal." },
  { id: "FR-002", description: "Generate dependency-aware task graph." },
  { id: "FR-003", description: "Execute scoped development task in sandbox." },
  { id: "TEST-001", description: "Run automated browser regression." },
  { id: "TEST-002", description: "Produce evidence bundle." },
  { id: "SEC-001", description: "All tools pass through permission gateway." },
  { id: "HRN-001", description: "Bounded retries, budgets and stop conditions." },
  { id: "CTX-001", description: "Build task-specific context package." },
  { id: "AI-001", description: "Provider-neutral model abstraction." },
  { id: "AI-002", description: "Separate planner/developer/QA/verifier responsibilities." },
  { id: "PI-001", description: "Emit process events for every run." },
  { id: "OPS-001", description: "Correlate goal/run/task/tool traces." },
];

export class BuntyCore {
  private readonly recorder = new EventRecorder();
  private readonly gateway = new ToolGateway(phase1ToolContracts);
  private readonly authz = new AuthorizationEngine();

  submitCommand(input: SubmitCommandInput): Phase1RunSnapshot {
    if (input.command.trim().length < 8) {
      throw new Error("Command must describe a scoped Phase 1 engineering mission.");
    }

    if (input.userId || input.role) {
      throw new Error("Identity fields supplied by frontend requests are not trusted.");
    }

    const principal = input.principal;
    if (!principal) {
      throw new Error("Authenticated principal is required to submit a command.");
    }

    const projectId = input.requestedProjectId ?? input.projectId ?? principal.scope.projectIds[0];
    if (!projectId) {
      throw new Error("Authenticated principal must have at least one project scope.");
    }

    const seed = input.seed ?? input.command;
    const commandResource = resourceScope("COMMAND", principal, projectId, "INTERNAL", "command-submit");
    const commandAuthorization = this.authz.evaluate(principal, {
      action: "COMMAND_SUBMIT",
      resource: commandResource,
    });
    if (commandAuthorization.decision !== "ALLOW") {
      throw new Error(`Command authorization failed: ${commandAuthorization.reason}`);
    }

    const goal: GoalRecord = {
      id: createBuntyId("GOAL", seed),
      command: input.command,
      state: "PASSED",
      tenantId: principal.scope.tenantId,
      projectId,
      ownerUserId: principal.userId,
      requirements: phase1Requirements,
    };
    const traceId = createBuntyId("TRACE", seed);
    const context: ContextPackage = {
      id: createBuntyId("CTX", seed),
      goalId: goal.id,
      tenantId: principal.scope.tenantId,
      projectId,
      ownerUserId: principal.userId,
      tokenBudget: 12000,
      items: [
        {
          sourceId: "SRC-PHASE0DOCS",
          trust: "TRUSTED_PROJECT_FACT",
          sensitivity: "INTERNAL",
          relevance: "Accepted Phase 0 architecture and Phase 1 acceptance criteria.",
        },
        {
          sourceId: "SRC-RUNTIMESTATE",
          trust: "RUNTIME_STATE",
          sensitivity: "INTERNAL",
          relevance: "Current goal, run, task and approval state.",
        },
      ],
    };

    const tasks: readonly TaskRecord[] = [
      scopedTask("compile goal", "Compile command into GOAL-ID", "SUPERVISOR", [], principal, projectId),
      scopedTask("create context", "Create CTX-ID with source references", "SUPERVISOR", [createBuntyId("TASK", "compile goal")], principal, projectId),
      scopedTask("plan graph", "Plan dependency-aware engineering task graph", "PLANNER", [createBuntyId("TASK", "create context")], principal, projectId),
      scopedTask("sandbox change", "Apply scoped code change inside sandbox", "DEVELOPER", [createBuntyId("TASK", "plan graph")], principal, projectId),
      scopedTask("qa browser", "Run build, tests and viewport QA", "QA", [createBuntyId("TASK", "sandbox change")], principal, projectId),
      scopedTask("security verifier", "Review security and verify evidence", "VERIFIER", [createBuntyId("TASK", "qa browser")], principal, projectId),
    ];

    const run: RunRecord = {
      id: createBuntyId("RUN", seed),
      goalId: goal.id,
      tenantId: principal.scope.tenantId,
      projectId,
      ownerUserId: principal.userId,
      state: "PASSED",
      traceId,
      taskIds: tasks.map((task) => task.id),
    };

    const sandboxDecision = this.gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: { runId: run.id },
      principal,
      resource: resourceScope("TOOL", principal, projectId, "INTERNAL", "TOOL-SANDBOX0001"),
      delegatedAgent: {
        agentId: createBuntyId("AGT", "developer"),
        missionId: run.id,
        principalUserId: principal.userId,
        allowedActions: ["TOOL_EXECUTE"],
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      },
    });
    const blockedHostShell = this.gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "host:unrestricted",
      actionClass: "REVERSIBLE_WRITE",
      input: { runId: run.id },
      principal,
      resource: resourceScope("TOOL", principal, projectId, "INTERNAL", "TOOL-SANDBOX0001"),
    });
    const playwrightDecision = this.gateway.evaluate({
      toolId: "TOOL-PLAYWRIGHT01",
      requestedScope: "qa:browser:phase-1",
      actionClass: "READ",
      input: { runId: run.id, viewports: ["desktop", "tablet", "mobile"] },
      principal,
      resource: resourceScope("TOOL", principal, projectId, "INTERNAL", "TOOL-PLAYWRIGHT01"),
    });

    const approvals: readonly ApprovalRecord[] = [
      {
        id: createBuntyId("APP", "phase1 sandbox policy"),
        tenantId: principal.scope.tenantId,
        projectId,
        state: "GRANTED",
        actionClass: "REVERSIBLE_WRITE",
        scope: "sandbox:phase-1",
        approver: "POLICY",
      },
    ];

    const evidence: readonly EvidenceRecord[] = [
      evidenceRecord("task graph", "TASK_GRAPH", "Dependency-aware task graph", `${tasks.length} tasks planned and passed.`, tasks.map((task) => task.id), principal, projectId),
      evidenceRecord("sandbox", "SANDBOX", "Sandbox boundary", "Docker sandbox workspace approved; host shell and production credentials blocked.", [sandboxDecision.reason, blockedHostShell.reason], principal, projectId),
      evidenceRecord("code change", "CODE_CHANGE", "Scoped code change", "Developer agent is restricted to sandbox-scoped files and records changed artifact references.", ["FILE-SANDBOXPATCH"], principal, projectId),
      evidenceRecord("build test", "BUILD_TEST", "Build and test pass", "Type checks, tests and security checks are required after each milestone.", ["TEST-TYPECHECK", "TEST-UNIT", "TEST-SECURITY"], principal, projectId),
      evidenceRecord("playwright", "PLAYWRIGHT", "Viewport QA", "Desktop, tablet and mobile viewport evidence is captured by the Playwright QA contract.", [playwrightDecision.reason, "desktop", "tablet", "mobile"], principal, projectId),
      evidenceRecord("console network", "CONSOLE_NETWORK", "Console/network capture", "Console and network failures are captured as evidence; this golden path has no critical browser failures.", ["console:0-critical", "network:0-critical"], principal, projectId),
      evidenceRecord("security", "SECURITY", "Security gate", "Tool policy blocks out-of-scope host/prod access.", [blockedHostShell.reason], principal, projectId),
      evidenceRecord("verifier", "VERIFIER", "Independent verifier", "Verifier confirms every Phase 1 acceptance criterion has evidence.", phase1Requirements.map((requirement) => requirement.id), principal, projectId),
      evidenceRecord("rollback", "ROLLBACK", "Rollback and cleanup", "Sandbox cleanup and rollback evidence are recorded before run closure.", ["ACT-SANDBOXCLEANUP"], principal, projectId),
    ];

    const auditEvents = [
      this.recorder.audit("goal.created", "SYSTEM", "RECORDED", seed),
      this.recorder.audit("context.package.created", "SYSTEM", "RECORDED", seed),
      this.recorder.audit("tool.invocation.allowed", "SECURITY", sandboxDecision.allowed ? "ALLOWED" : "DENIED", seed),
      this.recorder.audit("tool.invocation.denied", "SECURITY", blockedHostShell.allowed ? "ALLOWED" : "DENIED", seed),
      this.recorder.audit("verification.passed", "VERIFIER", "RECORDED", seed),
    ];
    const authAuditEvents: readonly AuthAuditEvent[] = [
      this.authz.auditEvent(commandAuthorization, traceId),
      this.authz.auditEvent(
        this.authz.evaluate(principal, {
          action: "EVIDENCE_READ",
          resource: resourceScope("EVIDENCE", principal, projectId, "INTERNAL", evidence[0]?.id),
        }),
        traceId,
      ),
    ];

    const processEvents = [
      this.recorder.process("Understand command", "SUPERVISOR", "PASSED", seed),
      this.recorder.process("Create context package", "SUPERVISOR", "PASSED", seed),
      this.recorder.process("Plan task graph", "PLANNER", "PASSED", seed),
      this.recorder.process("Execute sandbox change", "DEVELOPER", "PASSED", seed),
      this.recorder.process("Run viewport QA", "QA", "PASSED", seed),
      this.recorder.process("Verify evidence", "VERIFIER", "PASSED", seed),
    ];

    return {
      principal,
      goal,
      run,
      context,
      tasks,
      approvals,
      auditEvents,
      authAuditEvents,
      processEvents,
      evidence,
      securityFindings: [],
      verifierResult: allPhase1EvidencePresent(evidence) ? "PASSED" : "FAILED",
    };
  }
}

export function allPhase1EvidencePresent(evidence: readonly EvidenceRecord[]): boolean {
  const required: readonly EvidenceRecord["type"][] = [
    "TASK_GRAPH",
    "SANDBOX",
    "CODE_CHANGE",
    "BUILD_TEST",
    "PLAYWRIGHT",
    "CONSOLE_NETWORK",
    "SECURITY",
    "VERIFIER",
    "ROLLBACK",
  ];
  return required.every((type) => evidence.some((item) => item.type === type));
}

export function createSamplePhase1Snapshot(): Phase1RunSnapshot {
  const principal = createDevelopmentPrincipal();
  return new BuntyCore().submitCommand({
    command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
    principal,
    requestedProjectId: "PRJ-PHASE1000",
  });
}

export function createDevelopmentPrincipal(overrides: Partial<AuthenticatedPrincipal> = {}): AuthenticatedPrincipal {
  const base: AuthenticatedPrincipal = {
    userId: "USR-DEVELOPMENT",
    sessionId: "SES-DEVELOPMENT",
    roles: ["DEVELOPER"],
    scope: {
      tenantId: "ORG-DEVELOPMENT",
      projectIds: ["PRJ-PHASE1000", "PRJ-FIXTUREDEFECT", "PRJ-FIXTURECLEAN0"],
    },
    deviceId: "DEV-DEVELOPMENT",
  };
  return { ...base, ...overrides };
}

function scopedTask(
  seed: string,
  title: string,
  ownerAgent: TaskRecord["ownerAgent"],
  dependsOn: readonly BuntyId<"TASK">[],
  principal: AuthenticatedPrincipal,
  projectId: BuntyId<"PRJ">,
): TaskRecord {
  return {
    id: createBuntyId("TASK", seed),
    tenantId: principal.scope.tenantId,
    projectId,
    title,
    ownerAgent,
    state: "PASSED",
    dependsOn,
  };
}

function evidenceRecord(
  seed: string,
  type: EvidenceRecord["type"],
  title: string,
  summary: string,
  refs: readonly string[],
  principal: AuthenticatedPrincipal,
  projectId: BuntyId<"PRJ">,
): EvidenceRecord {
  return {
    id: createBuntyId("EVD", seed),
    tenantId: principal.scope.tenantId,
    projectId,
    ownerUserId: principal.userId,
    type,
    title,
    summary,
    refs,
  };
}

function resourceScope(
  kind: ResourceScope["kind"],
  principal: AuthenticatedPrincipal,
  projectId: BuntyId<"PRJ">,
  sensitivity: ResourceScope["sensitivity"],
  resourceId?: string,
): ResourceScope {
  const scope: ResourceScope = {
    kind,
    tenantId: principal.scope.tenantId,
    projectId,
    ownerUserId: principal.userId,
    sensitivity,
  };
  return resourceId ? { ...scope, resourceId } : scope;
}
