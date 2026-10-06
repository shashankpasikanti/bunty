import { NextResponse } from "next/server";
import { applyMissionAction } from "../../../../../../../packages/ui/src/index";
import { updateMission } from "../../../mission-store";

export async function POST(request: Request, context: { params: Promise<{ runId: string }> }) {
  const { runId } = await context.params;
  try {
    const body = await request.json();
    const result = updateMission(runId, (mission) => applyMissionAction(mission, { ...body, runId }));
    if (!result) {
      return NextResponse.json({ status: "NOT_FOUND", reason: "Mission not found." }, { status: 404 });
    }
    return NextResponse.json({
      status: "UPDATED",
      contract: result.contract,
      mission: result.mission,
      understanding: result.understanding,
      currentApproval: result.currentApproval,
      stages: result.stages,
      events: result.events,
      records: result.records,
    });
  } catch (error) {
    return NextResponse.json(
      {
        status: "REJECTED",
        reason: String(error instanceof Error ? error.message : error),
      },
      { status: 400 },
    );
  }
}
