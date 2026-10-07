import { NextResponse } from "next/server";
import { handleSubmitCommand } from "../../../../../packages/ui/src/mission-http";
import { missionHttpContext } from "../request-context";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ status: "REJECTED", reason: "Request body must be JSON." }, { status: 400 });
  }
  const response = await handleSubmitCommand(missionHttpContext(request.headers), body);
  return NextResponse.json(response.body, { status: response.status });
}
