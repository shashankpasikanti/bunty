import { NextResponse } from "next/server";
import { submitMissionCommand } from "../../../../../packages/ui/src/index";
import { rememberMission } from "../mission-store";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const result = rememberMission(submitMissionCommand(body));
    return NextResponse.json({
      status: "ACCEPTED",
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
