import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

export function readLedger(path: string): LedgerEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as LedgerEntry);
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

  append(event: string, ids: Partial<Record<LedgerIdKey, string>>, data: unknown = {}): LedgerEntry {
    const existing = this.entries();
    const verification = verifyLedger(existing);
    if (!verification.valid) throw new Error(`Ledger ${this.path} failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    const unsigned: Omit<LedgerEntry, "hash"> = {
      seq: existing.length + 1,
      at: this.now(),
      event,
      ids: sanitizeValue(ids) as Partial<Record<LedgerIdKey, string>>,
      data: sanitizeValue(data),
      prevHash: existing.at(-1)?.hash ?? GENESIS_HASH,
    };
    const entry: LedgerEntry = { ...unsigned, hash: entryHash(unsigned) };
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify(entry)}\n`, "utf8");
    return entry;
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
