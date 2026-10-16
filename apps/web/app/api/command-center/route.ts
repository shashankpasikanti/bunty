import { NextResponse } from "next/server";
import { authenticateRequest } from "../../../../../packages/ui/src/mission-http";
import { loadCommandCenterReadModel, normalizeCommandCenterProjectId } from "../command-center-read-model";
import { missionHttpContext } from "../request-context";

export async function GET(request: Request) {
  const context = missionHttpContext(request.headers);
  const auth = authenticateRequest(context, "RUN_READ", "RUN", "HTTP_API");
  if (!auth.ok) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const requested = new URL(request.url).searchParams.get("projectId");
  try {
    const projectId = normalizeCommandCenterProjectId(requested);
    const authorizationProjectId = projectId === "PRJ-BUNTY" ? "PRJ-PHASE1000" : projectId;
    if (!auth.principal.scope.projectIds.some((allowed) => String(allowed) === authorizationProjectId)) return NextResponse.json({ error: "Project is not authorized." }, { status: 403 });
    return NextResponse.json(loadCommandCenterReadModel(context.root, projectId));
  } catch (error) {
    const message = error instanceof Error && /Invalid project identifier|not registered/i.test(error.message) ? error.message : "Command Center read model is unavailable.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
