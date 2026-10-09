import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendFileDurableSync, writeFileAtomicSync } from "./atomic-file.js";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import { sanitizeEvidenceContent, stableEvidenceHash } from "../../../packages/evidence/src/index.js";

export type LedgerIdKey = "WORK_ID" | "PLAN_ID" | "CONTEXT_ID" | "PATCH_ID" | "TEST_RUN_ID" | "REVIEW_ID" | "APPROVAL_ID" | "COMMIT_ID" | "MISSION_ID" | "INCIDENT_ID" | "ERROR_ID" | "AGENT_ID" | "PATTERN_ID";

export interface LedgerEntry {
  readonly seq: number;
  readonly at: string;
  readonly event: string;
  readonly ids: Readonly<Partial<Record<LedgerIdKey, string>>>;
  readonly data: unknown;
  readonly prevHash: string;
  readonly hash: string;
}

export const GENESIS_HASH = "0".repeat(64);

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") return sanitizeEvidenceContent(value).content;
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /secret|token|password|credential|api.?key/i.test(key) && typeof item === "string" ? "[REDACTED]" : sanitizeValue(item)]));
  return value;
}

function entryHash(entry: Omit<LedgerEntry, "hash">): string {
  return stableEvidenceHash(JSON.stringify([entry.prevHash, entry.seq, entry.at, entry.event, entry.ids, entry.data]));
}

export function ledgerPath(root: string, workId: BuntyId<"WORK">): string {
  return join(root, "artifacts", "self-dev", workId, "ledger.jsonl");
}

/**
 * A ledger that cannot be trusted: a line other than the last is not JSON, or the hash chain is broken. Callers map it to
 * STATE_CORRUPTION (a stop for a human), never to a crash.
 */
export class LedgerCorruptionError extends Error {
  constructor(readonly path: string, message: string) {
    super(message);
    this.name = "LedgerCorruptionError";
  }
}

interface ParsedLedger {
  readonly entries: LedgerEntry[];
  /** Committed text (every line that ends with a newline, plus a complete final entry). */
  readonly committed: string;
  /** An unterminated final line that is not JSON: a write the process never finished. */
  readonly tornTail: string | null;
  readonly endsWithNewline: boolean;
}

function parseLedger(path: string): ParsedLedger {
  if (!existsSync(path)) return { entries: [], committed: "", tornTail: null, endsWithNewline: true };
  const text = readFileSync(path, "utf8");
  const entries: LedgerEntry[] = [];
  let offset = 0;
  let lineNumber = 0;
  while (offset < text.length) {
    const end = text.indexOf("\n", offset);
    const terminated = end !== -1;
    const line = text.slice(offset, terminated ? end : text.length).replace(/\r$/, "");
    lineNumber += 1;
    if (line.length > 0) {
      try {
        entries.push(JSON.parse(line) as LedgerEntry);
      } catch {
        if (!terminated) return { entries, committed: text.slice(0, offset), tornTail: text.slice(offset), endsWithNewline: true };
        throw new LedgerCorruptionError(path, `Ledger ${path} line ${lineNumber} is not valid JSON; it is not the unfinished last write, so the ledger cannot be trusted.`);
      }
    }
    offset = terminated ? end + 1 : text.length;
  }
  return { entries, committed: text, tornTail: null, endsWithNewline: text.length === 0 || text.endsWith("\n") };
}

/**
 * The committed entries of a ledger. An entry is committed once its line is complete; an unterminated final line that is
 * not JSON is a write the process never finished (or one still being written), so it is not part of the ledger. Reading
 * never repairs anything: only the owner of the ledger quarantines a torn tail, when it appends.
 */
export function readLedger(path: string): LedgerEntry[] {
  return parseLedger(path).entries;
}

export interface TornTailRecovery {
  readonly path: string;
  readonly quarantinedTo: string;
  readonly seq: number;
  readonly chars: number;
}

const tornTailListeners = new Set<(recovery: TornTailRecovery) => void>();

/** Observes torn-tail quarantines (the autopilot records each one as a STATE_CORRUPTION_RECOVERED incident). */
export function onTornTailRecovered(listener: (recovery: TornTailRecovery) => void): () => void {
  tornTailListeners.add(listener);
  return () => tornTailListeners.delete(listener);
}

