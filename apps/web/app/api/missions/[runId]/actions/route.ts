import { NextResponse } from "next/server";
import { isExecutorMission } from "../../../../../../../packages/ui/src/index";
import { handleMissionAction } from "../../../../../../../packages/ui/src/mission-http";
import { missionHttpContext } from "../../../request-context";
import { startMissionExecution } from "../../../mission-runner";

export async function POST(request: Request, context: { params: Promise<{ runId: string }> }) {
  const { runId } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ status: "REJECTED", reason: "Request body must be JSON." }, { status: 400 });
  }
  const response = await handleMissionAction(missionHttpContext(request.headers), runId, body);
  const result = response.mission;
  if (response.status === 200 && result && result.mission.status === "EXECUTING" && isExecutorMission(result)) startMissionExecution(result);
  return NextResponse.json(response.body, { status: response.status });
}
