import type { AuthenticatedPrincipal } from "../../contracts/src/auth.js";
import { DevelopmentAuthAdapter, FailClosedAuthAdapter, SessionAuthAdapter, sessionCookiePolicy, type AuthAdapter, type AuthenticationResult, type InMemorySessionStore } from "./auth.js";

export type RequestAuthMode = "production" | "development" | "unconfigured";

export interface RequestHeaderSource {
  get(name: string): string | null | undefined;
}

export interface RequestAuthConfig {
  readonly mode: RequestAuthMode;
  readonly sessionStore?: InMemorySessionStore;
  readonly developmentPrincipal?: AuthenticatedPrincipal;
  readonly now?: Date;
}

export interface RequestAuthResult extends AuthenticationResult {
  readonly adapter: string;
  readonly mode: RequestAuthMode;
}

export const developmentSessionCookieName = "bunty_session";

export function resolveRequestAuthMode(value: string | undefined): RequestAuthMode {
  return value === "production" || value === "development" ? value : "unconfigured";
}

export function resolveRequestPrincipal(headers: RequestHeaderSource, config: RequestAuthConfig): RequestAuthResult {
  const adapter = requestAuthAdapter(config);
  const authorizationHeader = headers.get("authorization") ?? undefined;
  const sessionToken = sessionTokenFromCookie(headers.get("cookie") ?? undefined);
  const result = adapter.authenticate({
    ...(authorizationHeader ? { authorizationHeader } : {}),
    ...(sessionToken ? { sessionToken } : {}),
    ...(config.now ? { now: config.now } : {}),
  });
  return { ...result, adapter: adapter.name, mode: config.mode };
}

function requestAuthAdapter(config: RequestAuthConfig): AuthAdapter {
  if (config.mode === "development") {
    return config.developmentPrincipal ? new DevelopmentAuthAdapter(config.developmentPrincipal) : new FailClosedAuthAdapter();
  }
  if (config.mode === "production" && config.sessionStore) return new SessionAuthAdapter(config.sessionStore);
  return new FailClosedAuthAdapter();
}

function sessionTokenFromCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    const name = rawName?.trim();
    if ((name === sessionCookiePolicy.name || name === developmentSessionCookieName) && rest.length > 0) {
      const value = rest.join("=").trim();
      if (value) return decodeURIComponent(value);
    }
  }
  return undefined;
}
