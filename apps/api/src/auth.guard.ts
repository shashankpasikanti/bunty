import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from "@nestjs/common";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import { createDevelopmentPrincipal } from "../../../packages/domain/src/index.js";
import {
  InMemoryAuthAuditSink,
  InMemorySessionStore,
  resolveRequestAuthMode,
  resolveRequestPrincipal,
  unauthenticatedAuditEvent,
  type RequestAuthConfig,
} from "../../../packages/security/src/index.js";

export interface ApiRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers: Record<string, string | string[] | undefined>;
  buntyPrincipal?: AuthenticatedPrincipal;
}

export const apiAuthAuditSink = new InMemoryAuthAuditSink((record) => {
  if (record.decision !== "ALLOW") console.warn(`[bunty-api] auth ${record.decision} ${record.action} ${record.resourceKind} by ${record.principalUserId}: ${record.reason}`);
});
export const apiSessionStore = new InMemorySessionStore();

export function apiAuthConfig(env: NodeJS.ProcessEnv = process.env): RequestAuthConfig {
  const mode = resolveRequestAuthMode(env["BUNTY_AUTH_MODE"]);
  return mode === "development"
    ? { mode, developmentPrincipal: createDevelopmentPrincipal({ roles: ["DEVELOPER", "REVIEWER"] }) }
    : { mode, sessionStore: apiSessionStore };
}

export function headerSource(headers: ApiRequest["headers"]) {
  return {
    get(name: string): string | undefined {
      const value = headers[name.toLowerCase()];
      return Array.isArray(value) ? value[0] : value;
    },
  };
}

@Injectable()
export class ApiAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<ApiRequest>();
    if (request.method === "GET" && /\/health\/?$/.test(request.url ?? "")) return true;
    const result = resolveRequestPrincipal(headerSource(request.headers), apiAuthConfig());
    if (!result.authenticated || !result.principal) {
      apiAuthAuditSink.record(unauthenticatedAuditEvent("COMMAND_SUBMIT", "COMMAND", result.reason, request.url), "HTTP_API");
      throw new UnauthorizedException({ code: "SEC_APP_UNAUTHENTICATED", reason: result.reason });
    }
    request.buntyPrincipal = result.principal;
    return true;
  }
}
