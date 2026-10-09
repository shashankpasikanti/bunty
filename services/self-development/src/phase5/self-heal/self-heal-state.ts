import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../atomic-file.js";
import { AuditLedger, verifyLedger, type LedgerEntry, type LedgerIdKey } from "../../audit-ledger.js";
import { phase5Dir } from "../incident-registry.js";

/**
 * DEC-043 self-heal state machine. One repair cycle per technical blocker: every transition is an entry in a hash-chained
 * ledger (the source of truth) and the derived view is written atomically beside it for humans. Nothing here acts; the
 * supervisor acts and records.
 */
export const SELF_HEAL_STATES = [
  "RUNNING",
  "TECHNICAL_BLOCKED",
  "DIAGNOSING",
  "ROOT_CAUSE_ASSESSED",
  "REPAIR_AUTHORIZED",
  "REPAIRING",
  "FOCUSED_VERIFY",
  "FULL_VERIFY",
  "SECURITY_VERIFY",
  "RECERTIFY_IF_REQUIRED",
  "RESUME",
  "HUMAN_REQUIRED",
  "PAUSED",
  "UNRESOLVED",
] as const;
export type SelfHealState = (typeof SELF_HEAL_STATES)[number];

/** States that end a cycle. PAUSED is resumable (provider or resource wait); UNRESOLVED means the repair did not clear the failure. */
export const CLOSED_STATES: readonly SelfHealState[] = ["RUNNING", "HUMAN_REQUIRED", "UNRESOLVED"];

export const SELF_HEAL_TRANSITIONS: Readonly<Record<SelfHealState, readonly SelfHealState[]>> = {
  RUNNING: ["TECHNICAL_BLOCKED"],
  TECHNICAL_BLOCKED: ["DIAGNOSING", "UNRESOLVED"],
  DIAGNOSING: ["ROOT_CAUSE_ASSESSED", "UNRESOLVED"],
  ROOT_CAUSE_ASSESSED: ["REPAIR_AUTHORIZED", "HUMAN_REQUIRED", "PAUSED", "UNRESOLVED"],
  REPAIR_AUTHORIZED: ["REPAIRING", "HUMAN_REQUIRED", "UNRESOLVED"],
  REPAIRING: ["FOCUSED_VERIFY", "RESUME", "HUMAN_REQUIRED", "PAUSED", "UNRESOLVED"],
  FOCUSED_VERIFY: ["FULL_VERIFY", "HUMAN_REQUIRED", "UNRESOLVED"],
  FULL_VERIFY: ["SECURITY_VERIFY", "HUMAN_REQUIRED", "UNRESOLVED"],
  SECURITY_VERIFY: ["RECERTIFY_IF_REQUIRED", "HUMAN_REQUIRED", "UNRESOLVED"],
  RECERTIFY_IF_REQUIRED: ["RESUME", "HUMAN_REQUIRED"],
  RESUME: ["RUNNING"],
  HUMAN_REQUIRED: [],
  PAUSED: ["RESUME", "HUMAN_REQUIRED"],
  UNRESOLVED: [],
};

export interface SelfHealTransition {
  readonly FROM: SelfHealState;
  readonly TO: SelfHealState;
  readonly AT: string;
  readonly REASON: string;
}

export interface SelfHealCycle {
  readonly CYCLE_ID: string;
  readonly FAILURE_SIGNATURE: string;
  readonly EVIDENCE_KEY: string;
  readonly MISSION_ID: string | null;
  readonly SLICE_ID: string | null;
  readonly WORK_ID: string | null;
  readonly STATE: SelfHealState;
  readonly STARTED_AT: string;
  readonly UPDATED_AT: string;
  readonly HISTORY: readonly SelfHealTransition[];
  /** Facts recorded on the way (diagnosis, authorization, repair action, verification), last write wins per key. */
  readonly FACTS: Readonly<Record<string, unknown>>;
}

