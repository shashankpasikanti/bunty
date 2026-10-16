import { NextResponse } from "next/server";
import { AuthorizationEngine } from "../../../../../../packages/security/src/auth";
import { authenticateRequest } from "../../../../../../packages/ui/src/mission-http";
import { UniversalProjectOperator, operatorProjectScopeAllowed, readUniversalOperatorState } from "../../../../../../services/self-development/src/universal-project-operator";
import { missionHttpContext } from "../../request-context";

function projectIdOf(value: unknown): string | null {
  return typeof value === "string" && /^PRJ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(value) ? value : null;
}

function denied(message: string, status = 403) { return NextResponse.json({ status: "DENIED", reason: message }, { status }); }

function operatorAuth(context: ReturnType<typeof missionHttpContext>, projectId: string, write: boolean) {
  const auth = authenticateRequest(context, write ? "APPROVAL_GRANT" : "RUN_READ", write ? "APPROVAL" : "RUN", "HTTP_API", projectId);
  if (!auth.ok) return { response: NextResponse.json(auth.response.body, { status: auth.response.status }) };
  if (!operatorProjectScopeAllowed(auth.principal, context.root, projectId)) return { response: denied("Project is not registered for the universal operator or is outside the principal's project scope.") };
  const decision = new AuthorizationEngine().evaluate(auth.principal, { action: write ? "APPROVAL_GRANT" : "RUN_READ", resource: { kind: write ? "APPROVAL" : "RUN", resourceId: projectId, tenantId: auth.principal.scope.tenantId, sensitivity: "INTERNAL" } });
  if (decision.decision !== "ALLOW") return { response: denied(decision.reason) };
  return { principal: auth.principal };
}

export async function GET(request: Request) {
  const context = missionHttpContext(request.headers);
  const projectId = projectIdOf(new URL(request.url).searchParams.get("projectId"));
  if (!projectId) return denied("A valid projectId is required.", 400);
  const authorization = operatorAuth(context, projectId, false);
  if (authorization.response) return authorization.response;
  return NextResponse.json(readUniversalOperatorState(context.root, projectId));
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return denied("Request body must be JSON.", 400); }
  const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const projectId = projectIdOf(input.projectId);
  const action = input.action;
  if (!projectId || (action !== "PREPARE" && action !== "APPROVE" && action !== "REJECT")) return denied("Only PREPARE, APPROVE and REJECT are supported structured operations.", 400);
  const write = action !== "PREPARE";
  const context = missionHttpContext(request.headers);
  const authorization = operatorAuth(context, projectId, write);
  if (authorization.response) return authorization.response;
  try {
    const operator = new UniversalProjectOperator(context.root);
    if (action === "PREPARE") return NextResponse.json({ status: "PROPOSED", proposal: await operator.prepare(projectId) });
    if (typeof input.proposalId !== "string" || input.proposalId.length < 12) return denied("A current proposalId is required for approval decisions.", 400);
    const result = await operator.decide({ projectId, proposalId: input.proposalId, decision: action, actor: authorization.principal!.userId });
    return NextResponse.json({ status: result.STATUS, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Universal operator action failed.";
    const status = /STALE_OPERATOR_PROPOSAL/.test(message) ? 409 : 400;
    return NextResponse.json({ status: "BLOCKED", reason: message }, { status });
  }
}
