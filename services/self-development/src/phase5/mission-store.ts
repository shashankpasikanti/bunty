import { createHash } from "node:crypto";
import { writeFileAtomicSync } from "../atomic-file.js";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { AuditLedger, LedgerCorruptionError, verifyLedger, type LedgerEntry, type LedgerIdKey } from "../audit-ledger.js";
import { phase5Dir } from "./incident-registry.js";
import type { Mission } from "./mission-contract.js";

export interface MissionPointer {
  readonly MISSION_ID: BuntyId<"MSN">;
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_ID: string;
}

export interface PendingApproval {
  readonly GATE: "MISSION_APPROVAL" | "WORK_ORDER_DRAFT" | "WORK_ORDER_RUN" | "WORK_ORDER_DECISION" | "SLICE_INTEGRATION" | "PARENT_VERIFICATION" | "MISSION_COMPLETION" | "BLOCKED_MISSION_DECISION";
  readonly REF: string;
  readonly ACTION: string;
}

export interface MissionState {
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly CURRENT_MISSION: Mission | null;
  readonly LAST_COMPLETED_MISSION: (MissionPointer & { readonly STATUS: "COMPLETE" | "CANCELLED" | "FAILED"; readonly CLOSED_BY: string | null; readonly AT: string }) | null;
  readonly NEXT_RECOMMENDED_MISSION: MissionPointer | null;
  readonly PENDING_APPROVAL: PendingApproval | null;
  readonly BLOCKERS: readonly string[];
  readonly LAST_RUN: { readonly WORK_ID: BuntyId<"WORK">; readonly RUN_IDS: readonly string[]; readonly WORK_STATUS: string; readonly AT: string } | null;
  readonly LAST_ACCEPTED_COMMIT: { readonly COMMIT_ID: string; readonly WORK_ID: BuntyId<"WORK">; readonly BRANCH: string | null } | null;
  readonly CLOSED_MISSIONS: readonly BuntyId<"MSN">[];
  readonly UPDATED_AT: string;
}

interface StoredState extends MissionState {
  readonly LEDGER: { readonly entries: number; readonly head: string };
}

export class MissionStateError extends Error {
  constructor(readonly code: "LEDGER_TAMPERED" | "MISSION_STATE_MISMATCH" | "REGISTRY_UNREADABLE", message: string) {
    super(message);
    this.name = "MissionStateError";
  }
}

export function emptyMissionState(projectId: BuntyId<"PRJ">, at: string): MissionState {
  return { PROJECT_ID: projectId, CURRENT_MISSION: null, LAST_COMPLETED_MISSION: null, NEXT_RECOMMENDED_MISSION: null, PENDING_APPROVAL: null, BLOCKERS: [], LAST_RUN: null, LAST_ACCEPTED_COMMIT: null, CLOSED_MISSIONS: [], UPDATED_AT: at };
}

function stateHash(state: MissionState): string {
  return createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

function withoutLedger(stored: StoredState): MissionState {
  const { LEDGER: _ledger, ...state } = stored;
  return state;
}

/**
 * Durable mission state for one project: mission-state.json (atomic temp-file + rename) plus missions.jsonl,
 * a hash-chained ledger holding a snapshot of every transition. The state file must agree with the ledger head.
 */
export class MissionStore {
  readonly statePath: string;
  readonly ledger: AuditLedger;

  constructor(readonly root: string, readonly projectId: BuntyId<"PRJ">, private readonly now: () => string = () => new Date().toISOString()) {
    this.statePath = join(phase5Dir(root, projectId), "mission-state.json");
    this.ledger = new AuditLedger(join(phase5Dir(root, projectId), "missions.jsonl"), now);
  }

  /** Throws MissionStateError when the ledger is tampered or the state file disagrees with it; the caller records the incident. */
  load(): MissionState {
    let entries: LedgerEntry[];
    try {
      entries = this.ledger.entries();
    } catch (error) {
      if (error instanceof LedgerCorruptionError) throw new MissionStateError("LEDGER_TAMPERED", error.message);
      throw error;
    }
    const verification = verifyLedger(entries);
    if (!verification.valid) throw new MissionStateError("LEDGER_TAMPERED", `Mission ledger failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    const last = entries.at(-1);
    if (!existsSync(this.statePath)) {
      if (!last) return emptyMissionState(this.projectId, this.now());
      const snapshot = (last.data as { state: MissionState; stateHash: string }).state;
      if (stateHash(snapshot) !== (last.data as { stateHash: string }).stateHash) throw new MissionStateError("MISSION_STATE_MISMATCH", "mission-state.json is missing and the ledger snapshot cannot be restored exactly.");
      return snapshot;
    }
    let stored: StoredState;
    try {
      stored = JSON.parse(readFileSync(this.statePath, "utf8")) as StoredState;
    } catch (error) {
      throw new MissionStateError("MISSION_STATE_MISMATCH", `mission-state.json is unreadable: ${(error as Error).message}`);
    }
    if (stored.PROJECT_ID !== this.projectId) throw new MissionStateError("MISSION_STATE_MISMATCH", `mission-state.json belongs to ${stored.PROJECT_ID}, not ${this.projectId}.`);
    if (!last) throw new MissionStateError("MISSION_STATE_MISMATCH", "mission-state.json exists but the mission ledger is empty.");
    const state = withoutLedger(stored);
    // A process killed inside commit() appended the verified snapshot but never replaced mission-state.json (DEC-038):
    // the file is exactly one entry behind, so the ledger's newest snapshot is restored. Any other difference stays a mismatch.
    const previous = entries.at(-2);
    const latest = last.data as { state: MissionState; stateHash: string };
    if (previous && stored.LEDGER?.entries === entries.length - 1 && stored.LEDGER?.head === previous.hash && stateHash(state) === (previous.data as { stateHash?: string }).stateHash && stateHash(latest.state) === latest.stateHash) {
      return latest.state;
    }
    if (stored.LEDGER?.entries !== entries.length || stored.LEDGER?.head !== last.hash || stateHash(state) !== (last.data as { stateHash: string }).stateHash) {
      throw new MissionStateError("MISSION_STATE_MISMATCH", `mission-state.json does not match the mission ledger head (ledger has ${entries.length} entries).`);
    }
    return state;
  }

  /** Appends the transition to the ledger first, then replaces the state file atomically. */
  commit(event: string, state: MissionState, ids: Partial<Record<LedgerIdKey, string>> = {}, detail: unknown = {}): MissionState {
    if (state.PROJECT_ID !== this.projectId) throw new Error(`State for ${state.PROJECT_ID} refused by the ${this.projectId} store.`);
    const next: MissionState = { ...state, UPDATED_AT: this.now() };
    const entry = this.ledger.append(event, { ...(next.CURRENT_MISSION ? { MISSION_ID: next.CURRENT_MISSION.MISSION_ID } : {}), ...ids }, { state: next, stateHash: stateHash(next), detail });
    const stored: StoredState = { ...next, LEDGER: { entries: entry.seq, head: entry.hash } };
    writeFileAtomicSync(this.statePath, `${JSON.stringify(stored, null, 2)}\n`);
    return next;
  }

  history(): readonly { readonly seq: number; readonly at: string; readonly event: string; readonly missionId: string | undefined }[] {
    return this.ledger.entries().map((entry) => ({ seq: entry.seq, at: entry.at, event: entry.event, missionId: entry.ids.MISSION_ID }));
  }
}
