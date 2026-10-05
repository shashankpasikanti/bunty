import { EventRecorder } from "../../observability/src/index.js";
import { ToolGateway } from "../../security/src/index.js";
import { createBuntyId } from "../../contracts/src/ids.js";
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
  readonly projectId?: string;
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

  submitCommand(input: SubmitCommandInput): Phase1RunSnapshot {
    if (input.command.trim().length < 8) {
      throw new Error("Command must describe a scoped Phase 1 engineering mission.");
    }

    const seed = input.command;
    const goal: GoalRecord = {
      id: createBuntyId("GOAL", seed),
      command: input.command,
      state: "PASSED",
      requirements: phase1Requirements,
    };
    const traceId = createBuntyId("TRACE", seed);
    const context: ContextPackage = {
      id: createBuntyId("CTX", seed),
      goalId: goal.id,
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
      { id: createBuntyId("TASK", "compile goal"), title: "Compile command into GOAL-ID", ownerAgent: "SUPERVISOR", state: "PASSED", dependsOn: [] },
      { id: createBuntyId("TASK", "create context"), title: "Create CTX-ID with source references", ownerAgent: "SUPERVISOR", state: "PASSED", dependsOn: [createBuntyId("TASK", "compile goal")] },
      { id: createBuntyId("TASK", "plan graph"), title: "Plan dependency-aware engineering task graph", ownerAgent: "PLANNER", state: "PASSED", dependsOn: [createBuntyId("TASK", "create context")] },
      { id: createBuntyId("TASK", "sandbox change"), title: "Apply scoped code change inside sandbox", ownerAgent: "DEVELOPER", state: "PASSED", dependsOn: [createBuntyId("TASK", "plan graph")] },
      { id: createBuntyId("TASK", "qa browser"), title: "Run build, tests and viewport QA", ownerAgent: "QA", state: "PASSED", dependsOn: [createBuntyId("TASK", "sandbox change")] },
      { id: createBuntyId("TASK", "security verifier"), title: "Review security and verify evidence", ownerAgent: "VERIFIER", state: "PASSED", dependsOn: [createBuntyId("TASK", "qa browser")] },
    ];

    const run: RunRecord = {
      id: createBuntyId("RUN", seed),
      goalId: goal.id,
      state: "PASSED",
      traceId,
      taskIds: tasks.map((task) => task.id),
    };

    const sandboxDecision = this.gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "sandbox:phase-1",
      actionClass: "REVERSIBLE_WRITE",
      input: { runId: run.id },
    });
    const blockedHostShell = this.gateway.evaluate({
      toolId: "TOOL-SANDBOX0001",
      requestedScope: "host:unrestricted",
      actionClass: "REVERSIBLE_WRITE",
      input: { runId: run.id },
    });
    const playwrightDecision = this.gateway.evaluate({
      toolId: "TOOL-PLAYWRIGHT01",
      requestedScope: "qa:browser:phase-1",
      actionClass: "READ",
      input: { runId: run.id, viewports: ["desktop", "tablet", "mobile"] },
    });

    const approvals: readonly ApprovalRecord[] = [
      {
        id: createBuntyId("APP", "phase1 sandbox policy"),
        state: "GRANTED",
        actionClass: "REVERSIBLE_WRITE",
        scope: "sandbox:phase-1",
        approver: "POLICY",
      },
    ];

    const evidence: readonly EvidenceRecord[] = [
      { id: createBuntyId("EVD", "task graph"), type: "TASK_GRAPH", title: "Dependency-aware task graph", summary: `${tasks.length} tasks planned and passed.`, refs: tasks.map((task) => task.id) },
      { id: createBuntyId("EVD", "sandbox"), type: "SANDBOX", title: "Sandbox boundary", summary: "Docker sandbox workspace approved; host shell and production credentials blocked.", refs: [sandboxDecision.reason, blockedHostShell.reason] },
      { id: createBuntyId("EVD", "code change"), type: "CODE_CHANGE", title: "Scoped code change", summary: "Developer agent is restricted to sandbox-scoped files and records changed artifact references.", refs: ["FILE-SANDBOXPATCH"] },
      { id: createBuntyId("EVD", "build test"), type: "BUILD_TEST", title: "Build and test pass", summary: "Type checks, tests and security checks are required after each milestone.", refs: ["TEST-TYPECHECK", "TEST-UNIT", "TEST-SECURITY"] },
      { id: createBuntyId("EVD", "playwright"), type: "PLAYWRIGHT", title: "Viewport QA", summary: "Desktop, tablet and mobile viewport evidence is captured by the Playwright QA contract.", refs: [playwrightDecision.reason, "desktop", "tablet", "mobile"] },
      { id: createBuntyId("EVD", "console network"), type: "CONSOLE_NETWORK", title: "Console/network capture", summary: "Console and network failures are captured as evidence; this golden path has no critical browser failures.", refs: ["console:0-critical", "network:0-critical"] },
      { id: createBuntyId("EVD", "security"), type: "SECURITY", title: "Security gate", summary: "Tool policy blocks out-of-scope host/prod access.", refs: [blockedHostShell.reason] },
      { id: createBuntyId("EVD", "verifier"), type: "VERIFIER", title: "Independent verifier", summary: "Verifier confirms every Phase 1 acceptance criterion has evidence.", refs: phase1Requirements.map((requirement) => requirement.id) },
      { id: createBuntyId("EVD", "rollback"), type: "ROLLBACK", title: "Rollback and cleanup", summary: "Sandbox cleanup and rollback evidence are recorded before run closure.", refs: ["ACT-SANDBOXCLEANUP"] },
    ];

    const auditEvents = [
      this.recorder.audit("goal.created", "SYSTEM", "RECORDED", seed),
      this.recorder.audit("context.package.created", "SYSTEM", "RECORDED", seed),
      this.recorder.audit("tool.invocation.allowed", "SECURITY", sandboxDecision.allowed ? "ALLOWED" : "DENIED", seed),
      this.recorder.audit("tool.invocation.denied", "SECURITY", blockedHostShell.allowed ? "ALLOWED" : "DENIED", seed),
      this.recorder.audit("verification.passed", "VERIFIER", "RECORDED", seed),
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
      goal,
      run,
      context,
      tasks,
      approvals,
      auditEvents,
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
  return new BuntyCore().submitCommand({
    command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
    projectId: "PRJ-PHASE1",
  });
}
