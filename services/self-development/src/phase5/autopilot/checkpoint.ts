import { createHash } from "node:crypto";
import { writeFileAtomicSync } from "../../atomic-file.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { BuntyId } from "../../../../../packages/contracts/src/ids.js";
import { sanitizeEvidenceContent } from "../../../../../packages/evidence/src/index.js";
import { AuditLedger, LedgerCorruptionError, verifyLedger, type LedgerEntry } from "../../audit-ledger.js";
import { isProjectId } from "../error-intelligence.js";
import { phase5Dir } from "../incident-registry.js";

/**
 * Autopilot checkpoint (CAP-OPS-CHK-001, DEC-034). One per project: checkpoint.json (atomic temp-file + rename) plus
 * autopilot.jsonl, a hash-chained ledger holding a snapshot of every stage transition. The checkpoint is portable:
 * repo-relative paths only, no absolute paths, host names or secret values, so it can move between machines.
 */
export const AUTOPILOT_STAGES = [
  "IDLE",
  "SELECT",
  "PREPARE",
  "SYNC",
  "PREFLIGHT",
  "RECOVERY",
  "PLAN",
  "LINK",
  "RUN",
  "PARENT_VERIFICATION",
  "HUMAN_GATE",
  "WAITING",
  "BLOCKED",
  "ENVIRONMENT_BLOCKED",
] as const;
export type AutopilotStage = (typeof AUTOPILOT_STAGES)[number];

export interface RetryAttempt {
  readonly SIGNATURE: string;
  readonly STAGE: AutopilotStage;
  readonly CODE: string;
  readonly COUNT: number;
  /** What the environment looked like at the last attempt (revision, attestation, input, resources). */
  readonly EVIDENCE_KEY: string;
  readonly FIRST_AT: string;
  readonly LAST_AT: string;
}

export interface RetryState {
  readonly ATTEMPTS: readonly RetryAttempt[];
  /** Automatic recoveries performed by the current autopilot run. */
  readonly RUN_RECOVERIES: number;
}

export interface AutopilotIncidentRef {
  readonly INCIDENT_ID: string;
  readonly ERROR_ID: string;
  readonly CLASS: string;
  readonly SIGNATURE: string;
  readonly MISSION_ID: string | null;
  readonly SLICE_ID: string | null;
  readonly WORK_ID: string | null;
  readonly RUN_ID: string | null;
  readonly RETRY_COUNT: number;
  readonly HUMAN_REQUIRED: boolean;
  readonly NEXT_ACTION: string;
  readonly AT: string;
}

export interface CheckpointPendingApproval {
  readonly GATE: string;
  readonly REF: string;
  readonly ACTION: string;
}

export interface AutopilotCheckpoint {
  readonly SCHEMA: 1;
  readonly CURRENT_PROJECT: BuntyId<"PRJ">;
  /** Logical environment (BUNTY_ENVIRONMENT_ID), never the machine's host name. */
  readonly ENVIRONMENT_ID: string;
  readonly RUN_ID: BuntyId<"RUN"> | null;
  readonly CURRENT_MISSION: string | null;
  readonly CURRENT_CAPABILITY: string | null;
  readonly CURRENT_SLICE: string | null;
  readonly CURRENT_WORK_ID: string | null;
  readonly CURRENT_STAGE: AutopilotStage;
  readonly LAST_SUCCESSFUL_STAGE: AutopilotStage | null;
  readonly PENDING_APPROVAL: CheckpointPendingApproval | null;
  readonly BLOCKERS: readonly string[];
  readonly INCIDENTS: readonly AutopilotIncidentRef[];
  readonly RETRY_STATE: RetryState;
  readonly LAST_ACCEPTED_COMMIT: string | null;
  readonly NEXT_ACTION: string;
  readonly UPDATED_AT: string;
}

interface StoredCheckpoint extends AutopilotCheckpoint {
  readonly LEDGER: { readonly entries: number; readonly head: string };
}

export class CheckpointError extends Error {
  constructor(readonly code: "CHECKPOINT_TAMPERED" | "CHECKPOINT_MISMATCH" | "CHECKPOINT_NOT_PORTABLE" | "PROJECT_NOT_ALLOWED", message: string) {
    super(message);
    this.name = "CheckpointError";
  }
}

export const MAX_CHECKPOINT_INCIDENTS = 50;

