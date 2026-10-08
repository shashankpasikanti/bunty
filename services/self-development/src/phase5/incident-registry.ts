import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import type { ObservedFailure } from "../../../engineering-executor/src/error-registry.js";
import { signaturesOf } from "../anti-thrashing.js";
import { AuditLedger, verifyLedger } from "../audit-ledger.js";
import { FAILURE_CLASSES, FAILURE_LAYERS, ROOT_CAUSE_STATUSES, buildFailureRecord, validateFailureRecord, type FailureClass, type FailureLayer, type FailureRecord, type RootCauseStatus } from "./error-intelligence.js";

export interface IncidentEntry extends FailureRecord {
  readonly SOURCE_KEY: string;
  readonly SIGNATURES: readonly string[];
}

export interface IncidentSummary {
  readonly INCIDENT_ID: BuntyId<"INC">;
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly SOURCE_KEY: string;
  readonly FAILURES: readonly IncidentEntry[];
  readonly CLASSES: readonly FailureClass[];
  readonly HUMAN_REQUIRED: boolean;
}

export function phase5Dir(root: string, projectId: string): string {
  return join(root, "artifacts", "phase5", projectId);
}

export function incidentLedgerPath(root: string, projectId: string): string {
  return join(phase5Dir(root, projectId), "incidents.jsonl");
}

/** Per-project, append-only, hash-chained incident registry on the self-development audit-ledger format. */
export class IncidentRegistry {
  private readonly ledger: AuditLedger;

  constructor(readonly root: string, readonly projectId: BuntyId<"PRJ">, now?: () => string) {
    this.ledger = new AuditLedger(incidentLedgerPath(root, projectId), now);
  }

  verify(): ReturnType<typeof verifyLedger> {
    return verifyLedger(this.ledger.entries());
  }

  failures(): IncidentEntry[] {
    const verification = this.verify();
    if (!verification.valid) throw new Error(`Incident ledger failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    return this.ledger.entries().filter((entry) => entry.event === "FAILURE_RECORDED").map((entry) => entry.data as IncidentEntry);
  }

  incidents(): IncidentSummary[] {
    const byId = new Map<string, IncidentEntry[]>();
    for (const failure of this.failures()) byId.set(failure.INCIDENT_ID, [...(byId.get(failure.INCIDENT_ID) ?? []), failure]);
    return [...byId.values()].map((failures) => ({
      INCIDENT_ID: failures[0]!.INCIDENT_ID,
      PROJECT_ID: failures[0]!.PROJECT_ID,
      SOURCE_KEY: failures[0]!.SOURCE_KEY,
      FAILURES: failures,
      CLASSES: [...new Set(failures.map((failure) => failure.CLASS))],
      HUMAN_REQUIRED: failures.some((failure) => failure.HUMAN_REQUIRED),
    }));
  }

  /** Idempotent by ERROR_ID: recording the same failure twice keeps the first entry and never rewrites it. */
  record(entry: IncidentEntry): { readonly recorded: boolean; readonly entry: IncidentEntry } {
    if (entry.PROJECT_ID !== this.projectId) throw new Error(`Incident for ${entry.PROJECT_ID} refused by the ${this.projectId} registry; incidents never cross projects.`);
    const issues = validateFailureRecord(entry);
    if (issues.length > 0) throw new Error(`Invalid failure record: ${issues.join(" ")}`);
    const existing = this.failures().find((item) => item.ERROR_ID === entry.ERROR_ID);
    if (existing) return { recorded: false, entry: existing };
    const ids = { INCIDENT_ID: entry.INCIDENT_ID, ERROR_ID: entry.ERROR_ID, ...(entry.WORK_ID ? { WORK_ID: entry.WORK_ID } : {}), ...(entry.MISSION_ID ? { MISSION_ID: entry.MISSION_ID } : {}) };
    this.ledger.append("FAILURE_RECORDED", ids, entry);
    return { recorded: true, entry };
  }
}

export function incidentEntry(record: FailureRecord, sourceKey: string, observed: readonly ObservedFailure[] = []): IncidentEntry {
  return { ...record, SOURCE_KEY: sourceKey, SIGNATURES: signaturesOf(observed) };
}

interface SeedFailure {
  readonly CODE: string;
  readonly CLASS: FailureClass;
  readonly LAYER: FailureLayer;
  readonly ROOT_CAUSE_STATUS: RootCauseStatus;
  readonly SUMMARY: string;
  readonly EVIDENCE: readonly string[];
  readonly LESSON_ID?: string;
}

interface SeedIncident {
  readonly SOURCE_KEY: string;
  readonly WORK_ID?: BuntyId<"WORK">;
  readonly RUN_ID?: BuntyId<"RUN">;
  readonly failures: readonly SeedFailure[];
}

export interface IncidentSeed {
  readonly project_id: BuntyId<"PRJ">;
  readonly incidents: readonly SeedIncident[];
}

export const INCIDENT_SEED_PATH = "docs/self-improvement/BUNTY_INCIDENT_SEED.json";

export function loadIncidentSeed(root: string): IncidentSeed {
  return JSON.parse(readFileSync(join(root, INCIDENT_SEED_PATH), "utf8")) as IncidentSeed;
}

/** Turns the documented historical incidents into classified failure records; the seed is evidence and is never modified. */
export function seedEntries(seed: IncidentSeed): IncidentEntry[] {
  const entries: IncidentEntry[] = [];
  for (const incident of seed.incidents) {
    for (const failure of incident.failures) {
      if (!FAILURE_CLASSES.includes(failure.CLASS) || !FAILURE_LAYERS.includes(failure.LAYER) || !ROOT_CAUSE_STATUSES.includes(failure.ROOT_CAUSE_STATUS)) throw new Error(`Seed ${incident.SOURCE_KEY}/${failure.CODE} uses an unknown class, layer or root-cause status.`);
      const record = buildFailureRecord({
        projectId: seed.project_id,
        sourceKey: incident.SOURCE_KEY,
        code: failure.CODE,
        summary: failure.SUMMARY,
        evidence: failure.EVIDENCE,
        classification: { CLASS: failure.CLASS, LAYER: failure.LAYER },
        rootCauseStatus: failure.ROOT_CAUSE_STATUS,
        ...(incident.WORK_ID ? { workId: incident.WORK_ID } : {}),
        ...(incident.RUN_ID ? { runId: incident.RUN_ID } : {}),
        nextAction: failure.ROOT_CAUSE_STATUS === "VERIFIED" ? "None: remediated and verified; kept as history." : "Root cause still open.",
      });
      entries.push(incidentEntry({ ...record, ...(failure.LESSON_ID ? { LESSON_ID: failure.LESSON_ID } : {}) }, incident.SOURCE_KEY));
    }
  }
  return entries;
}

export function backfillIncidents(registry: IncidentRegistry, seed: IncidentSeed): { readonly recorded: number; readonly skipped: number } {
  let recorded = 0;
  let skipped = 0;
  for (const entry of seedEntries(seed)) {
    if (registry.record(entry).recorded) recorded += 1;
    else skipped += 1;
  }
  return { recorded, skipped };
}
