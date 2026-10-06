import { createCodingModelAdapter, loadModelEnv } from "../../../../intelligence/models/src/model-adapter";
import { budgetLimitsFromEnv } from "../../../../services/engineering-executor/src/budget";
import { runEngineeringMission } from "../../../../services/engineering-executor/src/executor";
import type { ExecutorResult } from "../../../../services/engineering-executor/src/types";
import { buildExecutorInput, completeMissionExecution, recordExecutorEvent, type MissionControlResult } from "../../../../packages/ui/src/index";
import { isRunActive, markRunActive, updateMission } from "./mission-store";

export function startMissionExecution(mission: MissionControlResult): void {
  const runId = mission.mission.runId;
  if (isRunActive(runId)) return;
  markRunActive(runId, true);
  const root = process.cwd();
  void (async () => {
    let result: ExecutorResult | undefined;
    try {
      const env = loadModelEnv(root);
      result = await runEngineeringMission(buildExecutorInput(mission, root), {
        modelFactory: () => createCodingModelAdapter(env),
        budgetLimits: budgetLimitsFromEnv(env),
        onEvent: async (event) => {
          await updateMission(runId, (current) => (current.mission.status === "EXECUTING" ? recordExecutorEvent(current, event) : current));
        },
      });
    } catch (error) {
      const now = new Date().toISOString();
      result = {
        outcome: "FAILED",
        missionOutcomeVerified: false,
        problemFound: "Executor could not start.",
        filesChanged: [],
        diff: "",
        testsRun: [],
        remainingRisk: ["The executor refused or failed before touching any code."],
        budget: { modelCalls: 0, elapsedMs: 0, retries: 0, limits: budgetLimitsFromEnv({}) },
        evidence: [],
        tools: [],
        deniedModelRequests: [],
        startedAt: now,
        completedAt: now,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      const finalResult = result;
      if (finalResult) await updateMission(runId, (current) => (current.mission.status === "EXECUTING" ? completeMissionExecution(current, finalResult) : current)).catch((error: unknown) => console.error(`[bunty] Failed to complete ${runId}:`, error));
      markRunActive(runId, false);
    }
  })();
}