export function emptyCheckpoint(projectId: BuntyId<"PRJ">, environmentId: string, at: string): AutopilotCheckpoint {
  return {
    SCHEMA: 1,
    CURRENT_PROJECT: projectId,
    ENVIRONMENT_ID: environmentId,
    RUN_ID: null,
    CURRENT_MISSION: null,
    CURRENT_CAPABILITY: null,
    CURRENT_SLICE: null,
    CURRENT_WORK_ID: null,
    CURRENT_STAGE: "IDLE",
    LAST_SUCCESSFUL_STAGE: null,
    PENDING_APPROVAL: null,
    BLOCKERS: [],
    INCIDENTS: [],
    RETRY_STATE: { ATTEMPTS: [], RUN_RECOVERIES: 0 },
    LAST_ACCEPTED_COMMIT: null,
    NEXT_ACTION: "Run the autopilot.",
    UPDATED_AT: at,
  };
}

const ABSOLUTE_PATH_PATTERNS: readonly RegExp[] = [/(?:^|[\s"'(=:,])[A-Za-z]:[\\/]/, /(?:^|[\s"'(=,])\\\\[^\\\s]+\\/, /(?:^|[\s"'(=,])\/(?:Users|home|root|var|tmp|mnt|opt|etc|private|Volumes)\//];

/** Why a value cannot be stored in portable state; empty when it can. Walks every string in the value. */
export function portabilityIssues(value: unknown, path = "$"): string[] {
  const issues: string[] = [];
  const host = hostname().toLowerCase();
  const visit = (item: unknown, at: string) => {
    if (typeof item === "string") {
      if (ABSOLUTE_PATH_PATTERNS.some((pattern) => pattern.test(item))) issues.push(`${at} holds an absolute, machine-specific path.`);
      if (host.length >= 6 && item.toLowerCase().includes(host)) issues.push(`${at} holds this machine's host name.`);
      if (sanitizeEvidenceContent(item).sanitization.state === "REDACTED") issues.push(`${at} holds a secret-shaped value.`);
      return;
    }
    if (Array.isArray(item)) {
      item.forEach((entry, index) => visit(entry, `${at}[${index}]`));
      return;
    }
    if (item && typeof item === "object") {
      for (const [key, entry] of Object.entries(item)) {
        if (/secret|token|password|credential|api.?key/i.test(key) && typeof entry === "string" && entry !== "") issues.push(`${at}.${key} is a secret-named field.`);
        visit(entry, `${at}.${key}`);
      }
    }
  };
  visit(value, path);
  return issues;
}

/** Rewrites paths under `root` (as the engine reports them) to repo-relative form, so portable state never pins a checkout. */
export function relativizePaths<T>(value: T, root: string): T {
  const base = resolve(root);
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const variants = [...new Set([base, base.replaceAll("\\", "/")])].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(?:${variants.map(escape).join("|")})(?:[\\\\/]|(?=["'\\s),;]|$))`, process.platform === "win32" ? "gi" : "g");
  const visit = (item: unknown): unknown => {
    if (typeof item === "string") return item.replace(pattern, "").replace(/(^|[\s"'(=:,])((?:[\w.-]+\\)+[\w.-]+)/g, (_match, lead: string, path: string) => `${lead}${path.replaceAll("\\", "/")}`);
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, visit(entry)]));
    return item;
  };
  return visit(value) as T;
}

export function assertPortable(value: unknown, label: string): void {
  const issues = portabilityIssues(value);
  if (issues.length > 0) throw new CheckpointError("CHECKPOINT_NOT_PORTABLE", `${label} is not portable: ${issues.slice(0, 5).join(" ")}`);
}

const snapshotHash = (checkpoint: AutopilotCheckpoint): string => createHash("sha256").update(JSON.stringify(checkpoint)).digest("hex");

function withoutLedger(stored: StoredCheckpoint): AutopilotCheckpoint {
  const { LEDGER: _ledger, ...checkpoint } = stored;
  return checkpoint;
}

export function autopilotDir(root: string, projectId: string): string {
  return join(phase5Dir(root, projectId), "autopilot");
}

export class CheckpointStore {
  readonly path: string;
  readonly ledger: AuditLedger;

  constructor(readonly root: string, readonly projectId: BuntyId<"PRJ">, private readonly environmentId: string = "ENV-LOCAL", private readonly now: () => string = () => new Date().toISOString()) {
    if (!isProjectId(projectId)) throw new CheckpointError("PROJECT_NOT_ALLOWED", `${String(projectId)} is not a project ID.`);
    this.path = join(autopilotDir(root, projectId), "checkpoint.json");
    this.ledger = new AuditLedger(join(autopilotDir(root, projectId), "autopilot.jsonl"), now);
  }

  /** Throws CheckpointError when the ledger is tampered or the checkpoint disagrees with it. */
  load(): AutopilotCheckpoint {
    let entries: LedgerEntry[];
    try {
      entries = this.ledger.entries();
    } catch (error) {
      if (error instanceof LedgerCorruptionError) throw new CheckpointError("CHECKPOINT_TAMPERED", error.message);
      throw error;
    }
    const verification = verifyLedger(entries);
    if (!verification.valid) throw new CheckpointError("CHECKPOINT_TAMPERED", `Autopilot ledger failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    const last = entries.at(-1);
    const lastData = last?.data as { checkpoint: AutopilotCheckpoint; hash: string } | undefined;
    if (!existsSync(this.path)) {
      if (!last || !lastData) return emptyCheckpoint(this.projectId, this.environmentId, this.now());
      if (snapshotHash(lastData.checkpoint) !== lastData.hash) throw new CheckpointError("CHECKPOINT_MISMATCH", "checkpoint.json is missing and the ledger snapshot cannot be restored exactly.");
      return lastData.checkpoint;
    }
    let stored: StoredCheckpoint;
    try {
      stored = JSON.parse(readFileSync(this.path, "utf8")) as StoredCheckpoint;
    } catch (error) {
      throw new CheckpointError("CHECKPOINT_MISMATCH", `checkpoint.json is unreadable: ${(error as Error).message}`);
    }
    if (stored.CURRENT_PROJECT !== this.projectId) throw new CheckpointError("PROJECT_NOT_ALLOWED", `checkpoint.json belongs to ${stored.CURRENT_PROJECT}, not ${this.projectId}.`);
    if (!last || !lastData) throw new CheckpointError("CHECKPOINT_MISMATCH", "checkpoint.json exists but the autopilot ledger is empty.");
    const checkpoint = withoutLedger(stored);
    // A process killed inside commit() appended the verified snapshot but never replaced checkpoint.json (DEC-038): the
    // file is exactly one entry behind, so the ledger's newest snapshot is restored. Any other difference stays a mismatch.
    const previous = entries.at(-2);
    const previousData = previous?.data as { hash?: string } | undefined;
    if (previous && stored.LEDGER?.entries === entries.length - 1 && stored.LEDGER?.head === previous.hash && snapshotHash(checkpoint) === previousData?.hash && snapshotHash(lastData.checkpoint) === lastData.hash) {
      return lastData.checkpoint;
    }
    if (stored.LEDGER?.entries !== entries.length || stored.LEDGER?.head !== last.hash || snapshotHash(checkpoint) !== lastData.hash) {
      throw new CheckpointError("CHECKPOINT_MISMATCH", `checkpoint.json does not match the autopilot ledger head (ledger has ${entries.length} entries).`);
    }
    return checkpoint;
  }

  /** Appends the snapshot to the ledger first, then replaces checkpoint.json atomically. */
  commit(event: string, checkpoint: AutopilotCheckpoint): AutopilotCheckpoint {
    if (checkpoint.CURRENT_PROJECT !== this.projectId) throw new CheckpointError("PROJECT_NOT_ALLOWED", `Checkpoint for ${checkpoint.CURRENT_PROJECT} refused by the ${this.projectId} store.`);
    const next: AutopilotCheckpoint = relativizePaths({ ...checkpoint, INCIDENTS: checkpoint.INCIDENTS.slice(-MAX_CHECKPOINT_INCIDENTS), UPDATED_AT: this.now() }, this.root);
    assertPortable(next, "The autopilot checkpoint");
    const entry = this.ledger.append(event, next.CURRENT_MISSION ? { MISSION_ID: next.CURRENT_MISSION } : {}, { checkpoint: next, hash: snapshotHash(next) });
    const stored: StoredCheckpoint = { ...next, LEDGER: { entries: entry.seq, head: entry.hash } };
    writeFileAtomicSync(this.path, `${JSON.stringify(stored, null, 2)}\n`);
    return next;
  }
}
