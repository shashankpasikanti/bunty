import { createBuntyId } from "../../contracts/src/ids.js";
import type { AgentRole, AuditEvent, ProcessEvent } from "../../contracts/src/phase1.js";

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
}
