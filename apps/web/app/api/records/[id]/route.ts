import { NextResponse } from "next/server";
import { buildCommandCenterModel } from "../../../../../../packages/ui/src/index";
import { handleRecordLookup } from "../../../../../../packages/ui/src/mission-http";
import { missionHttpContext } from "../../request-context";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const response = await handleRecordLookup(missionHttpContext(request.headers), id, (mission) => buildCommandCenterModel(undefined, mission).records);
  return NextResponse.json(response.body, { status: response.status });
}