export class SelfHealStateError extends Error {
  constructor(readonly code: "INVALID_TRANSITION" | "UNKNOWN_CYCLE" | "LEDGER_TAMPERED", message: string) {
    super(message);
    this.name = "SelfHealStateError";
  }
}

export function canTransition(from: SelfHealState, to: SelfHealState): boolean {
  return SELF_HEAL_TRANSITIONS[from].includes(to);
}

export const selfHealDir = (root: string, projectId: string) => join(phase5Dir(root, projectId), "self-heal");

export function cycleIdFor(signature: string, startedAt: string, ordinal: number): string {
  return `SHC-${createHash("sha256").update(JSON.stringify([signature, startedAt, ordinal])).digest("hex").slice(0, 16).toUpperCase()}`;
}

const ids = (cycle: Pick<SelfHealCycle, "MISSION_ID" | "WORK_ID">): Partial<Record<LedgerIdKey, string>> => ({
  ...(cycle.MISSION_ID ? { MISSION_ID: cycle.MISSION_ID } : {}),
  ...(cycle.WORK_ID ? { WORK_ID: cycle.WORK_ID } : {}),
});

/** Rebuilds every cycle from the ledger; the ledger is the only source of truth. */
export function cyclesFromLedger(entries: readonly LedgerEntry[]): SelfHealCycle[] {
  const cycles = new Map<string, SelfHealCycle>();
  for (const entry of entries) {
    const data = entry.data as Record<string, unknown>;
    const id = data.CYCLE_ID as string | undefined;
    if (!id) continue;
    if (entry.event === "CYCLE_STARTED") {
      cycles.set(id, {
        CYCLE_ID: id,
        FAILURE_SIGNATURE: String(data.FAILURE_SIGNATURE),
        EVIDENCE_KEY: String(data.EVIDENCE_KEY),
        MISSION_ID: (data.MISSION_ID as string | null) ?? null,
        SLICE_ID: (data.SLICE_ID as string | null) ?? null,
        WORK_ID: (data.WORK_ID as string | null) ?? null,
        STATE: "TECHNICAL_BLOCKED",
        STARTED_AT: entry.at,
        UPDATED_AT: entry.at,
        HISTORY: [{ FROM: "RUNNING", TO: "TECHNICAL_BLOCKED", AT: entry.at, REASON: String(data.REASON ?? "") }],
        FACTS: {},
      });
      continue;
    }
    const cycle = cycles.get(id);
    if (!cycle) continue;
    if (entry.event === "CYCLE_TRANSITION") {
      const to = data.TO as SelfHealState;
      cycles.set(id, { ...cycle, STATE: to, UPDATED_AT: entry.at, HISTORY: [...cycle.HISTORY, { FROM: cycle.STATE, TO: to, AT: entry.at, REASON: String(data.REASON ?? "") }] });
    } else if (entry.event === "CYCLE_FACT") {
      cycles.set(id, { ...cycle, UPDATED_AT: entry.at, FACTS: { ...cycle.FACTS, [String(data.KEY)]: data.VALUE } });
    }
  }
  return [...cycles.values()];
}

/** Persisted self-heal state of one project: cycles, actions (idempotency markers) and run events. */
export class SelfHealStore {
  readonly ledger: AuditLedger;
  readonly viewPath: string;

  constructor(readonly root: string, readonly projectId: string, private readonly now: () => string = () => new Date().toISOString()) {
    const dir = selfHealDir(root, projectId);
    mkdirSync(dir, { recursive: true });
    this.ledger = new AuditLedger(join(dir, "self-heal.jsonl"), now);
    this.viewPath = join(dir, "state.json");
  }