export interface LedgerVerification {
  readonly valid: boolean;
  readonly entries: number;
  readonly brokenAt?: number;
  readonly reason?: string;
}

export function verifyLedger(entries: readonly LedgerEntry[]): LedgerVerification {
  let prevHash = GENESIS_HASH;
  for (const [position, entry] of entries.entries()) {
    if (entry.seq !== position + 1) return { valid: false, entries: entries.length, brokenAt: position + 1, reason: "sequence gap or reordering" };
    if (entry.prevHash !== prevHash) return { valid: false, entries: entries.length, brokenAt: entry.seq, reason: "previous-hash link broken" };
    const { hash, ...rest } = entry;
    if (entryHash(rest) !== hash) return { valid: false, entries: entries.length, brokenAt: entry.seq, reason: "entry content does not match its hash" };
    prevHash = hash;
  }
  return { valid: true, entries: entries.length };
}

/** Append-only, hash-chained JSONL ledger for one work order. Appending onto a tampered ledger is refused. */
export class AuditLedger {
  constructor(readonly path: string, private readonly now: () => string = () => new Date().toISOString()) {}

  static forWorkOrder(root: string, workId: BuntyId<"WORK">, now?: () => string): AuditLedger {
    return new AuditLedger(ledgerPath(root, workId), now);
  }

  entries(): LedgerEntry[] {
    return readLedger(this.path);
  }

  /**
   * Appends one entry, flushed to the device before it returns. Appending onto a tampered ledger is refused
   * (LedgerCorruptionError). A torn final line left by a crash is first moved to `<ledger>.torn-<seq>` (never deleted), once
   * every earlier entry has verified; the chain itself only ever holds complete entries.
   */
  append(event: string, ids: Partial<Record<LedgerIdKey, string>>, data: unknown = {}): LedgerEntry {
    const parsed = parseLedger(this.path);
    const verification = verifyLedger(parsed.entries);
    if (!verification.valid) throw new LedgerCorruptionError(this.path, `Ledger ${this.path} failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    mkdirSync(dirname(this.path), { recursive: true });
    if (parsed.tornTail !== null) {
      const recovery = this.quarantineTornTail(parsed);
      for (const listener of tornTailListeners) listener(recovery);
    } else if (!parsed.endsWithNewline) {
      appendFileDurableSync(this.path, "\n");
    }
    return this.write(parsed.entries, event, ids, data);
  }

  private write(existing: readonly LedgerEntry[], event: string, ids: Partial<Record<LedgerIdKey, string>>, data: unknown): LedgerEntry {
    const unsigned: Omit<LedgerEntry, "hash"> = {
      seq: existing.length + 1,
      at: this.now(),
      event,
      ids: sanitizeValue(ids) as Partial<Record<LedgerIdKey, string>>,
      data: sanitizeValue(data),
      prevHash: existing.at(-1)?.hash ?? GENESIS_HASH,
    };
    const entry: LedgerEntry = { ...unsigned, hash: entryHash(unsigned) };
    appendFileDurableSync(this.path, `${JSON.stringify(entry)}\n`);
    return entry;
  }

  private quarantineTornTail(parsed: ParsedLedger): TornTailRecovery {
    const seq = parsed.entries.length + 1;
    let quarantinedTo = `${this.path}.torn-${seq}`;
    for (let suffix = 2; existsSync(quarantinedTo); suffix += 1) quarantinedTo = `${this.path}.torn-${seq}-${suffix}`;
    writeFileAtomicSync(quarantinedTo, parsed.tornTail ?? "");
    writeFileAtomicSync(this.path, parsed.committed);
    return { path: this.path, quarantinedTo, seq, chars: (parsed.tornTail ?? "").length };
  }

  /** Every ID recorded for the work order, so a decision can be traced from WORK_ID to COMMIT_ID. */
  linkedIds(): Partial<Record<LedgerIdKey, string[]>> {
    const linked: Partial<Record<LedgerIdKey, string[]>> = {};
    for (const entry of this.entries()) {
      for (const [key, value] of Object.entries(entry.ids) as [LedgerIdKey, string][]) {
        const list = (linked[key] ??= []);
        if (!list.includes(value)) list.push(value);
      }
    }
    return linked;
  }
}
