import { NextResponse } from "next/server";
import { AuthorizationEngine } from "../../../../../../../packages/security/src/auth";
import { authenticateRequest } from "../../../../../../../packages/ui/src/mission-http";
import { readReverseEngineeringResult, reverseEngineerProject, reverseEngineeringProjectScopeAllowed } from "../../../../../../../services/self-development/src/reverse-engineering-engine";
import { missionHttpContext } from "../../../request-context";

function projectIdOf(value: unknown): string | null {
  return typeof value === "string" && /^PRJ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(value) ? value : null;
}

function denied(message: string, status = 403) { return NextResponse.json({ status: "DENIED", reason: message }, { status }); }

function authorize(context: ReturnType<typeof missionHttpContext>, projectId: string) {
  const auth = authenticateRequest(context, "RUN_READ", "RUN", "HTTP_API", projectId);
  if (!auth.ok) return { response: NextResponse.json(auth.response.body, { status: auth.response.status }) };
  if (!reverseEngineeringProjectScopeAllowed(auth.principal, context.root, projectId)) return { response: denied("Project is not registered with a readable workspace or is outside the principal's project scope.") };
  const decision = new AuthorizationEngine().evaluate(auth.principal, { action: "RUN_READ", resource: { kind: "RUN", resourceId: projectId, tenantId: auth.principal.scope.tenantId, sensitivity: "INTERNAL" } });
  if (decision.decision !== "ALLOW") return { response: denied(decision.reason) };
  return { principal: auth.principal };
}

export async function GET(request: Request) {
  const context = missionHttpContext(request.headers);
  const projectId = projectIdOf(new URL(request.url).searchParams.get("projectId"));
  if (!projectId) return denied("A valid projectId is required.", 400);
  const authorization = authorize(context, projectId);
  if (authorization.response) return authorization.response;
  const result = readReverseEngineeringResult(context.root, projectId);
  return NextResponse.json({ status: result ? "AVAILABLE" : "UNKNOWN", result });
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return denied("Request body must be JSON.", 400); }
  const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const projectId = projectIdOf(input.projectId);
  if (!projectId || input.action !== "INSPECT") return denied("Only the structured INSPECT operation is supported.", 400);
  const context = missionHttpContext(request.headers);
  const authorization = authorize(context, projectId);
  if (authorization.response) return authorization.response;
  try {
    const result = await reverseEngineerProject(context.root, projectId);
    return NextResponse.json({ status: "AVAILABLE", result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reverse engineering was blocked.";
    return NextResponse.json({ status: "BLOCKED", reason: message }, { status: 400 });
  }
}