  entries(): LedgerEntry[] {
    const entries = this.ledger.entries();
    const verification = verifyLedger(entries);
    if (!verification.valid) throw new SelfHealStateError("LEDGER_TAMPERED", `The self-heal ledger failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    return entries;
  }

  cycles(): SelfHealCycle[] {
    return cyclesFromLedger(this.entries());
  }

  cycle(cycleId: string): SelfHealCycle {
    const found = this.cycles().find((item) => item.CYCLE_ID === cycleId);
    if (!found) throw new SelfHealStateError("UNKNOWN_CYCLE", `Unknown self-heal cycle ${cycleId}.`);
    return found;
  }

  /** The latest cycle that has not ended (an interrupted process resumes it). */
  openCycle(): SelfHealCycle | undefined {
    return this.cycles().filter((item) => !CLOSED_STATES.includes(item.STATE)).at(-1);
  }

  cyclesFor(signature: string): SelfHealCycle[] {
    return this.cycles().filter((item) => item.FAILURE_SIGNATURE === signature);
  }

  start(input: { readonly signature: string; readonly evidenceKey: string; readonly missionId: string | null; readonly sliceId: string | null; readonly workId: string | null; readonly reason: string }): SelfHealCycle {
    const ordinal = this.cycles().length + 1;
    const at = this.now();
    const cycleId = cycleIdFor(input.signature, at, ordinal);
    this.ledger.append("CYCLE_STARTED", ids({ MISSION_ID: input.missionId, WORK_ID: input.workId }), {
      CYCLE_ID: cycleId,
      FAILURE_SIGNATURE: input.signature,
      EVIDENCE_KEY: input.evidenceKey,
      MISSION_ID: input.missionId,
      SLICE_ID: input.sliceId,
      WORK_ID: input.workId,
      REASON: input.reason,
    });
    this.writeView();
    return this.cycle(cycleId);
  }

  transition(cycleId: string, to: SelfHealState, reason: string): SelfHealCycle {
    const cycle = this.cycle(cycleId);
    if (!canTransition(cycle.STATE, to)) throw new SelfHealStateError("INVALID_TRANSITION", `Self-heal cycle ${cycleId} cannot move from ${cycle.STATE} to ${to}.`);
    this.ledger.append("CYCLE_TRANSITION", ids(cycle), { CYCLE_ID: cycleId, FROM: cycle.STATE, TO: to, REASON: reason });
    this.writeView();
    return this.cycle(cycleId);
  }

  fact(cycleId: string, key: string, value: unknown): void {
    const cycle = this.cycle(cycleId);
    this.ledger.append("CYCLE_FACT", ids(cycle), { CYCLE_ID: cycleId, KEY: key, VALUE: value });
  }

  /** Records a run-level event (supervisor start, gate action, stop). */
  event(event: string, data: Record<string, unknown>, keys: Partial<Record<LedgerIdKey, string>> = {}): LedgerEntry {
    return this.ledger.append(event, keys, data);
  }

  /** Idempotency: an action key that completed is never performed again. */
  actionCompleted(key: string): boolean {
    return this.entries().some((entry) => entry.event === "ACTION_COMPLETED" && (entry.data as { KEY?: string }).KEY === key);
  }

  actionStarted(key: string, data: Record<string, unknown> = {}): void {
    this.ledger.append("ACTION_STARTED", {}, { KEY: key, ...data });
  }

  actionCompletedNow(key: string, data: Record<string, unknown> = {}): void {
    this.ledger.append("ACTION_COMPLETED", {}, { KEY: key, ...data });
  }

  /** Actions started but never completed: the process died in between (crash recovery reconciles them). */
  unfinishedActions(): string[] {
    const started = new Set<string>();
    for (const entry of this.entries()) {
      const key = (entry.data as { KEY?: string }).KEY;
      if (!key) continue;
      if (entry.event === "ACTION_STARTED") started.add(key);
      if (entry.event === "ACTION_COMPLETED") started.delete(key);
    }
    return [...started];
  }

  private writeView(): void {
    const cycles = this.cycles();
    writeFileAtomicSync(this.viewPath, `${JSON.stringify({ PROJECT_ID: this.projectId, UPDATED_AT: this.now(), OPEN_CYCLE: cycles.filter((item) => !CLOSED_STATES.includes(item.STATE)).at(-1)?.CYCLE_ID ?? null, CYCLES: cycles.slice(-20) }, null, 2)}\n`);
  }
}
