import type { MissionRunRow } from "../../database/src/mission-repository.js";
import type { ExecutorInput } from "../../../services/engineering-executor/src/types.js";
import { terminalMissionStates, type MissionControlResult } from "./mission-control.js";

export function toMissionRunRow(result: MissionControlResult): MissionRunRow {
  const executorResult = result.execution?.result;
  const approval = result.currentApproval;
  return {
    runId: result.mission.runId,
    goalId: result.mission.goalId,
    traceId: result.mission.traceId,
    projectId: result.contract.projectId,
    tenantId: result.contract.tenantId,
    principalUserId: result.contract.principalUserId,
    status: result.mission.status,
    executor: result.understanding.project.executor,
    runtimePathVerified: result.mission.runtimePathVerified,
    missionOutcomeVerified: result.mission.missionOutcomeVerified,
    createdAt: result.mission.createdAt,
    tasks: result.snapshot.tasks.map((task) => ({ taskId: task.id, title: task.title, state: task.state })),
    ...(approval
      ? { approval: { approvalId: approval.id, state: approval.state, actionClass: approval.actionClass, scope: approval.scope, ...(approval.decidedBy ? { decidedBy: approval.decidedBy } : {}), ...(approval.decidedAt ? { decidedAt: approval.decidedAt } : {}) } }
      : {}),
    events: result.events.map((event) => ({ eventId: event.eventId, ...(event.taskId ? { taskId: event.taskId } : {}), type: event.type, state: event.state, detail: event.detail, occurredAt: event.timestamp })),
    ...(executorResult
      ? {
          result: {
            outcome: executorResult.outcome,
            ...(executorResult.verifier ? { verifierVerdict: executorResult.verifier.verdict } : {}),
            missionOutcomeVerified: result.mission.missionOutcomeVerified,
            filesChanged: executorResult.filesChanged.length,
            testsRun: executorResult.testsRun.length,
            ...(executorResult.model ? { model: `${executorResult.model.provider}/${executorResult.model.model}` } : {}),
            ...(executorResult.budget.costUsd !== undefined ? { costUsd: executorResult.budget.costUsd } : {}),
            completedAt: executorResult.completedAt,
            payload: executorResult,
          },
        }
      : {}),
    state: result,
  };
}

export function isTerminalMission(result: MissionControlResult): boolean {
  return terminalMissionStates.includes(result.mission.status);
}

export function buildExecutorInput(result: MissionControlResult, root: string): ExecutorInput {
  const approval = result.currentApproval;
  if (!approval || approval.state !== "GRANTED") throw new Error("Executor requires a granted approval.");
  return {
    principal: {
      userId: result.contract.principalUserId,
      sessionId: result.contract.sessionId,
      roles: ["DEVELOPER"],
      scope: { tenantId: result.contract.tenantId, projectIds: [result.contract.projectId] },
    },
    projectId: result.contract.projectId,
    runId: result.mission.runId,
    traceId: result.mission.traceId,
    approval: { id: approval.id, state: approval.state, actionClass: approval.actionClass, scope: approval.scope, projectId: approval.projectId, runId: approval.runId },
    goal: result.understanding.goal,
    restrictions: approval.restrictions,
    root,
  };
}
