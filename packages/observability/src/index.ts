import { createBuntyId } from "../../contracts/src/ids.js";
import type { AgentRole, AuditEvent, ProcessEvent } from "../../contracts/src/phase1.js";
import type { BuntyId } from "../../contracts/src/index.js";

export type ObservationDomain = "goal" | "run" | "task" | "tool" | "rag" | "memory" | "evidence" | "authorization" | "approval" | "error" | "backup";

export interface StructuredObservationEvent {
  readonly id: BuntyId<"EVT">;
  readonly domain: ObservationDomain;
  readonly activity: string;
  readonly status: "RECORDED" | "ALLOWED" | "DENIED" | "FAILED";
  readonly goalId?: BuntyId<"GOAL">;
  readonly runId: BuntyId<"RUN">;
  readonly taskId?: BuntyId<"TASK">;
  readonly traceId: BuntyId<"TRACE">;
  readonly correlationIds: Readonly<Record<string, string>>;
  readonly payload: Readonly<Record<string, unknown>>;
}

export class EventRecorder {
  private sequence = 0;

  audit(eventName: string, actor: AgentRole | "SYSTEM", status: AuditEvent["status"], traceSeed: string): AuditEvent {
    this.sequence += 1;
    return {
      id: createBuntyId("EVT", `audit${this.sequence}${eventName}`),
      eventName,
      actor,
      status,
      traceId: createBuntyId("TRACE", traceSeed),
    };
  }

  process(activity: string, actor: AgentRole | "SYSTEM", status: ProcessEvent["status"], traceSeed: string): ProcessEvent {
    this.sequence += 1;
    return {
      id: createBuntyId("EVT", `process${this.sequence}${activity}`),
      caseId: createBuntyId("CASE", traceSeed),
      processId: "PROC-PHASE1MISSION",
      activity,
      actor,
      status,
      traceId: createBuntyId("TRACE", traceSeed),
    };
  }

  structured(input: Omit<StructuredObservationEvent, "id" | "payload"> & { readonly payload?: Readonly<Record<string, unknown>> }): StructuredObservationEvent {
    this.sequence += 1;
    return {
      ...input,
      id: createBuntyId("EVT", `structured${this.sequence}${input.domain}${input.activity}`),
      payload: redactObservationPayload(input.payload ?? {}),
    };
  }
}

export function redactObservationPayload(payload: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(payload).map(([key, value]) => (/secret|token|password|credential|api.?key/i.test(key) ? [key, "[REDACTED]"] : [key, value])),
  );
}

export function validateObservationCorrelation(event: StructuredObservationEvent): boolean {
  return (
    event.runId.startsWith("RUN-") &&
    event.traceId.startsWith("TRACE-") &&
    Object.values(event.correlationIds).every((value) => /^[A-Z]+-[A-Z0-9]{10,}$/.test(value))
  );
}
