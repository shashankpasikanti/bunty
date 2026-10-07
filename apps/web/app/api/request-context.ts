import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { loadModelEnv } from "../../../../intelligence/models/src/model-adapter";
import { InMemorySessionStore } from "../../../../packages/security/src/auth";
import { resolveRequestAuthMode, type RequestHeaderSource } from "../../../../packages/security/src/request-auth";
import { authenticateRequest, createLocalDevelopmentPrincipal, readLatestAccessibleMission, type MissionHttpContext } from "../../../../packages/ui/src/mission-http";
import type { AuthAuditChannel } from "../../../../packages/security/src/auth-audit";
import type { MissionControlResult } from "../../../../packages/ui/src/index";
import { authAuditSink, missionStorePort } from "./mission-store";

const sessionStoreKey = Symbol.for("bunty.web-session-store.v1");
const globalSessions = globalThis as typeof globalThis & { [sessionStoreKey]?: InMemorySessionStore };
const webSessionStore = (globalSessions[sessionStoreKey] ??= new InMemorySessionStore());

export function missionHttpContext(requestHeaders: RequestHeaderSource): MissionHttpContext {
  const root = process.cwd();
  const mode = resolveRequestAuthMode(loadModelEnv(root).BUNTY_AUTH_MODE);
  return {
    headers: requestHeaders,
    auth: mode === "development" ? { mode, developmentPrincipal: createLocalDevelopmentPrincipal(root) } : { mode, sessionStore: webSessionStore },
    audit: authAuditSink,
    store: missionStorePort,
    root,
    missionNonce: () => randomBytes(4).toString("hex").toUpperCase(),
  };
}

export async function pageMissionContext(): Promise<MissionHttpContext> {
  return missionHttpContext(await headers());
}

export async function latestMissionForPage(channel: AuthAuditChannel = "RECORD_PAGE"): Promise<{ readonly authenticated: boolean; readonly mission?: MissionControlResult }> {
  const context = await pageMissionContext();
  const auth = authenticateRequest(context, "RUN_READ", "RUN", channel);
  if (!auth.ok) return { authenticated: false };
  const mission = await readLatestAccessibleMission(context, auth.principal, channel);
  return mission ? { authenticated: true, mission } : { authenticated: true };
}
