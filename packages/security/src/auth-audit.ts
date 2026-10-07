import { createHash } from "node:crypto";
import type { AuthAction, AuthAuditEvent, ResourceKind } from "../../contracts/src/auth.js";

export type AuthAuditChannel = "HTTP_WEB" | "HTTP_API" | "SSE" | "RECORD_PAGE" | "TOOL_GATEWAY" | "MISSION_ACTION";

export interface AuthDecisionRecord extends AuthAuditEvent {
  readonly id: string;
  readonly occurredAt: string;
  readonly channel: AuthAuditChannel;
}

export interface AuthAuditSink {
  record(event: AuthAuditEvent, channel: AuthAuditChannel, occurredAt?: string): AuthDecisionRecord;
}

export class InMemoryAuthAuditSink implements AuthAuditSink {
  private readonly items: AuthDecisionRecord[] = [];

  constructor(private readonly onRecord?: (record: AuthDecisionRecord) => void) {}

  get events(): readonly AuthDecisionRecord[] {
    return this.items;
  }

  record(event: AuthAuditEvent, channel: AuthAuditChannel, occurredAt = new Date().toISOString()): AuthDecisionRecord {
    const record = toAuthDecisionRecord(event, channel, occurredAt, this.items.length);
    this.items.push(record);
    this.onRecord?.(record);
    return record;
  }
}

export function toAuthDecisionRecord(event: AuthAuditEvent, channel: AuthAuditChannel, occurredAt: string, sequence = 0): AuthDecisionRecord {
  const digest = createHash("sha256")
    .update(JSON.stringify([occurredAt, sequence, channel, event.principalUserId, event.action, event.resourceKind, event.resourceId ?? "", event.decision, event.reason]))
    .digest("hex")
    .slice(0, 20)
    .toUpperCase();
  return { ...event, id: `AUD-${digest}`, occurredAt, channel };
}

export function unauthenticatedAuditEvent(action: AuthAction, resourceKind: ResourceKind, reason: string, resourceId?: string): AuthAuditEvent {
  return {
    principalUserId: "ANONYMOUS",
    roles: [],
    resourceKind,
    action,
    decision: "DENY",
    reason: `Authentication failed: ${reason}`,
    ...(resourceId ? { resourceId } : {}),
  };
}
